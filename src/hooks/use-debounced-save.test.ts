// Pruebas de flush y del handoff al desmontar: debe guardar cambios hechos
// mientras un guardado está en vuelo, entregar pendientes a la cola global y
// propagar fallos para que el proveedor muestre Retry.
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SaveQueueProvider,
  useSaveQueue,
} from "@/components/save-queue-provider";
import { NonRetryableSaveError } from "@/lib/save-errors";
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

type DebouncedSaveApi = ReturnType<typeof useDebouncedSave>;
type DebouncedSaveOptions = NonNullable<Parameters<typeof useDebouncedSave>[1]>;

function renderDebouncedSave(
  save: () => Promise<void>,
  options: DebouncedSaveOptions = {},
) {
  let current: DebouncedSaveApi | null = null;

  function SaveProbe() {
    current = useDebouncedSave(save, options);
    return null;
  }

  const view = render(
    createElement(SaveQueueProvider, null, createElement(SaveProbe)),
  );

  return {
    get current(): DebouncedSaveApi {
      if (!current) throw new Error("The save probe is not mounted.");
      return current;
    },
    unmountSave() {
      // Se quita solo el hook: el proveedor debe seguir montado para ejecutar la
      // tarea entregada y mostrar el aviso global si falla.
      view.rerender(createElement(SaveQueueProvider, null, null));
    },
  };
}

afterEach(cleanup);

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

  it("hands off a pending save on unmount after the in-flight save", async () => {
    const firstSave = createDeferred();
    const secondSave = createDeferred();
    const save = vi.fn(() => Promise.resolve());
    save.mockImplementationOnce(() => firstSave.promise);
    save.mockImplementationOnce(() => secondSave.promise);

    const harness = renderDebouncedSave(save, { delay: 10 });
    act(() => {
      harness.current.scheduleSave();
    });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    act(() => {
      harness.current.scheduleSave();
    });
    harness.unmountSave();
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstSave.resolve();
      await firstSave.promise;
      await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    });

    await act(async () => {
      secondSave.resolve();
      await secondSave.promise;
    });

    await vi.waitFor(() =>
      expect(dispatchBeforeUnload().defaultPrevented).toBe(false),
    );
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("retries a handed-off save from the global alert after unmount", async () => {
    const onError = vi.fn();
    let attempts = 0;
    const save = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("Offline");
    });
    const harness = renderDebouncedSave(save, { delay: 60_000, onError });

    act(() => {
      harness.current.scheduleSave();
    });
    harness.unmountSave();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Could not save your changes. Please try again.",
    );
    expect(save).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
    expect(onError).not.toHaveBeenCalled();
  });

  it("retries after an in-flight save fails following unmount", async () => {
    const firstSave = createDeferred();
    const onError = vi.fn();
    let attempts = 0;
    const save = vi.fn(() => {
      attempts += 1;
      if (attempts === 1) return firstSave.promise;
      if (attempts === 2) return Promise.reject(new Error("Offline"));
      return Promise.resolve();
    });
    const harness = renderDebouncedSave(save, { delay: 10, onError });

    act(() => {
      harness.current.scheduleSave();
    });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    harness.unmountSave();
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstSave.reject(new Error("First failure"));
      await firstSave.promise.catch(() => undefined);
      await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    });

    await screen.findByRole("alert");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(onError).toHaveBeenCalledTimes(1);
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
  });

  it("does not repeat an in-flight save that succeeds after unmount", async () => {
    const firstSave = createDeferred();
    const save = vi.fn(() => firstSave.promise);
    const harness = renderDebouncedSave(save, { delay: 10 });

    act(() => {
      harness.current.scheduleSave();
    });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    harness.unmountSave();
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstSave.resolve();
      await firstSave.promise;
    });

    await vi.waitFor(() =>
      expect(dispatchBeforeUnload().defaultPrevented).toBe(false),
    );
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not pause the queue for a non-retryable handed-off error", async () => {
    class ValidationError extends Error {}
    const onError = vi.fn();
    const save = vi.fn(async () => {
      throw new ValidationError("Title is invalid");
    });
    const harness = renderDebouncedSave(save, {
      delay: 60_000,
      onError,
      isRetryableError: (error) => !(error instanceof ValidationError),
    });

    act(() => {
      harness.current.scheduleSave();
    });
    harness.unmountSave();

    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(dispatchBeforeUnload().defaultPrevented).toBe(false),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });

  it("runs the next queued task after discarding a definitive handed-off error", async () => {
    const firstSave = createDeferred();
    const save = vi.fn(() => firstSave.promise);
    const onError = vi.fn();
    const nextTask = vi.fn(async () => {});
    let saveApi: DebouncedSaveApi | null = null;
    let queueApi: ReturnType<typeof useSaveQueue> | null = null;

    function SaveProbe() {
      saveApi = useDebouncedSave(save, { delay: 60_000, onError });
      return null;
    }
    function QueueProbe() {
      queueApi = useSaveQueue();
      return null;
    }

    const view = render(
      createElement(SaveQueueProvider, null, [
        createElement(QueueProbe, { key: "queue" }),
        createElement(SaveProbe, { key: "save" }),
      ]),
    );

    act(() => {
      saveApi!.scheduleSave();
    });
    view.rerender(
      createElement(SaveQueueProvider, null, [
        createElement(QueueProbe, { key: "queue" }),
      ]),
    );
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    act(() => {
      queueApi!.enqueueSave({ run: nextTask });
    });
    expect(nextTask).not.toHaveBeenCalled();

    await act(async () => {
      firstSave.reject(new NonRetryableSaveError("Scene not found."));
      await firstSave.promise.catch(() => undefined);
      await vi.waitFor(() => expect(nextTask).toHaveBeenCalledTimes(1));
    });

    await vi.waitFor(() =>
      expect(dispatchBeforeUnload().defaultPrevented).toBe(false),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });

  it("skips a stale handoff retry when a newer save uses the same key", async () => {
    let persistedTitle = "Initial";
    let staleAttempts = 0;
    const staleSave = vi.fn(async () => {
      staleAttempts += 1;
      if (staleAttempts === 1) throw new Error("Offline");
      persistedTitle = "First";
    });
    const currentSave = vi.fn(async () => {
      persistedTitle = "Last";
    });
    const saveKey = "entry-title:coordination-test";
    let staleApi: DebouncedSaveApi | null = null;
    let currentApi: DebouncedSaveApi | null = null;

    function StaleProbe() {
      staleApi = useDebouncedSave(staleSave, { delay: 60_000, saveKey });
      return null;
    }
    function CurrentProbe() {
      currentApi = useDebouncedSave(currentSave, { delay: 10, saveKey });
      return null;
    }

    const view = render(
      createElement(SaveQueueProvider, null, createElement(StaleProbe)),
    );
    act(() => staleApi!.scheduleSave());
    view.rerender(createElement(SaveQueueProvider, null, null));

    await screen.findByRole("alert");
    expect(staleSave).toHaveBeenCalledTimes(1);

    view.rerender(
      createElement(SaveQueueProvider, null, createElement(CurrentProbe)),
    );
    act(() => currentApi!.scheduleSave());
    await vi.waitFor(() => expect(currentSave).toHaveBeenCalledTimes(1));
    expect(persistedTitle).toBe("Last");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(staleSave).toHaveBeenCalledTimes(1);
    expect(persistedTitle).toBe("Last");
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
  });

  it("keeps the unload warning while a superseded handoff waits for its in-flight save", async () => {
    const firstSave = createDeferred();
    const saveA = vi.fn(() => firstSave.promise);
    const saveB = vi.fn(async () => {});
    const saveKey = "entry-title:in-flight-superseded";
    let blockerAttempts = 0;
    const blocker = vi.fn(async () => {
      blockerAttempts += 1;
      if (blockerAttempts === 1) throw new Error("Paused");
    });
    let queueApi: ReturnType<typeof useSaveQueue> | null = null;
    let apiA: DebouncedSaveApi | null = null;
    let apiB: DebouncedSaveApi | null = null;

    function QueueProbe() {
      queueApi = useSaveQueue();
      return null;
    }
    function ProbeA() {
      apiA = useDebouncedSave(saveA, { delay: 10, saveKey });
      return null;
    }
    function ProbeB() {
      apiB = useDebouncedSave(saveB, { delay: 10, saveKey });
      return null;
    }

    const view = render(
      createElement(SaveQueueProvider, null, [
        createElement(QueueProbe, { key: "queue" }),
        createElement(ProbeA, { key: "a" }),
      ]),
    );

    act(() => {
      queueApi!.enqueueSave({ run: blocker });
    });
    await screen.findByRole("alert");

    act(() => {
      apiA!.scheduleSave();
    });
    await vi.waitFor(() => expect(saveA).toHaveBeenCalledTimes(1));

    view.rerender(
      createElement(SaveQueueProvider, null, [
        createElement(QueueProbe, { key: "queue" }),
      ]),
    );
    view.rerender(
      createElement(SaveQueueProvider, null, [
        createElement(QueueProbe, { key: "queue" }),
        createElement(ProbeB, { key: "b" }),
      ]),
    );
    act(() => {
      apiB!.scheduleSave();
    });
    await vi.waitFor(() => expect(saveB).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => expect(blocker).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
    expect(saveA).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstSave.resolve();
      await firstSave.promise;
    });

    await vi.waitFor(() =>
      expect(dispatchBeforeUnload().defaultPrevented).toBe(false),
    );
    expect(saveA).toHaveBeenCalledTimes(1);
    expect(saveB).toHaveBeenCalledTimes(1);
  });
});
