import { getEntries } from "@/app/entries/actions/entry-actions";
import Container from "@/components/container";
import { Navbar } from "@/components/navbar";
import { EntryExplorer } from "@/components/entry-explorer";

export default async function Home() {
  const entries = await getEntries();

  return (
    <>
      <Navbar />
      <Container className="max-w-3xl!">
        <EntryExplorer entries={entries} />
      </Container>
    </>
  );
}
