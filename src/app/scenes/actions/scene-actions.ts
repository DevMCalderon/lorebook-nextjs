"use server";

import { getFragmentPlainText } from "@/lib/fragments";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import type { Block } from "@blocknote/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";

const sceneIdSchema = z.string().min(1);
const fragmentIdSchema = z.string().min(1);
const nameSchema = z.string().trim().max(200);
const fragmentTitleSchema = z.string().trim().max(200);

function normalizeSceneName(name: string): string {
  const result = nameSchema.safeParse(name);
  return result.success && result.data.length > 0 ? result.data : "Untitled";
}

function normalizeFragmentTitle(title: string): string {
  const result = fragmentTitleSchema.safeParse(title);
  return result.success ? result.data : "";
}

export type SceneListItem = {
  id: string;
  name: string;
  entryName: string | null;
  fragmentCount: number;
  updatedAt: Date;
};

export type FragmentData = {
  id: string;
  title: string;
  content: Block[];
};

export type SceneDetail = {
  id: string;
  name: string;
  fragments: FragmentData[];
};

// Trae todas las scenes con solo lo necesario para el listado, sin cargar el
// texto completo de sus fragments.
export async function getScenes(): Promise<SceneListItem[]> {
  const userId = await requireUserId();
  const scenes = await prisma.scene.findMany({
    where: { userId },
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

// Trae una scene completa para abrirla en el editor. Los fragments van del más
// reciente al más antiguo, igual que en el diálogo de creación.
export async function getScene(id: string): Promise<SceneDetail | null> {
  const userId = await requireUserId();
  const result = sceneIdSchema.safeParse(id);
  if (!result.success) return null;

  const scene = await prisma.scene.findFirst({
    where: { id: result.data, userId },
    select: {
      id: true,
      name: true,
      fragments: {
        select: {
          id: true,
          title: true,
          content: true,
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!scene) return null;

  return {
    id: scene.id,
    name: scene.name,
    fragments: scene.fragments.map((fragment) => ({
      id: fragment.id,
      title: fragment.title,
      content: fragment.content as Block[],
    })),
  };
}

export async function createScene(name: string): Promise<string> {
  const userId = await requireUserId();
  const scene = await prisma.scene.create({
    data: { name: normalizeSceneName(name), userId },
    select: { id: true },
  });

  revalidatePath("/scenes");
  return scene.id;
}

export async function updateSceneName(id: string, name: string): Promise<void> {
  const userId = await requireUserId();
  const sceneId = sceneIdSchema.parse(id);

  const updated = await prisma.scene.updateMany({
    where: { id: sceneId, userId },
    data: { name: normalizeSceneName(name) },
  });

  if (updated.count === 0) {
    throw new Error("Scene not found.");
  }

  revalidatePath("/scenes");
}

export async function createFragment(sceneId: string): Promise<FragmentData> {
  const userId = await requireUserId();
  const id = sceneIdSchema.parse(sceneId);
  const scene = await prisma.scene.findFirst({
    where: { id, userId },
    select: { id: true },
  });

  if (!scene) {
    throw new Error("Scene not found.");
  }

  const [fragment] = await prisma.$transaction([
    prisma.fragment.create({
      data: {
        sceneId: id,
        title: "",
        content: [],
        textFragment: "",
      },
      select: {
        id: true,
        title: true,
        content: true,
      },
    }),
    prisma.scene.updateMany({
      where: { id, userId },
      data: { updatedAt: new Date() },
    }),
  ]);

  revalidatePath("/scenes");

  return {
    id: fragment.id,
    title: fragment.title,
    content: fragment.content as Block[],
  };
}

export async function updateFragment(
  id: string,
  title: string,
  content: Block[],
): Promise<void> {
  const userId = await requireUserId();
  const fragmentId = fragmentIdSchema.parse(id);

  const fragment = await prisma.fragment.findFirst({
    where: { id: fragmentId, scene: { userId } },
    select: { sceneId: true },
  });

  if (!fragment) {
    throw new Error("Fragment not found.");
  }

  const updated = await prisma.fragment.updateMany({
    where: { id: fragmentId, scene: { userId } },
    data: {
      title: normalizeFragmentTitle(title),
      content: content as object,
      textFragment: getFragmentPlainText(content),
    },
  });

  if (updated.count === 0) {
    throw new Error("Fragment not found.");
  }

  if (fragment.sceneId) {
    await prisma.scene.updateMany({
      where: { id: fragment.sceneId, userId },
      data: { updatedAt: new Date() },
    });
  }

  revalidatePath("/scenes");
}
