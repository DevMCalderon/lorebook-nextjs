"use server";

import { blocksToPlainText } from "@/lib/blocks";
import { getDescendantIds, type EntryListItem } from "@/lib/entry-tree";
import { prisma } from "@/lib/prisma";
import type { Block } from "@blocknote/core";
import { revalidatePath } from "next/cache";
import { maybeSnapshot } from "./version-actions";

export type EntryListRow = EntryListItem;

// Trae TODAS las fichas, solo lo necesario para la lista (no el content completo, para que sea rápido)
export async function getEntries() {
  return prisma.entry.findMany({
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
export async function getEntry(id: string) {
  return prisma.entry.findUnique({ where: { id } });
}

// Crea una ficha nueva
export async function createEntry(
  name: string,
  content: Block[],
  parentId?: string | null,
) {
  const plainText = blocksToPlainText(content);
  const resolvedParentId = parentId || null;

  if (resolvedParentId) {
    const parent = await prisma.entry.findUnique({
      where: { id: resolvedParentId },
      select: { id: true },
    });
    if (!parent) {
      throw new Error("Parent entry not found");
    }
  }

  const entry = await prisma.entry.create({
    data: {
      name: name || "Untitled",
      type: "character",
      content: content as object,
      plainText,
      parentId: resolvedParentId,
    },
  });

  revalidatePath("/");
  return entry.id;
}

// Actualiza una ficha que ya existe
export async function updateEntry(id: string, name: string, content: Block[]) {
  const plainText = blocksToPlainText(content);

  // Antes de sobrescribir, guarda una foto de cómo estaba (si ya pasó suficiente tiempo)
  const current = await prisma.entry.findUnique({ where: { id } });
  if (current) {
    await maybeSnapshot(id, current.name, current.content);
  }

  await prisma.entry.update({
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

export async function setEntryParent(id: string, parentId: string | null) {
  if (parentId === id) {
    return { ok: false as const, error: "An entry cannot be its own parent." };
  }

  const entry = await prisma.entry.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!entry) {
    return { ok: false as const, error: "Entry not found." };
  }

  if (parentId) {
    const parent = await prisma.entry.findUnique({
      where: { id: parentId },
      select: { id: true },
    });
    if (!parent) {
      return { ok: false as const, error: "Parent entry not found." };
    }

    const entries = await getEntries();
    const descendants = getDescendantIds(entries, id);
    if (descendants.has(parentId)) {
      return {
        ok: false as const,
        error: "Cannot move an entry under one of its descendants.",
      };
    }
  }

  await prisma.entry.update({
    where: { id },
    data: { parentId },
  });

  revalidatePath("/");
  revalidatePath(`/entries/${id}`);
  return { ok: true as const };
}
