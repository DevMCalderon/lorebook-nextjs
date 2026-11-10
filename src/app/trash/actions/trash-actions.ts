"use server";

import { prisma } from "@/lib/prisma";
import {
  buildTrashGroups,
  getPermanentDeletionOrder,
  getSubtreeIds,
  TRASH_RETENTION_DAYS,
  type TrashedEntry,
} from "@/lib/trash";
import { revalidatePath } from "next/cache";
import { z } from "zod";

const batchIdSchema = z.string().min(1);

// Postgres rechaza borrar un padre con hijos (onDelete: Restrict), así que
// siempre se elimina de las hojas hacia la raíz.
async function deletePermanently(
  entries: { id: string; parentId: string | null }[],
) {
  for (const id of getPermanentDeletionOrder(entries)) {
    await prisma.entry.delete({ where: { id } });
  }
}

export async function getTrashGroups() {
  // Limpieza oportunista: si nadie ejecutó el cron (por ejemplo en local),
  // abrir la papelera se encarga de purgar lo que ya cumplió 30 días.
  await purgeExpiredTrash();

  const entries = await prisma.entry.findMany({
    where: { deletedAt: { not: null } },
    select: {
      id: true,
      name: true,
      type: true,
      parentId: true,
      deletedAt: true,
      deletedBatchId: true,
    },
  });

  const trashedEntries: TrashedEntry[] = entries.flatMap((entry) =>
    entry.deletedAt ? [{ ...entry, deletedAt: entry.deletedAt }] : [],
  );

  return buildTrashGroups(trashedEntries);
}

export async function restoreEntry(batchId: string) {
  const id = batchIdSchema.parse(batchId);

  await prisma.entry.updateMany({
    where: { deletedBatchId: id },
    data: { deletedAt: null, deletedBatchId: null },
  });

  revalidatePath("/");
  revalidatePath("/trash");
}

export async function deleteBatchPermanently(batchId: string) {
  const id = batchIdSchema.parse(batchId);

  // Incluimos también descendientes en papelera de otros lotes: si no, el
  // padre no se podría borrar porque un hijo suyo todavía lo referencia.
  const trashedEntries = await prisma.entry.findMany({
    where: { deletedAt: { not: null } },
    select: { id: true, parentId: true },
  });
  const subtreeIds = getSubtreeIds(trashedEntries, id);

  await deletePermanently(
    trashedEntries.filter((entry) => subtreeIds.has(entry.id)),
  );
  revalidatePath("/trash");
}

export async function purgeExpiredTrash() {
  const cutoff = new Date(
    Date.now() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );

  const expired = await prisma.entry.findMany({
    where: { deletedAt: { lt: cutoff } },
    select: { id: true, parentId: true },
  });

  if (expired.length === 0) return 0;

  await deletePermanently(expired);
  return expired.length;
}
