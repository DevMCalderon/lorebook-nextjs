"use server";

import { getFragmentPlainText } from "@/lib/fragments";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import type { Block } from "@blocknote/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";

const entryIdSchema = z.string().min(1);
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
  fragmentCount: number;
  updatedAt: string;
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

// Trae solo las scenes de una entry, con lo necesario para el listado.
export async function getScenes(entryId: string): Promise<SceneListItem[]> {
  const userId = await requireUserId();
  const result = entryIdSchema.safeParse(entryId);
  if (!result.success) return [];

  const scenes = await prisma.scene.findMany({
    where: {
      entryId: result.data,
      entry: { userId, deletedAt: null },
    },
    select: {
      id: true,
      name: true,
      updatedAt: true,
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
    fragmentCount: scene._count.fragments,
    // Se formatea en el servidor para que el HTML inicial y las
    // actualizaciones del cliente muestren exactamente el mismo texto.
    updatedAt: scene.updatedAt.toLocaleString(),
  }));
}

// Trae una scene completa validando que pertenezca a la entry y al usuario.
export async function getScene(
  entryId: string,
  sceneId: string,
): Promise<SceneDetail | null> {
  const userId = await requireUserId();
  const entry = entryIdSchema.safeParse(entryId);
  const scene = sceneIdSchema.safeParse(sceneId);
  if (!entry.success || !scene.success) return null;

  const result = await prisma.scene.findFirst({
    where: {
      id: scene.data,
      entryId: entry.data,
      entry: { userId, deletedAt: null },
    },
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

  if (!result) return null;

  return {
    id: result.id,
    name: result.name,
    fragments: result.fragments.map((fragment) => ({
      id: fragment.id,
      title: fragment.title,
      content: fragment.content as Block[],
    })),
  };
}

export async function createScene(
  entryId: string,
  name: string,
): Promise<string> {
  const userId = await requireUserId();
  const parsedEntryId = entryIdSchema.parse(entryId);

  const entry = await prisma.entry.findFirst({
    where: {
      id: parsedEntryId,
      userId,
      deletedAt: null,
    },
    select: { id: true },
  });

  if (!entry) {
    throw new Error("Entry not found.");
  }

  const scene = await prisma.scene.create({
    data: {
      name: normalizeSceneName(name),
      entryId: entry.id,
    },
    select: { id: true },
  });

  revalidatePath(`/entries/${entry.id}`);
  return scene.id;
}

export async function updateSceneName(id: string, name: string): Promise<void> {
  const userId = await requireUserId();
  const sceneId = sceneIdSchema.parse(id);

  const scene = await prisma.scene.findFirst({
    where: {
      id: sceneId,
      entry: { userId, deletedAt: null },
    },
    select: { entryId: true },
  });

  if (!scene) {
    throw new Error("Scene not found.");
  }

  const updated = await prisma.scene.updateMany({
    where: {
      id: sceneId,
      entry: { userId, deletedAt: null },
    },
    data: { name: normalizeSceneName(name) },
  });

  if (updated.count === 0) {
    throw new Error("Scene not found.");
  }

  revalidatePath(`/entries/${scene.entryId}`);
}

export async function createFragment(sceneId: string): Promise<FragmentData> {
  const userId = await requireUserId();
  const id = sceneIdSchema.parse(sceneId);
  const scene = await prisma.scene.findFirst({
    where: {
      id,
      entry: { userId, deletedAt: null },
    },
    select: { id: true, entryId: true },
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
      where: { id, entryId: scene.entryId },
      data: { updatedAt: new Date() },
    }),
  ]);

  revalidatePath(`/entries/${scene.entryId}`);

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
    where: {
      id: fragmentId,
      scene: { entry: { userId, deletedAt: null } },
    },
    select: {
      sceneId: true,
      scene: {
        select: {
          entryId: true,
        },
      },
    },
  });

  if (!fragment || !fragment.scene) {
    throw new Error("Fragment not found.");
  }

  const updated = await prisma.fragment.updateMany({
    where: {
      id: fragmentId,
      scene: { entry: { userId, deletedAt: null } },
    },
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
      where: { id: fragment.sceneId, entryId: fragment.scene.entryId },
      data: { updatedAt: new Date() },
    });
  }

  revalidatePath(`/entries/${fragment.scene.entryId}`);
}
