"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type SaveStatus = "idle" | "unsaved" | "saving" | "saved";

type Options = {
  delay?: number;
  onError?: (error: unknown) => void;
};

export function useDebouncedSave(
  save: () => Promise<void>,
  { delay = 1500, onError }: Options = {},
) {
  const [status, setStatus] = useState<SaveStatus>("idle");
  const saveRef = useRef(save);
  const onErrorRef = useRef(onError);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef(false);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const mountedRef = useRef(true);

  // Siempre guardamos la versión más reciente. Así los timers y el desmontaje
  // no se quedan con un closure viejo.
  useEffect(() => {
    saveRef.current = save;
    onErrorRef.current = onError;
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

    if (mountedRef.current) setStatus("saving");

    const savePromise = (async () => {
      await saveRef.current();
    })();

    inFlightRef.current = savePromise;

    try {
      await savePromise;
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

  // Si el usuario intenta cerrar la pestaña con cambios sin guardar, el
  // navegador muestra su aviso nativo. Es la única forma fiable de no perder
  // contenido cuando se cierra la ventana entera.
  useEffect(() => {
    if (status !== "unsaved" && status !== "saving") return;

    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [status]);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      clearTimer();

      if (!pendingRef.current) return;
      pendingRef.current = false;

      // Un cleanup no puede esperar. Encadenamos después del guardado que ya
      // esté en vuelo para que la última escritura sea la más reciente.
      const pendingSave = (async () => {
        if (inFlightRef.current) {
          try {
            await inFlightRef.current;
          } catch {
            // runSave ya reportó el error.
          }
        }

        await saveRef.current();
      })();

      void pendingSave.catch((error) => onErrorRef.current?.(error));
    };
  }, [clearTimer]);

  return { status, scheduleSave, flush, hasPendingChanges };
}
