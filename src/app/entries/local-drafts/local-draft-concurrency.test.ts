import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalDraft } from "@/lib/local-drafts";
import { NonRetryableSaveError } from "@/lib/save-errors";

const mocks = vi.hoisted(() => ({
  getLocalDraft: vi.fn(),
  deleteLocalDraft: vi.fn(),
  markLocalDraftCreated: vi.fn(),
  setLocalDraftCreationState: vi.fn(),
  createDraftEntry: vi.fn(),
  updateEntryTitle: vi.fn(),
  deleteLocalEntryPersistence: vi.fn(),
}));

vi.mock("@/lib/local-drafts", () => ({
  getLocalDraft: mocks.getLocalDraft,
  deleteLocalDraft: mocks.deleteLocalDraft,
  markLocalDraftCreated: mocks.markLocalDraftCreated,
  setLocalDraftCreationState: mocks.setLocalDraftCreationState,
}));

vi.mock("@/app/entries/actions/entry-creation-actions", () => ({
  createDraftEntry: mocks.createDraftEntry,
}));

vi.mock("@/app/entries/actions/entry-actions", () => ({
  updateEntryTitle: mocks.updateEntryTitle,
}));

vi.mock("@/lib/collaboration/client-session", () => ({
  deleteLocalEntryPersistence: mocks.deleteLocalEntryPersistence,
}));

import { discardLocalDraft } from "./discard-local-draft";
import { materializeLocalDraft } from "./materialize-local-draft";

const user = "user-a";
const draftId = "11111111-1111-4111-8111-111111111111";
const seedYdoc = new Uint8Array([1, 2, 3]);
const drafts = new Map<string, LocalDraft>();
const serverRows = new Map<string, string>();
const parents = new Set<string>();

function key(userId: string, id: string) {
  return `${userId}:${id}`;
}

function addDraft() {
  const draft: LocalDraft = {
    userId: user,
    id: draftId,
    parentId: null,
    title: "Idea",
    seedYdoc,
    status: "local",
  };
  drafts.set(key(user, draftId), draft);
  return draft;
}

beforeAll(() => {
  vi.stubGlobal("navigator", {
    locks: {
      request: (
        name: string,
        callback: (lock: { name: string; mode: "exclusive" }) => Promise<unknown>,
      ) => callback({ name, mode: "exclusive" }),
    },
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  drafts.clear();
  serverRows.clear();
  parents.clear();
  mocks.getLocalDraft.mockImplementation(
    async (userId: string, id: string) => drafts.get(key(userId, id)) ?? null,
  );
  mocks.deleteLocalDraft.mockImplementation(
    async (userId: string, id: string) => {
      const draft = drafts.get(key(userId, id));
      if (!draft || draft.status !== "local") return null;
      drafts.delete(key(userId, id));
      return draft;
    },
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
    async (userId: string, id: string, status: "local" | "creating", attempt?: number) => {
      const draft = drafts.get(key(userId, id));
      if (!draft) return null;
      if (draft.status === "created") return draft;
      const open =
        draft.openAttempts ?? (draft.status === "creating" ? [0] : []);
      if (status === "local") {
        if (attempt === undefined || !open.includes(attempt)) return draft;
        const remaining = open.filter((value) => value !== attempt);
        const reverted = {
          ...draft,
          status: remaining.length === 0 ? ("local" as const) : ("creating" as const),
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
    async (input: { entryId: string; seedYdoc: string; parentId: string | null }) => {
      if (input.parentId !== null && !parents.has(input.parentId)) {
        return {
          ok: false as const,
          error: "Parent entry not found.",
          rowAbsent: true as const,
        };
      }
      serverRows.set(input.entryId, input.seedYdoc);
      return {
        ok: true as const,
        entry: {
          id: input.entryId,
          name: "Untitled",
          type: "character",
          parentId: null,
          docVersion: 1,
          docGeneration: 0,
        },
      };
    },
  );
  mocks.setLocalDraftCreationState.mockClear();
  mocks.updateEntryTitle.mockResolvedValue({ ok: true });
  mocks.deleteLocalEntryPersistence.mockResolvedValue(undefined);
  mocks.deleteLocalDraft.mockImplementation(
    async (userId: string, id: string) => {
      const draft = drafts.get(key(userId, id));
      if (!draft || draft.status !== "local") return null;
      drafts.delete(key(userId, id));
      return draft;
    },
  );
});

describe("descarte y materialización del mismo borrador", () => {
  it("no solapa la materialización con un descarte iniciado primero", async () => {
    addDraft();
    let openRead!: () => void;
    const readGate = new Promise<void>((resolve) => {
      openRead = resolve;
    });
    let firstRead = true;
    mocks.getLocalDraft.mockImplementation(
      async (userId: string, id: string) => {
        if (firstRead) {
          firstRead = false;
          await readGate;
        }
        return drafts.get(key(userId, id)) ?? null;
      },
    );

    const discardTask = discardLocalDraft(user, draftId);
    const materializeOutcome = materializeLocalDraft(user, draftId).catch(
      (error: unknown) => error,
    );
    openRead();
    await discardTask;

    const outcome = await materializeOutcome;
    expect(outcome).toBeInstanceOf(NonRetryableSaveError);
    expect((outcome as Error).message).toBe("Local draft not found.");
    expect(mocks.createDraftEntry).not.toHaveBeenCalled();
    expect(serverRows.size).toBe(0);
    expect(mocks.deleteLocalEntryPersistence).toHaveBeenCalledWith(draftId);
  });

  it("rechaza el descarte mientras la materialización está en curso y conserva el borrador", async () => {
    addDraft();
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    mocks.createDraftEntry.mockImplementation(
      async (input: { entryId: string; seedYdoc: string }) => {
        await createGate;
        serverRows.set(input.entryId, input.seedYdoc);
        return {
          ok: true as const,
          entry: {
            id: input.entryId,
            name: "Untitled",
            type: "character",
            parentId: null,
            docVersion: 1,
            docGeneration: 0,
          },
        };
      },
    );

    const materializeTask = materializeLocalDraft(user, draftId);
    await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
      "being created",
    );
    releaseCreate();

    const created = await materializeTask;
    expect(created.status).toBe("created");
    expect(drafts.get(key(user, draftId))?.status).toBe("created");
    expect(mocks.deleteLocalDraft).not.toHaveBeenCalled();
    expect(mocks.deleteLocalEntryPersistence).not.toHaveBeenCalled();
  });

  it.each(["createDraftEntry", "updateEntryTitle"] as const)(
    "no permite descartar si se pierde la respuesta de %s y permite reintentar",
    async (lostCall) => {
      addDraft();
      if (lostCall === "createDraftEntry") {
        mocks.createDraftEntry.mockImplementationOnce(
          async (input: { entryId: string; seedYdoc: string }) => {
            serverRows.set(input.entryId, input.seedYdoc);
            throw new Error("response lost");
          },
        );
      } else {
        mocks.updateEntryTitle.mockRejectedValueOnce(new Error("response lost"));
      }

      await expect(materializeLocalDraft(user, draftId)).rejects.toThrow(
        "response lost",
      );
      await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
        "may already exist",
      );

      expect(serverRows.size).toBe(1);
      expect(drafts.get(key(user, draftId))?.status).toBe("creating");
      expect(mocks.deleteLocalEntryPersistence).not.toHaveBeenCalled();
      await expect(materializeLocalDraft(user, draftId)).resolves.toMatchObject({
        status: "created",
      });
    },
  );

  it("permite descartar cuando el servidor confirma que no existe la fila", async () => {
    addDraft();
    mocks.createDraftEntry.mockResolvedValue({
      ok: false,
      error: "Parent entry not found.",
      rowAbsent: true,
    });

    await expect(materializeLocalDraft(user, draftId)).rejects.toThrow(
      "Parent entry not found.",
    );
    await discardLocalDraft(user, draftId);

    expect(drafts.has(key(user, draftId))).toBe(false);
  });

  it("mantiene el bloqueo ante un rechazo que no descarta que exista la fila", async () => {
    addDraft();
    mocks.createDraftEntry.mockResolvedValue({
      ok: false,
      error: "Could not create this entry.",
    });

    await expect(materializeLocalDraft(user, draftId)).rejects.toThrow(
      "Could not create this entry.",
    );
    await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
      "may already exist",
    );
    expect(drafts.get(key(user, draftId))?.status).toBe("creating");
  });

  it("no permite descartar si otra pestaña crea la fila mientras este intento recibe rowAbsent", async () => {
    addDraft();
    const realCreate = mocks.createDraftEntry.getMockImplementation()!;
    mocks.createDraftEntry.mockImplementationOnce(async () => {
      // Otra pestaña reclama el borrador y crea la fila mientras este intento
      // espera; luego este intento recibe rowAbsent por un padre aún ausente.
      await mocks.setLocalDraftCreationState(user, draftId, "creating");
      serverRows.set(draftId, "other-tab");
      return {
        ok: false as const,
        error: "Parent entry not found.",
        rowAbsent: true as const,
      };
    });

    await expect(materializeLocalDraft(user, draftId)).rejects.toThrow(
      "Parent entry not found.",
    );
    mocks.createDraftEntry.mockImplementation(realCreate);

    expect(serverRows.size).toBe(1);
    expect(drafts.get(key(user, draftId))).toMatchObject({
      status: "creating",
      creationAttempt: 2,
    });
    await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
      "may already exist",
    );
  });

  it("no permite descartar si otro intento sigue abierto aunque el último reciba rowAbsent", async () => {
    addDraft();

    // A reclama el intento 1 y espera; B reclama el 2 y recibe rowAbsent.
    const a = await mocks.setLocalDraftCreationState(user, draftId, "creating");
    const b = await mocks.setLocalDraftCreationState(user, draftId, "creating");
    await mocks.setLocalDraftCreationState(user, draftId, "local", b.creationAttempt);

    // El padre aparece y A crea la fila antes de marcar created.
    serverRows.set(draftId, "row-from-a");
    expect(drafts.get(key(user, draftId))).toMatchObject({
      status: "creating",
      openAttempts: [a.creationAttempt],
    });
    await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
      "may already exist",
    );

    await mocks.markLocalDraftCreated(user, draftId, "Idea");
    await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
      "created entry",
    );
    expect(serverRows.size).toBe(1);
  });

  it("dos reclamaciones desde el mismo estado reciben números distintos", async () => {
    addDraft();

    // Ambas pestañas leen creationAttempt undefined antes de reclamar.
    expect(drafts.get(key(user, draftId))?.creationAttempt).toBeUndefined();
    const first = await mocks.setLocalDraftCreationState(user, draftId, "creating");
    const second = await mocks.setLocalDraftCreationState(user, draftId, "creating");

    expect(first).toMatchObject({ creationAttempt: 1 });
    expect(second).toMatchObject({ creationAttempt: 2 });
    // La pestaña que perdió el turno no puede revertir el intento vigente.
    expect(
      await mocks.setLocalDraftCreationState(user, draftId, "local", 1),
    ).toMatchObject({ status: "creating", creationAttempt: 2 });
    expect(drafts.get(key(user, draftId))).toMatchObject({
      status: "creating",
      creationAttempt: 2,
    });
  });

  it("la fila creada por otra pestaña impide descartar aunque este intento reciba rowAbsent", async () => {
    addDraft();
    // Otra pestaña no comparte la reserva en memoria: solo el estado guardado.
    let reversion: LocalDraft | null | undefined;
    const realSetState = mocks.setLocalDraftCreationState.getMockImplementation()!;
    mocks.setLocalDraftCreationState.mockImplementation(
      async (
        userId: string,
        id: string,
        status: "local" | "creating",
        attempt?: number,
      ) => {
        const result = await realSetState(userId, id, status, attempt);
        if (status === "local" && attempt === 1) {
          reversion = drafts.get(key(userId, id)) ?? null;
        }
        return result;
      },
    );
    mocks.createDraftEntry.mockImplementationOnce(async () => {
      // Otra pestaña reclamó el borrador y creó la fila; este intento la
      // reenvía y recibe rowAbsent por un padre aún ausente.
      await mocks.setLocalDraftCreationState(user, draftId, "creating");
      serverRows.set(draftId, "other-tab");
      return {
        ok: false as const,
        error: "Parent entry not found.",
        rowAbsent: true as const,
      };
    });

    await expect(materializeLocalDraft(user, draftId)).rejects.toThrow(
      "Parent entry not found.",
    );

    expect(serverRows.size).toBe(1);
    // El intento 1 no pudo revertir el intento 2 que otra pestaña reclamó.
    expect(reversion).toMatchObject({ status: "creating", creationAttempt: 2 });
    expect(drafts.get(key(user, draftId))).toMatchObject({
      status: "creating",
      creationAttempt: 2,
    });
    await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
      "may already exist",
    );
  });
});
