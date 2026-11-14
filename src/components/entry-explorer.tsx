import { GuardedLink } from "@/components/navigation-guard";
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
      <div className="flex items-center">
        <h1 className="text-lg font-bold flex items-center gap-2">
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
              <GuardedLink href="/entries/new">
                <Plus className="size-4" />
              </GuardedLink>
            }
          />
          {headerAction}
        </div>
      </div>

      {entries.length === 0 && (
        <p className="text-lg text-muted-foreground text-center">
          You don&apos;t have any entries yet. Create your first one.
        </p>
      )}

      {entries.length > 0 && (
        <EntryList entries={entries} currentEntryId={currentEntryId} />
      )}
    </div>
  );
}
