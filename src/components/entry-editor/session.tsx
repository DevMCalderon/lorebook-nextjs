"use client";

// Entry editing session: collaboration, block editor, title, saving and
// navigation guard. The interface is rendered by its children.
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
    // Strict Mode runs cleanup and a second mount in development: restore the
    // ref so saves keep updating state.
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
    // Title and content can change during either save; repeat until both have
    // no pending changes.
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
    // The save already reported a specific error; do not mask it with the generic one.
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
      // The collaboration snapshot already reflects the error for the UI.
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
