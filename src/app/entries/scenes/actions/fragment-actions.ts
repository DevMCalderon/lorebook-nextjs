"use server";

// Acciones de fragments: creación y guardado; los recursos ausentes se
// reportan como resultado para que el cliente no los reintente.
import { getFragmentPlainText } from "@/lib/fragments";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import { normalizeFragmentTitle } from "@/lib/scene-names";
import type { Block } from "@blocknote/core";
import { z } from "zod";
import type { FragmentData, NotFoundResult } from "./scene-types";

const sceneIdSchema = z.string().min(1);
const fragmentIdSchema = z.string().min(1);

export type CreateFragmentResult =
  | { ok: true; fragment: FragmentData }
  | NotFoundResult;

export async function createFragment(
  sceneId: string,
): Promise<CreateFragmentResult> {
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
    return { ok: false, code: "not_found", error: "Scene not found." };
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
        createdAt: true,
      },
    }),
    prisma.scene.updateMany({
      where: { id, entryId: scene.entryId },
      data: { updatedAt: new Date() },
    }),
  ]);

  return {
    ok: true,
    fragment: {
      id: fragment.id,
      title: fragment.title,
      content: fragment.content as Block[],
      createdAt: fragment.createdAt.toISOString(),
    },
  };
}

export type UpdateFragmentResult = { ok: true } | NotFoundResult;

export async function updateFragment(
  id: string,
  title: string,
  content: Block[],
): Promise<UpdateFragmentResult> {
  const userId = await requireUserId();
  const fragmentId = fragmentIdSchema.parse(id);

  // El fragment valida al dueño y la escena se alcanza por su relación: así
  // guardar solo necesita dos consultas, sin un findFirst previo.
  const [updated] = await prisma.$transaction([
    prisma.fragment.updateMany({
      where: {
        id: fragmentId,
        scene: { entry: { userId, deletedAt: null } },
      },
      data: {
        title: normalizeFragmentTitle(title),
        content: content as object,
        textFragment: getFragmentPlainText(content),
      },
    }),
    prisma.scene.updateMany({
      where: {
        fragments: { some: { id: fragmentId } },
        entry: { userId, deletedAt: null },
      },
      data: { updatedAt: new Date() },
    }),
  ]);

  if (updated.count === 0) {
    return { ok: false, code: "not_found", error: "Fragment not found." };
  }

  return { ok: true };
}
