import { notFound } from "next/navigation";
import { getEntity } from "@/app/entities/actions/entity-actions";
import { EntityEditor } from "@/components/entity-editor";
import type { Block } from "@blocknote/core";
import type { Metadata } from "next";
import { ThemeToggle } from "@/components/theme-toggle";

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
  const entity = await getEntity(id);

  if (!entity) notFound();

  return (
    <>
      <div className="flex justify-end p-4">
        <ThemeToggle />
      </div>
      <EntityEditor
        entityId={entity.id}
        initialName={entity.name}
        initialContent={entity.content as Block[]}
      />
    </>
  );
}
