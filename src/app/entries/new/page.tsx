import { EntryEditor } from "@/components/entry-editor";
import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";
import { getEntries } from "@/app/entries/actions/entry-actions";
import { getSectionHeadingLevel } from "@/lib/user-preferences";
import { getParentCandidates } from "@/lib/entry-tree";

export const metadata: Metadata = {
  title: "New entry",
};

export default async function NewEntryPage({
  searchParams,
}: {
  searchParams: Promise<{ parentId?: string }>;
}) {
  const { parentId } = await searchParams;
  const [entries, sectionHeadingLevel] = await Promise.all([
    getEntries(),
    getSectionHeadingLevel(),
  ]);
  const parentCandidates = getParentCandidates(entries);
  const initialParentId =
    parentId && entries.some((entry) => entry.id === parentId)
      ? parentId
      : null;

  return (
    <>
      <Navbar />
      <EntryEditor
        // Cambiar solo el query string no remonta la página; la key reinicia
        // el editor y aplica el nuevo parentId.
        key={initialParentId ?? "root"}
        initialParentId={initialParentId}
        parentCandidates={parentCandidates}
        entries={entries}
        initialSectionHeadingLevel={sectionHeadingLevel}
      />
    </>
  );
}
