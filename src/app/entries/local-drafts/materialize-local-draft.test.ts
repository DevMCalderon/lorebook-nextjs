import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeBase64 } from "@/lib/collaboration/protocol";
import type { LocalDraft } from "@/lib/local-drafts";
import { NonRetryableSaveError } from "@/lib/save-errors";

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

import { materializeLocalDraft } from "./materialize-local-draft";

const user = "user-a";
const draftId = "11111111-1111-4111-8111-111111111111";
const parentId = "22222222-2222-4222-8222-222222222222";
const seedYdoc = new Uint8Array([1, 2, 3]);
const seedBase64 = encodeBase64(seedYdoc);
const drafts = new Map<string, LocalDraft>();

function key(userId: string, id: string) {
  return `${userId}:${id}`;
}

function addDraft(draft: Partial<LocalDraft> & Pick<LocalDraft, "id">) {
  const value: LocalDraft = {
    userId: user,
    parentId: null,
    title: "Idea",
    seedYdoc,
    status: "local",
    ...draft,
  };
  drafts.set(key(value.userId, value.id), value);
  return value;
}

function entryResult(id: string) {
  return {
    ok: true as const,
    entry: {
      id,
      name: "Untitled",
      type: "character",
      parentId: null,
      docVersion: 1,
      docGeneration: 0,
    },
  };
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
  mocks.getLocalDraft.mockImplementation(
    async (userId: string, id: string) =>
      drafts.get(key(userId, id)) ?? null,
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
  mocks.createDraftEntry.mockResolvedValue(entryResult(draftId));
  mocks.updateEntryTitle.mockResolvedValue({ ok: true });
});

describe("materializeLocalDraft", () => {
  it("deja el borrador pendiente tras un fallo y lo reintenta con la misma semilla", async () => {
    addDraft({ id: draftId, title: "Initial" });
    mocks.createDraftEntry
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(entryResult(draftId));

    await expect(materializeLocalDraft(user, draftId)).rejects.toThrow(
      "network down",
    );
    expect(drafts.get(key(user, draftId))?.status).toBe("creating");
    expect(mocks.updateEntryTitle).not.toHaveBeenCalled();

    drafts.set(key(user, draftId), {
      ...drafts.get(key(user, draftId))!,
      title: "Edited locally",
    });

    const created = await materializeLocalDraft(user, draftId);

    expect(created.status).toBe("created");
    expect(mocks.createDraftEntry).toHaveBeenCalledTimes(2);
    expect(mocks.createDraftEntry).toHaveBeenNthCalledWith(1, {
      entryId: draftId,
      parentId: null,
      seedYdoc: seedBase64,
    });
    expect(mocks.createDraftEntry).toHaveBeenNthCalledWith(2, {
      entryId: draftId,
      parentId: null,
      seedYdoc: seedBase64,
    });
    expect(mocks.updateEntryTitle).toHaveBeenCalledWith(
      draftId,
      "Edited locally",
    );
  });

  it("recupera la fila existente cuando se pierde la respuesta del servidor", async () => {
    addDraft({ id: draftId });
    const serverRows = new Map<string, string>();
    let firstAttempt = true;
    mocks.createDraftEntry.mockImplementation(
      async (input: { entryId: string; seedYdoc: string }) => {
        if (serverRows.has(input.entryId)) {
          return entryResult(input.entryId);
        }
        serverRows.set(input.entryId, input.seedYdoc);
        if (firstAttempt) {
          firstAttempt = false;
          throw new Error("response lost");
        }
        return entryResult(input.entryId);
      },
    );

    await expect(materializeLocalDraft(user, draftId)).rejects.toThrow(
      "response lost",
    );
    const created = await materializeLocalDraft(user, draftId);

    expect(created.status).toBe("created");
    expect(serverRows.size).toBe(1);
    expect(serverRows.get(draftId)).toBe(seedBase64);
    expect(mocks.createDraftEntry).toHaveBeenCalledTimes(2);
  });

  it("no reintenta un conflicto por semilla distinta ni toca la semilla local", async () => {
    addDraft({ id: draftId });
    mocks.createDraftEntry.mockResolvedValue({
      ok: false,
      error: "Could not create this entry.",
    });

    await expect(materializeLocalDraft(user, draftId)).rejects.toBeInstanceOf(
      NonRetryableSaveError,
    );
    expect(mocks.updateEntryTitle).not.toHaveBeenCalled();
    expect(drafts.get(key(user, draftId))?.status).toBe("creating");
    expect(Array.from(drafts.get(key(user, draftId))!.seedYdoc)).toEqual([
      1, 2, 3,
    ]);
  });

  it("marca created solo después de aplicar el título", async () => {
    addDraft({ id: draftId, title: "Custom title" });
    mocks.updateEntryTitle
      .mockRejectedValueOnce(new Error("title response lost"))
      .mockResolvedValueOnce({ ok: true });

    await expect(materializeLocalDraft(user, draftId)).rejects.toThrow(
      "title response lost",
    );
    expect(drafts.get(key(user, draftId))?.status).toBe("creating");

    const created = await materializeLocalDraft(user, draftId);

    expect(created.status).toBe("created");
    expect(mocks.createDraftEntry).toHaveBeenCalledTimes(2);
    expect(mocks.updateEntryTitle).toHaveBeenCalledTimes(2);
  });

  it("materializa primero los padres que también son borradores locales", async () => {
    addDraft({ id: parentId, title: "Parent" });
    addDraft({ id: draftId, parentId, title: "Child" });
    const order: string[] = [];
    mocks.createDraftEntry.mockImplementation(
      async (input: { entryId: string }) => {
        order.push(input.entryId);
        return entryResult(input.entryId);
      },
    );

    const created = await materializeLocalDraft(user, draftId);

    expect(created.status).toBe("created");
    expect(order).toEqual([parentId, draftId]);
    expect(drafts.get(key(user, parentId))?.status).toBe("created");
    expect(drafts.get(key(user, draftId))?.status).toBe("created");
  });

  it("acepta como padre una entry del servidor con id que no es UUID", async () => {
    const serverParentId = "clx-server-parent";
    addDraft({ id: draftId, parentId: serverParentId, title: "Child" });

    const created = await materializeLocalDraft(user, draftId);

    expect(created.parentId).toBe(serverParentId);
    expect(mocks.createDraftEntry).toHaveBeenCalledWith({
      entryId: draftId,
      parentId: serverParentId,
      seedYdoc: seedBase64,
    });
  });

  it("reaplica el título si cambia mientras se está guardando", async () => {
    addDraft({ id: draftId, title: "First title" });
    mocks.updateEntryTitle.mockImplementation(async (_id: string, title: string) => {
      if (title === "First title") {
        drafts.set(key(user, draftId), {
          ...drafts.get(key(user, draftId))!,
          title: "Untitled",
        });
      }
      return { ok: true };
    });

    const created = await materializeLocalDraft(user, draftId);

    expect(created.status).toBe("created");
    expect(created.title).toBe("Untitled");
    expect(mocks.updateEntryTitle).toHaveBeenNthCalledWith(
      1,
      draftId,
      "First title",
    );
    expect(mocks.updateEntryTitle).toHaveBeenNthCalledWith(
      2,
      draftId,
      "Untitled",
    );
  });

  it("no vuelve a crear una fila ya materializada aunque el documento haya cambiado", async () => {
    addDraft({ id: draftId, status: "created", title: "Later title" });

    const created = await materializeLocalDraft(user, draftId);

    expect(created.status).toBe("created");
    expect(mocks.createDraftEntry).not.toHaveBeenCalled();
    expect(mocks.updateEntryTitle).not.toHaveBeenCalled();
  });

  it("no vuelve a local tras rowAbsent si otro intento sigue abierto", async () => {
    addDraft({ id: draftId });
    await mocks.setLocalDraftCreationState(user, draftId, "creating");
    mocks.createDraftEntry.mockResolvedValueOnce({
      ok: false,
      error: "Parent entry not found.",
      rowAbsent: true,
    });

    await expect(materializeLocalDraft(user, draftId)).rejects.toThrow(
      "Parent entry not found.",
    );

    expect(drafts.get(key(user, draftId))).toMatchObject({
      status: "creating",
      openAttempts: [1],
    });
  });

  it("rechaza borradores inexistentes de forma no reintentable", async () => {
    await expect(materializeLocalDraft(user, draftId)).rejects.toBeInstanceOf(
      NonRetryableSaveError,
    );
    expect(mocks.createDraftEntry).not.toHaveBeenCalled();
  });
});
