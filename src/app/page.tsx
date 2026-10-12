import Link from "next/link";
import { getEntities } from "@/app/entities/actions/entity-actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FileUser, FilePlusCorner } from "lucide-react";
import { BookOpenText } from "lucide-react";
import Container from "@/components/container";
import { ThemeToggle } from "@/components/theme-toggle";

export default async function Home() {
  const entities = await getEntities();

  return (
    <Container className="max-w-3xl!">
      <div className="mx-auto text-center py-2" aria-label="Home link">
        <Link href="/">
          <span className="flex items-center justify-center gap-2 text-4xl font-extrabold">
            <BookOpenText className="size-12" />
            Lorebook
          </span>
          <span>The app for world-building writers</span>
        </Link>
        <div className="mt-4 flex justify-center">
          <ThemeToggle />
        </div>
      </div>

      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <FileUser /> Entities
        </h1>
        <div className="flex items-center gap-2">
          <ThemeToggle />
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
      </div>

      {entities.length === 0 && (
        <p className="text-lg text-gray-500 text-center">
          You don&apos;t have any entities yet. Create your first one.
        </p>
      )}

      <ul className="space-y-2">
        {entities.map((entity) => (
          <li key={entity.id}>
            <Link href={`/entities/${entity.id}`}>
              <Card className="p-4 hover:bg-gray-50 transition-colors text-xl">
                <div className="flex gap-2 items-center">
                  <span className="font-medium">{entity.name}</span>
                  <span className="text-base text-gray-400">
                    ({entity.type})
                  </span>
                </div>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </Container>
  );
}
