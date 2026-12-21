"use client";

import dynamic from "next/dynamic";
import type { Block } from "@blocknote/core";
import type { SceneListItem } from "@/app/entries/scenes/actions/scene-types";
import type { EntryListItem } from "@/lib/entry-tree";
import type { SectionHeadingLevel } from "@/lib/section-heading-levels";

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
  initialYdocState?: string | null;
  initialDocVersion?: number;
  initialDocGeneration?: number;
  accountName?: string | null;
  collaborationPollIntervalMs?: number;
  initialParentId?: string | null;
  parentCandidates?: ParentCandidate[];
  entries?: EntryListItem[];
  initialScenes?: SceneListItem[];
  initialSectionHeadingLevel: SectionHeadingLevel;
};

export function EntryEditor(props: Props) {
  return (
    <EntryEditorInner key={props.entryId ?? "new"} {...props} />
  );
}
