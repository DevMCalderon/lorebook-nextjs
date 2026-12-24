"use server";

import { getDescendantIds, type EntryListItem } from "@/lib/entry-tree";
import {
  ENTRY_TITLE_TOO_LONG_MESSAGE,
  isEntryTitleWithinLimit,
} from "@/lib/entry-title";
import {
  buildSnippet,
  CONTENT_SEARCH_LIMIT,
  normalizeSearchTerm,
  type EntrySearchSnippet,
} from "@/lib/entry-search";
import { seedEntryDocument } from "@/lib/collaboration/entry-document";
import { assertUpdateWithinLimit } from "@/lib/collaboration/protocol";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import { maybeSnapshot } from "@/lib/version-snapshots";
import type { Block } from "@blocknote/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";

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
const entryTitleSchema = z.string().refine(isEntryTitleWithinLimit, {
  message: ENTRY_TITLE_TOO_LONG_MESSAGE,
});
const contentSearchTermSchema = z.string().trim().min(1).max(100);

// Todas las consultas internas reciben el userId ya resuelto para no repetir
// auth() dentro de una misma operación.
async function findEntries(userId: string) {
  return prisma.entry.findMany({
    where: { userId, deletedAt: null },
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

// Trae TODAS las fichas, solo lo necesario para la lista (no el content completo, para que sea rápido)
export async function getEntries(): Promise<EntryListRow[]> {
  const userId = await requireUserId();
  return findEntries(userId);
}

// Trae UNA ficha completa, con su content, para abrirla en el editor
export async function getEntry(id: string) {
  const userId = await requireUserId();

  return prisma.entry.findFirst({
    where: { id: entryIdSchema.parse(id), userId, deletedAt: null },
  });
}

// Trae solo el título actual para reconciliarlo tras un guardado local sin
// recargar el contenido completo de la ficha.
export async function getEntryTitle(id: string): Promise<string | null> {
  const userId = await requireUserId();
  const entry = await prisma.entry.findFirst({
    where: { id: entryIdSchema.parse(id), userId, deletedAt: null },
    select: { name: true },
  });
  return entry?.name ?? null;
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
  const userId = await requireUserId();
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
    WHERE "userId" = ${userId}
      AND "deletedAt" IS NULL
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
  const userId = await requireUserId();
  const parsedName = entryTitleSchema.parse(name);
  const seeded = seedEntryDocument(content);
  assertUpdateWithinLimit(seeded.ydoc);
  const resolvedParentId = parentId || null;

  if (resolvedParentId) {
    const parent = await prisma.entry.findFirst({
      where: { id: resolvedParentId, userId, deletedAt: null },
      select: { id: true },
    });
    if (!parent) {
      throw new Error("Parent entry not found");
    }
  }

  const entry = await prisma.entry.create({
    data: {
      userId,
      name: parsedName || "Untitled",
      type: "character",
      content: seeded.blocks as object,
      plainText: seeded.plainText,
      ydoc: seeded.ydoc,
      docVersion: 1,
      parentId: resolvedParentId,
    },
  });

  revalidatePath("/");
  return entry.id;
}

export type UpdateEntryResult =
  | { ok: true }
  | { ok: false; error: string };

// Actualiza una ficha que ya existe con un reemplazo completo del contenido.
// Regenera el Y.Doc y la generación para que los clientes abiertos adopten el
// nuevo estado en vez de mezclarlo con ramas Yjs antiguas.
export async function updateEntry(
  id: string,
  name: string,
  content: Block[],
): Promise<UpdateEntryResult> {
  const userId = await requireUserId();
  const parsedName = entryTitleSchema.parse(name);
  const seeded = seedEntryDocument(content);
  assertUpdateWithinLimit(seeded.ydoc);

  // Antes de sobrescribir, guarda una foto de cómo estaba (si ya pasó suficiente tiempo).
  // Si la entry ya está en la papelera o es de otro usuario, no la tocamos.
  const current = await prisma.entry.findFirst({
    where: { id, userId, deletedAt: null },
  });
  if (!current) {
    return { ok: false, error: "Entry not found." };
  }

  await maybeSnapshot(
    id,
    userId,
    current.name,
    current.content,
    current.ydoc,
  );

  const { count } = await prisma.entry.updateMany({
    where: { id, userId, deletedAt: null },
    data: {
      name: parsedName || "Untitled",
      content: seeded.blocks as object,
      plainText: seeded.plainText,
      ydoc: seeded.ydoc,
      docVersion: { increment: 1 },
      docGeneration: { increment: 1 },
    },
  });
  // La ficha pudo borrarse entre la lectura y la escritura.
  if (count === 0) {
    return { ok: false, error: "Entry not found." };
  }
  return { ok: true };
}

// Guarda solo el título mediante last-write-wins; el contenido viaja por el
// endpoint de sincronización Yjs para no pisar ediciones concurrentes.
export async function updateEntryTitle(id: string, name: string) {
  const userId = await requireUserId();
  const entryId = entryIdSchema.parse(id);
  const parsedName = entryTitleSchema.parse(name);

  const current = await prisma.entry.findFirst({
    where: { id: entryId, userId, deletedAt: null },
  });
  if (!current) return;

  await maybeSnapshot(
    entryId,
    userId,
    current.name,
    current.content,
    current.ydoc,
  );

  await prisma.entry.updateMany({
    where: { id: entryId, userId, deletedAt: null },
    data: { name: parsedName || "Untitled" },
  });
}

export async function setEntryParent(id: string, parentId: string | null) {
  const userId = await requireUserId();

  if (parentId === id) {
    return { ok: false as const, error: "An entry cannot be its own parent." };
  }

  const entry = await prisma.entry.findFirst({
    where: { id, userId, deletedAt: null },
    select: { id: true },
  });
  if (!entry) {
    return { ok: false as const, error: "Entry not found." };
  }

  if (parentId) {
    const parent = await prisma.entry.findFirst({
      where: { id: parentId, userId, deletedAt: null },
      select: { id: true },
    });
    if (!parent) {
      return { ok: false as const, error: "Parent entry not found." };
    }

    const entries = await findEntries(userId);
    const descendants = getDescendantIds(entries, id);
    if (descendants.has(parentId)) {
      return {
        ok: false as const,
        error: "Cannot move an entry under one of its descendants.",
      };
    }
  }

  await prisma.entry.updateMany({
    where: { id, userId },
    data: { parentId },
  });

  revalidatePath("/");
  revalidatePath(`/entries/${id}`);
  return { ok: true as const };
}

// Borrado lógico: la fila sigue en la base de datos para poder restaurarla
// desde la papelera. Toda la rama comparte deletedBatchId = id del origen.
export async function deleteEntry(id: string) {
  const userId = await requireUserId();
  const entryId = entryIdSchema.parse(id);
  const entries = await findEntries(userId);
  const entry = entries.find((item) => item.id === entryId);

  if (!entry) {
    return { ok: false as const, error: "Entry not found." };
  }

  const deletedIds = [entryId, ...getDescendantIds(entries, entryId)];
  const suggestedParentId = entry.parentId;

  await prisma.entry.updateMany({
    where: { id: { in: deletedIds }, userId, deletedAt: null },
    data: { deletedAt: new Date(), deletedBatchId: entryId },
  });

  // El padre se comprueba después de escribir: otra pestaña pudo borrarlo
  // mientras tanto y el cliente navegaría a una entry que ya no existe.
  const activeParent = suggestedParentId
    ? await prisma.entry.findFirst({
        where: { id: suggestedParentId, userId, deletedAt: null },
        select: { id: true },
      })
    : null;

  revalidatePath("/");
  revalidatePath("/trash");
  return { ok: true as const, deletedIds, parentId: activeParent?.id ?? null };
}
