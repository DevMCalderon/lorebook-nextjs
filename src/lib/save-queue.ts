// Cola pura de guardados FIFO: ordena tareas, pausa ante un fallo y permite
// reintentar la tarea fallida sin conocer React, red ni temporizadores.

export type SaveQueueTask = {
  id: string;
  run: () => Promise<void>;
  failureMessage: string;
};

export type SaveQueueStatus = "idle" | "saving" | "failed";

export type SaveQueueState = {
  status: SaveQueueStatus;
  active: SaveQueueTask | null;
  pending: readonly SaveQueueTask[];
  errorMessage: string | null;
};

export type SaveQueueStep = {
  state: SaveQueueState;
  task: SaveQueueTask | null;
};

export function createSaveQueueState(): SaveQueueState {
  return {
    status: "idle",
    active: null,
    pending: [],
    errorMessage: null,
  };
}

export function enqueueSaveTask(
  state: SaveQueueState,
  task: SaveQueueTask,
): SaveQueueState {
  return {
    ...state,
    pending: [...state.pending, task],
  };
}

export function beginNextSaveTask(state: SaveQueueState): SaveQueueStep {
  if (state.status !== "idle" || state.pending.length === 0) {
    return { state, task: null };
  }

  const [active, ...pending] = state.pending;
  return {
    state: {
      status: "saving",
      active,
      pending,
      errorMessage: null,
    },
    task: active,
  };
}

export function completeActiveSaveTask(
  state: SaveQueueState,
  taskId: string,
): SaveQueueState {
  if (state.status !== "saving" || state.active?.id !== taskId) {
    return state;
  }

  return {
    status: "idle",
    active: null,
    pending: state.pending,
    errorMessage: null,
  };
}

export function failActiveSaveTask(
  state: SaveQueueState,
  taskId: string,
): SaveQueueState {
  if (state.status !== "saving" || state.active?.id !== taskId) {
    return state;
  }

  return {
    ...state,
    status: "failed",
    errorMessage: state.active.failureMessage,
  };
}

export function retryFailedSaveTask(state: SaveQueueState): SaveQueueStep {
  if (state.status !== "failed" || !state.active) {
    return { state, task: null };
  }

  return {
    state: {
      ...state,
      status: "saving",
      errorMessage: null,
    },
    task: state.active,
  };
}

export function hasPendingSaveQueueWork(state: SaveQueueState): boolean {
  return state.status !== "idle" || state.pending.length > 0;
}
