"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EntryExplorer } from "@/components/entry-explorer";
import type { EntryListItem } from "@/lib/entry-tree";

type Props = {
  entries: EntryListItem[];
  currentEntryId?: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
};

// Persistent explorer for desktop. It shares the same EntryExplorer as the
// mobile Sheet, so search, tree and rows behave the same in both places.
export function EntryExplorerPanel({
  entries,
  currentEntryId,
  isOpen,
  onOpenChange,
}: Props) {
  if (!isOpen) {
    return (
      <Button
        variant="outline"
        size="icon"
        aria-label="Open entry explorer"
        title="Open entry explorer"
        className="fixed bottom-4 left-4 z-20 hidden size-12 rounded-full shadow-lg xl:flex"
        onClick={() => onOpenChange(true)}
      >
        <PanelLeftOpen size={22} aria-hidden="true" />
      </Button>
    );
  }

  return (
    <aside
      aria-label="Entry explorer"
      className="fixed top-24 left-1 z-10 hidden max-h-[calc(100vh-8rem)] w-72 flex-col overflow-y-auto rounded-md border border-border bg-background p-2 text-foreground backdrop-blur xl:flex"
    >
      <EntryExplorer
        entries={entries}
        currentEntryId={currentEntryId}
        headerAction={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Collapse entry explorer"
            title="Collapse entry explorer"
            onClick={() => onOpenChange(false)}
          >
            <PanelLeftClose className="size-4" aria-hidden="true" />
          </Button>
        }
      />
    </aside>
  );
}
