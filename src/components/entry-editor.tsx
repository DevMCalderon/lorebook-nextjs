"use client";

import dynamic from "next/dynamic";
import type { Block } from "@blocknote/core";

const EntryEditorInner = dynamic(
  () => import("./entry-editor-inner").then((mod) => mod.EntryEditorInner),
  { ssr: false },
);

export type ParentCandidate = {
  id: string;
  name: string;
};

type Props = {
  entryId?: string;
  initialName?: string;
  initialContent?: Block[];
  initialParentId?: string | null;
  parentCandidates?: ParentCandidate[];
};

export function EntryEditor(props: Props) {
  return <EntryEditorInner {...props} />;
}
