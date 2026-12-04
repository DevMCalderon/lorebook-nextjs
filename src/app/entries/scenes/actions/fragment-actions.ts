"use server";

import { getFragmentPlainText } from "@/lib/fragments";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import { normalizeFragmentTitle } from "@/lib/scene-names";
import type { Block } from "@blocknote/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { FragmentData } from "./scene-types";

const sceneIdSchema = z.string().min(1);
const fragmentIdSchema = z.string().min(1);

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
