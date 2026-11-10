import type { Metadata } from "next";
import { Trash2 } from "lucide-react";
import { getTrashGroups } from "@/app/trash/actions/trash-actions";
import { BackLink } from "@/components/back-link";
import Container from "@/components/container";
import { Navbar } from "@/components/navbar";
import { TrashGroups } from "@/components/trash-groups";

export const metadata: Metadata = {
  title: "Trash",
};

// La purga de 30 días corre al abrir la página, así que no debe cachearse.
export const dynamic = "force-dynamic";

export default async function TrashPage() {
  const groups = await getTrashGroups();

  return (
    <>
      <Navbar />
      <Container className="max-w-3xl!">
        <BackLink />
        <h1 className="my-4 flex items-center gap-2 text-2xl font-bold">
          <Trash2 className="size-5" />
          Trash
        </h1>
        <p className="text-muted-foreground">
          Entries are permanently deleted 30 days after they are moved here.
        </p>

        <TrashGroups groups={groups} />
      </Container>
    </>
  );
}
