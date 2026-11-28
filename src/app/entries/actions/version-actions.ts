"use server";

import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import type { Block } from "@blocknote/core";
import { revalidatePath } from "next/cache";
import { blocksToPlainText } from "@/lib/blocks";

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

  const versionBlocks = version.content as unknown as Block[];
  const plainText = blocksToPlainText(versionBlocks);

  // Guarda una snapshot de "justo antes de restaurar" y aplica el contenido en
  // la misma transacción.
  const [, updated] = await prisma.$transaction([
    prisma.entryVersion.create({
      data: {
        entryId,
        name: current.name,
        content: current.content as object,
      },
    }),
    prisma.entry.updateMany({
      where: { id: entryId, userId },
      data: { name: version.name, content: version.content as object, plainText },
    }),
  ]);

  if (updated.count === 0) throw new Error("entry not found.");

  revalidatePath("/");
  revalidatePath(`/entries/${entryId}`);
}
