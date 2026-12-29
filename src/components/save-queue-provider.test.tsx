// Pruebas del proveedor de guardados: orden, aviso global con Retry y aviso
// centralizado al cerrar la pestaña.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NonRetryableSaveError } from "@/lib/save-errors";
import { SaveQueueProvider, useSaveQueue } from "./save-queue-provider";

function createDeferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function renderQueue() {
  let queue: ReturnType<typeof useSaveQueue> | null = null;
  function Probe() {
    const actions = useSaveQueue();
    useEffect(() => {
      queue = actions;
    }, [actions]);
    return null;
  }

  render(
    <SaveQueueProvider>
      <Probe />
    </SaveQueueProvider>,
  );

  return () => {
    if (!queue) throw new Error("Queue probe did not mount.");
    return queue;
  };
}

function dispatchBeforeUnload(): Event {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

afterEach(cleanup);

describe("SaveQueueProvider", () => {
  it("runs queued saves in FIFO order without showing an alert on success", async () => {
    const firstDeferred = createDeferred();
    const secondDeferred = createDeferred();
    const started: string[] = [];
    const first = vi.fn(() => {
      started.push("first");
      return firstDeferred.promise;
    });
    const second = vi.fn(() => {
      started.push("second");
      return secondDeferred.promise;
    });
    const getQueue = renderQueue();

    act(() => {
      getQueue().enqueueSave({ run: first });
      getQueue().enqueueSave({ run: second });
    });

    await waitFor(() => expect(started).toEqual(["first"]));
    expect(second).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      firstDeferred.resolve();
      await firstDeferred.promise;
    });
    await waitFor(() => expect(started).toEqual(["first", "second"]));

    await act(async () => {
      secondDeferred.resolve();
      await secondDeferred.promise;
    });
    await waitFor(() => expect(dispatchBeforeUnload().defaultPrevented).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("pauses on failure, shows Retry, and resumes queued saves after retrying", async () => {
    let firstAttempts = 0;
    const first = vi.fn(async () => {
      firstAttempts += 1;
      if (firstAttempts === 1) throw new Error("Offline");
    });
    const second = vi.fn(async () => {});
    const getQueue = renderQueue();

    act(() => {
      getQueue().enqueueSave({
        run: first,
        failureMessage: "Could not create the entry. Please try again.",
      });
      getQueue().enqueueSave({ run: second });
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Could not create the entry. Please try again.",
    );
    expect(second).not.toHaveBeenCalled();
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(first).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
  });

  it("shows Retry progress and keeps the alert visible when Retry fails again", async () => {
    const retryDeferred = createDeferred();
    let attempts = 0;
    const failing = vi.fn(() => {
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error("Offline"));
      return retryDeferred.promise;
    });
    const getQueue = renderQueue();

    act(() => {
      getQueue().enqueueSave({
        run: failing,
        failureMessage: "Could not save your changes. Please try again.",
      });
    });

    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(failing).toHaveBeenCalledTimes(2));

    const retryingAlert = screen.getByRole("alert");
    expect(retryingAlert.getAttribute("aria-busy")).toBe("true");
    expect(retryingAlert.textContent).toContain(
      "Could not save your changes. Please try again.",
    );
    const retryingButton = screen.getByRole<HTMLButtonElement>("button", {
      name: "Retrying...",
    });
    expect(retryingButton.disabled).toBe(true);

    await act(async () => {
      retryDeferred.reject(new Error("Still offline"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const failedAlert = screen.getByRole("alert");
    expect(failedAlert.getAttribute("aria-busy")).toBe("false");
    expect(failedAlert.textContent).toContain(
      "Could not save your changes. Please try again.",
    );
    const retryButton = screen.getByRole<HTMLButtonElement>("button", {
      name: "Retry",
    });
    expect(retryButton.disabled).toBe(false);
  });

  it("continues the queue and shows a dismissible notice after a definitive error", async () => {
    const failingSave = vi.fn(async () => {
      throw new NonRetryableSaveError("This entry is too large to sync");
    });
    const nextSave = vi.fn(async () => {});
    const getQueue = renderQueue();

    act(() => {
      getQueue().enqueueSave({ run: failingSave });
      getQueue().enqueueSave({ run: nextSave });
    });

    await waitFor(() => expect(nextSave).toHaveBeenCalledTimes(1));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This entry is too large to sync");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await waitFor(() =>
      expect(dispatchBeforeUnload().defaultPrevented).toBe(false),
    );
  });

  it("keeps earlier notices until dismissed when several tasks fail definitively", async () => {
    const firstFailure = vi.fn(async () => {
      throw new NonRetryableSaveError("First failure");
    });
    const secondFailure = vi.fn(async () => {
      throw new NonRetryableSaveError("Second failure");
    });
    const getQueue = renderQueue();

    act(() => {
      getQueue().enqueueSave({ run: firstFailure });
      getQueue().enqueueSave({ run: secondFailure });
    });

    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    const alerts = screen.getAllByRole("alert");
    expect(alerts[0].textContent).toContain("First failure");
    expect(alerts[1].textContent).toContain("Second failure");

    fireEvent.click(screen.getAllByRole("button", { name: "Dismiss" })[0]);
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert").textContent).toContain("Second failure");

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("shows definitive notices while a retryable alert is active", async () => {
    let attempts = 0;
    const retryableSave = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("Offline");
    });
    const definitiveSave = vi.fn(async () => {
      throw new NonRetryableSaveError("Definitive failure");
    });
    const getQueue = renderQueue();

    act(() => {
      getQueue().enqueueSave({ run: definitiveSave });
    });
    await screen.findByText("Definitive failure");

    act(() => {
      getQueue().enqueueSave({
        run: retryableSave,
        failureMessage: "Could not save your changes. Please try again.",
      });
    });
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));

    const alerts = screen.getAllByRole("alert");
    expect(
      alerts.some((alert) => alert.textContent?.includes("Definitive failure")),
    ).toBe(true);
    expect(
      alerts.some((alert) =>
        alert.textContent?.includes(
          "Could not save your changes. Please try again.",
        ),
      ),
    ).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert").textContent).toContain(
      "Could not save your changes. Please try again.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(retryableSave).toHaveBeenCalledTimes(2);
  });

  it("uses the generic message when a save throws synchronously without one", async () => {
    const throwingSave = vi.fn((): Promise<void> => {
      throw new Error("Unexpected failure");
    });
    const getQueue = renderQueue();

    act(() => {
      getQueue().enqueueSave({ run: throwingSave });
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Could not save your changes. Please try again.",
    );
  });

  it("falls back to the generic message when failureMessage is empty", async () => {
    const rejectingSave = vi.fn(async () => {
      throw new Error("Offline");
    });
    const getQueue = renderQueue();

    act(() => {
      getQueue().enqueueSave({
        run: rejectingSave,
        failureMessage: "",
      });
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Could not save your changes. Please try again.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("warns before unload while the queue has pending work", async () => {
    const deferred = createDeferred();
    const getQueue = renderQueue();

    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
    act(() => {
      getQueue().enqueueSave({ run: () => deferred.promise });
    });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });
    await waitFor(() =>
      expect(dispatchBeforeUnload().defaultPrevented).toBe(false),
    );
  });

  it("warns for registered pending sources and stops when they unregister", () => {
    let hasPendingChanges = false;

    function PendingSource() {
      const { registerPendingSave } = useSaveQueue();
      useEffect(
        () => registerPendingSave(() => hasPendingChanges),
        [registerPendingSave],
      );
      return null;
    }

    function Harness({ showSource }: { showSource: boolean }) {
      return (
        <SaveQueueProvider>
          {showSource ? <PendingSource /> : null}
        </SaveQueueProvider>
      );
    }

    const view = render(<Harness showSource />);
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    hasPendingChanges = true;
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    hasPendingChanges = false;
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    view.rerender(<Harness showSource={false} />);
    hasPendingChanges = true;
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
  });
});
