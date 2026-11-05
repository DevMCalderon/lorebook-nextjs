import Link from "next/link";
import { FilePlusCorner } from "lucide-react";
import type { EntryListItem } from "@/lib/entry-tree";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
    </div>
  );
}
