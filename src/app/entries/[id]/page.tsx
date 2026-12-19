import { notFound } from "next/navigation";
import { getEntries, getEntry } from "@/app/entries/actions/entry-actions";
import { getScenes } from "@/app/entries/scenes/actions/scene-actions";
import { EntryEditor } from "@/components/entry-editor";
import { getParentCandidates } from "@/lib/entry-tree";
import { getSectionHeadingLevel } from "@/lib/user-preferences";
import type { Block } from "@blocknote/core";
import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const entry = await getEntry(id);

  return { title: entry?.name || "Entry" };
}

export default async function EntryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [entry, entries, scenes, sectionHeadingLevel] = await Promise.all([
    getEntry(id),
    getEntries(),
    getScenes(id),
    getSectionHeadingLevel(),
  ]);

  if (!entry) notFound();

  return (
    <>
      <Navbar />
      <EntryEditor
        key={entry.id}
        entryId={entry.id}
        initialName={entry.name}
        initialContent={entry.content as Block[]}
        initialParentId={entry.parentId}
        parentCandidates={getParentCandidates(entries, entry.id)}
        entries={entries}
        initialScenes={scenes}
        initialSectionHeadingLevel={sectionHeadingLevel}
      />
    </>
  );
}
