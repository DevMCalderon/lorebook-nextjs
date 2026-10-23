import Link from "next/link";
import { getEntities } from "@/app/entities/actions/entity-actions";
import { Button } from "@/components/ui/button";
import { FileUser, FilePlusCorner } from "lucide-react";
import Container from "@/components/container";
import { Navbar } from "@/components/navbar";
import { EntityTree } from "@/components/entity-tree";
import { buildEntityTree } from "@/lib/entity-tree";

export default async function Home() {
  const entities = await getEntities();
  const tree = buildEntityTree(entities);

  return (
    <>
      <Navbar />
      <Container className="max-w-3xl!">
        <p className="mx-auto py-2 text-center text-muted-foreground">
          The app for world-building writers
        </p>

        <div className="flex justify-between items-center mb-6">
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FileUser /> Entities
          </h1>
          <Button
            nativeButton={false}
            className="text-base"
            render={
              <Link href="/entities/new">
                <FilePlusCorner className="size-4" />
                Add new
              </Link>
            }
          />
        </div>

        {entities.length === 0 && (
          <p className="text-lg text-gray-500 text-center">
            You don&apos;t have any entities yet. Create your first one.
          </p>
        )}

        {tree.length > 0 && <EntityTree nodes={tree} />}
      </Container>
    </>
  );
}
