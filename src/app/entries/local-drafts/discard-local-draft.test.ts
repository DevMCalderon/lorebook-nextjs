import { beforeEach, describe, expect, it, vi } from "vitest";
import { NonRetryableSaveError } from "@/lib/save-errors";

const mocks = vi.hoisted(() => ({
  getLocalDraft: vi.fn(),
  deleteLocalDraft: vi.fn(),
  deleteLocalEntryPersistence: vi.fn(),
  getLocalDraftOperation: vi.fn(),
  startLocalDraftDiscard: vi.fn(),
}));

vi.mock("@/lib/local-drafts", () => ({
  getLocalDraft: mocks.getLocalDraft,
  deleteLocalDraft: mocks.deleteLocalDraft,
}));

vi.mock("@/lib/collaboration/client-session", () => ({
  deleteLocalEntryPersistence: mocks.deleteLocalEntryPersistence,
}));

vi.mock("./materialize-local-draft", () => ({
  getLocalDraftOperation: mocks.getLocalDraftOperation,
  startLocalDraftDiscard: mocks.startLocalDraftDiscard,
}));

import { discardLocalDraft } from "./discard-local-draft";

const user = "user-a";
const draftId = "11111111-1111-4111-8111-111111111111";
const draft = {
  userId: user,
  id: draftId,
  parentId: null,
  title: "Draft",
  seedYdoc: new Uint8Array([1]),
  status: "local" as const,
};

beforeEach(() => {
  mocks.getLocalDraft.mockReset().mockResolvedValue(draft);
  mocks.deleteLocalDraft.mockReset().mockResolvedValue(draft);
  mocks.deleteLocalEntryPersistence.mockReset().mockResolvedValue(undefined);
  mocks.getLocalDraftOperation.mockReset().mockReturnValue(undefined);
  mocks.startLocalDraftDiscard
    .mockReset()
    .mockImplementation((_userId, _draftId, discard) => discard());
});

describe("discardLocalDraft", () => {
  it("elimina primero los metadatos y después la persistencia Yjs", async () => {
    let finishDelete!: () => void;
    const pendingDelete = new Promise<typeof draft>((resolve) => {
      finishDelete = () => resolve(draft);
    });
    mocks.deleteLocalDraft.mockReturnValue(pendingDelete);

    const task = discardLocalDraft(user, draftId);
    await vi.waitFor(() =>
      expect(mocks.deleteLocalDraft).toHaveBeenCalledWith(user, draftId),
    );
    expect(mocks.deleteLocalEntryPersistence).not.toHaveBeenCalled();

    finishDelete();
    await task;

    expect(mocks.getLocalDraft).toHaveBeenCalledWith(user, draftId);
    expect(mocks.deleteLocalEntryPersistence).toHaveBeenCalledWith(draftId);
    expect(mocks.deleteLocalDraft.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.deleteLocalEntryPersistence.mock.invocationCallOrder[0],
    );
  });

  it("rechaza el descarte mientras el borrador se está materializando", async () => {
    mocks.getLocalDraftOperation.mockReturnValue({
      kind: "materialize",
      promise: Promise.resolve(draft),
    });

    await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
      "being created",
    );
    expect(mocks.getLocalDraft).not.toHaveBeenCalled();
    expect(mocks.deleteLocalDraft).not.toHaveBeenCalled();
  });

  it("espera a un descarte en curso y reintenta sin solaparse", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    mocks.getLocalDraftOperation
      .mockReturnValueOnce({ kind: "discard", promise: gate })
      .mockReturnValue(undefined);

    const task = discardLocalDraft(user, draftId);
    expect(mocks.getLocalDraft).not.toHaveBeenCalled();
    expect(mocks.deleteLocalDraft).not.toHaveBeenCalled();

    finish();
    await task;
    expect(mocks.deleteLocalDraft).toHaveBeenCalledWith(user, draftId);
  });

  it("no descarta localmente una fila que ya existe en el servidor", async () => {
    mocks.getLocalDraft.mockResolvedValue({
      ...draft,
      status: "created" as const,
    });

    await expect(discardLocalDraft(user, draftId)).rejects.toBeInstanceOf(
      NonRetryableSaveError,
    );
    expect(mocks.deleteLocalDraft).not.toHaveBeenCalled();
    expect(mocks.deleteLocalEntryPersistence).not.toHaveBeenCalled();
  });

  it("no descarta un borrador cuya creación ya se intentó", async () => {
    mocks.getLocalDraft.mockResolvedValue({ ...draft, status: "creating" });

    await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
      "may already exist",
    );
    expect(mocks.deleteLocalDraft).not.toHaveBeenCalled();
    expect(mocks.deleteLocalEntryPersistence).not.toHaveBeenCalled();
  });

  it("falla si otra pestaña cambia el estado antes de borrar", async () => {
    mocks.getLocalDraft
      .mockResolvedValueOnce(draft)
      .mockResolvedValueOnce({ ...draft, status: "creating" });
    mocks.deleteLocalDraft.mockResolvedValue(null);

    await expect(discardLocalDraft(user, draftId)).rejects.toBeInstanceOf(
      NonRetryableSaveError,
    );
    expect(mocks.deleteLocalEntryPersistence).not.toHaveBeenCalled();
  });

  it("es idempotente si el borrador ya no existe", async () => {
    mocks.getLocalDraft.mockResolvedValue(null);

    await discardLocalDraft(user, draftId);

    expect(mocks.deleteLocalDraft).not.toHaveBeenCalled();
    expect(mocks.deleteLocalEntryPersistence).not.toHaveBeenCalled();
  });

  it("avisa si los metadatos se borraron pero falló la limpieza Yjs", async () => {
    mocks.deleteLocalEntryPersistence.mockRejectedValue(
      new Error("IndexedDB is blocked"),
    );

    await expect(discardLocalDraft(user, draftId)).rejects.toThrow(
      "could not be cleaned up",
    );
    expect(mocks.deleteLocalDraft).toHaveBeenCalledWith(user, draftId);
  });
});
