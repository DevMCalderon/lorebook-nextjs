"use server";

import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import { buildTrashGroups, getSubtreeIds, type TrashedEntry } from "@/lib/trash";
import {
  deleteEntriesPermanently,
  purgeExpiredTrashForUser,
} from "@/lib/trash-purge";
import { revalidatePath } from "next/cache";
import { z } from "zod";

const batchIdSchema = z.string().min(1);

export async function getTrashGroups() {
  const userId = await requireUserId();

  // Limpieza oportunista: si nadie ejecutó el cron (por ejemplo en local),
  // abrir la papelera purga solo lo que ya cumplió 30 días para este usuario.
  await purgeExpiredTrashForUser(userId);

  const entries = await prisma.entry.findMany({
    where: { userId, deletedAt: { not: null } },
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
  const userId = await requireUserId();
  const id = batchIdSchema.parse(batchId);

  await prisma.entry.updateMany({
    where: { deletedBatchId: id, userId },
    data: { deletedAt: null, deletedBatchId: null },
  });

  revalidatePath("/");
  revalidatePath("/trash");
}

export async function deleteBatchPermanently(batchId: string) {
  const userId = await requireUserId();
  const id = batchIdSchema.parse(batchId);

  // Incluimos también descendientes en papelera de otros lotes: si no, el
  // padre no se podría borrar porque un hijo suyo todavía lo referencia.
  const trashedEntries = await prisma.entry.findMany({
    where: { userId, deletedAt: { not: null } },
    select: { id: true, parentId: true },
  });
  const subtreeIds = getSubtreeIds(trashedEntries, id);

  await deleteEntriesPermanently(
    trashedEntries.filter((entry) => subtreeIds.has(entry.id)),
    userId,
  );
  revalidatePath("/trash");
}
