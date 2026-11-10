"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArchiveRestore, Trash2 } from "lucide-react";
import {
  deleteBatchPermanently,
  restoreEntry,
} from "@/app/trash/actions/trash-actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { TrashGroup } from "@/lib/trash";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

type Props = {
  groups: TrashGroup[];
};

export function TrashGroups({ groups }: Props) {
  const router = useRouter();
  const [batchToDelete, setBatchToDelete] = useState<TrashGroup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleRestore(batchId: string) {
    setError(null);

    startTransition(async () => {
      try {
        await restoreEntry(batchId);
        router.refresh();
      } catch {
        setError("Could not restore this entry. Please try again.");
      }
    });
  }

  function handleDeleteForever() {
    if (!batchToDelete) return;

    setError(null);

    startTransition(async () => {
      try {
        await deleteBatchPermanently(batchToDelete.batchId);
        setBatchToDelete(null);
        router.refresh();
      } catch {
        setError("Could not delete this entry permanently. Please try again.");
      }
    });
  }

  if (groups.length === 0) {
    return (
      <p className="mt-8 text-center text-lg text-muted-foreground">
        Trash is empty.
      </p>
    );
  }

  return (
    <div className="mt-4 space-y-4">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <ul className="space-y-3">
        {groups.map((group) => {
          const subEntries = group.entries.slice(1);

          return (
            <li key={group.batchId}>
              <Card className="gap-3 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate text-base font-medium">
                      {group.root.name}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Moved to Trash on {dateFormatter.format(group.deletedAt)}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Permanently deleted on{" "}
                      {dateFormatter.format(group.expiresAt)}
                    </p>
                  </div>

                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isPending}
                      onClick={() => handleRestore(group.batchId)}
                    >
                      <ArchiveRestore />
                      Restore
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={isPending}
                      onClick={() => {
                        setError(null);
                        setBatchToDelete(group);
                      }}
                    >
                      <Trash2 />
                      Delete forever
                    </Button>
                  </div>
                </div>

                {subEntries.length > 0 ? (
                  <div>
                    <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      {subEntries.length === 1
                        ? "1 sub-entry"
                        : `${subEntries.length} sub-entries`}
                    </p>
                    <ul className="mt-1 space-y-1">
                      {subEntries.map((entry) => (
                        <li
                          key={entry.id}
                          className="truncate rounded-md bg-muted/50 px-2 py-1 text-sm"
                        >
                          {entry.name}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </Card>
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={batchToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setBatchToDelete(null);
        }}
        title="Delete forever?"
        description={
          batchToDelete
            ? `“${batchToDelete.root.name}” and its deleted sub-entries will be permanently removed. Version history and linked scenes will also be deleted. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete forever"
        pendingLabel="Deleting..."
        isPending={isPending}
        error={error}
        onConfirm={handleDeleteForever}
      />
    </div>
  );
}
