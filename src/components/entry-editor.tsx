"use client";

import dynamic from "next/dynamic";
import type { Block } from "@blocknote/core";
import type { SceneListItem } from "@/app/entries/scenes/actions/scene-actions";
import type { EntryListItem } from "@/lib/entry-tree";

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
  entries?: EntryListItem[];
  initialScenes?: SceneListItem[];
};

export function EntryEditor(props: Props) {
  return <EntryEditorInner {...props} />;
}
