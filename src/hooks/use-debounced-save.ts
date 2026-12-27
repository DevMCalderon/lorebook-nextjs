"use client";

// Autosave con debounce: al desmontar entrega pendientes a la cola global y
// descarta los fallos definitivos para no bloquear otros recursos.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSaveQueue } from "@/components/save-queue-provider";
import { isRetryableSaveError } from "@/lib/save-errors";

export type SaveStatus = "idle" | "unsaved" | "saving" | "saved";

type Options = {
  delay?: number;
  onError?: (error: unknown) => void;
  // Debe permanecer estable mientras viva el hook: identifica el recurso para
  // que una instancia nueva invalide tareas viejas de guardado pendientes.
  saveKey?: string;
  isRetryableError?: (error: unknown) => boolean;
};

let lastSaveVersion = 0;
const latestSaveVersionByKey = new Map<string, number>();

function nextSaveVersion(): number {
  lastSaveVersion += 1;
  return lastSaveVersion;
}

export function useDebouncedSave(
  save: () => Promise<void>,
  { delay = 1500, onError, saveKey, isRetryableError }: Options = {},
) {
  const { enqueueSave, registerPendingSave } = useSaveQueue();
  const [status, setStatus] = useState<SaveStatus>("idle");
  const saveRef = useRef(save);
  const onErrorRef = useRef(onError);
  const saveKeyRef = useRef(saveKey);
  const isRetryableErrorRef = useRef(
    isRetryableError ?? isRetryableSaveError,
  );
  const saveVersionRef = useRef<number | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef(false);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const mountedRef = useRef(true);

  // Siempre guardamos la versión más reciente. Así los timers y el desmontaje
  // no se quedan con un closure viejo.
  useEffect(() => {
    saveRef.current = save;
    onErrorRef.current = onError;
    saveKeyRef.current = saveKey;
    isRetryableErrorRef.current = isRetryableError ?? isRetryableSaveError;
  });

  const clearTimer = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const runSave = useCallback(async () => {
    clearTimer();

    // Esperamos a cualquier guardado en vuelo antes de empezar otro. Si no,
    // dos escrituras podrían llegar al servidor en distinto orden y la más
    // vieja pisaría a la más nueva.
    while (inFlightRef.current) {
      try {
        await inFlightRef.current;
      } catch {
        // El error ya se reportó; el guardado nuevo puede reintentar.
      }
    }

    // Otro guardado pudo terminar mientras esperábamos y ya haber escrito lo
    // último. Si no hay nada nuevo, no hace falta repetir la escritura.
    if (!pendingRef.current && !timeoutRef.current) return;

    clearTimer();
    pendingRef.current = false;

    const saveKey = saveKeyRef.current;
    const saveVersion = saveVersionRef.current;

    if (mountedRef.current) setStatus("saving");

    const savePromise = (async () => {
      await saveRef.current();
    })();

    inFlightRef.current = savePromise;

    try {
      await savePromise;
      if (
        saveKey !== undefined &&
        saveVersion !== null &&
        latestSaveVersionByKey.get(saveKey) === saveVersion
      ) {
        latestSaveVersionByKey.delete(saveKey);
      }
      // Si el usuario escribió mientras se guardaba, todavía hay cambios
      // pendientes y el estado no debe decir "Saved".
      if (mountedRef.current) {
        setStatus(pendingRef.current ? "unsaved" : "saved");
      }
    } catch (error) {
      // Los cambios siguen pendientes para que un nuevo intento (por ejemplo,
      // al volver a cerrar el diálogo) pueda guardarlos.
      pendingRef.current = true;
      if (mountedRef.current) setStatus("unsaved");
      onErrorRef.current?.(error);
      throw error;
    } finally {
      if (inFlightRef.current === savePromise) {
        inFlightRef.current = null;
      }
    }
  }, [clearTimer]);

  const scheduleSave = useCallback(() => {
    pendingRef.current = true;
    if (mountedRef.current) setStatus("unsaved");

    const saveKey = saveKeyRef.current;
    if (saveKey !== undefined) {
      const version = nextSaveVersion();
      saveVersionRef.current = version;
      latestSaveVersionByKey.set(saveKey, version);
    }

    clearTimer();
    timeoutRef.current = setTimeout(() => {
      timeoutRef.current = null;
      void runSave().catch(() => {
        // runSave ya reportó el error a través de onError.
      });
    }, delay);
  }, [clearTimer, delay, runSave]);

  const hasPendingChanges = useCallback(
    () =>
      pendingRef.current ||
      timeoutRef.current !== null ||
      inFlightRef.current !== null,
    [],
  );

  // Fuerza el guardado pendiente. Se usa al cerrar la ventana para no perder
  // lo último que se escribió. Si falla, el error se propaga para que quien
  // cierre pueda mantener la ventana abierta y avisar al usuario.
  const flush = useCallback(async () => {
    // El usuario puede seguir editando mientras se guarda; repetimos hasta que
    // no quede nada pendiente. Si un guardado falla, se propaga y no se navega.
    while (hasPendingChanges()) {
      if (inFlightRef.current) {
        await inFlightRef.current;
      } else {
        await runSave();
      }
    }
  }, [hasPendingChanges, runSave]);

  // El aviso nativo de cierre vive en el proveedor; aquí solo declaramos si
  // este hook tiene cambios programados, en vuelo o pendientes de reintento.
  useEffect(
    () => registerPendingSave(hasPendingChanges),
    [hasPendingChanges, registerPendingSave],
  );

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      clearTimer();

      const inFlightSave = inFlightRef.current;
      const hadPendingChanges = pendingRef.current;
      if (!hadPendingChanges && !inFlightSave) return;

      const saveKey = saveKeyRef.current;
      const saveVersion = saveVersionRef.current;
      const isSuperseded = () =>
        saveKey !== undefined &&
        saveVersion !== null &&
        latestSaveVersionByKey.get(saveKey) !== saveVersion;
      const releaseSaveVersion = () => {
        if (
          saveKey !== undefined &&
          saveVersion !== null &&
          latestSaveVersionByKey.get(saveKey) === saveVersion
        ) {
          latestSaveVersionByKey.delete(saveKey);
        }
      };

      // Un cleanup no puede esperar: entregamos el guardado a la cola global
      // para que sobreviva al desmontaje y, si falla, ofrezca Retry.
      pendingRef.current = false;
      let needsSave = hadPendingChanges;

      enqueueSave({
        run: async () => {
          // Esperamos al guardado en vuelo para que la última escritura sea la
          // más reciente; si falló, hay que reintentar lo pendiente. La tarea
          // sigue activa mientras espera para no retirar el aviso de cierre.
          if (inFlightSave) {
            try {
              await inFlightSave;
            } catch {
              needsSave = true;
            }
          }

          if (isSuperseded() || !needsSave) {
            needsSave = false;
            pendingRef.current = false;
            return;
          }

          try {
            await saveRef.current();
            needsSave = false;
            pendingRef.current = false;
            releaseSaveVersion();
          } catch (error) {
            // Un error definitivo no se arregla reintentando y bloquearía
            // las tareas pendientes de otros recursos.
            if (!isRetryableErrorRef.current(error)) {
              needsSave = false;
              pendingRef.current = false;
              releaseSaveVersion();
              return;
            }
            needsSave = true;
            pendingRef.current = true;
            throw error;
          }
        },
      });
    };
  }, [clearTimer, enqueueSave]);

  return { status, scheduleSave, flush, hasPendingChanges };
}
