"use client";

import { usePathname, useRouter } from "next/navigation";
import { GuardedLink } from "@/components/navigation-guard";
import { useState, useTransition } from "react";
import {
  Copy,
  EllipsisVertical,
  FilePlusCorner,
  FolderInput,
  Tags,
  Trash,
} from "lucide-react";
import { deleteEntry } from "@/app/entries/actions/entry-actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { EntryListItem } from "@/lib/entry-tree";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

type Props = {
  node: EntryListItem;
  isCurrent?: boolean;
  descendantCount?: number;
};

export function EntryRow({
  node,
  isCurrent = false,
  descendantCount = 0,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function openConfirmation() {
    setDeleteError(null);
    setIsConfirmOpen(true);
  }

  function handleDelete() {
    setDeleteError(null);

    startTransition(async () => {
      try {
        const result = await deleteEntry(node.id);

        if (!result.ok) {
          setDeleteError(result.error);
          return;
        }

        setIsConfirmOpen(false);

        // Si la entry abierta estaba dentro de la rama borrada, abrimos su
        // padre (o el inicio si no tiene) para no quedarnos en una página que
        // ahora devuelve 404.
        const currentEntryId = pathname.match(/^\/entries\/([^/]+)/)?.[1];
        if (currentEntryId && result.deletedIds.includes(currentEntryId)) {
          router.replace(
            result.parentId ? `/entries/${result.parentId}` : "/",
          );
          return;
        }

        router.refresh();
      } catch {
        setDeleteError("Could not delete this entry. Please try again.");
      }
    });
  }

  const subEntriesText =
    descendantCount === 0
      ? ""
      : descendantCount === 1
        ? " and its 1 sub-entry"
        : ` and its ${descendantCount} sub-entries`;

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <GuardedLink
        href={`/entries/${node.id}`}
        className="min-w-0 flex-1"
        aria-current={isCurrent ? "page" : undefined}
      >
        <Card
          className={cn(
            "py-1.5 px-2 text-base transition-colors bg-background hover:bg-foreground hover:text-background",
            isCurrent && "bg-primary/20",
          )}
        >
          <div className="flex items-center gap-2">
            <span className="truncate font-normal">{node.name}</span>
          </div>
        </Card>
      </GuardedLink>
      <Button
        variant="ghost"
        size="icon"
        nativeButton={false}
        className="shrink-0 button"
        title={`Add child of ${node.name}`}
        aria-label={`Add child of ${node.name}`}
        render={
          <GuardedLink href={`/entries/new?parentId=${node.id}`}>
            <FilePlusCorner className="size-4" />
          </GuardedLink>
        }
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            buttonVariants({ variant: "ghost", size: "icon" }),
            "shrink-0",
          )}
          title={`Actions for ${node.name}`}
          aria-label={`Actions for ${node.name}`}
        >
          <EllipsisVertical className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem>
            <FolderInput />
            Move
          </DropdownMenuItem>
          <DropdownMenuItem>
            <Tags />
            Categories
          </DropdownMenuItem>
          <DropdownMenuItem>
            <Copy />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={isPending}
            onClick={openConfirmation}
          >
            <Trash />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        open={isConfirmOpen}
        onOpenChange={setIsConfirmOpen}
        title="Delete entry?"
        description={`“${node.name}”${subEntriesText} will be moved to Trash. You can restore it within 30 days.`}
        confirmLabel="Delete"
        pendingLabel="Deleting..."
        isPending={isPending}
        error={deleteError}
        onConfirm={handleDelete}
      />
    </div>
  );
}
