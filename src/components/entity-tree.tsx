"use client";

import Link from "next/link";
import { ChevronRight, FilePlusCorner } from "lucide-react";
import type { EntityTreeNode } from "@/lib/entity-tree";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

type Props = {
  nodes: EntityTreeNode[];
  depth?: number;
};

function EntityRow({
  node,
  depth,
}: {
  node: EntityTreeNode;
  depth: number;
}) {
  const hasChildren = node.children.length > 0;

  const row = (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <Link href={`/entities/${node.id}`} className="min-w-0 flex-1">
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
          <Link href={`/entities/new?parentId=${node.id}`}>
            <FilePlusCorner className="size-4" />
          </Link>
        }
      />
    </div>
  );

  if (!hasChildren) {
    return (
      <div
        className="flex items-start gap-1"
        style={{ paddingLeft: depth * 16 }}
      >
        <span className="mt-3 size-8 shrink-0" aria-hidden="true" />
        {row}
      </div>
    );
  }

  return (
    <Collapsible defaultOpen className="group/collapsible">
      <div
        className="flex items-start gap-1"
        style={{ paddingLeft: depth * 16 }}
      >
        <CollapsibleTrigger
          className="mt-3 inline-flex size-8 shrink-0 items-center justify-center rounded-lg hover:bg-muted"
          aria-label={`Toggle children of ${node.name}`}
        >
          <ChevronRight
            className={cn(
              "size-4 transition-transform group-data-open/collapsible:rotate-90",
            )}
          />
        </CollapsibleTrigger>
        {row}
      </div>
      <CollapsibleContent>
        <EntityTree nodes={node.children} depth={depth + 1} />
      </CollapsibleContent>
    </Collapsible>
  );
}

export function EntityTree({ nodes, depth = 0 }: Props) {
  return (
    <ul className={cn("space-y-2", depth > 0 && "mt-2")}>
      {nodes.map((node) => (
        <li key={node.id}>
          <EntityRow node={node} depth={depth} />
        </li>
      ))}
    </ul>
  );
}
