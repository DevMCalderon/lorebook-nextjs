// Pruebas de flush: debe guardar cambios hechos mientras un guardado está en
// vuelo y propagar el fallo si alguno de los guardados encadenados falla.
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { SaveQueueProvider } from "@/components/save-queue-provider";
import { useDebouncedSave } from "./use-debounced-save";

function dispatchBeforeUnload(): Event {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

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

  it("does not keep its own beforeunload listener outside the provider", () => {
    const save = vi.fn(async () => {});
    const { result, unmount } = renderHook(() =>
      useDebouncedSave(save, { delay: 60_000 }),
    );

    act(() => {
      result.current.scheduleSave();
    });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
    unmount();
  });

  it("registers pending saves for the centralized beforeunload warning", async () => {
    const save = vi.fn(async () => {});
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(SaveQueueProvider, null, children);
    const { result } = renderHook(
      () => useDebouncedSave(save, { delay: 60_000 }),
      { wrapper },
    );

    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
    act(() => {
      result.current.scheduleSave();
    });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => {
      await result.current.flush();
    });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
  });
});
