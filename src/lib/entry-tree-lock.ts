// Serializa por usuario las mutaciones que leen o cambian la jerarquía de
// entries, para que crear un hijo y borrar su rama no se crucen.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export async function withEntryTreeLock<T>(
  userId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (transaction) => {
    // El bloqueo de la fila del usuario se libera al confirmar o revertir.
    await transaction.$queryRaw`
      SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE
    `;
    return operation(transaction);
  });
}
