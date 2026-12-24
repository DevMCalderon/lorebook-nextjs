// Cubre la restauración de versiones contra la base: conserva el Y.Doc de la
// snapshot o lo siembra desde bloques legacy, incrementa versión/generación,
// guarda una snapshot previa y rechaza contenido corrupto o cambios concurrentes.
import { randomUUID } from "node:crypto";
import type { Block } from "@blocknote/core";
import * as Y from "yjs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  createEmptyStateVector,
  createEntryYDocFromState,
  deriveEntryDocumentState,
  loadEntryDocument,
  seedEntryDocument,
} from "@/lib/collaboration/entry-document";
import {
  DOCUMENT_TOO_LARGE_MESSAGE,
  MAX_SYNC_UPDATE_BYTES,
  decodeUpdatePayload,
  encodeBase64,
  encodeUpdatePayload,
} from "@/lib/collaboration/protocol";
import { synchronizeEntry } from "@/lib/collaboration/sync-service";
import {
  DEFAULT_DOCUMENT_FRAGMENT,
  encodeYjsDiff,
  encodeYjsStateVector,
} from "@/lib/collaboration/yjs-document";
import { createEntry } from "./entry-actions";
import { restoreVersion } from "./version-actions";

const authState = vi.hoisted(() => ({ userId: "" }));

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

function makeOversizedLegacyContent(): Block[] {
  return [
    makeParagraphBlock("a".repeat(MAX_SYNC_UPDATE_BYTES + 100_000)),
  ];
}

function getParagraphText(doc: Y.Doc): Y.XmlText {
  const fragment = doc.getXmlFragment(DEFAULT_DOCUMENT_FRAGMENT);
  const blockGroup = fragment.get(0) as Y.XmlElement;
  const blockContainer = blockGroup.get(0) as Y.XmlElement;
  const paragraphNode = blockContainer.get(0) as Y.XmlElement;
  return paragraphNode.get(0) as Y.XmlText;
}

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@lorebook.test`,
      name: "Version restore",
    },
  });
  authState.userId = userId;
}, 60_000);

afterAll(async () => {
  await prisma.entry.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
}, 60_000);

describe("restoreVersion", () => {
  it("restores the Y.Doc of a version and snapshots the previous state", async () => {
    const currentContent = [makeParagraphBlock("Contenido actual")];
    const entryId = await createEntry("Título actual", currentContent);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });

    const versionContent = [makeParagraphBlock("Contenido restaurado")];
    const seededVersion = seedEntryDocument(versionContent);
    const version = await prisma.entryVersion.create({
      data: {
        entryId,
        name: "Título restaurado",
        content: seededVersion.blocks as object,
        ydoc: seededVersion.ydoc,
      },
    });

    await restoreVersion(entryId, version.id);

    const after = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(after.name).toBe("Título restaurado");
    expect(after.content).toEqual(seededVersion.blocks);
    expect(after.plainText).toBe("Contenido restaurado");
    expect(after.ydoc).toEqual(seededVersion.ydoc);
    expect(loadEntryDocument(after.ydoc!).plainText).toBe(
      "Contenido restaurado",
    );
    expect(after.docVersion).toBe(before.docVersion + 1);
    expect(after.docGeneration).toBe(before.docGeneration + 1);

    const snapshots = await prisma.entryVersion.findMany({
      where: { entryId, id: { not: version.id } },
    });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({
      name: before.name,
      content: before.content,
      ydoc: before.ydoc,
    });
  });

  it("seeds a Y.Doc from legacy blocks when the version has no Y.Doc", async () => {
    const currentContent = [makeParagraphBlock("Estado previo")];
    const entryId = await createEntry("Título actual", currentContent);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });

    const legacyContent = [makeParagraphBlock("Contenido legacy")];
    const seededLegacy = seedEntryDocument(legacyContent);
    const version = await prisma.entryVersion.create({
      data: {
        entryId,
        name: "Título legacy",
        content: legacyContent as object,
        ydoc: null,
      },
    });

    await restoreVersion(entryId, version.id);

    const after = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(after.name).toBe("Título legacy");
    expect(after.content).toEqual(seededLegacy.blocks);
    expect(after.plainText).toBe("Contenido legacy");
    expect(after.ydoc).not.toBeNull();
    const restored = loadEntryDocument(after.ydoc!);
    expect(restored.blocks).toEqual(seededLegacy.blocks);
    expect(restored.plainText).toBe("Contenido legacy");
    expect(after.docVersion).toBe(before.docVersion + 1);
    expect(after.docGeneration).toBe(before.docGeneration + 1);

    const snapshots = await prisma.entryVersion.findMany({
      where: { entryId, id: { not: version.id } },
    });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({
      name: before.name,
      content: before.content,
      ydoc: before.ydoc,
    });
  });

  it("rejects the restore when the entry changes before the CAS write", async () => {
    const currentContent = [makeParagraphBlock("Estado actual")];
    const entryId = await createEntry("Título actual", currentContent);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });

    const versionContent = [makeParagraphBlock("Contenido restaurado")];
    const seededVersion = seedEntryDocument(versionContent);
    const version = await prisma.entryVersion.create({
      data: {
        entryId,
        name: "Título restaurado",
        content: seededVersion.blocks as object,
        ydoc: seededVersion.ydoc,
      },
    });
    const versionsBefore = await prisma.entryVersion.count({
      where: { entryId },
    });

    // Simula otra pestaña que guarda justo después de que la transacción lee
    // el estado, antes de que el updateMany condicional aplique la restauración.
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
                  if (entryProperty !== "findFirst") {
                    return Reflect.get(
                      entryTarget,
                      entryProperty,
                      entryReceiver,
                    );
                  }

                  return async (...args: unknown[]) => {
                    const latest = await entryDelegate.findFirst(
                      ...(args as Parameters<typeof entryDelegate.findFirst>),
                    );
                    await prisma.entry.update({
                      where: { id: entryId },
                      data: { docVersion: { increment: 1 } },
                    });
                    return latest;
                  };
                },
              });
            },
          });

          const runRestoreTransaction = callback as unknown as (
            transaction: typeof instrumentedTransaction,
          ) => Promise<unknown>;
          return runRestoreTransaction(instrumentedTransaction);
        });
      }) as typeof prisma.$transaction);

    try {
      await expect(restoreVersion(entryId, version.id)).rejects.toThrow(
        "entry changed while restoring the version.",
      );
    } finally {
      transactionSpy.mockRestore();
    }

    const after = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(after.name).toBe(before.name);
    expect(after.content).toEqual(before.content);
    expect(after.plainText).toBe(before.plainText);
    expect(after.ydoc).toEqual(before.ydoc);
    expect(after.docVersion).toBe(before.docVersion + 1);
    expect(after.docGeneration).toBe(before.docGeneration);
    await expect(
      prisma.entryVersion.count({ where: { entryId } }),
    ).resolves.toBe(versionsBefore);
  });

  it("rejects a version with corrupted Y.Doc content without changing the entry", async () => {
    const entryId = await createEntry("Título actual", [
      makeParagraphBlock("Estado actual"),
    ]);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    const version = await prisma.entryVersion.create({
      data: {
        entryId,
        name: "Versión corrupta",
        content: before.content as object,
        ydoc: new Uint8Array([1, 2, 3]),
      },
    });
    const versionsBefore = await prisma.entryVersion.count({
      where: { entryId },
    });

    await expect(restoreVersion(entryId, version.id)).rejects.toThrow(
      "version content is invalid.",
    );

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

  it("resets a stale client to the restored document on the next sync", async () => {
    const entryId = await createEntry("Título actual", [
      makeParagraphBlock("Contenido actual"),
    ]);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    const seededVersion = seedEntryDocument([
      makeParagraphBlock("Contenido restaurado"),
    ]);
    const version = await prisma.entryVersion.create({
      data: {
        entryId,
        name: "Título restaurado",
        content: seededVersion.blocks as object,
        ydoc: seededVersion.ydoc,
      },
    });

    await restoreVersion(entryId, version.id);
    const restored = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });

    const staleDoc = createEntryYDocFromState(before.ydoc!);
    getParagraphText(staleDoc).insert(8, " viejo");
    const response = await synchronizeEntry({
      userId,
      entryId,
      request: {
        sessionId: "stale-restore-client",
        documents: [
          {
            documentId: entryId,
            version: before.docVersion,
            generation: before.docGeneration,
            stateVector: encodeBase64(encodeYjsStateVector(staleDoc)),
            update: encodeUpdatePayload(
              encodeYjsDiff(staleDoc, createEmptyStateVector()),
            ),
          },
        ],
      },
      userAgent: "Chrome/120.0",
    });

    expect(response.documents[0]).toMatchObject({
      reset: true,
      version: restored.docVersion,
      generation: restored.docGeneration,
    });
    const returnedDoc = createEntryYDocFromState(
      decodeUpdatePayload(response.documents[0].update ?? []),
    );
    expect(deriveEntryDocumentState(returnedDoc).plainText).toBe(
      "Contenido restaurado",
    );

    const stored = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    expect(stored.plainText).toBe("Contenido restaurado");
    expect(stored.ydoc).toEqual(restored.ydoc);

    staleDoc.destroy();
    returnedDoc.destroy();
  });

  it("rejects restoring a legacy version that exceeds the sync limit and keeps the entry intact", async () => {
    const entryId = await createEntry("Título actual", [
      makeParagraphBlock("Estado actual"),
    ]);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    const version = await prisma.entryVersion.create({
      data: {
        entryId,
        name: "Versión enorme",
        content: makeOversizedLegacyContent() as object,
        ydoc: null,
      },
    });
    const versionsBefore = await prisma.entryVersion.count({
      where: { entryId },
    });

    await expect(restoreVersion(entryId, version.id)).rejects.toThrow(
      DOCUMENT_TOO_LARGE_MESSAGE,
    );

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

  it("keeps syncing a stale client after rejecting an oversized restore", async () => {
    const entryId = await createEntry("Título actual", [
      makeParagraphBlock("Estado actual"),
    ]);
    const before = await prisma.entry.findUniqueOrThrow({
      where: { id: entryId },
    });
    const version = await prisma.entryVersion.create({
      data: {
        entryId,
        name: "Versión enorme",
        content: makeOversizedLegacyContent() as object,
        ydoc: null,
      },
    });

    await expect(restoreVersion(entryId, version.id)).rejects.toThrow(
      DOCUMENT_TOO_LARGE_MESSAGE,
    );

    const staleDoc = createEntryYDocFromState(before.ydoc!);
    const response = await synchronizeEntry({
      userId,
      entryId,
      request: {
        sessionId: "stale-after-oversized-restore",
        documents: [
          {
            documentId: entryId,
            version: before.docVersion,
            generation: before.docGeneration + 1,
            stateVector: encodeBase64(encodeYjsStateVector(staleDoc)),
          },
        ],
      },
      userAgent: "Chrome/120.0",
    });

    expect(response.documents[0].reset).toBe(true);
    const returnedDoc = createEntryYDocFromState(
      decodeUpdatePayload(response.documents[0].update ?? []),
    );
    expect(deriveEntryDocumentState(returnedDoc).plainText).toBe(
      "Estado actual",
    );

    staleDoc.destroy();
    returnedDoc.destroy();
  });
});
