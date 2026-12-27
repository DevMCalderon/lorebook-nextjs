"use server";

// Acciones de scenes: lectura, creación y cambio de nombre; los recursos
// ausentes se reportan como resultado para que el cliente no los reintente.
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import { normalizeSceneName } from "@/lib/scene-names";
import type { Block } from "@blocknote/core";
import { z } from "zod";
import type {
  NotFoundResult,
  SceneDetail,
  SceneListItem,
} from "./scene-types";

const entryIdSchema = z.string().min(1);
const sceneIdSchema = z.string().min(1);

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
          createdAt: true,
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
      createdAt: fragment.createdAt.toISOString(),
    })),
  };
}

export type CreateSceneResult =
  | { ok: true; sceneId: string }
  | NotFoundResult;

export async function createScene(
  entryId: string,
  name: string,
): Promise<CreateSceneResult> {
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
    return { ok: false, code: "not_found", error: "Entry not found." };
  }

  const scene = await prisma.scene.create({
    data: {
      name: normalizeSceneName(name),
      entryId: entry.id,
    },
    select: { id: true },
  });

  return { ok: true, sceneId: scene.id };
}

export type UpdateSceneNameResult = { ok: true } | NotFoundResult;

export async function updateSceneName(
  id: string,
  name: string,
): Promise<UpdateSceneNameResult> {
  const userId = await requireUserId();
  const sceneId = sceneIdSchema.parse(id);

  const updated = await prisma.scene.updateMany({
    where: {
      id: sceneId,
      entry: { userId, deletedAt: null },
    },
    data: { name: normalizeSceneName(name) },
  });

  if (updated.count === 0) {
    return { ok: false, code: "not_found", error: "Scene not found." };
  }

  return { ok: true };
}
