import { EntityEditor } from "@/components/entity-editor";
import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";
import { getEntities } from "@/app/entities/actions/entity-actions";
import { getParentCandidates } from "@/lib/entity-tree";

export const metadata: Metadata = {
  title: "New entity",
};

export default async function NewEntityPage({
  searchParams,
}: {
  searchParams: Promise<{ parentId?: string }>;
}) {
  const { parentId } = await searchParams;
  const entities = await getEntities();
  const parentCandidates = getParentCandidates(entities);
  const initialParentId =
    parentId && entities.some((entity) => entity.id === parentId)
      ? parentId
      : null;

  return (
    <>
      <Navbar />
      <EntityEditor
        initialParentId={initialParentId}
        parentCandidates={parentCandidates}
      />
    </>
  );
}
