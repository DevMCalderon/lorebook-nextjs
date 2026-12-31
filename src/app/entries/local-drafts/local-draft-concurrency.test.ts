import { beforeEach, describe, expect, it, vi } from "vitest";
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

beforeEach(() => {
  drafts.clear();
  serverRows.clear();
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
    async (userId: string, id: string, status: "local" | "creating") => {
      const draft = drafts.get(key(userId, id));
      if (!draft) return null;
      if (draft.status === "created") return draft;
      const updated = { ...draft, status };
      drafts.set(key(userId, id), updated);
      return updated;
    },
  );
  mocks.createDraftEntry.mockImplementation(
    async (input: { entryId: string; seedYdoc: string }) => {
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
  mocks.updateEntryTitle.mockResolvedValue({ ok: true });
  mocks.deleteLocalEntryPersistence.mockResolvedValue(undefined);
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
});
