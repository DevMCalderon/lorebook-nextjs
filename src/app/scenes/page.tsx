import { getScenes } from "@/app/scenes/actions/scene-actions";
import { NewSceneButton } from "@/app/scenes/components/new-scene-button";
import { SceneList } from "@/app/scenes/components/scene-list";
import Container from "@/components/container";
import { Navbar } from "@/components/navbar";
import { Clapperboard } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Scenes",
};

export default async function ScenesPage() {
  const scenes = await getScenes();

  return (
    <>
      <Navbar />
      <Container className="max-w-3xl!">
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="flex items-center gap-2 text-lg font-bold">
            <Clapperboard className="size-4" />
            Scenes
          </h1>
          <div className="flex items-center gap-2">
            {scenes.length > 0 && (
              <span className="text-sm text-muted-foreground">
                {scenes.length} {scenes.length === 1 ? "scene" : "scenes"}
              </span>
            )}
            <NewSceneButton />
          </div>
        </div>

        {scenes.length === 0 ? (
          <p className="mt-4 text-center text-lg text-gray-500">
            You don&apos;t have any scenes yet.
          </p>
        ) : (
          <SceneList scenes={scenes} />
        )}
      </Container>
    </>
  );
}
