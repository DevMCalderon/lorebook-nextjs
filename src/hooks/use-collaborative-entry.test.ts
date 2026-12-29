// Pruebas del ciclo React de la sesión colaborativa: handoff al desmontar,
// limpieza, Retry desde la cola global y aviso centralizado de cierre.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SaveQueueProvider } from "@/components/save-queue-provider";
import { EntryCollaborationClient } from "@/lib/collaboration/client-session";
import { NonRetryableSaveError } from "@/lib/save-errors";
import { useCollaborativeEntry } from "./use-collaborative-entry";

const options = {
  entryId: "entry-1",
  initialYdocState: null,
  initialContent: [],
  initialVersion: 0,
  initialGeneration: 0,
  initialName: "Entry",
  accountName: null,
  pollIntervalMs: 60_000,
};

function dispatchBeforeUnload(): Event {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

async function flushReleaseTimer() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function stubClient() {
  const pending = { value: false };
  const start = vi
    .spyOn(EntryCollaborationClient.prototype, "start")
    .mockResolvedValue();
  const stop = vi
    .spyOn(EntryCollaborationClient.prototype, "stop")
    .mockImplementation(() => {});
  const detach = vi
    .spyOn(EntryCollaborationClient.prototype, "detach")
    .mockImplementation(() => {});
  const release = vi
    .spyOn(EntryCollaborationClient.prototype, "release")
    .mockResolvedValue();
  const hasPendingSyncWork = vi
    .spyOn(EntryCollaborationClient.prototype, "hasPendingSyncWork")
    .mockImplementation(() => pending.value);
  const flush = vi
    .spyOn(EntryCollaborationClient.prototype, "flush")
    .mockResolvedValue();
  const retry = vi
    .spyOn(EntryCollaborationClient.prototype, "retry")
    .mockResolvedValue();

  return {
    start,
    stop,
    detach,
    release,
    hasPendingSyncWork,
    flush,
    retry,
    pending,
  };
}

function renderCollaborativeHook({ strict = false } = {}) {
  let current: ReturnType<typeof useCollaborativeEntry> | null = null;

  function Probe() {
    current = useCollaborativeEntry(options);
    return null;
  }

  const view = render(createElement(SaveQueueProvider, null, createElement(Probe)), {
    reactStrictMode: strict,
  });

  return {
    get current(): ReturnType<typeof useCollaborativeEntry> {
      if (!current) throw new Error("The collaboration probe is not mounted.");
      return current;
    },
    unmountHook() {
      view.rerender(createElement(SaveQueueProvider, null, null));
    },
  };
}

afterEach(async () => {
  cleanup();
  await flushReleaseTimer();
  vi.restoreAllMocks();
});

describe("useCollaborativeEntry", () => {
  it("conserva el flujo normal montado y solo detiene al desmontar sin pendientes", async () => {
    const client = stubClient();
    const harness = renderCollaborativeHook();

    expect(client.start).toHaveBeenCalledOnce();
    await act(async () => {
      await harness.current.flush();
      await harness.current.retry();
    });
    expect(client.flush).toHaveBeenCalledOnce();
    expect(client.retry).toHaveBeenCalledOnce();
    expect(client.release).not.toHaveBeenCalled();

    harness.unmountHook();
    expect(client.stop).not.toHaveBeenCalled();
    await flushReleaseTimer();

    expect(client.stop).toHaveBeenCalledOnce();
    expect(client.detach).not.toHaveBeenCalled();
    expect(client.release).not.toHaveBeenCalled();
  });

  it("entrega a la cola global los cambios pendientes al desmontar", async () => {
    const client = stubClient();
    client.pending.value = true;
    const harness = renderCollaborativeHook();

    harness.unmountHook();
    expect(client.release).not.toHaveBeenCalled();

    await flushReleaseTimer();

    expect(client.detach).toHaveBeenCalledOnce();
    expect(client.release).toHaveBeenCalledOnce();
    expect(client.stop).not.toHaveBeenCalled();
  });

  it("cancela el handoff si Strict Mode vuelve a montar la sesión", async () => {
    const client = stubClient();
    client.pending.value = true;
    const harness = renderCollaborativeHook({ strict: true });
    expect(client.start).toHaveBeenCalledTimes(2);

    await flushReleaseTimer();
    expect(client.detach).not.toHaveBeenCalled();
    expect(client.release).not.toHaveBeenCalled();
    expect(client.stop).not.toHaveBeenCalled();

    harness.unmountHook();
    await flushReleaseTimer();

    expect(client.release).toHaveBeenCalledOnce();
  });

  it("mantiene el cliente y ofrece Retry cuando falla el envío al desmontar", async () => {
    const client = stubClient();
    client.pending.value = true;
    client.release
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce();
    const harness = renderCollaborativeHook();

    harness.unmountHook();
    await flushReleaseTimer();

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(client.release).toHaveBeenCalledOnce();
    expect(client.stop).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => {
      expect(client.release).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    expect(client.stop).not.toHaveBeenCalled();
  });

  it("avisa sin bloquear la cola cuando el servidor rechaza el cambio", async () => {
    const client = stubClient();
    client.pending.value = true;
    client.release.mockRejectedValueOnce(
      new NonRetryableSaveError("This entry is too large to sync"),
    );
    const harness = renderCollaborativeHook();

    harness.unmountHook();
    await flushReleaseTimer();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This entry is too large to sync");
    expect(client.stop).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("mantiene el aviso de cierre mientras espera el traspaso a la cola", async () => {
    const client = stubClient();
    client.pending.value = true;
    const harness = renderCollaborativeHook();

    harness.unmountHook();
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    await flushReleaseTimer();
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("avisa antes de cerrar mientras haya cambios colaborativos pendientes", () => {
    const client = stubClient();
    renderCollaborativeHook();

    client.pending.value = false;
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    client.pending.value = true;
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    client.pending.value = false;
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
  });
});
