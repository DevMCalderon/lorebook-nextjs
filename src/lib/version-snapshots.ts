import { prisma } from "@/lib/prisma";

const VERSION_INTERVAL_MS = 5 * 60 * 1000; // 5 minutos entre "fotos" automáticas

// Decide si toca "tomar una snapshot" antes de sobrescribir. Vive fuera de un
// archivo "use server" para no exponerla como Server Action.
export async function maybeSnapshot(
  entryId: string,
  userId: string,
  name: string,
  content: unknown,
  ydoc: Uint8Array<ArrayBuffer> | null = null,
) {
  const ownedEntry = await prisma.entry.findFirst({
    where: { id: entryId, userId },
    select: { id: true },
  });
  if (!ownedEntry) return;

  const lastVersion = await prisma.entryVersion.findFirst({
    where: { entryId, entry: { userId } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });

  const enoughTimePassed =
    !lastVersion ||
    Date.now() - lastVersion.createdAt.getTime() > VERSION_INTERVAL_MS;

  if (enoughTimePassed) {
    await prisma.entryVersion.create({
      data: { entryId, name, content: content as object, ydoc },
    });
  }
}
