"use server";

import { blocksToPlainText } from "@/lib/blocks";
import { getDescendantIds, type EntityListItem } from "@/lib/entity-tree";
import { prisma } from "@/lib/prisma";
import type { Block } from "@blocknote/core";
import { revalidatePath } from "next/cache";
import { maybeSnapshot } from "./version-actions";

export type EntityListRow = EntityListItem;

// Trae TODAS las fichas, solo lo necesario para la lista (no el content completo, para que sea rápido)
export async function getEntities() {
  return prisma.entity.findMany({
    select: {
      id: true,
      name: true,
      type: true,
      parentId: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: "desc" },
  });
}

// Trae UNA ficha completa, con su content, para abrirla en el editor
export async function getEntity(id: string) {
  return prisma.entity.findUnique({ where: { id } });
}

// Crea una ficha nueva
export async function createEntity(
  name: string,
  content: Block[],
  parentId?: string | null,
) {
  const plainText = blocksToPlainText(content);
  const resolvedParentId = parentId || null;

  if (resolvedParentId) {
    const parent = await prisma.entity.findUnique({
      where: { id: resolvedParentId },
      select: { id: true },
    });
    if (!parent) {
      throw new Error("Parent entity not found");
    }
  }

  const entity = await prisma.entity.create({
    data: {
      name: name || "Untitled",
      type: "character",
      content: content as object,
      plainText,
      parentId: resolvedParentId,
    },
  });

  revalidatePath("/");
  return entity.id;
}

// Actualiza una ficha que ya existe
export async function updateEntity(id: string, name: string, content: Block[]) {
  const plainText = blocksToPlainText(content);

  // Antes de sobrescribir, guarda una foto de cómo estaba (si ya pasó suficiente tiempo)
  const current = await prisma.entity.findUnique({ where: { id } });
  if (current) {
    await maybeSnapshot(id, current.name, current.content);
  }

  await prisma.entity.update({
    where: { id },
    data: {
      name: name || "Untitled",
      content: content as object,
      plainText,
    },
  });

  // revalidatePath("/") le dice a Next.js: "la lista de fichas en la página principal quedó desactualizada, la próxima vez que alguien la visite, tráela de nuevo de la base de datos
  revalidatePath("/");
}

export async function setEntityParent(id: string, parentId: string | null) {
  if (parentId === id) {
    return { ok: false as const, error: "An entity cannot be its own parent." };
  }

  const entity = await prisma.entity.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!entity) {
    return { ok: false as const, error: "Entity not found." };
  }

  if (parentId) {
    const parent = await prisma.entity.findUnique({
      where: { id: parentId },
      select: { id: true },
    });
    if (!parent) {
      return { ok: false as const, error: "Parent entity not found." };
    }

    const entities = await getEntities();
    const descendants = getDescendantIds(entities, id);
    if (descendants.has(parentId)) {
      return {
        ok: false as const,
        error: "Cannot move an entity under one of its descendants.",
      };
    }
  }

  await prisma.entity.update({
    where: { id },
    data: { parentId },
  });

  revalidatePath("/");
  revalidatePath(`/entities/${id}`);
  return { ok: true as const };
}
