"use client";

import { LibraryBig } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { EntryExplorer } from "@/components/entry-explorer";
import type { EntryListItem } from "@/lib/entry-tree";

type Props = {
  entries: EntryListItem[];
  currentEntryId?: string;
};

export function EntryExplorerSheet({ entries, currentEntryId }: Props) {
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="outline"
            size="icon"
            aria-label="Open entry explorer"
            title="Open entry explorer"
            className="fixed bottom-4 left-4 z-20 size-12 rounded-full shadow-lg xl:hidden"
          >
            <LibraryBig size={22} aria-hidden="true" />
          </Button>
        }
      />

      <SheetContent
        side="left"
        className="overflow-y-auto border-r border-[color:var(--entry-minimap-border)] bg-[color:var(--entry-minimap-background)] pt-14 text-[color:var(--entry-minimap-title-color)] backdrop-blur-sm data-[side=left]:w-[92vw] data-[side=left]:sm:max-w-md"
      >
        <SheetTitle className="sr-only">Entries</SheetTitle>

        <div className="px-4 pb-6">
          <EntryExplorer
            entries={entries}
            currentEntryId={currentEntryId}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
