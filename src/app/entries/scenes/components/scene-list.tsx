import type { SceneListItem } from "@/app/entries/scenes/actions/scene-actions";
import { GuardedLink } from "@/components/navigation-guard";
import { Card } from "@/components/ui/card";

type Props = {
  entryId: string;
  scenes: SceneListItem[];
};

export function SceneList({ entryId, scenes }: Props) {
  return (
    <ul className="mt-4 space-y-3">
      {scenes.map((scene) => (
        <li key={scene.id}>
          <GuardedLink
            href={`/entries/${entryId}/scenes/${scene.id}`}
            className="block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Card className="gap-1 px-4 py-3 transition-colors hover:bg-primary/30">
              <p className="text-lg font-medium">{scene.name}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                <span>
                  {scene.fragmentCount === 1
                    ? "1 fragment"
                    : `${scene.fragmentCount} fragments`}
                </span>
                <span>Updated {scene.updatedAt}</span>
              </div>
            </Card>
          </GuardedLink>
        </li>
      ))}
    </ul>
  );
}
