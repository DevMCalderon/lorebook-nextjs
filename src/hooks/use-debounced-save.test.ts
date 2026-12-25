// Pruebas de flush: debe guardar cambios hechos mientras un guardado está en
// vuelo y propagar el fallo si alguno de los guardados encadenados falla.
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useDebouncedSave } from "./use-debounced-save";

function createDeferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((promiseResolve, promiseReject) => {
    resolve = () => promiseResolve();
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

describe("useDebouncedSave", () => {
  it("keeps flushing changes made while a save is in flight", async () => {
    const firstSave = createDeferred();
    const secondSave = createDeferred();
    const save = vi.fn(() => Promise.resolve());
    save.mockImplementationOnce(() => firstSave.promise);
    save.mockImplementationOnce(() => secondSave.promise);

    const { result } = renderHook(() =>
      useDebouncedSave(save, { delay: 60_000 }),
    );

    let flushPromise!: Promise<void>;
    let hasResolved = false;
    act(() => {
      result.current.scheduleSave();
      flushPromise = result.current.flush();
      void flushPromise.then(() => {
        hasResolved = true;
      });
    });
    expect(save).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.scheduleSave();
    });

    await act(async () => {
      firstSave.resolve();
      await vi.waitFor(() => {
        expect(save).toHaveBeenCalledTimes(2);
      });
    });
    expect(hasResolved).toBe(false);

    await act(async () => {
      secondSave.resolve();
      await flushPromise;
    });

    expect(hasResolved).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.hasPendingChanges()).toBe(false);
    expect(result.current.status).toBe("saved");
  });

  it("rejects and keeps changes pending when a chained save fails", async () => {
    const firstSave = createDeferred();
    const secondSave = createDeferred();
    const onError = vi.fn();
    const save = vi.fn(() => Promise.resolve());
    save.mockImplementationOnce(() => firstSave.promise);
    save.mockImplementationOnce(() => secondSave.promise);

    const { result } = renderHook(() =>
      useDebouncedSave(save, { delay: 60_000, onError }),
    );

    let flushPromise!: Promise<void>;
    act(() => {
      result.current.scheduleSave();
      flushPromise = result.current.flush();
    });
    act(() => {
      result.current.scheduleSave();
    });

    await act(async () => {
      firstSave.resolve();
      await vi.waitFor(() => {
        expect(save).toHaveBeenCalledTimes(2);
      });
    });

    await act(async () => {
      secondSave.reject(new Error("Save failed"));
      await expect(flushPromise).rejects.toThrow("Save failed");
    });

    expect(onError).toHaveBeenCalledWith(new Error("Save failed"));
    expect(result.current.hasPendingChanges()).toBe(true);
    expect(result.current.status).toBe("unsaved");
  });
});
