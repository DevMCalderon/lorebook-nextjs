"use server";

import { blocksToPlainText } from "@/lib/blocks";
import { getDescendantIds, type EntryListItem } from "@/lib/entry-tree";
import {
  buildSnippet,
  CONTENT_SEARCH_LIMIT,
  normalizeSearchTerm,
  type EntrySearchSnippet,
} from "@/lib/entry-search";
import { prisma } from "@/lib/prisma";
import type { Block } from "@blocknote/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { maybeSnapshot } from "./version-actions";

export type EntryListRow = EntryListItem;

export type EntryContentMatch = {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  updatedAt: Date;
  snippet: EntrySearchSnippet;
};

const entryIdSchema = z.string().min(1);
const contentSearchTermSchema = z.string().trim().min(1).max(100);

// Trae TODAS las fichas, solo lo necesario para la lista (no el content completo, para que sea rápido)
export async function getEntries() {
  return prisma.entry.findMany({
    where: { deletedAt: null },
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
  return prisma.entry.findFirst({
    where: { id: entryIdSchema.parse(id), deletedAt: null },
  });
}

type ContentSearchRow = {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  updatedAt: Date;
  plainText: string;
};

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

// Busca en el plainText de todas las entries. Postgres no ignora acentos con
// `contains`, así que normalizamos ambos lados con translate + lower.
export async function searchEntriesByContent(term: string) {
  const parsedTerm = contentSearchTermSchema.safeParse(term);
  if (!parsedTerm.success) {
    return { matches: [] as EntryContentMatch[], hasMore: false };
  }

  const normalizedTerm = normalizeSearchTerm(parsedTerm.data);
  if (!normalizedTerm) {
    return { matches: [] as EntryContentMatch[], hasMore: false };
  }

  const rows = await prisma.$queryRaw<ContentSearchRow[]>`
    SELECT "id", "name", "type", "parentId", "updatedAt", "plainText"
    FROM "Entry"
    WHERE "deletedAt" IS NULL
      AND lower(
        translate(
          "plainText",
          'áàäâãåÁÀÄÂÃÅéèëêÉÈËÊíìïîÍÌÏÎóòöôõÓÒÖÔÕúùüûÚÙÜÛñÑçÇ',
          'aaaaaaAAAAAAeeeeEEEEiiiiIIIIoooooOOOOOuuuuUUUUnNcC'
        )
      ) LIKE ${`%${escapeLikePattern(normalizedTerm)}%`}
    ORDER BY "updatedAt" DESC
    LIMIT ${CONTENT_SEARCH_LIMIT + 1}
  `;

  const matches = rows
    .map((row) => {
      const snippet = buildSnippet(row.plainText, normalizedTerm);
      if (!snippet) return null;

      return {
        id: row.id,
        name: row.name,
        type: row.type,
        parentId: row.parentId,
        updatedAt: row.updatedAt,
        snippet,
      };
    })
    .filter((match): match is EntryContentMatch => match !== null)
    .slice(0, CONTENT_SEARCH_LIMIT);

  return { matches, hasMore: rows.length > CONTENT_SEARCH_LIMIT };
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
    const parent = await prisma.entry.findFirst({
      where: { id: resolvedParentId, deletedAt: null },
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

  // Antes de sobrescribir, guarda una foto de cómo estaba (si ya pasó suficiente tiempo).
  // Si la entry ya está en la papelera, no la tocamos.
  const current = await prisma.entry.findFirst({
    where: { id, deletedAt: null },
  });
  if (!current) return;

  await maybeSnapshot(id, current.name, current.content);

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

  const entry = await prisma.entry.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  if (!entry) {
    return { ok: false as const, error: "Entry not found." };
  }

  if (parentId) {
    const parent = await prisma.entry.findFirst({
      where: { id: parentId, deletedAt: null },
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

// Borrado lógico: la fila sigue en la base de datos para poder restaurarla
// desde la papelera. Toda la rama comparte deletedBatchId = id del origen.
export async function deleteEntry(id: string) {
  const entryId = entryIdSchema.parse(id);
  const entries = await getEntries();
  const entry = entries.find((item) => item.id === entryId);

  if (!entry) {
    return { ok: false as const, error: "Entry not found." };
  }

  const deletedIds = [entryId, ...getDescendantIds(entries, entryId)];

  await prisma.entry.updateMany({
    where: { id: { in: deletedIds }, deletedAt: null },
    data: { deletedAt: new Date(), deletedBatchId: entryId },
  });

  revalidatePath("/");
  revalidatePath("/trash");
  return { ok: true as const, deletedIds };
}
