"use server";

import { prisma } from "@/lib/prisma";

export type SceneListItem = {
  id: string;
  name: string;
  entryName: string | null;
  fragmentCount: number;
  updatedAt: Date;
};

// Trae todas las scenes con solo lo necesario para el listado, sin cargar el
// texto completo de sus fragments.
export async function getScenes(): Promise<SceneListItem[]> {
  const scenes = await prisma.scene.findMany({
    select: {
      id: true,
      name: true,
      updatedAt: true,
      entry: {
        select: {
          name: true,
        },
      },
      _count: {
        select: {
          fragments: true,
        },
      },
    },
    orderBy: { updatedAt: "desc" },
  });

  return scenes.map((scene) => ({
    id: scene.id,
    name: scene.name,
    entryName: scene.entry?.name ?? null,
    fragmentCount: scene._count.fragments,
    updatedAt: scene.updatedAt,
  }));
}
