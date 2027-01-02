"use client";

import { useEffect, useState } from "react";
import type { Block } from "@blocknote/core";
import type { SceneListItem } from "@/app/entries/scenes/actions/scene-types";
import type { ParentCandidate } from "@/components/entry-parent-select";
import { EntryEditorFrame } from "@/components/entry-editor/frame";
import { FullBeforeCanvas } from "@/components/entry-editor/full-before-canvas";
import { FullFloatingControls } from "@/components/entry-editor/full-floating-controls";
import { FullOverlays } from "@/components/entry-editor/full-overlays";
import {
  FullFindBar,
  FullToolbarEnd,
  FullToolbarStart,
} from "@/components/entry-editor/full-toolbar";
import { EntryEditorSessionProvider } from "@/components/entry-editor/session";
import type { EntryListItem } from "@/lib/entry-tree";
import type { SectionHeadingLevel } from "@/lib/section-heading-levels";

type Props = {
  entryId: string;
  initialName: string;
  initialContent: Block[];
  initialYdocState?: string | null;
  initialDocVersion?: number;
  initialDocGeneration?: number;
  accountName?: string | null;
  collaborationPollIntervalMs?: number;
  initialParentId?: string | null;
  parentCandidates?: ParentCandidate[];
  entries?: EntryListItem[];
  initialScenes?: SceneListItem[];
  initialSectionHeadingLevel: SectionHeadingLevel;
};

type EntryEditorContentProps = {
  initialParentId: string | null;
  parentCandidates: ParentCandidate[];
  entries?: EntryListItem[];
  initialScenes: SceneListItem[];
  initialSectionHeadingLevel: SectionHeadingLevel;
};

export function EntryEditorInner(props: Props) {
  const {
    initialParentId = null,
    parentCandidates = [],
    entries,
    initialScenes = [],
    initialSectionHeadingLevel,
  } = props;

  return (
    <EntryEditorSessionProvider
      entryId={props.entryId}
      initialName={props.initialName}
      initialContent={props.initialContent}
      initialYdocState={props.initialYdocState}
      initialDocVersion={props.initialDocVersion}
      initialDocGeneration={props.initialDocGeneration}
      accountName={props.accountName}
      collaborationPollIntervalMs={props.collaborationPollIntervalMs}
    >
      <EntryEditorContent
        initialParentId={initialParentId}
        parentCandidates={parentCandidates}
        entries={entries}
        initialScenes={initialScenes}
        initialSectionHeadingLevel={initialSectionHeadingLevel}
      />
    </EntryEditorSessionProvider>
  );
}

function EntryEditorContent({
  initialParentId,
  parentCandidates,
  entries,
  initialScenes,
  initialSectionHeadingLevel,
}: EntryEditorContentProps) {
  // The desktop explorer starts open on entering an entry. On mobile this
  // state does not affect the Sheet, which owns its own control.
  const [isExplorerOpen, setIsExplorerOpen] = useState(true);
  const [isFindOpen, setIsFindOpen] = useState(false);
  const [findFocusRequest, setFindFocusRequest] = useState(0);

  // Ctrl/Cmd+F opens the entry finder instead of the browser finder.
  useEffect(() => {
    function handleFindShortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "f"
      ) {
        return;
      }

      // Do not open the finder over a visible dialog.
      const openDialog = document.querySelector('[role="dialog"]');
      if (openDialog && openDialog.getClientRects().length > 0) return;

      event.preventDefault();
      setIsFindOpen(true);
      // If the bar is already open, this change focuses its input again.
      setFindFocusRequest((request) => request + 1);
    }

    window.addEventListener("keydown", handleFindShortcut);
    return () => window.removeEventListener("keydown", handleFindShortcut);
  }, []);

  return (
    <EntryEditorFrame
      hasSidePanel={Boolean(entries && isExplorerOpen)}
      toolbarStart={
        <FullToolbarStart
          isFindOpen={isFindOpen}
          onToggleFind={() => setIsFindOpen((isOpen) => !isOpen)}
        />
      }
      toolbarEnd={
        <FullToolbarEnd
          initialParentId={initialParentId}
          parentCandidates={parentCandidates}
        />
      }
      findBar={
        <FullFindBar
          isOpen={isFindOpen}
          focusRequest={findFocusRequest}
          onClose={() => setIsFindOpen(false)}
        />
      }
      beforeCanvas={
        <FullBeforeCanvas
          initialScenes={initialScenes}
          initialSectionHeadingLevel={initialSectionHeadingLevel}
        />
      }
      overlays={
        <FullOverlays
          entries={entries}
          isExplorerOpen={isExplorerOpen}
          onExplorerOpenChange={setIsExplorerOpen}
        />
      }
      floatingControls={<FullFloatingControls />}
    />
  );
}
