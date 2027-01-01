import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalDraft } from "@/lib/local-drafts";

const mocks = vi.hoisted(() => ({
  getLocalDraft: vi.fn(),
  markLocalDraftCreated: vi.fn(),
  setLocalDraftCreationState: vi.fn(),
  createDraftEntry: vi.fn(),
  updateEntryTitle: vi.fn(),
}));

vi.mock("@/lib/local-drafts", () => ({
  getLocalDraft: mocks.getLocalDraft,
  markLocalDraftCreated: mocks.markLocalDraftCreated,
  setLocalDraftCreationState: mocks.setLocalDraftCreationState,
}));

vi.mock("@/app/entries/actions/entry-creation-actions", () => ({
  createDraftEntry: mocks.createDraftEntry,
}));

vi.mock("@/app/entries/actions/entry-actions", () => ({
  updateEntryTitle: mocks.updateEntryTitle,
}));

type MaterializerModule = typeof import("./materialize-local-draft");

const user = "user-a";
const draftId = "11111111-1111-4111-8111-111111111111";
const seedYdoc = new Uint8Array([1, 2, 3]);
// Almacenamiento compartido: las dos pestañas ven los mismos metadatos.
const drafts = new Map<string, LocalDraft>();
const serverTitles = new Map<string, string>();

function key(userId: string, id: string) {
  return `${userId}:${id}`;
}

function addDraft(title: string) {
  drafts.set(key(user, draftId), {
    userId: user,
    id: draftId,
    parentId: null,
    title,
    seedYdoc,
    status: "local",
  });
}

function setTitle(title: string) {
  const draft = drafts.get(key(user, draftId))!;
  drafts.set(key(user, draftId), { ...draft, title });
}

// Cada pestaña es una instancia aparte del módulo: su reserva en memoria no se
// comparte, así que solo el bloqueo del navegador puede excluirlas.
async function loadTab(): Promise<MaterializerModule> {
  vi.resetModules();
  return await import("./materialize-local-draft");
}

function createFakeLocks() {
  const held = new Map<string, number>();
  const queues = new Map<string, Array<() => void>>();
  const acquisitions: string[] = [];
  let overlapped = false;

  function grant(
    name: string,
    callback: (lock: { name: string; mode: string }) => Promise<unknown>,
    resolve: (value: unknown) => void,
    reject: (reason: unknown) => void,
  ) {
    const active = held.get(name) ?? 0;
    if (active > 0) overlapped = true;
    held.set(name, active + 1);
    acquisitions.push(name);
    // Como el navegador, libera al resolverse y también al rechazarse.
    const release = () => {
      held.set(name, (held.get(name) ?? 1) - 1);
      queues.get(name)?.shift()?.();
    };
    Promise.resolve()
      .then(() => callback({ name, mode: "exclusive" }))
      .then(
        (value) => {
          release();
          resolve(value);
        },
        (error: unknown) => {
          release();
          reject(error);
        },
      );
  }

  return {
    request(
      name: string,
      callback: (lock: { name: string; mode: string }) => Promise<unknown>,
    ): Promise<unknown> {
      return new Promise((resolve, reject) => {
        if ((held.get(name) ?? 0) > 0) {
          const queue = queues.get(name) ?? [];
          queue.push(() => grant(name, callback, resolve, reject));
          queues.set(name, queue);
          return;
        }
        grant(name, callback, resolve, reject);
      });
    },
    acquisitions,
    get overlapped() {
      return overlapped;
    },
  };
}

// Drena la cola de microtasks sin depender de la profundidad de la cadena.
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  drafts.clear();
  serverTitles.clear();
  vi.resetModules();
  vi.unstubAllGlobals();
  mocks.getLocalDraft.mockImplementation(
    async (userId: string, id: string) => drafts.get(key(userId, id)) ?? null,
  );
  mocks.markLocalDraftCreated.mockImplementation(
    async (userId: string, id: string, expectedTitle: string) => {
      const draft = drafts.get(key(userId, id));
      if (!draft) return null;
      if (draft.status === "created") return draft;
      if (draft.title !== expectedTitle) return null;
      const created = { ...draft, status: "created" as const };
      drafts.set(key(userId, id), created);
      return created;
    },
  );
  mocks.setLocalDraftCreationState.mockImplementation(
    async (
      userId: string,
      id: string,
      status: "local" | "creating",
      attempt?: number,
    ) => {
      const draft = drafts.get(key(userId, id));
      if (!draft) return null;
      if (draft.status === "created") return draft;
      const open = draft.openAttempts ?? (draft.status === "creating" ? [0] : []);
      if (status === "local") {
        if (attempt === undefined || !open.includes(attempt)) return draft;
        const remaining = open.filter((value) => value !== attempt);
        const reverted = {
          ...draft,
          status:
            remaining.length === 0 ? ("local" as const) : ("creating" as const),
          openAttempts: remaining,
        };
        drafts.set(key(userId, id), reverted);
        return reverted;
      }
      const next = (draft.creationAttempt ?? 0) + 1;
      const claimed = {
        ...draft,
        status,
        creationAttempt: next,
        openAttempts: [...open, next],
      };
      drafts.set(key(userId, id), claimed);
      return claimed;
    },
  );
  mocks.createDraftEntry.mockImplementation(
    async (input: { entryId: string; seedYdoc: string }) => ({
      ok: true as const,
      entry: {
        id: input.entryId,
        name: "Untitled",
        type: "character",
        parentId: null,
        docVersion: 1,
        docGeneration: 0,
      },
    }),
  );
  mocks.updateEntryTitle.mockImplementation(
    async (id: string, title: string) => {
      serverTitles.set(id, title);
      return { ok: true as const };
    },
  );
});

describe("materialización entre pestañas", () => {
  it("conserva el título actualizado cuando otra pestaña materializa el mismo borrador", async () => {
    vi.stubGlobal("navigator", { locks: createFakeLocks() });
    const tabA = await loadTab();
    const tabB = await loadTab();
    addDraft("Old");
    let releaseTitle!: () => void;
    const titleGate = new Promise<void>((resolve) => {
      releaseTitle = resolve;
    });
    let gatePending = true;
    mocks.updateEntryTitle.mockImplementation(async (id: string, title: string) => {
      if (gatePending) {
        gatePending = false;
        await titleGate;
      }
      serverTitles.set(id, title);
      return { ok: true as const };
    });

    const taskA = tabA.materializeLocalDraft(user, draftId);
    await settle();
    // El título local cambia mientras la pestaña A tiene su escritura pendiente.
    setTitle("New");
    const taskB = tabB.materializeLocalDraft(user, draftId);
    await settle();
    releaseTitle();

    const [createdA, createdB] = await Promise.all([taskA, taskB]);

    expect(serverTitles.get(draftId)).toBe("New");
    expect(drafts.get(key(user, draftId))).toMatchObject({
      title: "New",
      status: "created",
    });
    expect(createdA.status).toBe("created");
    expect(createdB.title).toBe("New");
  });

  it("excluye la sección crítica por usuario y UUID entre dos instancias", async () => {
    const locks = createFakeLocks();
    vi.stubGlobal("navigator", { locks });
    const tabA = await loadTab();
    const tabB = await loadTab();
    addDraft("Idea");

    const taskA = tabA.materializeLocalDraft(user, draftId);
    const taskB = tabB.materializeLocalDraft(user, draftId);
    const results = await Promise.all([taskA, taskB]);

    expect(results.every((result) => result.status === "created")).toBe(true);
    // Ambas pasaron por la misma reserva y ninguna solapó a la otra.
    expect(locks.acquisitions).toHaveLength(2);
    expect(new Set(locks.acquisitions).size).toBe(1);
    expect(locks.overlapped).toBe(false);
  });

  it("rechaza la materialización sin Web Locks en dos pestañas sin escribir", async () => {
    vi.stubGlobal("navigator", {});
    const tabA = await loadTab();
    const tabB = await loadTab();
    addDraft("Old");

    const results = await Promise.allSettled([
      tabA.materializeLocalDraft(user, draftId),
      tabB.materializeLocalDraft(user, draftId),
    ]);

    for (const result of results) {
      expect(result.status).toBe("rejected");
      if (result.status === "rejected") {
        expect(result.reason).toMatchObject({
          name: "NonRetryableSaveError",
          message: expect.stringContaining("cannot safely materialize local drafts"),
        });
      }
    }
    expect(mocks.getLocalDraft).not.toHaveBeenCalled();
    expect(mocks.createDraftEntry).not.toHaveBeenCalled();
    expect(mocks.updateEntryTitle).not.toHaveBeenCalled();
    expect(drafts.get(key(user, draftId))).toMatchObject({
      title: "Old",
      status: "local",
    });
  });
});
