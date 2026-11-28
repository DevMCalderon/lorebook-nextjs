import { prisma } from "@/lib/prisma";
import {
  getPermanentDeletionOrder,
  TRASH_RETENTION_DAYS,
} from "@/lib/trash";

// Postgres rechaza borrar un padre con hijos (onDelete: Restrict), así que
// siempre se elimina de las hojas hacia la raíz.
export async function deleteEntriesPermanently(
  entries: { id: string; parentId: string | null }[],
  userId?: string,
) {
  for (const id of getPermanentDeletionOrder(entries)) {
    await prisma.entry.deleteMany({
      where: userId ? { id, userId } : { id },
    });
  }
}

export async function purgeExpiredTrashForUser(userId: string) {
  const cutoff = new Date(
    Date.now() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );

  const expired = await prisma.entry.findMany({
    where: { userId, deletedAt: { lt: cutoff } },
    select: { id: true, parentId: true },
  });

  if (expired.length === 0) return 0;

  await deleteEntriesPermanently(expired, userId);
  return expired.length;
}

// Purga global para el cron: recorre todos los usuarios, porque el cron no
// tiene una sesión de usuario.
export async function purgeExpiredTrash() {
  const cutoff = new Date(
    Date.now() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );

  const expired = await prisma.entry.findMany({
    where: { deletedAt: { lt: cutoff } },
    select: { id: true, parentId: true },
  });

  if (expired.length === 0) return 0;

  await deleteEntriesPermanently(expired);
  return expired.length;
}
