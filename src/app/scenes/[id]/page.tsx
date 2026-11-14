import { notFound } from "next/navigation";
import { getScene } from "@/app/scenes/actions/scene-actions";
import { SceneEditor } from "@/app/scenes/components/scene-editor";
import Container from "@/components/container";
import { Navbar } from "@/components/navbar";
import type { Metadata } from "next";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const scene = await getScene(id);

  return { title: scene?.name || "Scene" };
}

export default async function ScenePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const scene = await getScene(id);

  if (!scene) notFound();

  return (
    <>
      <Navbar />
      <Container className="max-w-3xl!">
        <SceneEditor
          key={scene.id}
          sceneId={scene.id}
          initialName={scene.name}
          initialFragments={scene.fragments}
        />
      </Container>
    </>
  );
}
