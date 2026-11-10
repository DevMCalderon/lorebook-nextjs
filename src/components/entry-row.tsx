import Link from "next/link";
import {
  Copy,
  EllipsisVertical,
  FilePlusCorner,
  FolderInput,
  Tags,
  Trash,
} from "lucide-react";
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
};

export function EntryRow({ node, isCurrent = false }: Props) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <Link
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
      </Link>
      <Button
        variant="ghost"
        size="icon"
        nativeButton={false}
        className="shrink-0 button"
        title={`Add child of ${node.name}`}
        aria-label={`Add child of ${node.name}`}
        render={
          <Link href={`/entries/new?parentId=${node.id}`}>
            <FilePlusCorner className="size-4" />
          </Link>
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
          <DropdownMenuItem variant="destructive">
            <Trash />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
