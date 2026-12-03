"use client";

import { useState } from "react";
import { Clapperboard } from "lucide-react";
import { getScenes } from "@/app/entries/scenes/actions/scene-actions";
import type { SceneListItem } from "@/app/entries/scenes/actions/scene-types";
import { NewSceneButton } from "./new-scene-button";
import { SceneList } from "./scene-list";

type Props = {
  entryId: string;
  initialScenes: SceneListItem[];
};

export function EntryScenes({ entryId, initialScenes }: Props) {
  const [scenes, setScenes] = useState(initialScenes);
  const [error, setError] = useState<string | null>(null);

  async function refreshScenes() {
    try {
      setScenes(await getScenes(entryId));
      setError(null);
    } catch {
      setError("Could not refresh the scenes list.");
    }
  }

  return (
    <section className="mt-2" aria-label="Scenes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Clapperboard className="size-4" />
          Scenes
        </h2>
        <div className="flex items-center gap-2">
          {scenes.length > 0 ? (
            <span className="text-sm text-muted-foreground">
              {scenes.length} {scenes.length === 1 ? "scene" : "scenes"}
            </span>
          ) : null}
          <NewSceneButton
            entryId={entryId}
            onSaved={() => {
              void refreshScenes();
            }}
          />
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {scenes.length === 0 ? (
        <p className="mt-4 text-center text-lg text-muted-foreground">
          You don&apos;t have any scenes for this entry yet.
        </p>
      ) : (
        <SceneList entryId={entryId} scenes={scenes} />
      )}
    </section>
  );
}
