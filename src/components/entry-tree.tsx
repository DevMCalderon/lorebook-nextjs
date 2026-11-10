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
  currentEntryId?: string;
  ancestorIds?: Set<string>;
};

function countDescendants(node: EntryTreeNode): number {
  return node.children.reduce(
    (total, child) => total + 1 + countDescendants(child),
    0,
  );
}

function EntryTreeNodeRow({
  node,
  depth,
  currentEntryId,
  ancestorIds,
}: {
  node: EntryTreeNode;
  depth: number;
  currentEntryId?: string;
  ancestorIds?: Set<string>;
}) {
  const hasChildren = node.children.length > 0;
  const isCurrent = node.id === currentEntryId;
  const descendantCount = countDescendants(node);

  if (!hasChildren) {
    return (
      <div
        className="flex items-start gap-1"
        style={{ paddingLeft: depth * 16 }}
      >
        <span className="size-4" aria-hidden="true" />
        <EntryRow
          node={node}
          isCurrent={isCurrent}
          descendantCount={descendantCount}
        />
      </div>
    );
  }

  return (
    <Collapsible defaultOpen={ancestorIds?.has(node.id) ?? false}>
      <div
        className="flex items-start gap-1"
        style={{ paddingLeft: depth * 16 }}
      >
        <CollapsibleTrigger
          className="group/trigger self-center inline-flex size-4 shrink-0 items-center justify-center rounded-lg button"
          aria-label={`Toggle children of ${node.name}`}
        >
          <ChevronRight className="size-4 transition-transform group-data-panel-open/trigger:rotate-90" />
        </CollapsibleTrigger>
        <EntryRow
          node={node}
          isCurrent={isCurrent}
          descendantCount={descendantCount}
        />
      </div>
      <CollapsibleContent>
        <EntryTree
          nodes={node.children}
          depth={depth + 1}
          currentEntryId={currentEntryId}
          ancestorIds={ancestorIds}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

export function EntryTree({
  nodes,
  depth = 0,
  currentEntryId,
  ancestorIds,
}: Props) {
  return (
    <ul className={cn("space-y-2", depth > 0 && "mt-2")}>
      {nodes.map((node) => (
        <li key={node.id}>
          <EntryTreeNodeRow
            node={node}
            depth={depth}
            currentEntryId={currentEntryId}
            ancestorIds={ancestorIds}
          />
        </li>
      ))}
    </ul>
  );
}
