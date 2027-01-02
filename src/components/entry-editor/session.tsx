"use client";

// Sesión de edición de una entry: colaboración, editor de bloques, título,
// guardado y aviso de navegación. La interfaz se renderiza en sus hijos.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Block } from "@blocknote/core";
import { useAppBlockNoteEditor } from "@/components/blocknote/use-app-blocknote-editor";
import { useRegisterNavigationGuard } from "@/components/navigation-guard";
import { wasEntryCreatedInThisSession } from "@/components/entry-editor-session";
import { useCollaborativeEntry } from "@/hooks/use-collaborative-entry";
import type { SaveStatus } from "@/hooks/use-debounced-save";
import type {
  CollaborationSnapshot,
  CollaborationStatus,
} from "@/lib/collaboration/client-session";
import {
  ENTRY_TITLE_TOO_LONG_MESSAGE,
  isEntryTitleWithinLimit,
} from "@/lib/entry-title";
import { hasPendingSave } from "@/lib/save-status";
import { useEntryTitle } from "./use-entry-title";

type EntryEditorSessionOptions = {
  entryId: string;
  initialName: string;
  initialContent: Block[];
  initialYdocState?: string | null;
  initialDocVersion?: number;
  initialDocGeneration?: number;
  accountName?: string | null;
  collaborationPollIntervalMs?: number;
};

type EntryEditorSessionValue = {
  entryId: string;
  editor: ReturnType<typeof useAppBlockNoteEditor>;
  name: string;
  isTitleTooLong: boolean;
  saveError: string | null;
  displayedSaveError: string | null;
  combinedStatus: CollaborationStatus;
  collaborationSnapshot: CollaborationSnapshot | null;
  hasPendingEditorChanges: boolean;
  waitingForInitialSeed: boolean;
  initialSeedFailed: boolean;
  wasCreatedInThisSession: boolean;
  handleNameChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  handleNameFocus: (event: React.FocusEvent<HTMLInputElement>) => void;
  handleNameBlur: () => void;
  retrySync: () => void;
};

const EntryEditorSessionContext =
  createContext<EntryEditorSessionValue | null>(null);

function combineSaveStatus(
  localStatus: SaveStatus,
  collaborationStatus: CollaborationStatus | null,
): CollaborationStatus {
  if (localStatus === "saving") return "saving";
  if (collaborationStatus === "error") return "error";
  if (collaborationStatus === "offline") return "offline";
  if (localStatus === "unsaved") return "pending";
  return collaborationStatus ?? "connecting";
}

export function EntryEditorSessionProvider({
  entryId,
  initialName,
  initialContent,
  initialYdocState = null,
  initialDocVersion = 0,
  initialDocGeneration = 0,
  accountName = null,
  collaborationPollIntervalMs = 3000,
  children,
}: EntryEditorSessionOptions & { children: ReactNode }) {
  const [wasCreatedInThisSession] = useState(() =>
    wasEntryCreatedInThisSession(entryId),
  );
  const isMountedRef = useRef(true);

  const {
    collaboration,
    snapshot: collaborationSnapshot,
    getLatestSnapshot,
    confirmServerEntryName,
    flush: flushCollaboration,
    retry: retryCollaboration,
  } = useCollaborativeEntry({
    entryId,
    initialYdocState,
    initialContent,
    initialVersion: initialDocVersion,
    initialGeneration: initialDocGeneration,
    initialName,
    accountName,
    pollIntervalMs: collaborationPollIntervalMs,
  });

  useEffect(() => {
    // Strict Mode ejecuta limpieza y un segundo montaje en desarrollo: hay
    // que restaurar el ref para que los guardados sigan actualizando estado.
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const {
    name,
    saveError,
    setSaveError,
    handleNameChange,
    handleNameFocus,
    handleNameBlur,
    localSaveStatus,
    flushLocalSave,
    hasPendingLocalSave,
  } = useEntryTitle({
    entryId,
    initialName,
    wasCreatedInThisSession,
    getLatestSnapshot,
    confirmServerEntryName,
    collaborationSnapshot,
    isMountedRef,
  });

  const flushForNavigation = useCallback(async () => {
    const throwIfUnmounted = () => {
      if (!isMountedRef.current) {
        throw new Error("Editor is no longer mounted");
      }
    };

    throwIfUnmounted();
    // El título y el contenido pueden cambiar durante cualquiera de los dos
    // guardados; repetimos hasta que ambos queden sin cambios pendientes.
    do {
      await flushLocalSave();
      throwIfUnmounted();
      await flushCollaboration();
      throwIfUnmounted();
    } while (
      hasPendingLocalSave() ||
      (getLatestSnapshot()?.hasPendingChanges ?? false)
    );
  }, [
    flushLocalSave,
    flushCollaboration,
    hasPendingLocalSave,
    getLatestSnapshot,
  ]);

  const hasPendingEditorChanges =
    hasPendingSave(localSaveStatus) ||
    (collaborationSnapshot?.hasPendingChanges ?? false);

  useRegisterNavigationGuard({
    isDirty: hasPendingEditorChanges,
    flush: flushForNavigation,
    // El guardado ya reportó un error concreto; no lo tapamos con el genérico.
    onError: (message) => setSaveError((current) => current ?? message),
  });

  const editor = useAppBlockNoteEditor({
    initialContent,
    collaboration,
    onChange: () => {
      setSaveError(null);
    },
  });

  const collaborationStatus = collaborationSnapshot?.status ?? null;
  const combinedStatus = combineSaveStatus(
    localSaveStatus,
    collaborationStatus,
  );
  const waitingForInitialSeed =
    initialYdocState === null &&
    collaborationSnapshot !== null &&
    !collaborationSnapshot.initialSyncComplete;
  const initialSeedFailed =
    waitingForInitialSeed &&
    (collaborationStatus === "error" || collaborationStatus === "offline");
  const isTitleTooLong = !isEntryTitleWithinLimit(name);
  const displayedSaveError =
    (isTitleTooLong ? ENTRY_TITLE_TOO_LONG_MESSAGE : null) ??
    saveError ??
    (!waitingForInitialSeed && collaborationStatus === "error"
      ? (collaborationSnapshot?.error ?? "Could not sync")
      : null);

  function retrySync() {
    setSaveError(null);
    void retryCollaboration().catch(() => {
      // El snapshot de colaboración ya refleja el error para la interfaz.
    });
  }

  return (
    <EntryEditorSessionContext.Provider
      value={{
        entryId,
        editor,
        name,
        isTitleTooLong,
        saveError,
        displayedSaveError,
        combinedStatus,
        collaborationSnapshot,
        hasPendingEditorChanges,
        waitingForInitialSeed,
        initialSeedFailed,
        wasCreatedInThisSession,
        handleNameChange,
        handleNameFocus,
        handleNameBlur,
        retrySync,
      }}
    >
      {children}
    </EntryEditorSessionContext.Provider>
  );
}

export function useEntryEditorSession(): EntryEditorSessionValue {
  const session = useContext(EntryEditorSessionContext);
  if (!session) {
    throw new Error(
      "useEntryEditorSession must be used inside EntryEditorSessionProvider",
    );
  }
  return session;
}
