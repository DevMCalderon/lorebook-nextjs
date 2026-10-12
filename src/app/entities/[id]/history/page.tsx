import { getEntity } from "@/app/entities/actions/entity-actions";
import {
  getEntityVersions,
  restoreVersion,
} from "@/app/entities/actions/version-actions";
import { BackLink } from "@/components/back-link";
import Container from "@/components/container";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ArchiveRestore } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { Navbar } from "@/components/navbar";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const entity = await getEntity(id);

  return { title: `History - ${entity?.name || "Entity"}` };
}

export default async function HistoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const entity = await getEntity(id);
  if (!entity) notFound();

  const versions = await getEntityVersions(id);

  async function handleRestore(formData: FormData) {
    "use server";
    const versionId = formData.get("versionId") as string;
    await restoreVersion(id, versionId);
    redirect(`/entities/${id}`);
  }

  return (
    <>
      <Navbar />
      <Container className="max-w-3xl!">
        <BackLink href={`/entities/${id}`} />
        <h1 className="text-2xl font-bold my-4">
          Version history - {entity && entity.name ? entity.name : ""}
        </h1>

        {versions.length === 0 && (
          <p className="text-gray-500">
            No saved versions yet. Versions are created automatically as you keep
            editing.
          </p>
        )}

        <ul className="space-y-2">
          {versions.map((v) => (
            <li key={v.id}>
              <Card className="p-4 flex items-center justify-between flex-row">
                <div>
                  <p className="font-medium text-xl">{v.name}</p>
                  <p className="text-base text-gray-400">
                    {v.createdAt.toLocaleString()}
                  </p>
                </div>
                <form action={handleRestore}>
                  <input type="hidden" name="versionId" value={v.id} />
                  <Button type="submit" variant="outline" className="text-base">
                    <ArchiveRestore className="size-4" /> Restore
                  </Button>
                </form>
              </Card>
            </li>
          ))}
        </ul>
      </Container>
    </>
  );
}
