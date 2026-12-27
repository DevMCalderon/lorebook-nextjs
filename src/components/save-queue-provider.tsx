"use client";

// Proveedor global de guardados en segundo plano: ejecuta la cola FIFO, muestra
// el aviso con Retry y centraliza el beforeunload para tareas y hooks pendientes.
import { AlertTriangle, LoaderCircle } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { isRetryableSaveError } from "@/lib/save-errors";
import {
  beginNextSaveTask,
  completeActiveSaveTask,
  createSaveQueueState,
  enqueueSaveTask,
  failActiveSaveTask,
  hasPendingSaveQueueWork,
  retryFailedSaveTask,
  type SaveQueueState,
  type SaveQueueTask,
} from "@/lib/save-queue";

const DEFAULT_FAILURE_MESSAGE =
  "Could not save your changes. Please try again.";

export type EnqueueSaveOptions = {
  // Retry vuelve a ejecutar esta función: debe ser segura de repetir.
  run: () => Promise<void>;
  failureMessage?: string;
};

type SaveQueueAlertState = {
  message: string;
  retrying: boolean;
};

type SaveQueueNotice = {
  id: number;
  message: string;
};

type SaveQueueContextValue = {
  enqueueSave: (options: EnqueueSaveOptions) => void;
  retryFailedSave: () => void;
  registerPendingSave: (hasPendingChanges: () => boolean) => () => void;
};

const SaveQueueContext = createContext<SaveQueueContextValue>({
  enqueueSave: () => {},
  retryFailedSave: () => {},
  registerPendingSave: () => () => {},
});

export function SaveQueueProvider({ children }: { children: ReactNode }) {
  const queueRef = useRef<SaveQueueState>(createSaveQueueState());
  const mountedRef = useRef(true);
  const nextTaskIdRef = useRef(0);
  const nextNoticeIdRef = useRef(0);
  const pendingSourcesRef = useRef(new Set<() => boolean>());
  const pumpRef = useRef<() => void>(() => {});
  const [alertState, setAlertState] = useState<SaveQueueAlertState | null>(
    null,
  );
  const [notices, setNotices] = useState<SaveQueueNotice[]>([]);

  const publishQueueState = useCallback(
    (state: SaveQueueState, options: { keepAlert?: boolean } = {}) => {
      queueRef.current = state;
      if (!mountedRef.current) return;

      if (state.status === "failed") {
        setAlertState({
          message: state.errorMessage ?? DEFAULT_FAILURE_MESSAGE,
          retrying: false,
        });
        return;
      }

      if (options.keepAlert) {
        setAlertState((current) =>
          current ? { ...current, retrying: true } : current,
        );
        return;
      }

      setAlertState(null);
    },
    [],
  );

  const startTask = useCallback(
    (task: SaveQueueTask) => {
      void (async () => {
        try {
          await task.run();
        } catch (error) {
          if (!mountedRef.current) return;
          if (!isRetryableSaveError(error)) {
            // Un rechazo definitivo no bloquea las tareas siguientes, pero se
            // avisa al usuario en lugar de presentarlo como guardado. Cada
            // aviso se conserva hasta que el usuario lo descarte.
            nextNoticeIdRef.current += 1;
            const notice: SaveQueueNotice = {
              id: nextNoticeIdRef.current,
              message:
                error instanceof Error && error.message.trim().length > 0
                  ? error.message
                  : DEFAULT_FAILURE_MESSAGE,
            };
            setNotices((current) => [...current, notice]);
            publishQueueState(
              completeActiveSaveTask(queueRef.current, task.id),
            );
            pumpRef.current();
            return;
          }
          // El fallo no se silencia: pausa la cola y alimenta el aviso global.
          publishQueueState(failActiveSaveTask(queueRef.current, task.id));
          return;
        }

        if (!mountedRef.current) return;
        publishQueueState(completeActiveSaveTask(queueRef.current, task.id));
        pumpRef.current();
      })();
    },
    [publishQueueState],
  );

  const pumpQueue = useCallback(() => {
    const step = beginNextSaveTask(queueRef.current);
    if (!step.task) return;

    publishQueueState(step.state);
    startTask(step.task);
  }, [publishQueueState, startTask]);

  const enqueueSave = useCallback(
    ({ run, failureMessage: taskFailureMessage }: EnqueueSaveOptions) => {
      nextTaskIdRef.current += 1;
      const resolvedFailureMessage =
        taskFailureMessage && taskFailureMessage.trim().length > 0
          ? taskFailureMessage
          : DEFAULT_FAILURE_MESSAGE;
      const task: SaveQueueTask = {
        id: String(nextTaskIdRef.current),
        run,
        failureMessage: resolvedFailureMessage,
      };

      queueRef.current = enqueueSaveTask(queueRef.current, task);
      pumpQueue();
    },
    [pumpQueue],
  );

  const retryFailedSave = useCallback(() => {
    const step = retryFailedSaveTask(queueRef.current);
    if (!step.task) return;

    publishQueueState(step.state, { keepAlert: true });
    startTask(step.task);
  }, [publishQueueState, startTask]);

  const registerPendingSave = useCallback(
    (hasPendingChanges: () => boolean) => {
      pendingSourcesRef.current.add(hasPendingChanges);
      return () => {
        pendingSourcesRef.current.delete(hasPendingChanges);
      };
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    pumpRef.current = pumpQueue;
  }, [pumpQueue]);

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      const queueHasPendingWork = hasPendingSaveQueueWork(queueRef.current);
      let sourceHasPendingChanges = false;

      for (const hasPendingChanges of pendingSourcesRef.current) {
        if (hasPendingChanges()) {
          sourceHasPendingChanges = true;
          break;
        }
      }

      if (!queueHasPendingWork && !sourceHasPendingChanges) return;

      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  // Las acciones se mantienen estables para que los hooks que solo registran
  // pendientes no se vuelvan a suscribir cuando cambia el aviso.
  const contextValue = useMemo<SaveQueueContextValue>(
    () => ({
      enqueueSave,
      retryFailedSave,
      registerPendingSave,
    }),
    [enqueueSave, retryFailedSave, registerPendingSave],
  );

  return (
    <SaveQueueContext.Provider value={contextValue}>
      {children}
      {alertState ? (
        <div
          role="alert"
          aria-busy={alertState.retrying}
          className="fixed inset-x-4 bottom-4 z-[60] mx-auto flex max-w-md items-start gap-3 rounded-lg border border-border bg-background p-4 text-sm shadow-lg"
        >
          {alertState.retrying ? (
            <LoaderCircle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 animate-spin"
            />
          ) : (
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
          )}
          <p className="min-w-0 flex-1 break-words">{alertState.message}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={alertState.retrying}
            onClick={retryFailedSave}
          >
            {alertState.retrying ? "Retrying..." : "Retry"}
          </Button>
        </div>
      ) : notices.length > 0 ? (
        <div className="fixed inset-x-4 bottom-4 z-[60] mx-auto flex max-w-md flex-col gap-2">
          {notices.map((notice) => (
            <div
              key={notice.id}
              role="alert"
              className="flex items-start gap-3 rounded-lg border border-border bg-background p-4 text-sm shadow-lg"
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-destructive"
              />
              <p className="min-w-0 flex-1 break-words">{notice.message}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setNotices((current) =>
                    current.filter((item) => item.id !== notice.id),
                  )
                }
              >
                Dismiss
              </Button>
            </div>
          ))}
        </div>
      ) : null}
    </SaveQueueContext.Provider>
  );
}

export function useSaveQueue() {
  return useContext(SaveQueueContext);
}
