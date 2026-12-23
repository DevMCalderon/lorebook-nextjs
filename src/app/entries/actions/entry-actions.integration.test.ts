// Cubre acciones de entries contra la base: deleteEntry devuelve un padre
// navegable solo si sigue activo, y updateEntry guarda sin revalidar la ruta
// del listado para no re-renderizar la página actual en cada autosave.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  DOCUMENT_TOO_LARGE_MESSAGE,
  MAX_SYNC_UPDATE_BYTES,
} from "@/lib/collaboration/protocol";
import {
  createEntry,
  deleteEntry,
  getEntryTitle,
  updateEntry,
  updateEntryTitle,
} from "./entry-actions";
import type { Block } from "@blocknote/core";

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

function makeParagraphBlock(text: string): Block {
  return {
    id: randomUUID(),
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}

function makeOversizedContent(): Block[] {
  return [makeParagraphBlock("a".repeat(MAX_SYNC_UPDATE_BYTES + 100_000))];
}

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

describe("getEntryTitle", () => {
  it("returns the latest title and null once the entry is deleted", async () => {
    const entryId = await createEntry("Before lookup", []);

    await updateEntryTitle(entryId, "After lookup");
    await expect(getEntryTitle(entryId)).resolves.toBe("After lookup");

    await deleteEntry(entryId);
    await expect(getEntryTitle(entryId)).resolves.toBeNull();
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

describe("collaborative writes", () => {
  it("createEntry seeds the Y.Doc and derives normalized plain text", async () => {
    const content: Block[] = [
      {
        id: randomUUID(),
        type: "heading",
        props: {
          backgroundColor: "default",
          textColor: "default",
          textAlignment: "left",
          level: 2,
          isToggleable: false,
        },
        content: [{ type: "text", text: "Título", styles: {} }],
        children: [],
      },
    ];

    const entryId = await createEntry("Seeded", content);
    const entry = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });

    expect(entry.ydoc).not.toBeNull();
    expect(entry.docVersion).toBe(1);
    expect(entry.plainText).toBe("## Título");
  });

  it("updateEntryTitle changes only the name and snapshots the previous Y.Doc", async () => {
    const entryId = await createEntry("Before title", []);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });

    await updateEntryTitle(entryId, "After title");

    const after = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(after.name).toBe("After title");
    expect(after.ydoc).toEqual(before.ydoc);
    expect(after.docVersion).toBe(before.docVersion);

    const snapshot = await prisma.entryVersion.findFirstOrThrow({
      where: { entryId },
      orderBy: { createdAt: "desc" },
    });
    expect(snapshot.name).toBe("Before title");
    expect(snapshot.ydoc).toEqual(before.ydoc);
  });

  it("updateEntry regenerates the document and bumps its generation", async () => {
    const entryId = await createEntry("Before replacement", []);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    const content: Block[] = [
      {
        id: randomUUID(),
        type: "paragraph",
        props: {
          backgroundColor: "default",
          textColor: "default",
          textAlignment: "left",
        },
        content: [{ type: "text", text: "Nuevo contenido", styles: {} }],
        children: [],
      },
    ];

    await updateEntry(entryId, "After replacement", content);

    const after = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(after.name).toBe("After replacement");
    expect(after.plainText).toBe("Nuevo contenido");
    expect(after.docVersion).toBe(before.docVersion + 1);
    expect(after.docGeneration).toBe(before.docGeneration + 1);
    expect(after.ydoc).not.toBeNull();
    expect(after.ydoc).not.toEqual(before.ydoc);
  });

  it("uses atomic counters when two replacements read the same state", async () => {
    const entryId = await createEntry("Before concurrent", []);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });

    // Fuerza dos reemplazos a partir de la misma lectura para comprobar que
    // los contadores avanzan de forma atómica en la base y no se repiten.
    const realFindFirst = prisma.entry.findFirst.bind(prisma.entry);
    const findFirstSpy = vi
      .spyOn(prisma.entry, "findFirst")
      .mockImplementation(((args: { select?: unknown } | undefined) => {
        if (args?.select) {
          return realFindFirst(args as never);
        }
        return Promise.resolve(before);
      }) as typeof prisma.entry.findFirst);

    try {
      await updateEntry(entryId, "First replacement", [
        {
          id: randomUUID(),
          type: "paragraph",
          props: {
            backgroundColor: "default",
            textColor: "default",
            textAlignment: "left",
          },
          content: [{ type: "text", text: "First", styles: {} }],
          children: [],
        },
      ]);
      await updateEntry(entryId, "Second replacement", [
        {
          id: randomUUID(),
          type: "paragraph",
          props: {
            backgroundColor: "default",
            textColor: "default",
            textAlignment: "left",
          },
          content: [{ type: "text", text: "Second", styles: {} }],
          children: [],
        },
      ]);
    } finally {
      findFirstSpy.mockRestore();
    }

    const after = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(after.name).toBe("Second replacement");
    expect(after.plainText).toBe("Second");
    expect(after.docVersion).toBe(before.docVersion + 2);
    expect(after.docGeneration).toBe(before.docGeneration + 2);
  });

  it("rejects creating an entry whose Y.Doc exceeds the sync limit", async () => {
    const entriesBefore = await prisma.entry.count({ where: { userId } });

    await expect(
      createEntry("Too large", makeOversizedContent()),
    ).rejects.toThrow(DOCUMENT_TOO_LARGE_MESSAGE);

    await expect(
      prisma.entry.count({ where: { userId } }),
    ).resolves.toBe(entriesBefore);
  });

  it("rejects replacing an entry with an oversized Y.Doc and leaves it intact", async () => {
    const entryId = await createEntry("Small entry", []);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    const versionsBefore = await prisma.entryVersion.count({
      where: { entryId },
    });

    await expect(
      updateEntry(entryId, "Too large", makeOversizedContent()),
    ).rejects.toThrow(DOCUMENT_TOO_LARGE_MESSAGE);

    const after = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(after.name).toBe(before.name);
    expect(after.content).toEqual(before.content);
    expect(after.plainText).toBe(before.plainText);
    expect(after.ydoc).toEqual(before.ydoc);
    expect(after.docVersion).toBe(before.docVersion);
    expect(after.docGeneration).toBe(before.docGeneration);
    await expect(
      prisma.entryVersion.count({ where: { entryId } }),
    ).resolves.toBe(versionsBefore);
  });
});
