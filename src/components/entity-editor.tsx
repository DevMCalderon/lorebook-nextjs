"use client";

import dynamic from "next/dynamic";
import type { Block } from "@blocknote/core";

const EntityEditorInner = dynamic(
  () => import("./entity-editor-inner").then((mod) => mod.EntityEditorInner),
  { ssr: false },
);

export type ParentCandidate = {
  id: string;
  name: string;
};

type Props = {
  entityId?: string;
  initialName?: string;
  initialContent?: Block[];
  initialParentId?: string | null;
  parentCandidates?: ParentCandidate[];
};

export function EntityEditor(props: Props) {
  return <EntityEditorInner {...props} />;
}
