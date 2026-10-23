import Link from "next/link";
import { getEntries } from "@/app/entries/actions/entry-actions";
import { Button } from "@/components/ui/button";
import { FileUser, FilePlusCorner } from "lucide-react";
import Container from "@/components/container";
import { Navbar } from "@/components/navbar";
import { EntryTree } from "@/components/entry-tree";
import { buildEntryTree } from "@/lib/entry-tree";

export default async function Home() {
  const entries = await getEntries();
  const tree = buildEntryTree(entries);

  return (
    <>
      <Navbar />
      <Container className="max-w-3xl!">
        <div className="flex justify-between items-center">
          <h1 className="text-2xl font-bold flex items-center gap-2 mt-4">
            <FileUser /> Entries
          </h1>
          <Button
            nativeButton={false}
            className="text-base"
            render={
              <Link href="/entries/new">
                <FilePlusCorner className="size-4" />
                Add new
              </Link>
            }
          />
        </div>

        {entries.length === 0 && (
          <p className="text-lg text-gray-500 text-center">
            You don&apos;t have any entries yet. Create your first one.
          </p>
        )}

        {tree.length > 0 && <EntryTree nodes={tree} />}
      </Container>
    </>
  );
}
