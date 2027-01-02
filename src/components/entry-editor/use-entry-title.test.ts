// Prueba el enrutado del guardado del título entre metadatos locales y
// servidor, incluida la carrera cuando el borrador pasa a created.
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ChangeEvent, RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENTRY_TITLE_TOO_LONG_MESSAGE } from "@/lib/entry-title";
import type { LocalDraft, LocalDraftStatus } from "@/lib/local-drafts";
import { useEntryTitle } from "./use-entry-title";

const mocks = vi.hoisted(() => ({
  updateEntryTitle: vi.fn(),
  getEntryTitle: vi.fn(),
  getLocalDraft: vi.fn(),
  updateLocalDraftTitle: vi.fn(),
}));

vi.mock("@/app/entries/actions/entry-actions", () => ({
  updateEntryTitle: mocks.updateEntryTitle,
  getEntryTitle: mocks.getEntryTitle,
}));

vi.mock("@/lib/local-drafts", () => ({
  getLocalDraft: mocks.getLocalDraft,
  updateLocalDraftTitle: mocks.updateLocalDraftTitle,
}));

const userId = "user-1";
const draftId = "11111111-1111-4111-8111-111111111111";

function draftWithStatus(status: LocalDraftStatus): LocalDraft {
  return {
    userId,
    id: draftId,
    parentId: null,
    title: "Initial",
    seedYdoc: new Uint8Array([1, 2, 3]),
    status,
  };
}

type TitleHook = ReturnType<typeof useEntryTitle>;

function renderTitle({
  localDraft,
  initialName = "Initial",
}: {
  localDraft?: { userId: string };
  initialName?: string;
} = {}) {
  const confirmServerEntryName = vi.fn();
  const getLatestSnapshot = vi.fn(() => null);
  const isMountedRef = { current: true } as RefObject<boolean>;

  const { result, unmount } = renderHook(() =>
    useEntryTitle({
      entryId: draftId,
      initialName,
      wasCreatedInThisSession: false,
      getLatestSnapshot,
      confirmServerEntryName,
      collaborationSnapshot: null,
      isMountedRef,
      ...(localDraft ? { localDraft } : {}),
    }),
  );

  return { result, confirmServerEntryName, unmount };
}

function changeTitle(result: { current: TitleHook }, value: string) {
  act(() => {
    result.current.handleNameChange({
      target: { value },
    } as ChangeEvent<HTMLInputElement>);
  });
}

async function flushSuccessfully(result: { current: TitleHook }) {
  await act(async () => {
    await result.current.flushLocalSave();
  });
}

beforeEach(() => {
  mocks.updateEntryTitle.mockReset().mockResolvedValue({ ok: true });
  mocks.getEntryTitle.mockReset().mockResolvedValue("Initial");
  mocks.getLocalDraft.mockReset();
  mocks.updateLocalDraftTitle.mockReset();
});

afterEach(cleanup);

describe("useEntryTitle", () => {
  it("keeps the existing server save path for regular entries", async () => {
    mocks.getEntryTitle.mockResolvedValue("Edited");
    const { result, confirmServerEntryName } = renderTitle();

    changeTitle(result, "Edited");
    await flushSuccessfully(result);

    expect(mocks.updateEntryTitle).toHaveBeenCalledWith(draftId, "Edited");
    expect(mocks.getEntryTitle).toHaveBeenCalledWith(draftId);
    expect(mocks.getLocalDraft).not.toHaveBeenCalled();
    expect(confirmServerEntryName).toHaveBeenCalledWith("Edited");
    expect(result.current.saveError).toBeNull();
  });

  it.each(["local", "creating"] as const)(
    "saves %s draft titles only in local metadata",
    async (status) => {
      mocks.getLocalDraft.mockResolvedValue(draftWithStatus(status));
      mocks.updateLocalDraftTitle.mockResolvedValue({
        ...draftWithStatus(status),
        title: "Local title",
      });
      const { result, confirmServerEntryName } = renderTitle({
        localDraft: { userId },
      });

      changeTitle(result, "Local title");
      await flushSuccessfully(result);

      expect(mocks.getLocalDraft).toHaveBeenCalledWith(userId, draftId);
      expect(mocks.updateLocalDraftTitle).toHaveBeenCalledWith(
        userId,
        draftId,
        "Local title",
      );
      expect(mocks.updateEntryTitle).not.toHaveBeenCalled();
      expect(mocks.getEntryTitle).not.toHaveBeenCalled();
      expect(confirmServerEntryName).not.toHaveBeenCalled();
      expect(result.current.saveError).toBeNull();
      expect(result.current.localSaveStatus).toBe("saved");
    },
  );

  it("uses the server path once the draft is created", async () => {
    mocks.getLocalDraft.mockResolvedValue(draftWithStatus("created"));
    mocks.getEntryTitle.mockResolvedValue("Server title");
    const { result, confirmServerEntryName } = renderTitle({
      localDraft: { userId },
    });

    changeTitle(result, "Server title");
    await flushSuccessfully(result);

    expect(mocks.getLocalDraft).toHaveBeenCalledWith(userId, draftId);
    expect(mocks.updateLocalDraftTitle).not.toHaveBeenCalled();
    expect(mocks.updateEntryTitle).toHaveBeenCalledWith(
      draftId,
      "Server title",
    );
    expect(mocks.getEntryTitle).toHaveBeenCalledWith(draftId);
    expect(confirmServerEntryName).toHaveBeenCalledWith("Server title");
    expect(result.current.saveError).toBeNull();
  });

  it("falls back to the server when creation wins the local write race", async () => {
    mocks.getLocalDraft
      .mockResolvedValueOnce(draftWithStatus("local"))
      .mockResolvedValueOnce(draftWithStatus("created"));
    mocks.updateLocalDraftTitle.mockRejectedValueOnce(
      new Error("Local draft is already created"),
    );
    mocks.getEntryTitle.mockResolvedValue("Late title");
    const { result, confirmServerEntryName } = renderTitle({
      localDraft: { userId },
    });

    changeTitle(result, "Late title");
    await flushSuccessfully(result);

    expect(mocks.getLocalDraft).toHaveBeenCalledTimes(2);
    expect(mocks.updateLocalDraftTitle).toHaveBeenCalledWith(
      userId,
      draftId,
      "Late title",
    );
    expect(mocks.updateEntryTitle).toHaveBeenCalledWith(
      draftId,
      "Late title",
    );
    expect(mocks.getEntryTitle).toHaveBeenCalledWith(draftId);
    expect(confirmServerEntryName).toHaveBeenCalledWith("Late title");
    expect(result.current.saveError).toBeNull();
    expect(result.current.localSaveStatus).toBe("saved");
  });

  it("keeps a local failure pending and retries without touching the server", async () => {
    mocks.getLocalDraft.mockResolvedValue(draftWithStatus("local"));
    mocks.updateLocalDraftTitle
      .mockRejectedValueOnce(new Error("IndexedDB write failed"))
      .mockResolvedValueOnce({
        ...draftWithStatus("local"),
        title: "Retried title",
      });
    const { result } = renderTitle({ localDraft: { userId } });

    changeTitle(result, "Retried title");
    await act(async () => {
      await expect(result.current.flushLocalSave()).rejects.toThrow(
        "IndexedDB write failed",
      );
    });

    expect(result.current.saveError).toBe(
      "Could not save your changes. Please try again.",
    );
    expect(result.current.localSaveStatus).toBe("unsaved");
    expect(mocks.updateEntryTitle).not.toHaveBeenCalled();

    await flushSuccessfully(result);

    expect(mocks.updateLocalDraftTitle).toHaveBeenCalledTimes(2);
    expect(mocks.updateEntryTitle).not.toHaveBeenCalled();
    expect(result.current.saveError).toBeNull();
    expect(result.current.localSaveStatus).toBe("saved");
  });

  it("reports a missing local draft without writing to the server", async () => {
    mocks.getLocalDraft.mockResolvedValue(null);
    const { result } = renderTitle({ localDraft: { userId } });

    changeTitle(result, "Missing draft title");
    await act(async () => {
      await expect(result.current.flushLocalSave()).rejects.toThrow(
        "Local draft not found.",
      );
    });

    expect(result.current.saveError).toBe("Local draft not found.");
    expect(mocks.updateLocalDraftTitle).not.toHaveBeenCalled();
    expect(mocks.updateEntryTitle).not.toHaveBeenCalled();
  });

  it("rejects an oversized draft title before reading or writing", async () => {
    mocks.getLocalDraft.mockResolvedValue(draftWithStatus("local"));
    const { result } = renderTitle({ localDraft: { userId } });

    changeTitle(result, "Valid");
    changeTitle(result, "x".repeat(101));
    await act(async () => {
      await expect(result.current.flushLocalSave()).rejects.toThrow();
    });

    expect(result.current.saveError).toBe(ENTRY_TITLE_TOO_LONG_MESSAGE);
    expect(mocks.getLocalDraft).not.toHaveBeenCalled();
    expect(mocks.updateLocalDraftTitle).not.toHaveBeenCalled();
    expect(mocks.updateEntryTitle).not.toHaveBeenCalled();
  });
});
