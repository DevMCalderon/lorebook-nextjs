import { EntryEditor } from "@/components/entry-editor";
import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";
import { getEntries } from "@/app/entries/actions/entry-actions";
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
  const entries = await getEntries();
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
      />
    </>
  );
}
