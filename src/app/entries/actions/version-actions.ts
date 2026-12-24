"use server";

import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import type { Block } from "@blocknote/core";
import { revalidatePath } from "next/cache";
import {
  loadEntryDocument,
  seedEntryDocument,
} from "@/lib/collaboration/entry-document";
import { assertUpdateWithinLimit } from "@/lib/collaboration/protocol";

// Lista de snapshots guardadas de una ficha (sin el contenido completo, para que cargue rápido)
export async function getEntryVersions(entryId: string) {
  const userId = await requireUserId();

  return prisma.entryVersion.findMany({
    where: { entryId, entry: { userId } },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, createdAt: true },
  });
}

// Restaura una snapshots vieja como el contenido actual
export async function restoreVersion(entryId: string, versionId: string) {
  const userId = await requireUserId();

  // La versión debe pertenecer a la entry indicada y esa entry al usuario.
  const version = await prisma.entryVersion.findFirst({
    where: { id: versionId, entryId, entry: { userId } },
  });

  if (!version) throw new Error("version not found.");

  const current = await prisma.entry.findFirst({
    where: { id: entryId, userId, deletedAt: null },
  });
  if (!current) throw new Error("entry not found.");

  let versionBlocks: Block[];
  let restoredYdoc: Uint8Array<ArrayBuffer>;
  let plainText: string;

  try {
    const restored = version.ydoc
      ? loadEntryDocument(version.ydoc)
      : seedEntryDocument(version.content as unknown as Block[]);
    versionBlocks = restored.blocks;
    restoredYdoc = restored.ydoc;
    plainText = restored.plainText;
  } catch {
    throw new Error("version content is invalid.");
  }

  // Rechaza versiones que no podrían viajar a un cliente obsoleto.
  assertUpdateWithinLimit(restoredYdoc);

  // Guarda una snapshot de "justo antes de restaurar" y aplica el contenido en
  // la misma transacción. La generación cambia para que los clientes abiertos
  // descarten su estado local y adopten el documento restaurado.
  await prisma.$transaction(async (transaction) => {
    const latest = await transaction.entry.findFirst({
      where: { id: entryId, userId, deletedAt: null },
    });
    if (!latest) throw new Error("entry not found.");

    const nextGeneration = latest.docGeneration + 1;
    const nextVersion = latest.docVersion + 1;
    const updated = await transaction.entry.updateMany({
      where: {
        id: entryId,
        userId,
        deletedAt: null,
        docVersion: latest.docVersion,
        docGeneration: latest.docGeneration,
      },
      data: {
        name: version.name,
        content: versionBlocks as object,
        plainText,
        ydoc: restoredYdoc,
        docVersion: nextVersion,
        docGeneration: nextGeneration,
      },
    });

    if (updated.count === 0) {
      throw new Error("entry changed while restoring the version.");
    }

    await transaction.entryVersion.create({
      data: {
        entryId,
        name: latest.name,
        content: latest.content as object,
        ydoc: latest.ydoc,
      },
    });
  });

  revalidatePath("/");
  revalidatePath(`/entries/${entryId}`);
}
