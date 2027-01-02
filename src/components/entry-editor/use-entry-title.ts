"use client";

// Entry title state and saving: debounce, remote reconciliation and errors.
// The field UI still belongs to the editor.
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
import {
  getLocalDraft,
  updateLocalDraftTitle,
} from "@/lib/local-drafts";
import { hasPendingSave } from "@/lib/save-status";

const LOCAL_DRAFT_NOT_FOUND_MESSAGE = "Local draft not found.";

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
  localDraft?: { userId: string };
};

export function useEntryTitle({
  entryId,
  initialName,
  wasCreatedInThisSession,
  getLatestSnapshot,
  confirmServerEntryName,
  collaborationSnapshot,
  isMountedRef,
  localDraft,
}: Options) {
  const localDraftUserId = localDraft?.userId;
  const [name, setName] = useState(initialName);
  const [saveError, setSaveError] = useState<string | null>(null);
  const nameRef = useRef(initialName);
  const hasSelectedInitialTitleRef = useRef(false);
  const [isTitleFocused, setIsTitleFocused] = useState(false);
  // The server name is only applied to the UI when a new value arrives; if the
  // user is typing or saving, wait until they finish.
  const lastServerEntryNameRef = useRef(initialName);
  const pendingRemoteEntryNameRef = useRef<string | null>(null);
  const pendingRemoteEntryNameRevisionRef = useRef(-1);
  const processedServerEntryNameRevisionRef = useRef(0);
  const localEntryNameRevisionRef = useRef(0);
  const awaitingTitleReconciliationRef = useRef(false);

  const performSave = useCallback(async () => {
    const currentName = nameRef.current; // Always read the latest value.
    if (!isEntryTitleWithinLimit(currentName)) {
      setSaveError(ENTRY_TITLE_TOO_LONG_MESSAGE);
      throw new EntryTitleValidationError();
    }
    const localNameRevision = localEntryNameRevisionRef.current;

    if (localDraftUserId !== undefined) {
      const draft = await getLocalDraft(localDraftUserId, entryId);
      if (!draft) {
        throw new EntrySaveError(LOCAL_DRAFT_NOT_FOUND_MESSAGE);
      }
      if (draft.status !== "created") {
        try {
          await updateLocalDraftTitle(localDraftUserId, entryId, currentName);
          if (isMountedRef.current) setSaveError(null);
          return;
        } catch (error) {
          // Creation may have won the race between the read and the write;
          // only a fresh created state moves this save to the server.
          const latestDraft = await getLocalDraft(localDraftUserId, entryId);
          if (!latestDraft) {
            throw new EntrySaveError(LOCAL_DRAFT_NOT_FOUND_MESSAGE);
          }
          if (latestDraft.status !== "created") {
            throw error;
          }
        }
      }
    }

    const titleUpdateResult = await updateEntryTitle(entryId, currentName);
    if (!titleUpdateResult.ok) {
      // Throw so the save stays pending and the error is shown.
      throw new EntrySaveError(titleUpdateResult.error);
    }

    // Any remote title observed so far may have been read before this write;
    // the fresh read decides what reached the server.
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
      // Response arrival order does not order writes: a fresh read confirms
      // which title actually reached the server and keeps it pending even if
      // polling already saw it.
      const latestEntryName = await getEntryTitle(entryId);
      const currentRevision =
        getLatestSnapshot()?.serverEntryNameRevision ?? 0;
      if (localEntryNameRevisionRef.current === localNameRevision) {
        if (currentRevision !== readStartRevision) {
          awaitingTitleReconciliationRef.current = true;
        } else if (latestEntryName !== null) {
          // The confirmation is a new title even if it matches the last poll;
          // force it to apply when the save finishes.
          awaitingTitleReconciliationRef.current = true;
          confirmServerEntryName(latestEntryName);
        }
      }
    } catch {
      // The save is already confirmed; do not reuse ambiguous pending values,
      // and the next poll will reconcile the title.
      if (localEntryNameRevisionRef.current === localNameRevision) {
        awaitingTitleReconciliationRef.current = true;
      }
    }

    if (isMountedRef.current) setSaveError(null);
  }, [
    entryId,
    getLatestSnapshot,
    confirmServerEntryName,
    isMountedRef,
    localDraftUserId,
  ]);

  const {
    status: localSaveStatus,
    scheduleSave,
    flush: flushLocalSave,
    hasPendingChanges: hasPendingLocalSave,
  } = useDebouncedSave(performSave, {
    saveKey: `entry-title:${entryId}`,
    // An old save must not overwrite a new editor instance, and validation
    // errors or a deleted entry are not fixed by retrying.
    isRetryableError: (error) =>
      !(error instanceof EntryTitleValidationError) &&
      !(
        error instanceof EntrySaveError &&
        (error.message === "Entry not found." ||
          error.message === LOCAL_DRAFT_NOT_FOUND_MESSAGE)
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

  // Sync the title when another tab changes it. It is last-write-wins: never
  // overwrite what the user is typing right now.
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
    setName(value); // Update what is shown on screen.
    nameRef.current = value; // Update what gets saved immediately.
    setSaveError(null);
    if (!isEntryTitleWithinLimit(value)) return;
    scheduleSave();
  }

  function handleNameFocus(event: React.FocusEvent<HTMLInputElement>) {
    setIsTitleFocused(true);

    // In a newly created entry the field shows "Untitled" as real text;
    // selecting it on first focus lets the user replace it by typing.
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

  // Keep the browser tab title in sync while the name is edited, without
  // waiting for a page reload.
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
