// Prueba el ciclo de vida de la sesión cliente: sincronización inicial,
// siembra de entries antiguas, omisión de updates vacíos y reemplazo de
// documento cuando cambia la generación.
import type { Block } from "@blocknote/core";
import { clearDocument } from "y-indexeddb";
import * as Y from "yjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EntryCollaborationClient } from "./client-session";
import {
  createEntryYDocFromState,
  deriveEntryDocumentState,
  seedEntryDocument,
} from "./entry-document";
import {
  createPresenceIdentity,
  type PresenceIdentity,
} from "./presence";
import {
  MAX_SYNC_UPDATE_BYTES,
  MAX_SYNC_UPDATE_CHUNK_BYTES,
  decodeUpdatePayload,
  encodeBase64,
  syncRequestSchema,
  syncResponseSchema,
} from "./protocol";
import { encodeYjsState } from "./yjs-document";

// Sustituye y-indexeddb para poder simular aperturas bloqueadas o colgadas:
// la librería real no expone ninguna forma de provocar esos fallos.
const fakePersistence = vi.hoisted(() => {
  const state = {
    openRejects: false,
    syncResolves: true,
    resolvePendingSync: null as (() => void) | null,
    destroyed: 0,
    names: [] as string[],
    onSync: null as
      | ((persistence: unknown, name: string, doc: unknown) => void)
      | null,
    onDestroy: null as (() => Promise<void> | void) | null,
  };

  class FakeIndexeddbPersistence {
    readonly name: string;
    readonly doc: unknown;
    readonly whenSynced: Promise<unknown>;
    readonly _db: Promise<unknown>;

    constructor(name: string, doc: unknown) {
      state.names.push(name);
      this.name = name;
      this.doc = doc;
      this._db = state.openRejects
        ? Promise.reject(new Error("IndexedDB access denied"))
        : Promise.resolve({});
      if (state.syncResolves) {
        this.whenSynced = Promise.resolve().then(() => {
          state.onSync?.(this, name, doc);
          return this;
        });
      } else {
        this.whenSynced = new Promise((resolve) => {
          state.resolvePendingSync = () => {
            state.onSync?.(this, name, doc);
            resolve(this);
          };
        });
      }
    }

    destroy(): Promise<void> {
      state.destroyed += 1;
      return Promise.resolve(state.onDestroy?.());
    }
  }

  return { state, FakeIndexeddbPersistence };
});

vi.mock("y-indexeddb", () => ({
  IndexeddbPersistence: fakePersistence.FakeIndexeddbPersistence,
  clearDocument: vi.fn(),
}));

const yjsMockState = vi.hoisted(() => ({ failNextDecodeUpdate: false }));

vi.mock("yjs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("yjs")>();
  return {
    ...actual,
    decodeUpdate: (...args: Parameters<typeof actual.decodeUpdate>) => {
      if (yjsMockState.failNextDecodeUpdate) {
        yjsMockState.failNextDecodeUpdate = false;
        throw new Error("Corrupt legacy cache");
      }
      return actual.decodeUpdate(...args);
    },
  };
});

const defaultProps = {
  backgroundColor: "default",
  textColor: "default",
  textAlignment: "left",
} as const;

function paragraph(text: string): Block {
  return {
    id: `paragraph-${text}`,
    type: "paragraph",
    props: { ...defaultProps },
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}

function appendParagraphText(doc: Y.Doc, text: string): void {
  const blockGroup = doc.getXmlFragment("document").get(0) as Y.XmlElement;
  const blockContainer = blockGroup.get(0) as Y.XmlElement;
  const paragraphElement = blockContainer.get(0) as Y.XmlElement;
  const textNode = paragraphElement.get(0) as Y.XmlText;
  textNode.insert(textNode.length, text);
}

const identity: PresenceIdentity = createPresenceIdentity({
  accountName: "Ana",
  deviceLabel: "Chrome",
  sessionId: "session-test",
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function parseRequest(call: unknown) {
  const init = (call as [string, RequestInit])[1];
  return syncRequestSchema.parse(JSON.parse(String(init.body)));
}

function createClient(overrides: {
  initialYdoc: Uint8Array | null;
  initialContent: Block[];
  initialVersion?: number;
  initialGeneration?: number;
  pollIntervalMs?: number;
  onDocumentReplaced?: () => void;
}) {
  return new EntryCollaborationClient({
    entryId: "entry-1",
    initialYdoc: overrides.initialYdoc,
    initialContent: overrides.initialContent,
    initialVersion: overrides.initialVersion ?? 0,
    initialGeneration: overrides.initialGeneration ?? 0,
    initialName: "Entry",
    identity,
    pollIntervalMs: overrides.pollIntervalMs ?? 60_000,
    onDocumentReplaced: overrides.onDocumentReplaced,
  });
}

async function waitForDispose() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

type FakeIndexedDbRequest = {
  result?: unknown;
  onupgradeneeded: (() => void) | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
};

type FakeIndexedDbTransaction = {
  oncomplete: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  objectStore: () => {
    get: (key: string) => FakeIndexedDbRequest;
    getAll: () => FakeIndexedDbRequest;
    put: (value: unknown, key: string) => void;
  };
};

type FakeIndexedDbHooks = {
  onReadWriteTransaction?: (databaseName: string) => Promise<void> | void;
  abortOnWrite?: (databaseName: string) => boolean;
  onOpen?: (name: string) => Promise<void> | void;
};

// Simula solo lo que usa el puntero durable y la migración de caché: apertura,
// lectura, getAll y escritura con transacciones que completan tras sus requests.
function installFakeIndexedDb(hooks: FakeIndexedDbHooks = {}) {
  const databases = new Map<string, Map<string, unknown>>();
  const factory = {
    databases: () =>
      Promise.resolve(
        Array.from(databases.keys()).map((name) => ({ name })),
      ),
    open(name: string) {
      const request: FakeIndexedDbRequest = {
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      const performOpen = () =>
        queueMicrotask(() => {
          let store = databases.get(name);
          const isNew = !store;
          if (!store) {
            store = new Map();
            databases.set(name, store);
          }
          const storeData = store;
          const database = {
            objectStoreNames: { contains: () => !isNew },
            createObjectStore: () => undefined,
            close: () => undefined,
            onversionchange: null as (() => void) | null,
            transaction: (_storeName: string, mode?: string) => {
              let writeAborted = false;
              const transaction: FakeIndexedDbTransaction = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => ({
                  get: (key: string) => {
                    const getRequest: FakeIndexedDbRequest = {
                      onupgradeneeded: null,
                      onsuccess: null,
                      onerror: null,
                    };
                    queueMicrotask(() => {
                      getRequest.result = storeData.get(key);
                      getRequest.onsuccess?.();
                    });
                    return getRequest;
                  },
                  getAll: () => {
                    const getAllRequest: FakeIndexedDbRequest = {
                      onupgradeneeded: null,
                      onsuccess: null,
                      onerror: null,
                    };
                    queueMicrotask(() => {
                      getAllRequest.result = Array.from(storeData.values());
                      getAllRequest.onsuccess?.();
                    });
                    return getAllRequest;
                  },
                  put: (value: unknown, key: string) => {
                    if (mode === "readwrite" && hooks.abortOnWrite?.(name)) {
                      writeAborted = true;
                      queueMicrotask(() => transaction.onabort?.());
                      return;
                    }
                    storeData.set(key, value);
                  },
                }),
              };
              const complete = () => {
                queueMicrotask(() => {
                  queueMicrotask(() => {
                    if (!writeAborted) transaction.oncomplete?.();
                  });
                });
              };
              const pending =
                mode === "readwrite" && hooks.onReadWriteTransaction
                  ? hooks.onReadWriteTransaction(name)
                  : undefined;
              if (pending) {
                void pending.then(complete);
              } else {
                complete();
              }
              return transaction;
            },
          };
          request.result = database;
          if (isNew) request.onupgradeneeded?.();
          request.onsuccess?.();
        });
      const openGate = hooks.onOpen?.(name);
      if (openGate) {
        void Promise.resolve(openGate).then(performOpen);
      } else {
        performOpen();
      }
      return request;
    },
  };
  vi.stubGlobal("indexedDB", factory);
  return { databases, factory };
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  fakePersistence.state.openRejects = false;
  fakePersistence.state.syncResolves = true;
  fakePersistence.state.resolvePendingSync = null;
  fakePersistence.state.destroyed = 0;
  fakePersistence.state.names = [];
  fakePersistence.state.onSync = null;
  fakePersistence.state.onDestroy = null;
  yjsMockState.failNextDecodeUpdate = false;
  vi.mocked(clearDocument).mockClear();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await waitForDispose();
});

describe("EntryCollaborationClient", () => {
  it("no reenvía el estado inicial que ya conoce el servidor", async () => {
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const serverState = encodeBase64(encodeYjsState(seeded.doc));
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [serverState],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().serverEntryNameRevision).toBe(1);

      const firstRequest = parseRequest(fetchMock.mock.calls[0]);
      expect(firstRequest.documents[0].update).toBeDefined();
      expect(
        decodeUpdatePayload(firstRequest.documents[0].update!).length,
      ).toBeLessThan(16);

      await client.retry();

      const secondRequest = parseRequest(fetchMock.mock.calls[1]);
      expect(secondRequest.documents[0].documentId).toBe("entry-1");
      expect(
        decodeUpdatePayload(secondRequest.documents[0].update!).length,
      ).toBeLessThan(16);
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().serverEntryNameRevision).toBe(2);
    } finally {
      client.stop();
    }
  });

  it("abre la persistencia local sin red y activa sync después", async () => {
    installFakeIndexedDb();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.startLocal();
      expect(fakePersistence.state.names).toHaveLength(1);

      vi.useFakeTimers();
      try {
        client.getBundle().doc.getMap("scratch").set("edit", "local");
        await expect(client.flush()).rejects.toThrow("Sync is not active");
        await expect(client.retry()).rejects.toThrow("Sync is not active");

        await vi.advanceTimersByTimeAsync(2_000);
        window.dispatchEvent(new Event("online"));
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(60_000);
      } finally {
        vi.useRealTimers();
      }

      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      client.stop();
    }
  });

  it("activa sync desde una instantánea confirmada y envía solo el delta", async () => {
    const seeded = seedEntryDocument([paragraph("Hola")]);
    seeded.doc.getMap("scratch").set("text", "base");
    const baseline = encodeYjsState(seeded.doc);
    const serverState = encodeBase64(baseline);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [serverState],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: baseline,
      initialContent: [],
    });

    try {
      await client.startLocal();
      client.getBundle().doc.getMap("scratch").set("text", "edited");
      await client.activateSync(baseline);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const firstRequest = parseRequest(fetchMock.mock.calls[0]);
      expect(firstRequest.documents[0].seed).toBeUndefined();
      expect(firstRequest.documents[0].update).toBeDefined();

      const delta = decodeUpdatePayload(firstRequest.documents[0].update!);
      expect(Y.decodeUpdate(delta).structs.length).toBeLessThan(
        Y.decodeUpdate(baseline).structs.length,
      );

      const restored = createEntryYDocFromState(baseline);
      try {
        Y.applyUpdate(restored, delta);
        expect(restored.getMap("scratch").get("text")).toBe("edited");
      } finally {
        restored.destroy();
      }
    } finally {
      client.stop();
    }
  });

  it("no reenvía la semilla al activar sync sin ediciones locales", async () => {
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const baseline = encodeYjsState(seeded.doc);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: baseline,
      initialContent: [],
    });

    try {
      await client.startLocal();
      await client.activateSync(baseline);

      const request = parseRequest(fetchMock.mock.calls[0]);
      expect(request.documents[0].seed).toBeUndefined();
      if (request.documents[0].update) {
        const delta = decodeUpdatePayload(request.documents[0].update);
        expect(Y.decodeUpdate(delta).structs).toHaveLength(0);
      }
    } finally {
      client.stop();
    }
  });

  it("conserva pendiente un borrado local anterior a la activación", async () => {
    const seeded = seedEntryDocument([paragraph("Hola")]);
    seeded.doc.getMap("scratch").set("keep", "value");
    const baseline = encodeYjsState(seeded.doc);
    const local = createEntryYDocFromState(baseline);
    local.getMap("scratch").delete("keep");
    const localStorage = encodeYjsState(local);
    local.destroy();
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: localStorage,
      initialContent: [],
    });

    try {
      await client.startLocal();
      await client.activateSync(baseline);

      const request = parseRequest(fetchMock.mock.calls[0]);
      const delta = decodeUpdatePayload(request.documents[0].update!);
      const restored = createEntryYDocFromState(baseline);
      try {
        Y.applyUpdate(restored, delta);
        expect(restored.getMap("scratch").has("keep")).toBe(false);
      } finally {
        restored.destroy();
      }
    } finally {
      client.stop();
    }
  });

  it("publica cambios pendientes descubiertos al aplicar la base si falla el envío", async () => {
    const seeded = seedEntryDocument([paragraph("Hola")]);
    seeded.doc.getMap("scratch").set("keep", "value");
    const baseline = encodeYjsState(seeded.doc);
    const local = createEntryYDocFromState(baseline);
    local.getMap("scratch").delete("keep");
    const localStorage = encodeYjsState(local);
    local.destroy();
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: localStorage,
      initialContent: [],
    });

    try {
      await client.startLocal();
      await client.activateSync(baseline);

      expect(client.getSnapshot().hasPendingChanges).toBe(true);
      expect(client.hasPendingSyncWork()).toBe(true);
    } finally {
      client.stop();
    }
  });

  it("espera a la persistencia local antes de activar sync", async () => {
    installFakeIndexedDb();
    fakePersistence.state.syncResolves = false;
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const baseline = encodeYjsState(seeded.doc);
    const client = createClient({
      initialYdoc: baseline,
      initialContent: [],
    });

    try {
      const localPromise = client.startLocal();
      const activation = client.activateSync(baseline);
      for (
        let attempt = 0;
        attempt < 20 && !fakePersistence.state.resolvePendingSync;
        attempt += 1
      ) {
        await Promise.resolve();
      }
      expect(fetchMock).not.toHaveBeenCalled();
      expect(fakePersistence.state.resolvePendingSync).not.toBeNull();

      fakePersistence.state.resolvePendingSync?.();
      await localPromise;
      await activation;
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      client.stop();
    }
  });

  it("valida la base después de recuperar IndexedDB", async () => {
    installFakeIndexedDb();
    fakePersistence.state.syncResolves = false;
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const oldSeed = seedEntryDocument([paragraph("Viejo")]);
    const recovered = seedEntryDocument([paragraph("Recuperado")]);
    const recoveredState = encodeYjsState(recovered.doc);
    fakePersistence.state.onSync = (_persistence, _name, doc) => {
      Y.applyUpdate(doc as Y.Doc, recoveredState);
    };
    const client = createClient({
      initialYdoc: oldSeed.ydoc,
      initialContent: [],
    });

    try {
      void client.startLocal();
      const activation = client.activateSync(recoveredState);
      for (
        let attempt = 0;
        attempt < 20 && !fakePersistence.state.resolvePendingSync;
        attempt += 1
      ) {
        await Promise.resolve();
      }
      expect(fetchMock).not.toHaveBeenCalled();
      expect(fakePersistence.state.resolvePendingSync).not.toBeNull();

      fakePersistence.state.resolvePendingSync?.();
      await expect(activation).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      client.stop();
    }
  });

  it("distingue una carga local pendiente de una base incompatible", async () => {
    installFakeIndexedDb();
    fakePersistence.state.syncResolves = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const baseline = encodeYjsState(seeded.doc);
    const client = createClient({
      initialYdoc: baseline,
      initialContent: [],
    });

    try {
      vi.useFakeTimers();
      try {
        void client.startLocal();
        const activation = client.activateSync(baseline);
        const expectation = expect(activation).rejects.toThrow(
          "Local changes are still loading. Please try again.",
        );
        await vi.advanceTimersByTimeAsync(3_000);
        await expectation;
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });

  it("rechaza una base que no está contenida en el documento local", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const localSeed = seedEntryDocument([paragraph("Local")]);
    const otherSeed = seedEntryDocument([paragraph("Otra")]);
    const foreignBaseline = encodeYjsState(otherSeed.doc);
    const client = createClient({
      initialYdoc: localSeed.ydoc,
      initialContent: [],
    });

    try {
      await client.startLocal();
      await expect(client.activateSync(foreignBaseline)).rejects.toThrow(
        "Sync baseline is not contained in the local document",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      client.stop();
    }
  });

  it("libera una sesión solo local sin sincronizar", async () => {
    installFakeIndexedDb();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    await client.startLocal();
    client.getBundle().doc.getMap("scratch").set("edit", "local");
    await expect(client.release()).resolves.toBeUndefined();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(fakePersistence.state.destroyed).toBeGreaterThan(0);
  });

  it("conserva una sesión local sin IndexedDB si tiene cambios pendientes", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("indexedDB", undefined);
    vi.stubGlobal("fetch", fetchMock);
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.startLocal();
      const doc = client.getBundle().doc;
      doc.getMap("scratch").set("edit", "local");
      await expect(client.release()).rejects.toThrow(
        "Could not save local changes. Please try again.",
      );

      expect(fetchMock).not.toHaveBeenCalled();
      expect(doc.getMap("scratch").get("edit")).toBe("local");
      expect(client.hasPendingSyncWork()).toBe(true);
    } finally {
      client.stop();
    }
  });

  it("conserva una sesión local si IndexedDB falla al abrir con cambios", async () => {
    installFakeIndexedDb();
    fakePersistence.state.openRejects = true;
    fakePersistence.state.syncResolves = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.startLocal();
      const doc = client.getBundle().doc;
      doc.getMap("scratch").set("edit", "local");
      await expect(client.release()).rejects.toThrow(
        "Could not save local changes. Please try again.",
      );

      expect(fetchMock).not.toHaveBeenCalled();
      expect(doc.getMap("scratch").get("edit")).toBe("local");
      expect(client.hasPendingSyncWork()).toBe(true);
    } finally {
      client.stop();
    }
  });

  it("libera una sesión local sin IndexedDB si no hay cambios", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("indexedDB", undefined);
    vi.stubGlobal("fetch", fetchMock);
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    await client.startLocal();
    await expect(client.release()).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no marca pendientes los cambios del servidor aunque el ACK almacenado sea antiguo", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    sessionStorage.setItem(
      "lorebook-collab-ack:entry-1:g0",
      encodeBase64(Y.encodeStateVector(seeded.doc)),
    );
    seeded.doc.getMap("scratch").set("server", "newer");
    const serverState = encodeYjsState(seeded.doc);
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: serverState,
      initialContent: [],
      initialVersion: 2,
    });
    const statuses: string[] = [];
    const unsubscribe = client.subscribe((snapshot) => {
      statuses.push(snapshot.status);
    });

    try {
      await client.start();

      expect(statuses).not.toContain("pending");
      expect(client.getSnapshot().status).toBe("offline");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
      const firstRequest = parseRequest(fetchMock.mock.calls[0]);
      expect(firstRequest.documents[0].update).toBeDefined();
      expect(
        decodeUpdatePayload(firstRequest.documents[0].update!).length,
      ).toBeLessThan(16);

      await client.retry();
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
    } finally {
      unsubscribe();
      client.stop();
    }
  });

  it("sigue marcando pendientes las ediciones recuperadas con un ACK antiguo", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    sessionStorage.setItem(
      "lorebook-collab-ack:entry-1:g0",
      encodeBase64(Y.encodeStateVector(seeded.doc)),
    );
    seeded.doc.getMap("scratch").set("server", "newer");
    const serverState = encodeYjsState(seeded.doc);
    const serverDoc = createEntryYDocFromState(serverState);
    const cacheDoc = createEntryYDocFromState(serverState);
    cacheDoc.getMap("scratch").set("local", "recovered");
    const recoveredUpdate = Y.encodeStateAsUpdate(
      cacheDoc,
      Y.encodeStateVector(serverDoc),
    );
    cacheDoc.destroy();
    serverDoc.destroy();
    fakePersistence.state.onSync = (persistence, name, doc) => {
      if (name !== "lorebook-entry:entry-1:g0") return;
      Y.applyUpdate(doc as Y.Doc, recoveredUpdate, persistence);
    };
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: serverState,
      initialContent: [],
      initialVersion: 2,
    });

    try {
      await client.start();

      expect(client.getBundle().doc.getMap("scratch").get("local")).toBe(
        "recovered",
      );
      expect(client.getSnapshot().status).toBe("offline");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);
    } finally {
      client.stop();
    }
  });

  it("descarta el título de un sondeo en vuelo al confirmar una lectura fresca", async () => {
    const seeded = seedEntryDocument([paragraph("Base")]);
    const serverState = encodeBase64(encodeYjsState(seeded.doc));
    let resolveFirstFetch!: (response: Response) => void;
    let firstFetchStarted = false;
    const fetchMock = vi.fn().mockImplementation(() => {
      if (!firstFetchStarted) {
        firstFetchStarted = true;
        return new Promise<Response>((resolve) => {
          resolveFirstFetch = resolve;
        });
      }
      return Promise.resolve(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [serverState],
              },
            ],
            entryName: "Later",
          }),
        ),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      const startPromise = client.start();
      while (fetchMock.mock.calls.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      client.confirmServerEntryName("Confirmed");
      expect(client.getSnapshot().serverEntryName).toBe("Confirmed");
      expect(client.getSnapshot().serverEntryNameRevision).toBe(1);

      resolveFirstFetch(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [serverState],
              },
            ],
            entryName: "Stale",
          }),
        ),
      );
      await startPromise;
      expect(client.getSnapshot().serverEntryName).toBe("Confirmed");
      expect(client.getSnapshot().serverEntryNameRevision).toBe(1);

      await client.retry();
      expect(client.getSnapshot().serverEntryName).toBe("Later");
      expect(client.getSnapshot().serverEntryNameRevision).toBe(2);
    } finally {
      client.stop();
    }
  });

  it("seeds a legacy entry and replaces the local document with the server state", async () => {
    const content = [paragraph("Contenido antiguo")];
    const serverSeeded = seedEntryDocument(content);
    const serverState = encodeBase64(encodeYjsState(serverSeeded.doc));
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [serverState],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const onDocumentReplaced = vi.fn();
    const client = createClient({
      initialYdoc: null,
      initialContent: content,
      onDocumentReplaced,
    });

    try {
      await client.start();

      const request = parseRequest(fetchMock.mock.calls[0]);
      expect(request.documents[0].seed).toEqual(content);
      expect(request.documents[0].update).toBeUndefined();
      expect(client.getSnapshot().initialSyncComplete).toBe(true);
      expect(client.getSnapshot().status).toBe("synced");
      expect(onDocumentReplaced).toHaveBeenCalledOnce();
      expect(client.getBundle().doc.getXmlFragment("document").length).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("adopts a new document when the generation changes", async () => {
    const initial = seedEntryDocument([paragraph("Original")]);
    const restored = seedEntryDocument([paragraph("Restaurado")]);
    const initialScene = encodeBase64(encodeYjsState(initial.doc));
    const restoredScene = encodeBase64(encodeYjsState(restored.doc));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [initialScene],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 1,
                update: [restoredScene],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const onDocumentReplaced = vi.fn();
    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      onDocumentReplaced,
    });

    try {
      await client.start();
      const firstInstance = client.getBundle().instanceId;

      await client.retry();

      const bundle = client.getBundle();
      expect(bundle.generation).toBe(1);
      expect(bundle.instanceId).toBeGreaterThan(firstInstance);
      expect(client.getSnapshot().generation).toBe(1);
      expect(onDocumentReplaced).toHaveBeenCalledOnce();
    } finally {
      client.stop();
    }
  });

  it("marks changes as pending locally and syncs them on flush", async () => {
    const seeded = seedEntryDocument([paragraph("Base")]);
    const serverState = encodeBase64(encodeYjsState(seeded.doc));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [serverState],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      client.getBundle().doc.getMap("scratch").set("key", "value");
      expect(client.getSnapshot().status).toBe("pending");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);

      await client.flush();

      const request = parseRequest(fetchMock.mock.calls[1]);
      expect(request.documents[0].update).toBeDefined();
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
    } finally {
      client.stop();
    }
  });

  it("no encola sondeos superpuestos mientras una sincronización sigue en curso", async () => {
    const seeded = seedEntryDocument([paragraph("Base")]);
    const serverState = encodeBase64(encodeYjsState(seeded.doc));
    let resolveFirstFetch!: (response: Response) => void;
    let firstFetchStarted = false;
    const fetchMock = vi.fn().mockImplementation(() => {
      if (!firstFetchStarted) {
        firstFetchStarted = true;
        return new Promise<Response>((resolve) => {
          resolveFirstFetch = resolve;
        });
      }
      return Promise.resolve(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [serverState],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      pollIntervalMs: 50,
    });

    try {
      const startPromise = client.start();
      while (fetchMock.mock.calls.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      // Varios ticks de polling ocurren antes de que termine el primer fetch.
      await new Promise((resolve) => setTimeout(resolve, 160));
      resolveFirstFetch(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [serverState],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );

      await startPromise;
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      client.stop();
    }
  });

  it("no espera a la siembra inicial si no hay ediciones locales al hacer flush", async () => {
    const content = [paragraph("Contenido antiguo")];
    const serverSeeded = seedEntryDocument(content);
    const serverState = encodeBase64(encodeYjsState(serverSeeded.doc));
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: null,
      initialContent: content,
    });

    try {
      const startPromise = client.start();
      while (fetchMock.mock.calls.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      const flushResult = await Promise.race([
        client.flush().then(() => "flushed" as const),
        new Promise<"timeout">((resolve) =>
          setTimeout(() => resolve("timeout"), 50),
        ),
      ]);
      expect(flushResult).toBe("flushed");

      resolveFetch(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [serverState],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
      await startPromise;
    } finally {
      client.stop();
    }
  });

  it("reports offline when the network request fails", async () => {
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start().catch(() => {});
      expect(client.getSnapshot().status).toBe("offline");
    } finally {
      client.stop();
    }
  });

  it("reports an actionable error for unauthorized responses", async () => {
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 401));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start().catch(() => {});
      expect(client.getSnapshot().status).toBe("error");
      expect(client.getSnapshot().error).toContain("session expired");
    } finally {
      client.stop();
    }
  });

  it("reensambla una respuesta troceada", async () => {
    const local = seedEntryDocument([paragraph("Local")]);
    const remote = seedEntryDocument([paragraph("Remoto")]);
    const rawState = encodeYjsState(remote.doc);
    const splitAt = Math.floor(rawState.length / 2);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [
                encodeBase64(rawState.subarray(0, splitAt)),
                encodeBase64(rawState.subarray(splitAt)),
              ],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: local.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      expect(client.getSnapshot().status).toBe("synced");
      expect(deriveEntryDocumentState(client.getBundle().doc).plainText).toBe(
        "Remoto",
      );
    } finally {
      client.stop();
    }
  });

  it("envía en trozos un update local mayor que un trozo", async () => {
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      client
        .getBundle()
        .doc.getMap("scratch")
        .set("large", "a".repeat(MAX_SYNC_UPDATE_CHUNK_BYTES + 100));
      await client.flush();

      const request = parseRequest(fetchMock.mock.calls[1]);
      const update = request.documents[0].update;
      expect(Array.isArray(update)).toBe(true);
      expect(update!.length).toBeGreaterThan(1);
      expect(decodeUpdatePayload(update!).length).toBeGreaterThan(
        MAX_SYNC_UPDATE_CHUNK_BYTES,
      );
      expect(client.getSnapshot().status).toBe("synced");
    } finally {
      client.stop();
    }
  });

  it("envía los updates pequeños como cadena y acepta respuestas en cadena", async () => {
    const seeded = seedEntryDocument([paragraph("Base")]);
    const remote = seedEntryDocument([paragraph("Remoto")]);
    const remoteState = encodeBase64(encodeYjsState(remote.doc));
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: remoteState,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      client.getBundle().doc.getMap("scratch").set("key", "value");
      await client.flush();

      const request = parseRequest(fetchMock.mock.calls[1]);
      expect(typeof request.documents[0].update).toBe("string");
      expect(client.getSnapshot().status).toBe("synced");
    } finally {
      client.stop();
    }
  });

  it("reports an actionable error when the entry is too large to sync", async () => {
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: "too large" }, 413));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start().catch(() => {});
      expect(client.getSnapshot().status).toBe("error");
      expect(client.getSnapshot().error).toContain("too large");
    } finally {
      client.stop();
    }
  });

  it("conserva la sesión hasta drenar los cambios pendientes al liberarla", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Base")]);
    let resolvePendingSync!: (response: Response) => void;
    const pendingSync = new Promise<Response>((resolve) => {
      resolvePendingSync = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(() => pendingSync);
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      client.getBundle().doc.getMap("scratch").set("edit", "pendiente");
      expect(client.hasPendingSyncWork()).toBe(true);

      const releasePromise = client.release();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(fakePersistence.state.destroyed).toBe(0);

      const request = parseRequest(fetchMock.mock.calls[1]);
      expect(request.documents[0].update).toBeDefined();

      resolvePendingSync(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
      await releasePromise;

      expect(fakePersistence.state.destroyed).toBe(1);
      expect(client.hasPendingSyncWork()).toBe(false);
    } finally {
      client.stop();
    }
  });

  it("mantiene viva la sesión para reintentar tras un fallo transitorio", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      client.getBundle().doc.getMap("scratch").set("edit", "pendiente");

      await expect(client.release()).rejects.toThrow("Failed to fetch");
      expect(fakePersistence.state.destroyed).toBe(0);
      expect(client.hasPendingSyncWork()).toBe(true);

      await client.release();
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fakePersistence.state.destroyed).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("libera la sesión al recibir un error definitivo de recurso ausente", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ error: "Not found" }, 404),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      client.getBundle().doc.getMap("scratch").set("edit", "pendiente");

      await expect(client.release()).rejects.toThrow(
        "This entry is no longer available",
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fakePersistence.state.destroyed).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("drena los cambios pendientes si release se llama después de stop", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      client.getBundle().doc.getMap("scratch").set("edit", "pendiente");
      client.stop();

      await expect(client.release()).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fakePersistence.state.destroyed).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("libera la sesión cuando el documento ya no cabe en una sincronización", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ error: "Too large" }, 413));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      client
        .getBundle()
        .doc.getMap("scratch")
        .set("large", "a".repeat(MAX_SYNC_UPDATE_BYTES + 100));

      await expect(client.release()).rejects.toThrow(
        "This entry is too large to sync",
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fakePersistence.state.destroyed).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("no reconecta el polling si la sesión se desconecta durante la inicialización", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      const startPromise = client.start();
      client.detach();
      await startPromise;

      expect(fetchMock).not.toHaveBeenCalled();
      await client.release();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(fakePersistence.state.destroyed).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("drena también las ediciones hechas mientras hay una sincronización en vuelo", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Base")]);
    let resolveInFlight!: (response: Response) => void;
    const inFlight = new Promise<Response>((resolve) => {
      resolveInFlight = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(() => inFlight)
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 3,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      const scratch = client.getBundle().doc.getMap("scratch");
      scratch.set("first", "uno");

      const releasePromise = client.release();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      scratch.set("second", "dos");

      resolveInFlight(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
      await releasePromise;

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fakePersistence.state.destroyed).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("corta una sincronización colgada para que la cola pueda reintentar", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Base")]);
    const okResponse = (version: number) =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      );
    let hungSignal: AbortSignal | undefined;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => okResponse(1))
      .mockImplementationOnce((_url: string, init?: RequestInit) => {
        hungSignal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      })
      .mockImplementationOnce(async () => okResponse(2));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();

      vi.useFakeTimers();
      try {
        client.getBundle().doc.getMap("scratch").set("edit", "pendiente");
        const releasePromise = client.release();
        const releaseExpectation = expect(releasePromise).rejects.toThrow(
          "Sync request timed out",
        );
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(hungSignal?.aborted).toBe(false);

        await vi.advanceTimersByTimeAsync(15_000);
        await releaseExpectation;
        expect(hungSignal?.aborted).toBe(true);
        expect(fakePersistence.state.destroyed).toBe(0);
        expect(client.hasPendingSyncWork()).toBe(true);
      } finally {
        vi.useRealTimers();
      }

      await expect(client.release()).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fakePersistence.state.destroyed).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("libera sin sincronizar de nuevo cuando no quedan cambios pendientes", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();
      expect(client.hasPendingSyncWork()).toBe(false);

      await client.release();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fakePersistence.state.destroyed).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("acota la liberación y falla de forma reintentable si IndexedDB no responde al preparar la persistencia", async () => {
    vi.stubGlobal("indexedDB", {
      open: () => ({
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      }),
      databases: () => new Promise(() => {}),
    });
    const seeded = seedEntryDocument([paragraph("Base")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      vi.useFakeTimers();
      try {
        void client.start();
        client.getBundle().doc.getMap("scratch").set("edit", "pendiente");
        const releasePromise = client.release();
        const releaseExpectation = expect(releasePromise).rejects.toThrow(
          "Local changes are still loading",
        );

        await vi.advanceTimersByTimeAsync(6_000);
        await releaseExpectation;

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(client.hasPendingSyncWork()).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });
});

describe("persistencia IndexedDB", () => {
  beforeEach(() => {
    vi.stubGlobal("indexedDB", {});
  });

  it("continúa en memoria si IndexedDB falla al abrir", async () => {
    vi.stubGlobal("indexedDB", {});
    fakePersistence.state.openRejects = true;
    // La librería real tampoco emite synced cuando la apertura falla.
    fakePersistence.state.syncResolves = false;

    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [encodeBase64(encodeYjsState(seeded.doc))],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(client.getSnapshot().status).toBe("synced");
      expect(fakePersistence.state.destroyed).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("continúa en memoria si IndexedDB no termina de sincronizar", async () => {
    fakePersistence.state.syncResolves = false;

    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [encodeBase64(encodeYjsState(seeded.doc))],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(client.getSnapshot().status).toBe("synced");
      expect(fakePersistence.state.destroyed).toBe(0);
    } finally {
      client.stop();
    }
  }, 10_000);

  it("reconcilia las ediciones locales recuperadas después del timeout de IndexedDB", async () => {
    fakePersistence.state.syncResolves = false;
    const seeded = seedEntryDocument([paragraph("Hola")]);
    seeded.doc.getMap("scratch").set("server", "newer");
    const serverState = encodeYjsState(seeded.doc);
    const serverDoc = createEntryYDocFromState(serverState);
    const cacheDoc = createEntryYDocFromState(serverState);
    cacheDoc.getMap("scratch").set("local", "recovered");
    const recoveredUpdate = Y.encodeStateAsUpdate(
      cacheDoc,
      Y.encodeStateVector(serverDoc),
    );
    cacheDoc.destroy();
    serverDoc.destroy();
    fakePersistence.state.onSync = (persistence, name, doc) => {
      if (name !== "lorebook-entry:entry-1:g0") return;
      Y.applyUpdate(doc as Y.Doc, recoveredUpdate, persistence);
    };
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: serverState,
      initialContent: [],
    });

    try {
      vi.useFakeTimers();
      try {
        const startPromise = client.start();
        await vi.advanceTimersByTimeAsync(3_000);
        await startPromise;

        expect(client.getSnapshot().status).toBe("synced");
        expect(client.getSnapshot().hasPendingChanges).toBe(false);

        fakePersistence.state.resolvePendingSync?.();
        await vi.advanceTimersByTimeAsync(0);

        expect(client.getBundle().doc.getMap("scratch").get("local")).toBe(
          "recovered",
        );
        expect(client.getSnapshot().hasPendingChanges).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });

  it("libera la sesión después de incorporar una recuperación pendiente que termina a tiempo", async () => {
    fakePersistence.state.syncResolves = false;
    const seeded = seedEntryDocument([paragraph("Hola")]);
    seeded.doc.getMap("scratch").set("server", "newer");
    const serverState = encodeYjsState(seeded.doc);
    const serverDoc = createEntryYDocFromState(serverState);
    const cacheDoc = createEntryYDocFromState(serverState);
    cacheDoc.getMap("scratch").set("local", "recovered");
    const recoveredUpdate = Y.encodeStateAsUpdate(
      cacheDoc,
      Y.encodeStateVector(serverDoc),
    );
    cacheDoc.destroy();
    serverDoc.destroy();
    fakePersistence.state.onSync = (persistence, name, doc) => {
      if (name !== "lorebook-entry:entry-1:g0") return;
      Y.applyUpdate(doc as Y.Doc, recoveredUpdate, persistence);
    };
    const okResponse = (version: number) =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      );
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => okResponse(1))
      .mockImplementationOnce(async () => okResponse(2))
      .mockImplementationOnce(async () => okResponse(3));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: serverState,
      initialContent: [],
    });

    try {
      vi.useFakeTimers();
      try {
        const startPromise = client.start();
        await vi.advanceTimersByTimeAsync(3_000);
        await startPromise;

        client.getBundle().doc.getMap("scratch").set("edit", "pendiente");
        await client.flush();
        expect(client.getSnapshot().hasPendingChanges).toBe(false);
        expect(client.hasPendingSyncWork()).toBe(true);

        let releaseSettled = false;
        const releasePromise = client.release().finally(() => {
          releaseSettled = true;
        });
        await vi.advanceTimersByTimeAsync(1_000);
        expect(releaseSettled).toBe(false);
        expect(fakePersistence.state.destroyed).toBe(0);

        fakePersistence.state.resolvePendingSync?.();
        await vi.advanceTimersByTimeAsync(0);
        await releasePromise;

        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(
          parseRequest(fetchMock.mock.calls[2]).documents[0].update,
        ).toBeDefined();
        expect(fakePersistence.state.destroyed).toBe(1);
        expect(client.hasPendingSyncWork()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });

  it("falla de forma reintentable si la recuperación pendiente no termina a tiempo", async () => {
    fakePersistence.state.syncResolves = false;
    const seeded = seedEntryDocument([paragraph("Hola")]);
    seeded.doc.getMap("scratch").set("server", "newer");
    const serverState = encodeYjsState(seeded.doc);
    const serverDoc = createEntryYDocFromState(serverState);
    const cacheDoc = createEntryYDocFromState(serverState);
    cacheDoc.getMap("scratch").set("local", "recovered");
    const recoveredUpdate = Y.encodeStateAsUpdate(
      cacheDoc,
      Y.encodeStateVector(serverDoc),
    );
    cacheDoc.destroy();
    serverDoc.destroy();
    fakePersistence.state.onSync = (persistence, name, doc) => {
      if (name !== "lorebook-entry:entry-1:g0") return;
      Y.applyUpdate(doc as Y.Doc, recoveredUpdate, persistence);
    };
    const withinOneCall = (version: number) =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      );
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => withinOneCall(1))
      .mockImplementationOnce(async () => withinOneCall(2));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: serverState,
      initialContent: [],
    });

    try {
      vi.useFakeTimers();
      try {
        const startPromise = client.start();
        await vi.advanceTimersByTimeAsync(3_000);
        await startPromise;

        const releaseOutcome = client.release().then(
          () => null,
          (error: unknown) => error,
        );
        await vi.advanceTimersByTimeAsync(3_000);
        const releaseError = await releaseOutcome;

        expect(releaseError).toBeInstanceOf(Error);
        expect((releaseError as Error).message).toBe(
          "Local changes are still loading. Please try again.",
        );
        expect(fakePersistence.state.destroyed).toBe(0);
        expect(client.hasPendingSyncWork()).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        fakePersistence.state.resolvePendingSync?.();
        await vi.advanceTimersByTimeAsync(0);

        expect(client.getBundle().doc.getMap("scratch").get("local")).toBe(
          "recovered",
        );
        expect(client.getSnapshot().hasPendingChanges).toBe(true);

        await client.release();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(
          parseRequest(fetchMock.mock.calls[1]).documents[0].update,
        ).toBeDefined();
        expect(fakePersistence.state.destroyed).toBe(1);
        expect(client.hasPendingSyncWork()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });

  it("no rechaza la liberación si un reset reemplaza la recuperación pendiente", async () => {
    installFakeIndexedDb();
    fakePersistence.state.syncResolves = false;
    const initial = seedEntryDocument([paragraph("Hola")]);
    const restored = seedEntryDocument([paragraph("Restaurada")]);
    let resolveReset!: (response: Response) => void;
    const resetResponse = new Promise<Response>((resolve) => {
      resolveReset = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(() => resetResponse);
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: encodeYjsState(initial.doc),
      initialContent: [],
    });

    try {
      vi.useFakeTimers();
      try {
        const startPromise = client.start();
        await vi.advanceTimersByTimeAsync(3_000);
        await startPromise;

        fakePersistence.state.syncResolves = true;
        const retryPromise = client.retry();
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        let releaseSettled = false;
        const releasePromise = client.release().finally(() => {
          releaseSettled = true;
        });
        await vi.advanceTimersByTimeAsync(1_000);
        expect(releaseSettled).toBe(false);

        resolveReset(
          jsonResponse(
            syncResponseSchema.parse({
              documents: [
                {
                  documentId: "entry-1",
                  version: 2,
                  generation: 0,
                  update: [encodeBase64(encodeYjsState(restored.doc))],
                  reset: true,
                },
              ],
              entryName: "Entry",
            }),
          ),
        );
        await retryPromise;
        await vi.advanceTimersByTimeAsync(2_000);
        await releasePromise;

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fakePersistence.state.destroyed).toBeGreaterThanOrEqual(1);
        expect(client.hasPendingSyncWork()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });

  it("integra una caché recuperable que termina de leerse después del timeout", async () => {
    let releaseRecoverableOpen!: () => void;
    const recoverableOpen = new Promise<void>((resolve) => {
      releaseRecoverableOpen = resolve;
    });
    const fake = installFakeIndexedDb({
      onOpen: (name) =>
        name === "lorebook-entry:entry-1:g0:c1" ? recoverableOpen : undefined,
    });
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const previousResetDoc = createEntryYDocFromState(seeded.ydoc);
    previousResetDoc.getMap("scratch").set("edit", "late-recovered");
    const previousResetUpdate = encodeYjsState(previousResetDoc);
    previousResetDoc.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 2 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0:c1",
      new Map([["1", previousResetUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 2 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 2,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 2,
    });

    try {
      vi.useFakeTimers();
      try {
        const startPromise = client.start();
        await vi.advanceTimersByTimeAsync(3_000);
        await startPromise;

        expect(
          client.getBundle().doc.getMap("scratch").get("edit"),
        ).toBeUndefined();
        expect(client.getSnapshot().status).toBe("synced");

        releaseRecoverableOpen();
        await vi.advanceTimersByTimeAsync(0);

        expect(client.getBundle().doc.getMap("scratch").get("edit")).toBe(
          "late-recovered",
        );
        expect(client.getSnapshot().status).toBe("pending");
        expect(client.getSnapshot().hasPendingChanges).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });

  it("adopta el puntero durable que llega después del timeout y conserva las ediciones", async () => {
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let notifyWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      notifyWriteStarted = resolve;
    });
    let holdWrites = false;
    const fake = installFakeIndexedDb({
      onReadWriteTransaction: () => {
        if (!holdWrites) return undefined;
        holdWrites = false;
        notifyWriteStarted();
        return writeGate;
      },
    });
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const resetState = encodeYjsState(seeded.doc);
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 5,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(resetState)],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 3,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
      ]);

      vi.useFakeTimers();
      try {
        holdWrites = true;
        const retryPromise = client.retry();
        await writeStarted;

        const activeDoc = client.getBundle().doc;
        activeDoc.getMap("scratch").set("edit", "during-pointer");
        await vi.advanceTimersByTimeAsync(3_000);
        await retryPromise;

        expect(fakePersistence.state.names).toEqual([
          "lorebook-entry:entry-1:g0:c5",
        ]);
        expect(activeDoc.getMap("scratch").get("edit")).toBe(
          "during-pointer",
        );
        expect(client.getSnapshot().status).toBe("synced");
        expect(parseRequest(fetchMock.mock.calls[2]).documents[0].update)
          .toBeDefined();

        releaseWrite();
        await vi.advanceTimersByTimeAsync(0);

        expect(fakePersistence.state.names).toEqual([
          "lorebook-entry:entry-1:g0:c5",
          "lorebook-entry:entry-1:g0:c5",
        ]);
        expect(client.getBundle().doc.getMap("scratch").get("edit")).toBe(
          "during-pointer",
        );
      } finally {
        vi.useRealTimers();
      }
    } finally {
      releaseWrite();
      client.stop();
    }
  });

  it("recupera ediciones cuando el puntero durable llega después del timeout", async () => {
    let releaseMetadataRead!: () => void;
    const metadataReadGate = new Promise<void>((resolve) => {
      releaseMetadataRead = resolve;
    });
    let metadataOpenCount = 0;
    const fake = installFakeIndexedDb({
      onOpen: (name) => {
        if (name !== "lorebook-collab-persistence-meta") return undefined;
        metadataOpenCount += 1;
        return metadataOpenCount === 1 ? metadataReadGate : undefined;
      },
    });
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const serverState = encodeYjsState(seeded.doc);
    const cacheDoc = createEntryYDocFromState(serverState);
    cacheDoc.getMap("scratch").set("edit", "recovered-after-timeout");
    const recoveredUpdate = Y.encodeStateAsUpdate(
      cacheDoc,
      Y.encodeStateVector(seeded.doc),
    );
    cacheDoc.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 2 }]]),
    );
    fakePersistence.state.onSync = (persistence, name, doc) => {
      if (name !== "lorebook-entry:entry-1:g0:c2") return;
      Y.applyUpdate(doc as Y.Doc, recoveredUpdate, persistence);
    };
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 2,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: serverState,
      initialContent: [],
      initialVersion: 2,
    });

    try {
      vi.useFakeTimers();
      try {
        const startPromise = client.start();
        await vi.advanceTimersByTimeAsync(3_000);
        await startPromise;

        expect(
          client.getBundle().doc.getMap("scratch").get("edit"),
        ).toBeUndefined();
        expect(client.getSnapshot().status).toBe("synced");

        releaseMetadataRead();
        await vi.advanceTimersByTimeAsync(0);

        expect(fakePersistence.state.names).toContain(
          "lorebook-entry:entry-1:g0:c2",
        );
        expect(client.getBundle().doc.getMap("scratch").get("edit")).toBe(
          "recovered-after-timeout",
        );
        expect(client.getSnapshot().status).toBe("pending");
        expect(client.getSnapshot().hasPendingChanges).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });

  it("descarta la inicialización anterior si un reset cambia el documento", async () => {
    let releaseMetadataRead!: () => void;
    const metadataReadGate = new Promise<void>((resolve) => {
      releaseMetadataRead = resolve;
    });
    let releaseDatabases!: () => void;
    const databasesGate = new Promise<void>((resolve) => {
      releaseDatabases = resolve;
    });
    let metadataOpenCount = 0;
    const fake = installFakeIndexedDb({
      onOpen: (name) => {
        if (name !== "lorebook-collab-persistence-meta") return undefined;
        metadataOpenCount += 1;
        return metadataOpenCount === 1 ? metadataReadGate : undefined;
      },
    });
    const originalDatabases = fake.factory.databases;
    fake.factory.databases = () =>
      databasesGate.then(() => originalDatabases());
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const resetDoc = createEntryYDocFromState(seeded.ydoc);
    resetDoc.getMap("scratch").set("server", "from-reset");
    const resetState = encodeYjsState(resetDoc);
    resetDoc.destroy();
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 1,
              update: [encodeBase64(resetState)],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 4,
    });

    try {
      vi.useFakeTimers();
      try {
        const startPromise = client.start();
        await vi.advanceTimersByTimeAsync(3_000);
        await startPromise;

        expect(client.getSnapshot().generation).toBe(1);
        expect(fakePersistence.state.names).toEqual([
          "lorebook-entry:entry-1:g1:c5",
        ]);

        releaseMetadataRead();
        releaseDatabases();
        await vi.advanceTimersByTimeAsync(0);

        expect(fakePersistence.state.names).toEqual([
          "lorebook-entry:entry-1:g1:c5",
        ]);
        expect(client.getSnapshot().generation).toBe(1);
        expect(client.getSnapshot().status).toBe("synced");
        expect(
          client.getBundle().doc.getMap("scratch").get("server"),
        ).toBe("from-reset");
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });

  it("no marca cambios falsos si la recuperación tardía coincide con un borrado remoto", async () => {
    fakePersistence.state.syncResolves = false;
    const base = seedEntryDocument([paragraph("Hola")]);
    base.doc.getMap("scratch").set("note", "valor");
    const clientState = encodeYjsState(base.doc);
    base.doc.getMap("scratch").delete("note");
    const serverDoc = createEntryYDocFromState(clientState);
    serverDoc.getMap("scratch").delete("note");
    const serverState = encodeYjsState(serverDoc);
    serverDoc.destroy();
    base.doc.destroy();
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [encodeBase64(serverState)],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: clientState,
      initialContent: [],
    });

    try {
      vi.useFakeTimers();
      try {
        const startPromise = client.start();
        await vi.advanceTimersByTimeAsync(3_000);
        await startPromise;

        expect(client.getSnapshot().status).toBe("synced");
        expect(client.getSnapshot().hasPendingChanges).toBe(false);

        fakePersistence.state.resolvePendingSync?.();
        await vi.advanceTimersByTimeAsync(0);

        expect(client.getSnapshot().status).toBe("synced");
        expect(client.getSnapshot().hasPendingChanges).toBe(false);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      client.stop();
    }
  });

  it("conserva el nombre de recuperación si la persistencia del reset no abre a tiempo", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 1,
                update: [encodeBase64(encodeYjsState(seeded.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      fakePersistence.state.syncResolves = false;

      vi.useFakeTimers();
      try {
        const retryPromise = client.retry();
        await vi.advanceTimersByTimeAsync(3_000);
        await retryPromise;

        expect(client.getSnapshot().generation).toBe(1);
        client
          .getBundle()
          .doc.getMap("scratch")
          .set("large", "a".repeat(MAX_SYNC_UPDATE_BYTES + 100));

        await expect(client.release()).rejects.toThrow(
          "This entry is too large to sync",
        );
      } finally {
        vi.useRealTimers();
      }

      await waitForDispose();
      const recoveryStore = fake.databases.get("lorebook-entry:entry-1:g1:c2");
      expect(recoveryStore).toBeDefined();
      expect(
        Array.from(recoveryStore?.values() ?? []).some(
          (value) => value instanceof Uint8Array,
        ),
      ).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      client.stop();
    }
  });

  it("abre una caché nueva cuando el reset cambia la generación", async () => {
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 2,
              generation: 1,
              update: [encodeBase64(encodeYjsState(seeded.doc))],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: null,
      initialContent: [paragraph("Hola")],
    });

    try {
      await client.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0",
        "lorebook-entry:entry-1:g1:c2",
      ]);
      expect(clearDocument).not.toHaveBeenCalled();
      expect(
        JSON.parse(
          localStorage.getItem("lorebook-collab-persistence:entry-1") ?? "null",
        ),
      ).toEqual({ generation: 1, version: 2 });
    } finally {
      client.stop();
    }
  });

  it("no borra la base compartida en un reset de la misma generación", async () => {
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [encodeBase64(encodeYjsState(seeded.doc))],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: null,
      initialContent: [paragraph("Hola")],
    });

    try {
      await client.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0",
        "lorebook-entry:entry-1:g0:c1",
      ]);
      expect(clearDocument).not.toHaveBeenCalled();
      expect(
        JSON.parse(
          localStorage.getItem("lorebook-collab-persistence:entry-1") ?? "null",
        ),
      ).toEqual({ generation: 0, version: 1 });
    } finally {
      client.stop();
    }
  });

  it("reutiliza la caché del reset al recargar", async () => {
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [encodeBase64(encodeYjsState(seeded.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 5,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const firstClient = createClient({
      initialYdoc: null,
      initialContent: [paragraph("Hola")],
    });

    try {
      await firstClient.start();
    } finally {
      firstClient.stop();
    }
    await waitForDispose();

    const reloadedClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await reloadedClient.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0",
        "lorebook-entry:entry-1:g0:c1",
        "lorebook-entry:entry-1:g0:c1",
      ]);
      expect(clearDocument).not.toHaveBeenCalled();
    } finally {
      reloadedClient.stop();
    }
  });

  it("mantiene la misma caché al recargar aunque cambie la versión del servidor", async () => {
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const firstClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await firstClient.start();
      expect(firstClient.getSnapshot().version).toBe(5);
    } finally {
      firstClient.stop();
    }
    await waitForDispose();

    const reloadedClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await reloadedClient.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0",
        "lorebook-entry:entry-1:g0",
      ]);
      expect(clearDocument).not.toHaveBeenCalled();
    } finally {
      reloadedClient.stop();
    }
  });

  it("no usa el puntero de reset mientras la entrada aún no tiene documento del servidor", async () => {
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 1 }),
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [encodeBase64(encodeYjsState(seeded.doc))],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: null,
      initialContent: [paragraph("Hola")],
    });

    try {
      await client.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0",
        "lorebook-entry:entry-1:g0:c1",
      ]);
    } finally {
      client.stop();
    }
  });

  it("ignora un puntero de caché corrupto y sigue sincronizando", async () => {
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      "{not-json",
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();

      expect(client.getSnapshot().status).toBe("synced");
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0",
      ]);
    } finally {
      client.stop();
    }
  });

  it("no retrocede el puntero de caché con una respuesta de reset obsoleta", async () => {
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [encodeBase64(encodeYjsState(seeded.doc))],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
        "lorebook-entry:entry-1:g0:c5",
      ]);
      expect(
        JSON.parse(
          localStorage.getItem("lorebook-collab-persistence:entry-1") ?? "null",
        ),
      ).toEqual({ generation: 0, version: 5 });
    } finally {
      client.stop();
    }
  });

  it("reutiliza el puntero durable de IndexedDB aunque localStorage esté bloqueado", async () => {
    const fake = installFakeIndexedDb();
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [encodeBase64(encodeYjsState(seeded.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 5,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const firstClient = createClient({
      initialYdoc: null,
      initialContent: [paragraph("Hola")],
    });

    try {
      await firstClient.start();
      expect(
        fake.databases
          .get("lorebook-collab-persistence-meta")
          ?.get("entry-1"),
      ).toEqual({ generation: 0, version: 1 });
    } finally {
      firstClient.stop();
    }
    await waitForDispose();

    const reloadedClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await reloadedClient.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0",
        "lorebook-entry:entry-1:g0:c1",
        "lorebook-entry:entry-1:g0:c1",
      ]);
      expect(clearDocument).not.toHaveBeenCalled();
    } finally {
      reloadedClient.stop();
    }
  });

  it("elige el puntero más reciente entre localStorage e IndexedDB", async () => {
    const fake = installFakeIndexedDb();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 1 }),
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
      ]);
    } finally {
      client.stop();
    }
  });

  it("no retrocede el registro durable con una respuesta de reset obsoleta", async () => {
    const fake = installFakeIndexedDb();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [encodeBase64(encodeYjsState(seeded.doc))],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
        "lorebook-entry:entry-1:g0:c5",
      ]);
      expect(
        fake.databases
          .get("lorebook-collab-persistence-meta")
          ?.get("entry-1"),
      ).toEqual({ generation: 0, version: 5 });
      expect(client.getSnapshot().version).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("conserva la caché del puntero tras un reset obsoleto al editar y recargar antes de sincronizar", async () => {
    const fake = installFakeIndexedDb();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [encodeBase64(encodeYjsState(seeded.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 5,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const firstClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await firstClient.start();
      firstClient.getBundle().doc.getMap("scratch").set("edit", "local");
      expect(firstClient.getSnapshot().hasPendingChanges).toBe(true);
    } finally {
      firstClient.stop();
    }
    await waitForDispose();

    const reloadedClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await reloadedClient.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
        "lorebook-entry:entry-1:g0:c5",
        "lorebook-entry:entry-1:g0:c5",
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      reloadedClient.stop();
    }
  });

  it("migra las ediciones de la caché histórica con la misma línea del documento", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const legacyDoc = createEntryYDocFromState(seeded.ydoc);
    legacyDoc.getMap("scratch").set("edit", "local");
    const legacyUpdate = encodeYjsState(legacyDoc);
    legacyDoc.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0",
      new Map([["1", legacyUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();

      expect(
        client.getBundle().doc.getMap("scratch").get("edit"),
      ).toBe("local");
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
      ]);
      const request = parseRequest(fetchMock.mock.calls[0]);
      expect(request.documents[0].update).toBeDefined();
    } finally {
      client.stop();
    }
  });

  it("conserva la primera edición de un documento vacío al migrar la caché", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([]);
    const legacyDoc = createEntryYDocFromState(seeded.ydoc);
    legacyDoc
      .getXmlFragment("document")
      .insert(0, [new Y.XmlElement("blockgroup")]);
    const legacyUpdate = encodeYjsState(legacyDoc);
    legacyDoc.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 1 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0",
      new Map([["1", legacyUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 1 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();

      const recoveredFragment =
        client.getBundle().doc.getXmlFragment("document");
      expect(recoveredFragment.length).toBe(1);
      expect(recoveredFragment.toString()).toContain("blockgroup");
      const request = parseRequest(fetchMock.mock.calls[0]);
      expect(request.documents[0].update).toBeDefined();
    } finally {
      client.stop();
    }
  });

  it("no fusiona una semilla vieja de otra línea al abrir la caché de reset", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const staleSeed = seedEntryDocument([paragraph("Vieja")]);
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0",
      new Map([["1", encodeYjsState(staleSeed.doc)]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();

      const plainText = deriveEntryDocumentState(
        client.getBundle().doc,
      ).plainText;
      expect(plainText).toBe("Hola");
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
      ]);
    } finally {
      client.stop();
    }
  });

  it("migra solo la línea compatible cuando la caché histórica mezcla dos semillas", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const staleSeed = seedEntryDocument([paragraph("Vieja")]);
    const legacyDoc = createEntryYDocFromState(seeded.ydoc);
    Y.applyUpdate(legacyDoc, staleSeed.ydoc);
    legacyDoc.getMap("scratch").set("edit", "local");
    const legacyUpdate = encodeYjsState(legacyDoc);
    legacyDoc.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0",
      new Map([["1", legacyUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();

      const documentState = deriveEntryDocumentState(
        client.getBundle().doc,
      );
      expect(documentState.plainText).toBe("Hola");
      expect(documentState.blocks).toHaveLength(1);
      expect(
        client.getBundle().doc.getMap("scratch").get("edit"),
      ).toBe("local");
    } finally {
      client.stop();
    }
  });

  it("recupera las ediciones pendientes de una caché de reset anterior", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const previousResetDoc = createEntryYDocFromState(seeded.ydoc);
    previousResetDoc.getMap("scratch").set("edit", "from-previous-reset");
    const previousResetUpdate = encodeYjsState(previousResetDoc);
    previousResetDoc.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 2 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0:c1",
      new Map([["1", previousResetUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 2 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 2,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 2,
    });

    try {
      await client.start();

      expect(
        client.getBundle().doc.getMap("scratch").get("edit"),
      ).toBe("from-previous-reset");
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c2",
      ]);
      const request = parseRequest(fetchMock.mock.calls[0]);
      expect(request.documents[0].update).toBeDefined();
    } finally {
      client.stop();
    }
  });

  it("excluye una semilla vieja aunque comparta clientID con una edición compatible", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const staleSeed = seedEntryDocument([paragraph("Vieja")]);
    const legacyDoc = staleSeed.doc;
    const sharedClientId = legacyDoc.clientID;
    Y.applyUpdate(legacyDoc, seeded.ydoc);
    const clockBeforeEdit =
      Y.decodeStateVector(Y.encodeStateVector(legacyDoc)).get(
        sharedClientId,
      ) ?? 0;
    expect(clockBeforeEdit).toBeGreaterThan(0);
    const fragment = legacyDoc.getXmlFragment("document");
    const canonicalGroup = Array.from(
      { length: fragment.length },
      (_, index) => fragment.get(index),
    ).find((child) => child.toString().includes("Hola"));
    expect(canonicalGroup).toBeDefined();
    canonicalGroup!.setAttribute("data-local-edit", "yes");
    const clockAfterEdit =
      Y.decodeStateVector(Y.encodeStateVector(legacyDoc)).get(
        sharedClientId,
      ) ?? 0;
    expect(clockAfterEdit).toBeGreaterThan(clockBeforeEdit);
    const legacyUpdate = encodeYjsState(legacyDoc);
    legacyDoc.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0",
      new Map([["1", legacyUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();

      const documentState = deriveEntryDocumentState(
        client.getBundle().doc,
      );
      expect(documentState.plainText).toBe("Hola");
      expect(documentState.blocks).toHaveLength(1);
      const recoveredFragment = client.getBundle().doc.getXmlFragment(
        "document",
      );
      expect(recoveredFragment.length).toBe(1);
      expect(
        recoveredFragment.get(0).getAttribute("data-local-edit"),
      ).toBe("yes");
    } finally {
      client.stop();
    }
  });

  it("conserva ediciones con referencias mutuas entre clientes de la misma línea", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const docA = createEntryYDocFromState(seeded.ydoc);
    const docB = createEntryYDocFromState(seeded.ydoc);
    const fragmentA = docA.getXmlFragment("document");
    fragmentA.insert(fragmentA.length, [new Y.XmlElement("noteA")]);
    Y.applyUpdate(docB, encodeYjsState(docA));
    const fragmentB = docB.getXmlFragment("document");
    fragmentB.insert(fragmentB.length, [new Y.XmlElement("noteB")]);
    Y.applyUpdate(docA, encodeYjsState(docB));
    const fragmentA2 = docA.getXmlFragment("document");
    fragmentA2.insert(fragmentA2.length, [new Y.XmlElement("noteA2")]);
    const legacyUpdate = encodeYjsState(docA);
    docA.destroy();
    docB.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0",
      new Map([["1", legacyUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();

      const recoveredFragment = client.getBundle().doc.getXmlFragment(
        "document",
      );
      expect(recoveredFragment.toString()).toContain("notea2");
      expect(recoveredFragment.length).toBe(4);
      const request = parseRequest(fetchMock.mock.calls[0]);
      expect(request.documents[0].update).toBeDefined();
    } finally {
      client.stop();
    }
  });

  it("no reintroduce una semilla vieja cuando una edición une ambas raíces", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const staleSeed = seedEntryDocument([paragraph("Vieja")]);
    const legacyDoc = createEntryYDocFromState(staleSeed.ydoc);
    Y.applyUpdate(legacyDoc, seeded.ydoc);
    const fragment = legacyDoc.getXmlFragment("document");
    expect(fragment.length).toBe(2);
    fragment.insert(1, [new Y.XmlElement("note")]);
    const legacyUpdate = encodeYjsState(legacyDoc);
    legacyDoc.destroy();
    const decoded = Y.decodeUpdate(legacyUpdate);
    expect(
      decoded.structs.some(
        (struct) =>
          struct instanceof Y.Item &&
          struct.origin !== null &&
          struct.rightOrigin !== null &&
          struct.origin.client !== struct.rightOrigin.client,
      ),
    ).toBe(true);
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0",
      new Map([["1", legacyUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();

      const documentState = deriveEntryDocumentState(
        client.getBundle().doc,
      );
      expect(documentState.plainText).toBe("Hola");
      expect(documentState.blocks).toHaveLength(1);
      expect(client.getBundle().doc.getXmlFragment("document").length).toBe(1);
    } finally {
      client.stop();
    }
  });

  it("reconcilia los punteros al arrancar aunque no haya un reset", async () => {
    const fake = installFakeIndexedDb();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 1 }]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const firstClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await firstClient.start();
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
      ]);
      expect(
        fake.databases
          .get("lorebook-collab-persistence-meta")
          ?.get("entry-1"),
      ).toEqual({ generation: 0, version: 5 });
    } finally {
      firstClient.stop();
    }
    await waitForDispose();

    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    const reloadedClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await reloadedClient.start();
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
        "lorebook-entry:entry-1:g0:c5",
      ]);
    } finally {
      reloadedClient.stop();
    }
  });

  it("sigue arrancando si falla el filtrado de una caché histórica", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const legacyDoc = createEntryYDocFromState(seeded.ydoc);
    legacyDoc.getMap("scratch").set("edit", "local");
    const legacyUpdate = encodeYjsState(legacyDoc);
    legacyDoc.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 5 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0",
      new Map([["1", legacyUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 5,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    yjsMockState.failNextDecodeUpdate = true;

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await client.start();
      expect(client.getSnapshot().status).toBe("synced");
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
      ]);
    } finally {
      yjsMockState.failNextDecodeUpdate = false;
      client.stop();
    }
  });

  it("mantiene la caché durable y recupera ediciones tras cambiar de generación y abortar el puntero", async () => {
    const fake = installFakeIndexedDb({ abortOnWrite: () => true });
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 1 }]]),
    );
    fake.databases.set("lorebook-entry:entry-1:g1:c2", new Map());
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 1,
                update: [encodeBase64(encodeYjsState(seeded.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementation(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 1,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 1,
    });
    let editedUpdate: Uint8Array;

    try {
      await client.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c1",
        "lorebook-entry:entry-1:g1:c2",
      ]);
      expect(
        fake.databases
          .get("lorebook-collab-persistence-meta")
          ?.get("entry-1"),
      ).toEqual({ generation: 0, version: 1 });
      client.getBundle().doc.getMap("scratch").set("edit", "after-reset");
      editedUpdate = encodeYjsState(client.getBundle().doc);
    } finally {
      client.stop();
    }
    await waitForDispose();

    fakePersistence.state.onSync = (persistence, name, doc) => {
      if (name !== "lorebook-entry:entry-1:g1:c2") return;
      Y.applyUpdate(doc as Y.Doc, editedUpdate, persistence);
    };
    const reloadedClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 2,
      initialGeneration: 1,
    });

    try {
      await reloadedClient.start();

      expect(
        reloadedClient.getBundle().doc.getMap("scratch").get("edit"),
      ).toBe("after-reset");
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c1",
        "lorebook-entry:entry-1:g1:c2",
        "lorebook-entry:entry-1:g1:c2",
      ]);
      const request = parseRequest(fetchMock.mock.calls[1]);
      expect(request.documents[0].generation).toBe(1);
      expect(request.documents[0].update).toBeDefined();
    } finally {
      reloadedClient.stop();
    }
  });

  it("recupera ediciones de una caché huérfana posterior al puntero", async () => {
    const fake = installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const orphanDoc = createEntryYDocFromState(seeded.ydoc);
    orphanDoc.getMap("scratch").set("edit", "from-orphan");
    const orphanUpdate = encodeYjsState(orphanDoc);
    orphanDoc.destroy();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 1 }]]),
    );
    fake.databases.set(
      "lorebook-entry:entry-1:g0:c2",
      new Map([["1", orphanUpdate]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 1 }),
    );
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();

      expect(
        client.getBundle().doc.getMap("scratch").get("edit"),
      ).toBe("from-orphan");
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c1",
      ]);
      const request = parseRequest(fetchMock.mock.calls[0]);
      expect(request.documents[0].update).toBeDefined();
    } finally {
      client.stop();
    }
  });

  it("elige la caché de reset más reciente si falta el puntero", async () => {
    const fake = installFakeIndexedDb();
    fake.databases.set("lorebook-entry:entry-1:g0:c1", new Map());
    fake.databases.set("lorebook-entry:entry-1:g0:c2", new Map());
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 2,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 2,
    });

    try {
      await client.start();

      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c2",
      ]);
    } finally {
      client.stop();
    }
  });

  it("marca como pendientes las ediciones recuperadas de una caché reutilizada", async () => {
    const fake = installFakeIndexedDb();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 1 }]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 1 }),
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const cachedDoc = createEntryYDocFromState(seeded.ydoc);
    cachedDoc.getMap("scratch").set("edit", "from-reused-cache");
    const cachedUpdate = encodeYjsState(cachedDoc);
    cachedDoc.destroy();
    fakePersistence.state.onSync = (persistence, name, doc) => {
      if (name !== "lorebook-entry:entry-1:g0:c2") return;
      Y.applyUpdate(doc as Y.Doc, cachedUpdate, persistence);
    };
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(encodeYjsState(seeded.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();

      expect(
        client.getBundle().doc.getMap("scratch").get("edit"),
      ).toBe("from-reused-cache");
      expect(client.getSnapshot().status).toBe("pending");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await client.flush();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
    } finally {
      client.stop();
    }
  });

  it("no marca pendientes los borrados ya confirmados por el servidor", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    seeded.doc.getMap("scratch").set("edit", "confirmed");
    seeded.doc.getMap("scratch").delete("edit");
    const serverState = encodeYjsState(seeded.doc);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: serverState,
      initialContent: [],
      initialVersion: 1,
    });
    const statuses: string[] = [];
    const unsubscribe = client.subscribe((snapshot) => {
      statuses.push(snapshot.status);
    });

    try {
      await client.start();

      expect(statuses).not.toContain("pending");
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
    } finally {
      unsubscribe();
      client.stop();
    }
  });

  it("marca pendientes las ediciones recuperadas que solo contienen un borrado", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    seeded.doc.getMap("scratch").set("edit", "confirmed");
    const serverState = encodeYjsState(seeded.doc);
    const cacheDoc = createEntryYDocFromState(serverState);
    cacheDoc.getMap("scratch").delete("edit");
    const deletionUpdate = Y.encodeStateAsUpdate(
      cacheDoc,
      Y.encodeStateVector(seeded.doc),
    );
    cacheDoc.destroy();
    const decodedDeletion = Y.decodeUpdate(deletionUpdate);
    expect(decodedDeletion.structs).toHaveLength(0);
    expect(decodedDeletion.ds.clients.size).toBeGreaterThan(0);
    fakePersistence.state.onSync = (persistence, _name, doc) => {
      Y.applyUpdate(doc as Y.Doc, deletionUpdate, persistence);
    };
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: serverState,
      initialContent: [],
      initialVersion: 1,
    });
    const statuses: string[] = [];
    const unsubscribe = client.subscribe((snapshot) => {
      statuses.push(snapshot.status);
    });

    try {
      await client.start();

      expect(statuses).toContain("pending");
      expect(client.getBundle().doc.getMap("scratch").has("edit")).toBe(
        false,
      );
      const request = parseRequest(fetchMock.mock.calls[0]);
      expect(request.documents[0].update).toBeDefined();
    } finally {
      unsubscribe();
      client.stop();
    }
  });

  it("conserva pendientes las ediciones recuperadas si falla el primer envío y las reenvía al hacer flush", async () => {
    installFakeIndexedDb();
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const serverState = encodeYjsState(seeded.doc);
    const cachedDoc = createEntryYDocFromState(serverState);
    cachedDoc.getMap("scratch").set("edit", "offline");
    const recoveredUpdate = Y.encodeStateAsUpdate(
      cachedDoc,
      Y.encodeStateVector(seeded.doc),
    );
    cachedDoc.destroy();
    fakePersistence.state.onSync = (persistence, name, doc) => {
      if (name !== "lorebook-entry:entry-1:g0") return;
      Y.applyUpdate(doc as Y.Doc, recoveredUpdate, persistence);
    };
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: serverState,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();

      expect(client.getBundle().doc.getMap("scratch").get("edit")).toBe(
        "offline",
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(client.getSnapshot().status).toBe("offline");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);

      await client.flush();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
      const retryRequest = parseRequest(fetchMock.mock.calls[1]);
      expect(retryRequest.documents[0].update).toBeDefined();
    } finally {
      client.stop();
    }
  });

  it("conserva las ediciones hechas mientras se guarda el puntero del reemplazo", async () => {
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let notifyWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      notifyWriteStarted = resolve;
    });
    let holdWrites = false;
    installFakeIndexedDb({
      onReadWriteTransaction: () => {
        if (!holdWrites) return undefined;
        holdWrites = false;
        notifyWriteStarted();
        return writeGate;
      },
    });
    const initial = seedEntryDocument([paragraph("Original")]);
    const restored = seedEntryDocument([paragraph("Restaurada")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(encodeYjsState(restored.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 3,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      const previousDoc = client.getBundle().doc;
      holdWrites = true;
      const retryPromise = client.retry();
      await writeStarted;

      const activeDoc = client.getBundle().doc;
      expect(activeDoc).not.toBe(previousDoc);
      activeDoc.getMap("scratch").set("edit", "during-pointer");
      releaseWrite();
      await retryPromise;

      expect(client.getBundle().doc).toBe(activeDoc);
      expect(
        client.getBundle().doc.getMap("scratch").get("edit"),
      ).toBe("during-pointer");
      expect(client.getSnapshot().status).toBe("pending");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);

      await client.flush();

      const request = parseRequest(fetchMock.mock.calls[2]);
      expect(request.documents[0].update).toBeDefined();
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
    } finally {
      releaseWrite();
      client.stop();
    }
  });

  it("guarda en caché las ediciones del reemplazo si el cliente se libera durante la espera del puntero", async () => {
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let notifyWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      notifyWriteStarted = resolve;
    });
    let holdWrites = false;
    const fake = installFakeIndexedDb({
      onReadWriteTransaction: () => {
        if (!holdWrites) return undefined;
        holdWrites = false;
        notifyWriteStarted();
        return writeGate;
      },
    });
    const initial = seedEntryDocument([paragraph("Original")]);
    const restored = seedEntryDocument([paragraph("Restaurada")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 2,
              generation: 0,
              update: [encodeBase64(encodeYjsState(restored.doc))],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      holdWrites = true;
      const retryPromise = client.retry();
      await writeStarted;
      appendParagraphText(client.getBundle().doc, " editada");
      client.stop();
      await waitForDispose();
      releaseWrite();
      await retryPromise;

      const storedValues = Array.from(
        fake.databases.get("lorebook-entry:entry-1:g0:c2")?.values() ?? [],
      );
      const snapshot = storedValues.find(
        (value): value is Uint8Array => value instanceof Uint8Array,
      );
      expect(snapshot).toBeDefined();
      const recoveredDoc = createEntryYDocFromState(snapshot!);
      try {
        expect(deriveEntryDocumentState(recoveredDoc).plainText).toBe(
          "Restaurada editada",
        );
      } finally {
        recoveredDoc.destroy();
      }
    } finally {
      releaseWrite();
      client.stop();
    }
  });

  it("conserva las ediciones hechas mientras se destruye la persistencia anterior", async () => {
    let releaseDestroy!: () => void;
    const destroyGate = new Promise<void>((resolve) => {
      releaseDestroy = resolve;
    });
    let notifyDestroyStarted!: () => void;
    const destroyStarted = new Promise<void>((resolve) => {
      notifyDestroyStarted = resolve;
    });
    const initial = seedEntryDocument([paragraph("Original")]);
    const restored = seedEntryDocument([paragraph("Restaurada")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(encodeYjsState(restored.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 3,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      const previousDoc = client.getBundle().doc;
      fakePersistence.state.onDestroy = () => {
        notifyDestroyStarted();
        return destroyGate;
      };
      const retryPromise = client.retry();
      await destroyStarted;

      const activeDoc = client.getBundle().doc;
      expect(activeDoc).not.toBe(previousDoc);
      appendParagraphText(activeDoc, " editada");
      releaseDestroy();
      await retryPromise;

      expect(client.getBundle().doc).toBe(activeDoc);
      expect(
        deriveEntryDocumentState(client.getBundle().doc).plainText,
      ).toBe("Restaurada editada");
      expect(client.getBundle().doc.store.pendingStructs).toBeNull();
      expect(client.getSnapshot().status).toBe("pending");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);

      await client.flush();

      const request = parseRequest(fetchMock.mock.calls[2]);
      expect(request.documents[0].update).toBeDefined();
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
    } finally {
      releaseDestroy();
      fakePersistence.state.onDestroy = null;
      client.stop();
    }
  });

  it("conserva y sincroniza una edición hecha mientras se recibe un reset", async () => {
    const fake = installFakeIndexedDb();
    const initial = seedEntryDocument([paragraph("Original")]);
    let resolveReset!: (response: Response) => void;
    const resetResponse = new Promise<Response>((resolve) => {
      resolveReset = resolve;
    });
    const okResponse = (version: number) =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      );
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => okResponse(1))
      .mockImplementationOnce(() => resetResponse)
      .mockImplementationOnce(async () => okResponse(3));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      const retryPromise = client.retry();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      appendParagraphText(client.getBundle().doc, " editada");

      resolveReset(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(encodeYjsState(initial.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
      await retryPromise;

      expect(
        deriveEntryDocumentState(client.getBundle().doc).plainText,
      ).toBe("Original editada");
      expect(client.getSnapshot().status).toBe("pending");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);
      const recoverySnapshot = Array.from(
        fake.databases.get("lorebook-entry:entry-1:g0:recovery")?.values() ??
          [],
      ).find((value): value is Uint8Array => value instanceof Uint8Array);
      expect(recoverySnapshot).toBeDefined();
      const recoveredDoc = createEntryYDocFromState(recoverySnapshot!);
      try {
        expect(deriveEntryDocumentState(recoveredDoc).plainText).toBe(
          "Original editada",
        );
      } finally {
        recoveredDoc.destroy();
      }

      await client.flush();
      const request = parseRequest(fetchMock.mock.calls[2]);
      expect(request.documents[0].update).toBeDefined();
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
    } finally {
      client.stop();
    }
  });

  it("solo recupera las ediciones hechas durante la petición y no las previas al reset", async () => {
    const fake = installFakeIndexedDb();
    const initial = seedEntryDocument([paragraph("Original")]);
    let resolveReset!: (response: Response) => void;
    const resetResponse = new Promise<Response>((resolve) => {
      resolveReset = resolve;
    });
    const okResponse = (version: number) =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      );
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => okResponse(1))
      .mockImplementationOnce(() => resetResponse)
      .mockImplementationOnce(async () => okResponse(3));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      const initialScratch = client.getBundle().doc.getMap("scratch");
      initialScratch.set("beforeSend", "descartar");
      const retryPromise = client.retry();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      initialScratch.set("afterSend", "conservar");

      resolveReset(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(encodeYjsState(initial.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
      await retryPromise;

      const currentScratch = client.getBundle().doc.getMap("scratch");
      expect(currentScratch.get("beforeSend")).toBeUndefined();
      expect(currentScratch.get("afterSend")).toBe("conservar");
      expect(client.getSnapshot().status).toBe("pending");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);

      const recoverySnapshot = Array.from(
        fake.databases.get("lorebook-entry:entry-1:g0:recovery")?.values() ??
          [],
      ).find((value): value is Uint8Array => value instanceof Uint8Array);
      expect(recoverySnapshot).toBeDefined();
      const recoveredDoc = createEntryYDocFromState(recoverySnapshot!);
      try {
        const recoveredScratch = recoveredDoc.getMap("scratch");
        expect(recoveredScratch.get("beforeSend")).toBeUndefined();
        expect(recoveredScratch.get("afterSend")).toBe("conservar");
      } finally {
        recoveredDoc.destroy();
      }

      await client.flush();
      expect(client.getSnapshot().status).toBe("synced");
    } finally {
      client.stop();
    }
  });

  it("espera la copia de recuperación y drena la edición tardía al liberar", async () => {
    const recoveryName = "lorebook-entry:entry-1:g0:recovery";
    let releaseRecoveryWrite!: () => void;
    const recoveryWriteGate = new Promise<void>((resolve) => {
      releaseRecoveryWrite = resolve;
    });
    let notifyRecoveryWriteStarted!: () => void;
    const recoveryWriteStarted = new Promise<void>((resolve) => {
      notifyRecoveryWriteStarted = resolve;
    });
    let holdRecoveryWrite = false;
    const fake = installFakeIndexedDb({
      onReadWriteTransaction: (databaseName) => {
        if (!holdRecoveryWrite || databaseName !== recoveryName) {
          return undefined;
        }
        holdRecoveryWrite = false;
        notifyRecoveryWriteStarted();
        return recoveryWriteGate;
      },
    });
    const initial = seedEntryDocument([paragraph("Original")]);
    let resolveReset!: (response: Response) => void;
    const resetResponse = new Promise<Response>((resolve) => {
      resolveReset = resolve;
    });
    const okResponse = (version: number) =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      );
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => okResponse(1))
      .mockImplementationOnce(() => resetResponse)
      .mockImplementationOnce(async () => okResponse(3));
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      const retryPromise = client.retry();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      appendParagraphText(client.getBundle().doc, " editada");
      holdRecoveryWrite = true;
      let releaseSettled = false;
      const releasePromise = client.release().finally(() => {
        releaseSettled = true;
      });

      resolveReset(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(encodeYjsState(initial.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
      await recoveryWriteStarted;

      expect(releaseSettled).toBe(false);
      expect(client.getSnapshot().hasPendingChanges).toBe(true);
      expect(client.hasPendingSyncWork()).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      releaseRecoveryWrite();
      await retryPromise;
      await releasePromise;

      expect(fetchMock).toHaveBeenCalledTimes(3);
      const request = parseRequest(fetchMock.mock.calls[2]);
      expect(request.documents[0].update).toBeDefined();
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.hasPendingSyncWork()).toBe(false);
      expect(fakePersistence.state.destroyed).toBe(2);
      expect(fake.databases.get(recoveryName)).toBeDefined();
    } finally {
      releaseRecoveryWrite();
      client.stop();
    }
  });

  it("mantiene pendiente la edición tardía no reintegrada si aborta la copia de recuperación", async () => {
    const recoveryName = "lorebook-entry:entry-1:g0:recovery";
    let abortRecoveryWrites = true;
    const fake = installFakeIndexedDb({
      abortOnWrite: (databaseName) =>
        abortRecoveryWrites && databaseName === recoveryName,
    });
    const emptyState = encodeYjsState(new Y.Doc());
    let resolveReset!: (response: Response) => void;
    const resetResponse = new Promise<Response>((resolve) => {
      resolveReset = resolve;
    });
    const okResponse = (version: number) =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      );
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => okResponse(1))
      .mockImplementationOnce(() => resetResponse);
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: emptyState,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      const retryPromise = client.retry();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      client
        .getBundle()
        .doc.getXmlFragment("document")
        .insert(0, [new Y.XmlElement("paragraph")]);
      const releasePromise = client.release();

      resolveReset(
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(emptyState)],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
      const releaseExpectation = expect(releasePromise).rejects.toThrow(
        "Could not save local changes",
      );
      const retryExpectation = expect(retryPromise).rejects.toThrow(
        "Could not save local changes",
      );
      await releaseExpectation;
      await retryExpectation;

      expect(client.getSnapshot().hasPendingChanges).toBe(true);
      expect(client.hasPendingSyncWork()).toBe(true);
      expect(client.getBundle().doc.getXmlFragment("document").length).toBe(0);
      expect(
        Array.from(
          fake.databases.get(recoveryName)?.values() ?? [],
        ).some((value) => value instanceof Uint8Array),
      ).toBe(false);

      abortRecoveryWrites = false;
      await client.release();

      expect(client.hasPendingSyncWork()).toBe(false);
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      const recoverySnapshot = Array.from(
        fake.databases.get(recoveryName)?.values() ?? [],
      ).find((value): value is Uint8Array => value instanceof Uint8Array);
      expect(recoverySnapshot).toBeDefined();
      const recoveredDoc = createEntryYDocFromState(recoverySnapshot!);
      try {
        expect(recoveredDoc.getXmlFragment("document").length).toBe(1);
        expect(recoveredDoc.getXmlFragment("document").toString()).toBe(
          "<paragraph></paragraph>",
        );
      } finally {
        recoveredDoc.destroy();
      }
    } finally {
      abortRecoveryWrites = false;
      client.stop();
    }
  });

  it("recupera al recargar una edición tardía desde la caché de recuperación", async () => {
    const fake = installFakeIndexedDb();
    const initial = seedEntryDocument([paragraph("Original")]);
    const editedDoc = createEntryYDocFromState(initial.ydoc);
    appendParagraphText(editedDoc, " editada");
    const recoveryUpdate = encodeYjsState(editedDoc);
    editedDoc.destroy();
    fake.databases.set(
      "lorebook-entry:entry-1:g0:recovery",
      new Map([["1", recoveryUpdate]]),
    );
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 2 }]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 2 }),
    );
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      initialVersion: 2,
    });

    try {
      await client.start();

      expect(
        deriveEntryDocumentState(client.getBundle().doc).plainText,
      ).toBe("Original editada");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);

      await client.flush();

      const request = parseRequest(fetchMock.mock.calls[1]);
      expect(request.documents[0].update).toBeDefined();
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
    } finally {
      client.stop();
    }
  });

  it("no bloquea el reset si la persistencia anterior nunca termina de destruirse", async () => {
    installFakeIndexedDb();
    const initial = seedEntryDocument([paragraph("Original")]);
    const restored = seedEntryDocument([paragraph("Restaurada")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(encodeYjsState(restored.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 3,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      fakePersistence.state.onDestroy = () => new Promise<void>(() => {});
      vi.useFakeTimers();
      try {
        const retryPromise = client.retry();
        await vi.advanceTimersByTimeAsync(3_000);
        await retryPromise;

        const activeDoc = client.getBundle().doc;
        expect(deriveEntryDocumentState(activeDoc).plainText).toBe(
          "Restaurada",
        );

        appendParagraphText(activeDoc, " editada");
        const releasePromise = client.release();
        await vi.advanceTimersByTimeAsync(0);
        await releasePromise;

        expect(parseRequest(fetchMock.mock.calls[2]).documents[0].update)
          .toBeDefined();
        expect(client.getSnapshot().status).toBe("synced");
        expect(client.getSnapshot().hasPendingChanges).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      fakePersistence.state.onDestroy = null;
      client.stop();
    }
  });

  it("descarta las ediciones anteriores al reemplazo y termina sincronizado sin ediciones nuevas", async () => {
    const initial = seedEntryDocument([paragraph("Original")]);
    const restored = seedEntryDocument([paragraph("Restaurada")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 2,
                generation: 0,
                update: [encodeBase64(encodeYjsState(restored.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: initial.ydoc,
      initialContent: [],
      initialVersion: 1,
    });

    try {
      await client.start();
      client.getBundle().doc.getMap("scratch").set("edit", "before-reset");
      expect(client.getSnapshot().hasPendingChanges).toBe(true);

      await client.retry();

      expect(
        client.getBundle().doc.getMap("scratch").get("edit"),
      ).toBeUndefined();
      expect(client.getSnapshot().status).toBe("synced");
      expect(client.getSnapshot().hasPendingChanges).toBe(false);
    } finally {
      client.stop();
    }
  });

  it("no inicia la persistencia del reset si el cliente se libera durante el guardado del puntero", async () => {
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let notifyWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      notifyWriteStarted = resolve;
    });
    let holdWrites = false;
    installFakeIndexedDb({
      onReadWriteTransaction: () => {
        if (!holdWrites) return undefined;
        holdWrites = false;
        notifyWriteStarted();
        return writeGate;
      },
    });
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [encodeBase64(encodeYjsState(seeded.doc))],
              reset: true,
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const onDocumentReplaced = vi.fn();
    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      onDocumentReplaced,
    });
    holdWrites = true;

    const startPromise = client.start();
    await writeStarted;
    client.stop();
    await waitForDispose();
    releaseWrite();
    await startPromise;

    expect(onDocumentReplaced).toHaveBeenCalledOnce();
    expect(fakePersistence.state.names).toEqual([
      "lorebook-entry:entry-1:g0",
    ]);
  });

  it("reconcilia ambos punteros cuando IndexedDB está atrasado", async () => {
    const fake = installFakeIndexedDb();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: 0, version: 1 }]]),
    );
    localStorage.setItem(
      "lorebook-collab-persistence:entry-1",
      JSON.stringify({ generation: 0, version: 5 }),
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 1,
                generation: 0,
                update: [encodeBase64(encodeYjsState(seeded.doc))],
                reset: true,
              },
            ],
            entryName: "Entry",
          }),
        ),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(
          syncResponseSchema.parse({
            documents: [
              {
                documentId: "entry-1",
                version: 5,
                generation: 0,
                update: [],
              },
            ],
            entryName: "Entry",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const firstClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await firstClient.start();
      expect(
        fake.databases
          .get("lorebook-collab-persistence-meta")
          ?.get("entry-1"),
      ).toEqual({ generation: 0, version: 5 });
    } finally {
      firstClient.stop();
    }
    await waitForDispose();

    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    const reloadedClient = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
      initialVersion: 5,
    });

    try {
      await reloadedClient.start();
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0:c5",
        "lorebook-entry:entry-1:g0:c5",
        "lorebook-entry:entry-1:g0:c5",
      ]);
    } finally {
      reloadedClient.stop();
    }
  });

  it("ignora un registro durable corrupto y sigue sincronizando", async () => {
    const fake = installFakeIndexedDb();
    fake.databases.set(
      "lorebook-collab-persistence-meta",
      new Map([["entry-1", { generation: "bad", version: 1 }]]),
    );
    const seeded = seedEntryDocument([paragraph("Hola")]);
    const fetchMock = vi.fn().mockImplementation(async () =>
      jsonResponse(
        syncResponseSchema.parse({
          documents: [
            {
              documentId: "entry-1",
              version: 1,
              generation: 0,
              update: [],
            },
          ],
          entryName: "Entry",
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient({
      initialYdoc: seeded.ydoc,
      initialContent: [],
    });

    try {
      await client.start();

      expect(client.getSnapshot().status).toBe("synced");
      expect(fakePersistence.state.names).toEqual([
        "lorebook-entry:entry-1:g0",
      ]);
    } finally {
      client.stop();
    }
  });
});
