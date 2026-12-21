import { auth } from "@/auth";
import { notFound } from "next/navigation";
import { getEntries, getEntry } from "@/app/entries/actions/entry-actions";
import { getScenes } from "@/app/entries/scenes/actions/scene-actions";
import { EntryEditor } from "@/components/entry-editor";
import { encodeBase64 } from "@/lib/collaboration/protocol";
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
  const [entry, entries, scenes, sectionHeadingLevel, session] =
    await Promise.all([
      getEntry(id),
      getEntries(),
      getScenes(id),
      getSectionHeadingLevel(),
      auth(),
    ]);

  if (!entry) notFound();

  const isTestMode =
    process.env.NODE_ENV !== "production" && process.env.E2E_TEST_MODE === "1";
  const collaborationPollIntervalMs = isTestMode ? 300 : 3000;

  return (
    <>
      <Navbar />
      <EntryEditor
        key={entry.id}
        entryId={entry.id}
        initialName={entry.name}
        initialContent={entry.content as Block[]}
        initialYdocState={
          entry.ydoc ? encodeBase64(new Uint8Array(entry.ydoc)) : null
        }
        initialDocVersion={entry.docVersion}
        initialDocGeneration={entry.docGeneration}
        accountName={session?.user?.name ?? null}
        collaborationPollIntervalMs={collaborationPollIntervalMs}
        initialParentId={entry.parentId}
        parentCandidates={getParentCandidates(entries, entry.id)}
        entries={entries}
        initialScenes={scenes}
        initialSectionHeadingLevel={sectionHeadingLevel}
      />
    </>
  );
}
