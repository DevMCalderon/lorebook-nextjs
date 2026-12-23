// Integración contra la base de pruebas del servicio que fusiona Yjs, siembra
// entries antiguas, controla generaciones, autoriza y mantiene la presencia.
import { randomUUID } from "node:crypto";
import type { Block } from "@blocknote/core";
import * as Y from "yjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  createEntryYDocFromState,
  createEmptyStateVector,
  deriveEntryDocumentState,
  loadEntryDocument,
  seedEntryDocument,
} from "./entry-document";
import {
  MAX_SYNC_UPDATE_CHUNK_BYTES,
  decodeUpdatePayload,
  encodeBase64,
  encodeUpdatePayload,
  type SyncRequest,
} from "./protocol";
import { SyncRequestError, synchronizeEntry } from "./sync-service";
import {
  DEFAULT_DOCUMENT_FRAGMENT,
  encodeYjsDiff,
  encodeYjsState,
  encodeYjsStateVector,
} from "./yjs-document";

const defaultProps = {
  backgroundColor: "default",
  textColor: "default",
  textAlignment: "left",
} as const;

function paragraph(text: string): Block {
  return {
    id: randomUUID(),
    type: "paragraph",
    props: { ...defaultProps },
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}

function heading(level: number, text: string): Block {
  return {
    id: randomUUID(),
    type: "heading",
    props: { ...defaultProps, level, isToggleable: false },
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}

function getBlockText(blocks: Block[]): string {
  const content = blocks[0]?.content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => ("text" in item ? item.text : ""))
    .join("");
}

function getParagraphText(doc: Y.Doc): Y.XmlText {
  const fragment = doc.getXmlFragment(DEFAULT_DOCUMENT_FRAGMENT);
  const blockGroup = fragment.get(0) as Y.XmlElement;
  const blockContainer = blockGroup.get(0) as Y.XmlElement;
  const paragraphNode = blockContainer.get(0) as Y.XmlElement;
  return paragraphNode.get(0) as Y.XmlText;
}

function buildRequest({
  entryId,
  sessionId = "session-a",
  version,
  generation,
  doc,
  acknowledgedStateVector,
  seed,
}: {
  entryId: string;
  sessionId?: string;
  version: number;
  generation: number;
  doc: Y.Doc;
  acknowledgedStateVector: Uint8Array | null;
  seed?: Block[];
}): SyncRequest {
  const update = encodeYjsDiff(
    doc,
    acknowledgedStateVector ?? createEmptyStateVector(),
  );

  return {
    sessionId,
    documents: [
      {
        documentId: entryId,
        version,
        generation,
        stateVector: encodeBase64(encodeYjsStateVector(doc)),
        ...(update.length > 0 ? { update: encodeUpdatePayload(update) } : {}),
        ...(seed !== undefined ? { seed } : {}),
      },
    ],
  };
}

function applyResponseUpdate(
  doc: Y.Doc,
  update: string | string[] | undefined,
) {
  if (!update || update.length === 0) return;
  Y.applyUpdate(doc, decodeUpdatePayload(update));
}

const userId = `collab-user-${randomUUID()}`;
const otherUserId = `collab-other-${randomUUID()}`;

async function createEntryFixture({
  name = "Entry",
  content = [paragraph("Base")],
  seed = true,
  ownerId = userId,
}: {
  name?: string;
  content?: Block[];
  seed?: boolean;
  ownerId?: string;
} = {}) {
  const seeded = seed ? seedEntryDocument(content) : null;
  return prisma.entry.create({
    data: {
      userId: ownerId,
      name,
      type: "character",
      content: (seeded?.blocks ?? content) as object,
      plainText: seeded?.plainText ?? "Base",
      ydoc: seeded?.ydoc ?? null,
      docVersion: seeded ? 1 : 0,
    },
  });
}

beforeAll(async () => {
  await prisma.user.createMany({
    data: [
      {
        id: userId,
        email: `${userId}@lorebook.test`,
        name: "Ana",
      },
      {
        id: otherUserId,
        email: `${otherUserId}@lorebook.test`,
        name: "Otro",
      },
    ],
  });
}, 60_000);

afterAll(async () => {
  await prisma.entry.deleteMany({
    where: { userId: { in: [userId, otherUserId] } },
  });
  await prisma.user.deleteMany({
    where: { id: { in: [userId, otherUserId] } },
  });
}, 60_000);

describe("synchronizeEntry", () => {
  it("seeds a legacy entry from its stored content", async () => {
    const entry = await createEntryFixture({
      content: [heading(1, "Title")],
      seed: false,
    });
    const clientDoc = seedEntryDocument([heading(1, "Title")]).doc;

    const response = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        version: 0,
        generation: 0,
        doc: clientDoc,
        acknowledgedStateVector: null,
      }),
      userAgent: "Chrome/120.0",
    });

    const documentResponse = response.documents[0];
    expect(documentResponse.reset).toBe(true);
    expect(documentResponse.version).toBe(1);
    expect(documentResponse.generation).toBe(0);

    const seededDoc = createEntryYDocFromState(
      decodeUpdatePayload(documentResponse.update ?? []),
    );
    const derived = deriveEntryDocumentState(seededDoc);
    expect(getBlockText(derived.blocks)).toBe("# Title");

    const stored = await prisma.entry.findUniqueOrThrow({
      where: { id: entry.id },
    });
    expect(stored.ydoc).not.toBeNull();
    expect(stored.docVersion).toBe(1);
    expect(stored.docGeneration).toBe(0);
    expect(stored.plainText).toBe("# Title");
    expect(getBlockText(stored.content as Block[])).toBe("# Title");
  });

  it("does not merge a second seed into an already seeded document", async () => {
    const entry = await createEntryFixture({
      content: [paragraph("Base")],
      seed: false,
    });

    const firstSeed = [paragraph("Primera")];
    const firstDoc = seedEntryDocument(firstSeed).doc;
    const firstResponse = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        version: 0,
        generation: 0,
        doc: firstDoc,
        acknowledgedStateVector: null,
        seed: firstSeed,
      }),
      userAgent: "Chrome/120.0",
    });
    expect(firstResponse.documents[0].reset).toBe(true);
    expect(firstResponse.documents[0].generation).toBe(0);

    const secondSeed = [paragraph("Segunda")];
    const secondDoc = seedEntryDocument(secondSeed).doc;
    const secondResponse = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        version: 1,
        generation: 0,
        doc: secondDoc,
        acknowledgedStateVector: null,
        seed: secondSeed,
      }),
      userAgent: "Firefox/120.0",
    });

    expect(secondResponse.documents[0].reset).toBe(true);
    expect(secondResponse.documents[0].generation).toBe(0);
    const returnedDoc = createEntryYDocFromState(
      decodeUpdatePayload(secondResponse.documents[0].update ?? []),
    );
    expect(
      getBlockText(deriveEntryDocumentState(returnedDoc).blocks),
    ).toBe("Primera");

    const stored = await prisma.entry.findUniqueOrThrow({
      where: { id: entry.id },
    });
    expect(getBlockText(stored.content as Block[])).toBe("Primera");
    expect(stored.plainText).toBe("Primera");
  });

  it("merges concurrent edits from two clients without losing either one", async () => {
    const entry = await createEntryFixture();
    const baseState = entry.ydoc;
    if (!baseState) throw new Error("Fixture entry should have a Y.Doc.");

    const docA = createEntryYDocFromState(baseState);
    const docB = createEntryYDocFromState(baseState);
    let ackedA: Uint8Array = encodeYjsStateVector(docA);
    let ackedB: Uint8Array = encodeYjsStateVector(docB);

    getParagraphText(docA).insert(4, " de A");
    getParagraphText(docB).insert(0, "B ");

    const responseA = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        sessionId: "session-a",
        version: 1,
        generation: 0,
        doc: docA,
        acknowledgedStateVector: ackedA,
      }),
      userAgent: "Chrome/120.0",
    });
    applyResponseUpdate(docA, responseA.documents[0].update);
    ackedA = encodeYjsStateVector(docA);

    const responseB = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        sessionId: "session-b",
        version: 1,
        generation: 0,
        doc: docB,
        acknowledgedStateVector: ackedB,
      }),
      userAgent: "Firefox/120.0",
    });
    applyResponseUpdate(docB, responseB.documents[0].update);
    ackedB = encodeYjsStateVector(docB);

    const responseAAgain = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        sessionId: "session-a",
        version: 2,
        generation: 0,
        doc: docA,
        acknowledgedStateVector: ackedA,
      }),
      userAgent: "Chrome/120.0",
    });
    applyResponseUpdate(docA, responseAAgain.documents[0].update);

    const finalTextA = getBlockText(deriveEntryDocumentState(docA).blocks);
    const finalTextB = getBlockText(deriveEntryDocumentState(docB).blocks);
    expect(finalTextA).toBe(finalTextB);
    expect(finalTextA).toContain("B ");
    expect(finalTextA).toContain(" de A");
    expect(finalTextA).toContain("Base");

    const stored = await prisma.entry.findUniqueOrThrow({
      where: { id: entry.id },
    });
    expect(stored.docVersion).toBe(3);
    expect(getBlockText(stored.content as Block[])).toBe(finalTextA);
    expect(stored.plainText).toBe(finalTextA);
    expect(stored.ydoc).not.toBeNull();

    docA.destroy();
    docB.destroy();
  });

  it("merges an update split across several chunks", async () => {
    const entry = await createEntryFixture();
    const doc = loadEntryDocument(entry.ydoc!).doc;
    const acked = encodeYjsStateVector(doc);
    getParagraphText(doc).insert(4, " trozos");
    const update = encodeYjsDiff(doc, acked);
    const splitAt = Math.floor(update.length / 2);

    const response = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: {
        sessionId: "chunked-session",
        documents: [
          {
            documentId: entry.id,
            version: 1,
            generation: 0,
            stateVector: encodeBase64(encodeYjsStateVector(doc)),
            update: [
              encodeBase64(update.subarray(0, splitAt)),
              encodeBase64(update.subarray(splitAt)),
            ],
          },
        ],
      },
      userAgent: "Chrome/120.0",
    });

    expect(response.documents[0].reset).toBeUndefined();
    const stored = await prisma.entry.findUniqueOrThrow({
      where: { id: entry.id },
    });
    expect(getBlockText(stored.content as Block[])).toBe("Base trozos");
    doc.destroy();
  });

  it("returns the server state and ignores stale edits after a reset", async () => {
    const original = seedEntryDocument([paragraph("Original")]);
    const restored = seedEntryDocument([paragraph("Restaurado")]);
    const entry = await prisma.entry.create({
      data: {
        userId,
        name: "Entry",
        type: "character",
        content: original.blocks as object,
        plainText: original.plainText,
        ydoc: original.ydoc,
        docVersion: 1,
      },
    });
    await prisma.entry.update({
      where: { id: entry.id },
      data: {
        content: restored.blocks as object,
        plainText: restored.plainText,
        ydoc: restored.ydoc,
        docVersion: 2,
        docGeneration: 1,
      },
    });

    const staleDoc = createEntryYDocFromState(original.ydoc);
    getParagraphText(staleDoc).insert(8, " viejo");
    const response = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        version: 1,
        generation: 0,
        doc: staleDoc,
        acknowledgedStateVector: createEmptyStateVector(),
      }),
      userAgent: "Chrome/120.0",
    });

    expect(response.documents[0]).toMatchObject({
      reset: true,
      generation: 1,
      version: 2,
    });
    const returnedDoc = createEntryYDocFromState(
      decodeUpdatePayload(response.documents[0].update ?? []),
    );
    expect(getBlockText(deriveEntryDocumentState(returnedDoc).blocks)).toBe(
      "Restaurado",
    );

    const stored = await prisma.entry.findUniqueOrThrow({
      where: { id: entry.id },
    });
    expect(stored.docVersion).toBe(2);
    expect(stored.docGeneration).toBe(1);
    expect(stored.plainText).toBe("Restaurado");
    staleDoc.destroy();
  });

  it("returns a full state larger than one chunk as an array", async () => {
    const original = seedEntryDocument([paragraph("Original")]);
    original.doc
      .getMap("scratch")
      .set("large", "a".repeat(MAX_SYNC_UPDATE_CHUNK_BYTES + 100));
    const entry = await prisma.entry.create({
      data: {
        userId,
        name: "Entry",
        type: "character",
        content: original.blocks as object,
        plainText: original.plainText,
        ydoc: encodeYjsState(original.doc),
        docVersion: 1,
        docGeneration: 1,
      },
    });
    const clientDoc = seedEntryDocument([paragraph("Cliente")]).doc;

    const response = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        version: 0,
        generation: 0,
        doc: clientDoc,
        acknowledgedStateVector: encodeYjsStateVector(clientDoc),
      }),
      userAgent: "Chrome/120.0",
    });

    const update = response.documents[0].update;
    expect(response.documents[0].reset).toBe(true);
    expect(Array.isArray(update)).toBe(true);
    const decoded = decodeUpdatePayload(update!);
    expect(decoded.length).toBeGreaterThan(MAX_SYNC_UPDATE_CHUNK_BYTES);
    const returnedDoc = createEntryYDocFromState(decoded);
    expect(getBlockText(deriveEntryDocumentState(returnedDoc).blocks)).toBe(
      "Original",
    );

    original.doc.destroy();
    clientDoc.destroy();
  });

  it("returns the original error status for ownership, trash and invalid docs", async () => {
    const entry = await createEntryFixture();
    const seeded = loadEntryDocument(entry.ydoc!);
    const request = buildRequest({
      entryId: entry.id,
      version: 1,
      generation: 0,
      doc: seeded.doc,
      acknowledgedStateVector: encodeYjsStateVector(seeded.doc),
    });

    await expect(
      synchronizeEntry({
        userId: otherUserId,
        entryId: entry.id,
        request,
        userAgent: "Chrome/120.0",
      }),
    ).rejects.toMatchObject({ status: 404 });

    await expect(
      synchronizeEntry({
        userId,
        entryId: entry.id,
        request: {
          ...request,
          documents: [{ ...request.documents[0], documentId: "otra-entry" }],
        },
        userAgent: "Chrome/120.0",
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      synchronizeEntry({
        userId,
        entryId: entry.id,
        request: {
          ...request,
          documents: [
            {
              ...request.documents[0],
              update: [encodeBase64(new Uint8Array([255]))],
            },
          ],
        },
        userAgent: "Chrome/120.0",
      }),
    ).rejects.toBeInstanceOf(SyncRequestError);

    await prisma.entry.update({
      where: { id: entry.id },
      data: { deletedAt: new Date(), deletedBatchId: entry.id },
    });
    await expect(
      synchronizeEntry({
        userId,
        entryId: entry.id,
        request,
        userAgent: "Chrome/120.0",
      }),
    ).rejects.toMatchObject({ status: 410 });
  });

  it("tracks ephemeral presence peers and removes stale sessions", async () => {
    const entry = await createEntryFixture();
    const doc = loadEntryDocument(entry.ydoc!).doc;
    const acked = encodeYjsStateVector(doc);

    await prisma.entryPresence.create({
      data: {
        entryId: entry.id,
        sessionId: "stale-session",
        name: "Stale",
        color: "#2563eb",
        lastSeenAt: new Date(Date.now() - 60_000),
      },
    });

    await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        sessionId: "session-a",
        version: 1,
        generation: 0,
        doc,
        acknowledgedStateVector: acked,
      }),
      userAgent: "Mozilla/5.0 Chrome/120.0",
    });

    const secondResponse = await synchronizeEntry({
      userId,
      entryId: entry.id,
      request: buildRequest({
        entryId: entry.id,
        sessionId: "session-b",
        version: 1,
        generation: 0,
        doc,
        acknowledgedStateVector: acked,
      }),
      userAgent: "Mozilla/5.0 Firefox/120.0",
    });

    expect(secondResponse.peers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sessionId: "session-a",
          name: "Ana (Chrome)",
        }),
      ]),
    );
    expect(secondResponse.peers).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sessionId: "session-b" }),
      ]),
    );

    const presences = await prisma.entryPresence.findMany({
      where: { entryId: entry.id },
      orderBy: { sessionId: "asc" },
    });
    expect(presences.map((presence) => presence.sessionId)).toEqual([
      "session-a",
      "session-b",
    ]);
    expect(presences[0]?.color).toMatch(/^#[0-9a-f]{6}$/);
    doc.destroy();
  });
});
