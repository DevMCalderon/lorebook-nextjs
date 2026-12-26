// Pruebas de la cola pura de guardados: orden FIFO, pausa ante fallos y Reintento.
import { describe, expect, it, vi } from "vitest";
import {
  beginNextSaveTask,
  completeActiveSaveTask,
  createSaveQueueState,
  enqueueSaveTask,
  failActiveSaveTask,
  hasPendingSaveQueueWork,
  retryFailedSaveTask,
  type SaveQueueTask,
} from "./save-queue";

function makeTask(
  id: string,
  failureMessage = `Could not save ${id}.`,
): SaveQueueTask {
  return {
    id,
    run: vi.fn(async () => {}),
    failureMessage,
  };
}

describe("save queue", () => {
  it("starts idle without pending work", () => {
    const state = createSaveQueueState();

    expect(state).toEqual({
      status: "idle",
      active: null,
      pending: [],
      errorMessage: null,
    });
    expect(hasPendingSaveQueueWork(state)).toBe(false);
  });

  it("starts queued tasks in FIFO order and preserves the rest", () => {
    const first = makeTask("first");
    const second = makeTask("second");
    const third = makeTask("third");

    let state = createSaveQueueState();
    state = enqueueSaveTask(state, first);
    state = enqueueSaveTask(state, second);
    state = enqueueSaveTask(state, third);

    expect(hasPendingSaveQueueWork(state)).toBe(true);

    const started = beginNextSaveTask(state);
    expect(started.task).toBe(first);
    expect(started.state.status).toBe("saving");
    expect(started.state.active).toBe(first);
    expect(started.state.pending).toEqual([second, third]);

    const whileSaving = beginNextSaveTask(started.state);
    expect(whileSaving.task).toBeNull();
    expect(whileSaving.state).toBe(started.state);
  });

  it("ignores completion events for a task that is not active", () => {
    const active = makeTask("active");
    const stale = makeTask("stale");
    let state = enqueueSaveTask(createSaveQueueState(), active);
    state = beginNextSaveTask(state).state;

    expect(completeActiveSaveTask(state, stale.id)).toBe(state);
    expect(failActiveSaveTask(state, stale.id)).toBe(state);

    const completed = completeActiveSaveTask(state, active.id);
    expect(completed).toEqual({
      status: "idle",
      active: null,
      pending: [],
      errorMessage: null,
    });
  });

  it("pauses on failure, keeps later tasks queued, and retries the same task", () => {
    const failing = makeTask("failing", "Could not create the entry.");
    const later = makeTask("later");
    let state = createSaveQueueState();
    state = enqueueSaveTask(state, failing);
    state = enqueueSaveTask(state, later);
    state = beginNextSaveTask(state).state;

    const failed = failActiveSaveTask(state, failing.id);
    expect(failed.status).toBe("failed");
    expect(failed.active).toBe(failing);
    expect(failed.pending).toEqual([later]);
    expect(failed.errorMessage).toBe("Could not create the entry.");
    expect(hasPendingSaveQueueWork(failed)).toBe(true);
    expect(beginNextSaveTask(failed).task).toBeNull();

    const enqueuedWhileFailed = enqueueSaveTask(failed, makeTask("new"));
    expect(enqueuedWhileFailed.status).toBe("failed");
    expect(enqueuedWhileFailed.pending.map((task) => task.id)).toEqual([
      later.id,
      "new",
    ]);

    const retried = retryFailedSaveTask(enqueuedWhileFailed);
    expect(retried.task).toBe(failing);
    expect(retried.state).toEqual({
      status: "saving",
      active: failing,
      pending: enqueuedWhileFailed.pending,
      errorMessage: null,
    });

    const completed = completeActiveSaveTask(retried.state, failing.id);
    const next = beginNextSaveTask(completed);
    expect(next.task).toBe(later);
    expect(next.state.active).toBe(later);
    expect(next.state.pending.map((task) => task.id)).toEqual(["new"]);
  });

  it("keeps the same task active when a retry fails again", () => {
    const first = makeTask("first", "Could not create the entry.");
    const later = makeTask("later");
    let state = createSaveQueueState();
    state = enqueueSaveTask(state, first);
    state = enqueueSaveTask(state, later);
    state = beginNextSaveTask(state).state;
    state = failActiveSaveTask(state, first.id);

    const retried = retryFailedSaveTask(state);
    const failedAgain = failActiveSaveTask(retried.state, first.id);

    expect(failedAgain.status).toBe("failed");
    expect(failedAgain.active).toBe(first);
    expect(failedAgain.pending).toEqual([later]);
    expect(failedAgain.errorMessage).toBe("Could not create the entry.");
  });

  it("only retries when the queue is failed", () => {
    const first = makeTask("first");
    const idle = createSaveQueueState();
    expect(retryFailedSaveTask(idle)).toEqual({ state: idle, task: null });

    const saving = beginNextSaveTask(enqueueSaveTask(idle, first)).state;
    expect(retryFailedSaveTask(saving)).toEqual({ state: saving, task: null });
  });
});
