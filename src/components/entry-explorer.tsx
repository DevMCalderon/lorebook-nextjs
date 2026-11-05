import Link from "next/link";
import type { ReactNode } from "react";
import { FilePlusCorner, FileText, FileUser, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EntryList } from "@/components/entry-list";
import type { EntryListItem } from "@/lib/entry-tree";

type Props = {
  entries: EntryListItem[];
  currentEntryId?: string;
  headerAction?: ReactNode;
};

// Shared by the home page, the mobile Sheet and the desktop panel, so all of
// them show the same search, tree and rows.
export function EntryExplorer({
  entries,
  currentEntryId,
  headerAction,
}: Props) {
  return (
    <div>
      <div className="flex justify-between items-center">
        <h1 className="text-lg font-bold flex items-center gap-2 mt-4">
          <FileText className="size-4" /> Entries
        </h1>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Add new"
            title="Add new"
            nativeButton={false}
            className="button"
            render={
              <Link href="/entries/new">
                <Plus className="size-4" />
              </Link>
            }
          />
          {headerAction}
        </div>
      </div>

      {entries.length === 0 && (
        <p className="text-lg text-gray-500 text-center">
          You don&apos;t have any entries yet. Create your first one.
        </p>
      )}

      {entries.length > 0 && (
        <EntryList entries={entries} currentEntryId={currentEntryId} />
      )}
    </div>
  );
}
