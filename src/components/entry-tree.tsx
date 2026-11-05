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

  if (!hasChildren) {
    return (
      <div
        className="flex items-start gap-1"
        style={{ paddingLeft: depth * 16 }}
      >
        <span className="mt-3 size-8 shrink-0" aria-hidden="true" />
        <EntryRow node={node} isCurrent={isCurrent} />
      </div>
    );
  }

  return (
    <Collapsible
      className="group/collapsible"
      defaultOpen={ancestorIds?.has(node.id) ?? false}
    >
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
        <EntryRow node={node} isCurrent={isCurrent} />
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
