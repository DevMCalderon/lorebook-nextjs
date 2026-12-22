// Prueba el ciclo de vida de la sesión cliente: sincronización inicial,
// siembra de entries antiguas, omisión de updates vacíos y reemplazo de
// documento cuando cambia la generación.
import type { Block } from "@blocknote/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EntryCollaborationClient } from "./client-session";
import {
  deriveEntryDocumentState,
  seedEntryDocument,
} from "./entry-document";
import {
  createPresenceIdentity,
  type PresenceIdentity,
} from "./presence";
import {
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
    destroyed: 0,
  };

  class FakeIndexeddbPersistence {
    readonly name: string;
    readonly doc: unknown;
    readonly whenSynced: Promise<unknown>;
    readonly _db: Promise<unknown>;

    constructor(name: string, doc: unknown) {
      this.name = name;
      this.doc = doc;
      this._db = state.openRejects
        ? Promise.reject(new Error("IndexedDB access denied"))
        : Promise.resolve({});
      this.whenSynced = state.syncResolves
        ? Promise.resolve(this)
        : new Promise(() => undefined);
    }

    destroy(): Promise<void> {
      state.destroyed += 1;
      return Promise.resolve();
    }
  }

  return { state, FakeIndexeddbPersistence };
});

vi.mock("y-indexeddb", () => ({
  IndexeddbPersistence: fakePersistence.FakeIndexeddbPersistence,
  clearDocument: vi.fn(),
}));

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

beforeEach(() => {
  sessionStorage.clear();
  fakePersistence.state.openRejects = false;
  fakePersistence.state.syncResolves = true;
  fakePersistence.state.destroyed = 0;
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
});

describe("persistencia IndexedDB", () => {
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
});
