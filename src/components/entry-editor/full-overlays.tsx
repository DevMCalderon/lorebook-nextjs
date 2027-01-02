"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { EntryExplorerPanel } from "@/components/entry-explorer-panel";
import { EntryExplorerSheet } from "@/components/entry-explorer-sheet";
import { EntryMinimap } from "@/components/entry-minimap";
import { Button } from "@/components/ui/button";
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

export function FullFloatingControls() {
  return (
    <div className="fixed bottom-1 right-14 z-20 flex flex-row gap-2">
      <Button
        variant="outline"
        size="icon"
        aria-label="Scroll to top"
        title="Scroll to top"
        className="size-10 rounded-full bg-background/80! shadow-lg"
        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      >
        <ChevronUp size={4} aria-hidden="true" />
      </Button>
      <Button
        variant="outline"
        size="icon"
        aria-label="Scroll to bottom"
        title="Scroll to bottom"
        className="size-10 rounded-full bg-background/80! shadow-lg"
        onClick={() =>
          window.scrollTo({
            top: document.documentElement.scrollHeight,
            behavior: "smooth",
          })
        }
      >
        <ChevronDown size={4} aria-hidden="true" />
      </Button>
    </div>
  );
}
