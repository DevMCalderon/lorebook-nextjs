import Link from "next/link";
import type { SceneListItem } from "@/app/scenes/actions/scene-actions";
import { Card } from "@/components/ui/card";

type Props = {
  scenes: SceneListItem[];
};

export function SceneList({ scenes }: Props) {
  return (
    <ul className="mt-4 space-y-3">
      {scenes.map((scene) => (
        <li key={scene.id}>
          <Link
            href={`/scenes/${scene.id}`}
            className="block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Card className="gap-1 px-4 py-3 transition-colors hover:bg-primary/30">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-lg font-medium">{scene.name}</p>
                <p className="text-sm text-muted-foreground">
                  {scene.entryName ?? "No entry"}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                <span>
                  {scene.fragmentCount === 1
                    ? "1 fragment"
                    : `${scene.fragmentCount} fragments`}
                </span>
                <span>Updated {scene.updatedAt.toLocaleString()}</span>
              </div>
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  );
}
