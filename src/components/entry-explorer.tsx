import Link from "next/link";
import { FilePlusCorner, FileUser } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EntryList } from "@/components/entry-list";
import type { EntryListItem } from "@/lib/entry-tree";

type Props = {
  entries: EntryListItem[];
  currentEntryId?: string;
};

// Shared by the home page and the sheet inside the editor, so both show the
// same search, tree and rows.
export function EntryExplorer({ entries, currentEntryId }: Props) {
  return (
    <div>
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold flex items-center gap-2 mt-4">
          <FileUser /> Entries
        </h1>
        <Button
          nativeButton={false}
          className="text-base"
          render={
            <Link href="/entries/new">
              <FilePlusCorner className="size-4" />
              Add new
            </Link>
          }
        />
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
