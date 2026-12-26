// Cubre acciones de entries contra la base: deleteEntry devuelve un padre
// navegable solo si sigue activo, y las escrituras de título respetan el límite
// sin revalidar la ruta del listado.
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
  updateEntryTitle,
} from "./entry-actions";
import { MAX_ENTRY_TITLE_LENGTH } from "@/lib/entry-title";
import type { Block } from "@blocknote/core";

const { authState } = vi.hoisted(() => ({
  authState: { userId: "" },
}));

vi.mock("@/lib/require-user-id", () => ({
  requireUserId: async () => authState.userId,
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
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
    // simular, dentro del updateMany transaccional, un borrado externo del padre.
    const originalTransaction = prisma.$transaction.bind(prisma);
    const transactionSpy = vi
      .spyOn(prisma, "$transaction")
      .mockImplementationOnce((async (callback: unknown) => {
        if (typeof callback !== "function") {
          throw new Error("Expected an interactive transaction.");
        }

        return originalTransaction(async (transaction) => {
          const instrumentedTransaction = new Proxy(transaction, {
            get(target, property, receiver) {
              if (property !== "entry") {
                return Reflect.get(target, property, receiver);
              }

              const entryDelegate = target.entry;
              return new Proxy(entryDelegate, {
                get(entryTarget, entryProperty, entryReceiver) {
                  if (entryProperty !== "updateMany") {
                    return Reflect.get(
                      entryTarget,
                      entryProperty,
                      entryReceiver,
                    );
                  }

                  return async (...args: unknown[]) => {
                    await prisma.entry.updateMany({
                      where: { id: parentId },
                      data: { deletedAt: new Date(), deletedBatchId: parentId },
                    });
                    return entryDelegate.updateMany(
                      ...(args as Parameters<typeof entryDelegate.updateMany>),
                    );
                  };
                },
              });
            },
          });

          const runTransaction = callback as unknown as (
            transaction: typeof instrumentedTransaction,
          ) => Promise<unknown>;
          return runTransaction(instrumentedTransaction);
        });
      }) as typeof prisma.$transaction);

    try {
      await expect(deleteEntry(childId)).resolves.toEqual({
        ok: true,
        deletedIds: [childId],
        parentId: null,
      });
    } finally {
      transactionSpy.mockRestore();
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

describe("updateEntryTitle", () => {
  it("returns ok when the title is saved", async () => {
    const entryId = await createEntry("Before update result", []);

    await expect(
      updateEntryTitle(entryId, "After update result"),
    ).resolves.toEqual({ ok: true });
    await expect(getEntryTitle(entryId)).resolves.toBe(
      "After update result",
    );
  });

  it("reports when the entry is missing or soft-deleted", async () => {
    const entryId = await createEntry("Deleted title", []);

    await deleteEntry(entryId);

    await expect(
      updateEntryTitle(entryId, "Should not save"),
    ).resolves.toEqual({ ok: false, error: "Entry not found." });
    await expect(
      updateEntryTitle(randomUUID(), "Missing title"),
    ).resolves.toEqual({ ok: false, error: "Entry not found." });

    const deletedEntry = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
      select: { name: true, deletedAt: true },
    });
    expect(deletedEntry.name).toBe("Deleted title");
    expect(deletedEntry.deletedAt).not.toBeNull();
  });

  it("reports when the entry is deleted between the read and the write", async () => {
    const entryId = await createEntry("Racing title", []);

    const realUpdateMany = prisma.entry.updateMany.bind(prisma.entry);
    const updateManySpy = vi
      .spyOn(prisma.entry, "updateMany")
      .mockImplementationOnce((args) => {
        const entryDeletion = realUpdateMany({
          where: { id: entryId },
          data: { deletedAt: new Date(), deletedBatchId: entryId },
        });

        return entryDeletion.then(() => realUpdateMany(args)) as ReturnType<
          typeof realUpdateMany
        >;
      });

    try {
      await expect(
        updateEntryTitle(entryId, "Lost title"),
      ).resolves.toEqual({ ok: false, error: "Entry not found." });
    } finally {
      updateManySpy.mockRestore();
    }

    const entry = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(entry.name).toBe("Racing title");
    expect(entry.deletedAt).not.toBeNull();
  });
});

describe("entry title length", () => {
  const maxLengthTitle = "a".repeat(MAX_ENTRY_TITLE_LENGTH);
  const tooLongTitle = "a".repeat(MAX_ENTRY_TITLE_LENGTH + 1);

  it("createEntry accepts the limit and rejects longer titles without creating rows", async () => {
    const entryId = await createEntry(maxLengthTitle, []);
    const created = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(created.name).toBe(maxLengthTitle);

    const countBefore = await prisma.entry.count({ where: { userId } });
    await expect(createEntry(tooLongTitle, [])).rejects.toThrow();
    await expect(prisma.entry.count({ where: { userId } })).resolves.toBe(
      countBefore,
    );
  });

  it("updateEntryTitle enforces the limit and preserves the previous title", async () => {
    const entryId = await createEntry("Before title update limit", []);

    await updateEntryTitle(entryId, maxLengthTitle);
    await expect(updateEntryTitle(entryId, tooLongTitle)).rejects.toThrow();
    await expect(getEntryTitle(entryId)).resolves.toBe(maxLengthTitle);
  });

  it("counts Unicode code points instead of UTF-16 code units", async () => {
    const astralLimitTitle = "𠀀".repeat(MAX_ENTRY_TITLE_LENGTH);
    const astralTooLongTitle = "𠀀".repeat(MAX_ENTRY_TITLE_LENGTH + 1);

    const entryId = await createEntry(astralLimitTitle, []);
    const created = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(created.name).toBe(astralLimitTitle);

    await expect(
      updateEntryTitle(entryId, astralTooLongTitle),
    ).rejects.toThrow();
    await expect(getEntryTitle(entryId)).resolves.toBe(astralLimitTitle);

    await expect(
      updateEntryTitle(entryId, "Before astral title update"),
    ).resolves.toEqual({ ok: true });
    await expect(getEntryTitle(entryId)).resolves.toBe(
      "Before astral title update",
    );

    await expect(
      updateEntryTitle(entryId, astralLimitTitle),
    ).resolves.toEqual({ ok: true });
    await expect(getEntryTitle(entryId)).resolves.toBe(astralLimitTitle);
  });

  it("keeps a legacy oversized title until it is shortened within the limit", async () => {
    const entryId = await createEntry("Legacy title seed", []);
    const legacyTitle = "l".repeat(MAX_ENTRY_TITLE_LENGTH + 20);
    await prisma.entry.update({
      where: { id: entryId },
      data: { name: legacyTitle },
    });

    await expect(updateEntryTitle(entryId, legacyTitle)).rejects.toThrow();
    await expect(getEntryTitle(entryId)).resolves.toBe(legacyTitle);

    const shortenedTitle = legacyTitle.slice(0, MAX_ENTRY_TITLE_LENGTH);
    await updateEntryTitle(entryId, shortenedTitle);
    await expect(getEntryTitle(entryId)).resolves.toBe(shortenedTitle);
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

  it("rejects creating an entry whose Y.Doc exceeds the sync limit", async () => {
    const entriesBefore = await prisma.entry.count({ where: { userId } });

    await expect(
      createEntry("Too large", makeOversizedContent()),
    ).rejects.toThrow(DOCUMENT_TOO_LARGE_MESSAGE);

    await expect(
      prisma.entry.count({ where: { userId } }),
    ).resolves.toBe(entriesBefore);
  });
});
