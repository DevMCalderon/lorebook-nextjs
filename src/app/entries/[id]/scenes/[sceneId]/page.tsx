import { notFound } from "next/navigation";
import { getScene } from "@/app/entries/scenes/actions/scene-actions";
import { SceneEditor } from "@/app/entries/scenes/components/scene-editor";
import Container from "@/components/container";
import { Navbar } from "@/components/navbar";
import type { Metadata } from "next";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; sceneId: string }>;
}): Promise<Metadata> {
  const { id, sceneId } = await params;
  const scene = await getScene(id, sceneId);

  return { title: scene?.name || "Scene" };
}

export default async function ScenePage({
  params,
}: {
  params: Promise<{ id: string; sceneId: string }>;
}) {
  const { id, sceneId } = await params;
  const scene = await getScene(id, sceneId);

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
