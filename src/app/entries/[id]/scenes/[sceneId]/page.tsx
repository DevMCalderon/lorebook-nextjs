import { notFound } from "next/navigation";
import { cache } from "react";
import { getScene } from "@/app/entries/scenes/actions/scene-actions";
import { SceneEditor } from "@/app/entries/scenes/components/scene-editor";
import Container from "@/components/container";
import { Navbar } from "@/components/navbar";
import type { Metadata } from "next";

// Metadata y página se renderizan en la misma petición: cache evita
// consultar la misma scene dos veces sin compartir datos entre usuarios.
const getSceneCached = cache(getScene);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; sceneId: string }>;
}): Promise<Metadata> {
  const { id, sceneId } = await params;
  const scene = await getSceneCached(id, sceneId);

  return { title: scene?.name || "Scene" };
}

export default async function ScenePage({
  params,
}: {
  params: Promise<{ id: string; sceneId: string }>;
}) {
  const { id, sceneId } = await params;
  const scene = await getSceneCached(id, sceneId);

  if (!scene) notFound();

  return (
    <>
      <Navbar />
      <Container className="max-w-3xl!">
        <SceneEditor
          key={scene.id}
          entryId={id}
          sceneId={scene.id}
          initialName={scene.name}
          initialFragments={scene.fragments}
        />
      </Container>
    </>
  );
}
