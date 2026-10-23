import Link from "next/link";
import { FilePlusCorner } from "lucide-react";
import type { EntryListItem } from "@/lib/entry-tree";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type Props = {
  node: EntryListItem;
};

export function EntryRow({ node }: Props) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <Link href={`/entries/${node.id}`} className="min-w-0 flex-1">
        <Card className="p-4 text-xl transition-colors hover:bg-foreground hover:text-background">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium">{node.name}</span>
            <span className="shrink-0 text-base text-gray-400">
              ({node.type})
            </span>
          </div>
        </Card>
      </Link>
      <Button
        variant="ghost"
        size="icon"
        nativeButton={false}
        className="shrink-0"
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
