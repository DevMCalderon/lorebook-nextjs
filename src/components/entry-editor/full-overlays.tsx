"use client";

import { EntryExplorerPanel } from "@/components/entry-explorer-panel";
import { EntryExplorerSheet } from "@/components/entry-explorer-sheet";
import { EntryMinimap } from "@/components/entry-minimap";
import type { EntryListItem } from "@/lib/entry-tree";
import { useEntryEditorSession } from "./session";

type Props = {
  entries?: EntryListItem[];
  isExplorerOpen: boolean;
  onExplorerOpenChange: (isOpen: boolean) => void;
};

export function FullOverlays({
  entries,
  isExplorerOpen,
  onExplorerOpenChange,
}: Props) {
  const { entryId, editor } = useEntryEditorSession();

  return (
    <>
      <EntryMinimap editor={editor} />
      {entries ? (
        <>
          <EntryExplorerPanel
            entries={entries}
            currentEntryId={entryId}
            isOpen={isExplorerOpen}
            onOpenChange={onExplorerOpenChange}
          />
          <EntryExplorerSheet entries={entries} currentEntryId={entryId} />
        </>
      ) : null}
    </>
  );
}
