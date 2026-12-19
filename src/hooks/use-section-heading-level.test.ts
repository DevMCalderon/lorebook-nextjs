// Pruebas del estado del nivel de heading: guardado optimista, error de la
// Server Action, rechazo de la petición y elección del mismo nivel.
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateSectionHeadingLevel } from "@/app/entries/actions/user-preference-actions";
import { SECTION_HEADING_LEVEL_SAVE_ERROR } from "@/lib/section-heading-levels";
import { useSectionHeadingLevel } from "./use-section-heading-level";

vi.mock("@/app/entries/actions/user-preference-actions", () => ({
  updateSectionHeadingLevel: vi.fn(),
}));

const updateSectionHeadingLevelMock = vi.mocked(updateSectionHeadingLevel);

describe("useSectionHeadingLevel", () => {
  beforeEach(() => {
    updateSectionHeadingLevelMock.mockReset();
  });

  it("keeps the new level and stops saving when the save succeeds", async () => {
    updateSectionHeadingLevelMock.mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useSectionHeadingLevel(4));

    let pendingSave = Promise.resolve();
    act(() => {
      pendingSave = result.current.changeLevel(2);
    });

    expect(result.current.level).toBe(2);
    expect(result.current.isSaving).toBe(true);

    await act(async () => {
      await pendingSave;
    });

    expect(result.current.level).toBe(2);
    expect(result.current.isSaving).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("restores the previous level and shows the action error when it fails", async () => {
    updateSectionHeadingLevelMock.mockResolvedValueOnce({
      ok: false,
      error: "The server rejected the change.",
    });
    const { result } = renderHook(() => useSectionHeadingLevel(4));

    await act(async () => {
      await result.current.changeLevel(2);
    });

    expect(result.current.level).toBe(4);
    expect(result.current.isSaving).toBe(false);
    expect(result.current.error).toBe("The server rejected the change.");
  });

  it("restores the level and stops saving when the request rejects", async () => {
    updateSectionHeadingLevelMock.mockRejectedValueOnce(
      new Error("Network error"),
    );
    const { result } = renderHook(() => useSectionHeadingLevel(4));

    await act(async () => {
      await result.current.changeLevel(2);
    });

    expect(result.current.level).toBe(4);
    expect(result.current.isSaving).toBe(false);
    expect(result.current.error).toBe(SECTION_HEADING_LEVEL_SAVE_ERROR);
  });

  it("does nothing when choosing the current level", async () => {
    const { result } = renderHook(() => useSectionHeadingLevel(4));

    await act(async () => {
      await result.current.changeLevel(4);
    });

    expect(updateSectionHeadingLevelMock).not.toHaveBeenCalled();
    expect(result.current.isSaving).toBe(false);
  });
});
