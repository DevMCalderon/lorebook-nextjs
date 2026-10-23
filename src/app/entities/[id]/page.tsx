import { notFound } from "next/navigation";
import {
  getEntities,
  getEntity,
} from "@/app/entities/actions/entity-actions";
import { EntityEditor } from "@/components/entity-editor";
import { getParentCandidates } from "@/lib/entity-tree";
import type { Block } from "@blocknote/core";
import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const entity = await getEntity(id);

  return { title: entity?.name || "Entity" };
}

export default async function EntityPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [entity, entities] = await Promise.all([getEntity(id), getEntities()]);

  if (!entity) notFound();

  return (
    <>
      <Navbar />
      <EntityEditor
        entityId={entity.id}
        initialName={entity.name}
        initialContent={entity.content as Block[]}
        initialParentId={entity.parentId}
        parentCandidates={getParentCandidates(entities, entity.id)}
      />
    </>
  );
}
