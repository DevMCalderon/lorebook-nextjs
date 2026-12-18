// Cubre acciones de entries contra la base: deleteEntry devuelve un padre
// navegable solo si sigue activo, y updateEntry guarda sin revalidar la ruta
// del listado para no re-renderizar la página actual en cada autosave.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { createEntry, deleteEntry, updateEntry } from "./entry-actions";

const { authState, revalidatePathMock } = vi.hoisted(() => ({
  authState: { userId: "" },
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/lib/require-user-id", () => ({
  requireUserId: async () => authState.userId,
}));

vi.mock("next/cache", () => ({
  revalidatePath: revalidatePathMock,
}));

const userId = randomUUID();

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@lorebook.test`,
      name: "Delete navigation",
    },
  });
  authState.userId = userId;
}, 60_000);

afterAll(async () => {
  // Desligamos la jerarquía antes de limpiar: la FK padre-hijo usa Restrict.
  await prisma.entry.updateMany({
    where: { userId },
    data: { parentId: null },
  });
  await prisma.entry.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
}, 60_000);

describe("deleteEntry", () => {
  it("returns the active parent id when deleting a child entry", async () => {
    const parentId = await createEntry("Parent", []);
    const childId = await createEntry("Child", [], parentId);

    await expect(deleteEntry(childId)).resolves.toEqual({
      ok: true,
      deletedIds: [childId],
      parentId,
    });
  });

  it("returns a null parent id when deleting a root entry", async () => {
    const rootId = await createEntry("Root", []);

    await expect(deleteEntry(rootId)).resolves.toEqual({
      ok: true,
      deletedIds: [rootId],
      parentId: null,
    });
  });

  it("returns a null parent id when the parent is no longer active", async () => {
    const parentId = await createEntry("Inactive parent", []);
    const childId = await createEntry("Active orphan", [], parentId);

    await prisma.entry.update({
      where: { id: parentId },
      data: { deletedAt: new Date(), deletedBatchId: parentId },
    });

    await expect(deleteEntry(childId)).resolves.toEqual({
      ok: true,
      deletedIds: [childId],
      parentId: null,
    });
  });

  it("returns a null parent id when another tab deletes the parent during the write", async () => {
    const parentId = await createEntry("Racing parent", []);
    const childId = await createEntry("Racing child", [], parentId);

    // Se captura la implementación real antes del spy para no recursar al
    // simular, dentro del updateMany, el borrado concurrente del padre.
    const realUpdateMany = prisma.entry.updateMany.bind(prisma.entry);
    const updateManySpy = vi
      .spyOn(prisma.entry, "updateMany")
      .mockImplementationOnce((args) => {
        const parentDeletion = realUpdateMany({
          where: { id: parentId },
          data: { deletedAt: new Date(), deletedBatchId: parentId },
        });

        // El cast ajusta el tipo: Prisma marca sus promesas con un toStringTag
        // que la cadena de .then no conserva, pero el valor es equivalente.
        return parentDeletion.then(() => realUpdateMany(args)) as ReturnType<
          typeof realUpdateMany
        >;
      });

    try {
      await expect(deleteEntry(childId)).resolves.toEqual({
        ok: true,
        deletedIds: [childId],
        parentId: null,
      });
    } finally {
      updateManySpy.mockRestore();
    }
  });
});

describe("updateEntry", () => {
  it("updates an entry without revalidating the list route", async () => {
    const entryId = await createEntry("Before update", []);
    revalidatePathMock.mockClear();

    await updateEntry(entryId, "After update", []);

    const entry = await prisma.entry.findUnique({ where: { id: entryId } });
    expect(entry?.name).toBe("After update");
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });
});
