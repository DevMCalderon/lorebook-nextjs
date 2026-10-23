"use client";

import { ChevronRight } from "lucide-react";
import type { EntryTreeNode } from "@/lib/entry-tree";
import { EntryRow } from "@/components/entry-row";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

type Props = {
  nodes: EntryTreeNode[];
  depth?: number;
};

function EntryTreeNodeRow({
  node,
  depth,
}: {
  node: EntryTreeNode;
  depth: number;
}) {
  const hasChildren = node.children.length > 0;

  if (!hasChildren) {
    return (
      <div
        className="flex items-start gap-1"
        style={{ paddingLeft: depth * 16 }}
      >
        <span className="mt-3 size-8 shrink-0" aria-hidden="true" />
        <EntryRow node={node} />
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
        <EntryRow node={node} />
      </div>
      <CollapsibleContent>
        <EntryTree nodes={node.children} depth={depth + 1} />
      </CollapsibleContent>
    </Collapsible>
  );
}

export function EntryTree({ nodes, depth = 0 }: Props) {
  return (
    <ul className={cn("space-y-2", depth > 0 && "mt-2")}>
      {nodes.map((node) => (
        <li key={node.id}>
          <EntryTreeNodeRow node={node} depth={depth} />
        </li>
      ))}
    </ul>
  );
}
