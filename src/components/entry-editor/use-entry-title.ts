"use client";

// Estado y guardado del título de la entry: debounce, reconciliación remota y
// errores. La interfaz del campo sigue perteneciendo al editor.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  getEntryTitle,
  updateEntryTitle,
} from "@/app/entries/actions/entry-actions";
import { useDebouncedSave } from "@/hooks/use-debounced-save";
import type { CollaborationSnapshot } from "@/lib/collaboration/client-session";
import {
  ENTRY_TITLE_TOO_LONG_MESSAGE,
  isEntryTitleWithinLimit,
} from "@/lib/entry-title";
import { hasPendingSave } from "@/lib/save-status";

class EntryTitleValidationError extends Error {}
class EntrySaveError extends Error {}

type Options = {
  entryId: string;
  initialName: string;
  wasCreatedInThisSession: boolean;
  getLatestSnapshot: () => CollaborationSnapshot | null;
  confirmServerEntryName: (entryName: string) => void;
  collaborationSnapshot: CollaborationSnapshot | null;
  isMountedRef: React.RefObject<boolean>;
};

export function useEntryTitle({
  entryId,
  initialName,
  wasCreatedInThisSession,
  getLatestSnapshot,
  confirmServerEntryName,
  collaborationSnapshot,
  isMountedRef,
}: Options) {
  const [name, setName] = useState(initialName);
  const [saveError, setSaveError] = useState<string | null>(null);
  const nameRef = useRef(initialName);
  const hasSelectedInitialTitleRef = useRef(false);
  const [isTitleFocused, setIsTitleFocused] = useState(false);
  // El nombre del servidor solo se aplica a la interfaz cuando llega un valor
  // nuevo; si el usuario está escribiendo o guardando, esperamos a que termine.
  const lastServerEntryNameRef = useRef(initialName);
  const pendingRemoteEntryNameRef = useRef<string | null>(null);
  const pendingRemoteEntryNameRevisionRef = useRef(-1);
  const processedServerEntryNameRevisionRef = useRef(0);
  const localEntryNameRevisionRef = useRef(0);
  const awaitingTitleReconciliationRef = useRef(false);

  const performSave = useCallback(async () => {
    const currentName = nameRef.current; // <- lee siempre el valor más reciente
    if (!isEntryTitleWithinLimit(currentName)) {
      setSaveError(ENTRY_TITLE_TOO_LONG_MESSAGE);
      throw new EntryTitleValidationError();
    }
    const localNameRevision = localEntryNameRevisionRef.current;

    const titleUpdateResult = await updateEntryTitle(entryId, currentName);
    if (!titleUpdateResult.ok) {
      // Lanza para que el guardado quede pendiente y se muestre el error.
      throw new EntrySaveError(titleUpdateResult.error);
    }

    // Cualquier título remoto observado hasta aquí pudo leerse antes de
    // esta escritura; la lectura fresca decide qué quedó en el servidor.
    const confirmationRevision =
      getLatestSnapshot()?.serverEntryNameRevision ?? 0;
    if (
      pendingRemoteEntryNameRevisionRef.current <= confirmationRevision
    ) {
      pendingRemoteEntryNameRef.current = null;
      pendingRemoteEntryNameRevisionRef.current = -1;
    }

    const readStartRevision =
      getLatestSnapshot()?.serverEntryNameRevision ?? 0;
    try {
      // El orden de llegada de las respuestas no ordena las escrituras:
      // una lectura fresca confirma qué título quedó realmente en el
      // servidor y lo deja pendiente aunque el sondeo ya lo hubiera visto.
      const latestEntryName = await getEntryTitle(entryId);
      const currentRevision =
        getLatestSnapshot()?.serverEntryNameRevision ?? 0;
      if (localEntryNameRevisionRef.current === localNameRevision) {
        if (currentRevision !== readStartRevision) {
          awaitingTitleReconciliationRef.current = true;
        } else if (latestEntryName !== null) {
          // La confirmación es un título nuevo aunque coincida con el
          // último sondeo; fuerza su aplicación al terminar el guardado.
          awaitingTitleReconciliationRef.current = true;
          confirmServerEntryName(latestEntryName);
        }
      }
    } catch {
      // El guardado ya quedó confirmado; no reutilizamos pendientes
      // ambiguos y el próximo sondeo reconciliará el título.
      if (localEntryNameRevisionRef.current === localNameRevision) {
        awaitingTitleReconciliationRef.current = true;
      }
    }

    if (isMountedRef.current) setSaveError(null);
  }, [entryId, getLatestSnapshot, confirmServerEntryName, isMountedRef]);

  const {
    status: localSaveStatus,
    scheduleSave,
    flush: flushLocalSave,
    hasPendingChanges: hasPendingLocalSave,
  } = useDebouncedSave(performSave, {
    saveKey: `entry-title:${entryId}`,
    // Un guardado viejo no debe pisar a una instancia nueva del editor, y los
    // errores de validación o entry borrada no se arreglan reintentando.
    isRetryableError: (error) =>
      !(error instanceof EntryTitleValidationError) &&
      !(
        error instanceof EntrySaveError &&
        error.message === "Entry not found."
      ),
    onError: (error) => {
      if (error instanceof EntryTitleValidationError) return;
      setSaveError(
        error instanceof EntrySaveError
          ? error.message
          : "Could not save your changes. Please try again.",
      );
    },
  });

  // Sincroniza el título cuando otra pestaña lo cambia. Es last-write-wins:
  // nunca pisamos lo que el usuario está escribiendo en ese momento.
  const serverEntryName = collaborationSnapshot?.serverEntryName;
  const serverEntryNameRevision =
    collaborationSnapshot?.serverEntryNameRevision ?? 0;
  useEffect(() => {
    if (serverEntryName === undefined) return;
    if (
      serverEntryNameRevision <= processedServerEntryNameRevisionRef.current
    ) {
      return;
    }
    processedServerEntryNameRevisionRef.current = serverEntryNameRevision;

    const shouldForceReconcile = awaitingTitleReconciliationRef.current;
    awaitingTitleReconciliationRef.current = false;
    if (
      !shouldForceReconcile &&
      serverEntryName === lastServerEntryNameRef.current
    ) {
      return;
    }

    lastServerEntryNameRef.current = serverEntryName;
    if (isTitleFocused || hasPendingSave(localSaveStatus)) {
      pendingRemoteEntryNameRef.current = serverEntryName;
      pendingRemoteEntryNameRevisionRef.current = serverEntryNameRevision;
      return;
    }

    pendingRemoteEntryNameRef.current = null;
    pendingRemoteEntryNameRevisionRef.current = -1;
    if (nameRef.current === serverEntryName) return;
    nameRef.current = serverEntryName;
    setName(serverEntryName);
  }, [
    serverEntryName,
    serverEntryNameRevision,
    isTitleFocused,
    localSaveStatus,
  ]);

  useEffect(() => {
    if (isTitleFocused || hasPendingSave(localSaveStatus)) return;

    const pendingName = pendingRemoteEntryNameRef.current;
    if (pendingName === null) return;
    pendingRemoteEntryNameRef.current = null;
    pendingRemoteEntryNameRevisionRef.current = -1;
    if (nameRef.current === pendingName) return;

    nameRef.current = pendingName;
    setName(pendingName);
  }, [isTitleFocused, localSaveStatus]);

  function handleNameChange(e: React.ChangeEvent<HTMLInputElement>) {
    const value = e.target.value;
    localEntryNameRevisionRef.current += 1;
    pendingRemoteEntryNameRef.current = null;
    pendingRemoteEntryNameRevisionRef.current = -1;
    awaitingTitleReconciliationRef.current = false;
    setName(value); // actualiza lo que se VE en pantalla
    nameRef.current = value; // actualiza lo que se GUARDA (al instante, sin esperar)
    setSaveError(null);
    if (!isEntryTitleWithinLimit(value)) return;
    scheduleSave();
  }

  function handleNameFocus(event: React.FocusEvent<HTMLInputElement>) {
    setIsTitleFocused(true);

    // En una entry recién creada el campo muestra "Untitled" como texto real;
    // seleccionarlo al primer foco permite reemplazarlo escribiendo.
    if (
      !wasCreatedInThisSession ||
      hasSelectedInitialTitleRef.current ||
      nameRef.current !== "Untitled"
    ) {
      return;
    }

    hasSelectedInitialTitleRef.current = true;
    const input = event.currentTarget;
    requestAnimationFrame(() => {
      if (document.activeElement === input) input.select();
    });
  }

  function handleNameBlur() {
    setIsTitleFocused(false);
  }

  // Mantiene el título de la pestaña del navegador sincronizado mientras se
  // edita el nombre, sin esperar a recargar la página.
  useEffect(() => {
    if (!name) return;
    document.title = `${name} - Lorebook`;
  }, [name]);

  return {
    name,
    saveError,
    setSaveError,
    handleNameChange,
    handleNameFocus,
    handleNameBlur,
    localSaveStatus,
    flushLocalSave,
    hasPendingLocalSave,
  };
}
