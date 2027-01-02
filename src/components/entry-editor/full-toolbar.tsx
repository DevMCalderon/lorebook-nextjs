"use client";

import { useRef, useState } from "react";
import {
  EllipsisVertical,
  Redo2,
  RotateCcwClock,
  Search,
  Undo2,
} from "lucide-react";
import { setEntryParent } from "@/app/entries/actions/entry-actions";
import { CollaborationStatusIndicator } from "@/components/collaboration-status-indicator";
import { EntryFindBar } from "@/components/entry-find-bar";
import {
  EntryParentSelect,
  type ParentCandidate,
} from "@/components/entry-parent-select";
import MenuSeparator from "@/components/menu-separator";
import { GuardedLink } from "@/components/navigation-guard";
import { Button } from "@/components/ui/button";
import { useEntryEditorFrame } from "./frame";
import { useEntryEditorSession } from "./session";

type ToolbarStartProps = {
  isFindOpen: boolean;
  onToggleFind: () => void;
};

export function FullToolbarStart({
  isFindOpen,
  onToggleFind,
}: ToolbarStartProps) {
  const { editor } = useEntryEditorSession();
  const { isEditing } = useEntryEditorFrame();

  // Return focus to the editor after undo/redo so typing can continue.
  function handleUndo() {
    editor.undo();
    editor.focus();
  }

  function handleRedo() {
    editor.redo();
    editor.focus();
  }

  return (
    <>
      <MenuSeparator />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Undo"
        title="Undo"
        className="button"
        disabled={!isEditing}
        onClick={handleUndo}
      >
        <Undo2 className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Redo"
        title="Redo"
        className="button"
        disabled={!isEditing}
        onClick={handleRedo}
      >
        <Redo2 className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Find in entry"
        title="Find in entry (Ctrl/Cmd+F)"
        aria-pressed={isFindOpen}
        className="button"
        onClick={onToggleFind}
      >
        <Search className="size-4" />
      </Button>
      <MenuSeparator />
    </>
  );
}

type ToolbarEndProps = {
  initialParentId: string | null;
  parentCandidates: ParentCandidate[];
};

export function FullToolbarEnd({
  initialParentId,
  parentCandidates,
}: ToolbarEndProps) {
  const {
    entryId,
    combinedStatus,
    collaborationSnapshot,
    saveError,
    hasPendingEditorChanges,
    retrySync,
  } = useEntryEditorSession();
  const { isEditing } = useEntryEditorFrame();
  const [parentId, setParentId] = useState<string | null>(initialParentId);
  const [parentError, setParentError] = useState<string | null>(null);
  const parentIdRef = useRef<string | null>(initialParentId);

  async function handleParentChange(nextParentId: string | null) {
    const previous = parentIdRef.current;
    parentIdRef.current = nextParentId;
    setParentId(nextParentId);
    setParentError(null);

    const result = await setEntryParent(entryId, nextParentId);
    if (!result.ok) {
      parentIdRef.current = previous;
      setParentId(previous);
      setParentError(result.error);
    }
  }

  return (
    <>
      <EllipsisVertical className="mx-1.5 size-4" />
      <CollaborationStatusIndicator
        status={combinedStatus}
        error={collaborationSnapshot?.error ?? saveError}
        onRetry={retrySync}
        hasPendingChanges={hasPendingEditorChanges}
        className="mx-1.5"
      />
      <Button
        variant="ghost"
        size="icon"
        nativeButton={false}
        title="Version history"
        aria-label="Version history"
        className="button"
        render={
          <GuardedLink href={`/entries/${entryId}/history`}>
            <RotateCcwClock className="size-6" />
          </GuardedLink>
        }
      />
      <MenuSeparator />
      <div className="flex flex-col" inert={!isEditing}>
        <EntryParentSelect
          value={parentId}
          candidates={parentCandidates}
          onChange={(next) => {
            void handleParentChange(next);
          }}
          className="max-w-48 bg-input/30 text-foreground/70"
        />
        {parentError ? (
          <span
            className="max-w-48 truncate text-xs text-destructive"
            role="alert"
            title={parentError}
          >
            {parentError}
          </span>
        ) : null}
      </div>
    </>
  );
}

type FindBarProps = {
  isOpen: boolean;
  focusRequest: number;
  onClose: () => void;
};

export function FullFindBar({
  isOpen,
  focusRequest,
  onClose,
}: FindBarProps) {
  const { editor } = useEntryEditorSession();
  const { isEditing } = useEntryEditorFrame();

  return (
    <EntryFindBar
      editor={editor}
      isOpen={isOpen}
      editable={isEditing}
      focusRequest={focusRequest}
      onClose={onClose}
    />
  );
}
