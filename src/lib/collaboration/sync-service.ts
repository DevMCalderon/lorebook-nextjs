// Lógica del endpoint de sincronización de una entry: siembra perezosa del
// Y.Doc, merge con CAS optimista, detección de generación y presencia efímera.
import type { Block } from "@blocknote/core";
import * as Y from "yjs";
import { prisma } from "@/lib/prisma";
import { maybeSnapshot } from "@/lib/version-snapshots";
import {
  assertUpdateWithinLimit,
  decodeBase64,
  decodeUpdatePayload,
  DOCUMENT_TOO_LARGE_MESSAGE,
  encodeBase64,
  encodeUpdatePayload,
  type PresencePeer,
  type SyncRequest,
  type SyncResponse,
} from "./protocol";
import {
  createPresenceIdentity,
  getDeviceLabel,
} from "./presence";
import {
  deriveEntryDocumentState,
  loadEntryDocument,
  seedEntryDocument,
} from "./entry-document";
import { applyYjsUpdate, encodeYjsDiff, encodeYjsState } from "./yjs-document";

const MAX_MERGE_ATTEMPTS = 5;
const PRESENCE_TTL_MS = 30_000;

export class SyncRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SyncRequestError";
    this.status = status;
  }
}

type OwnedEntry = {
  id: string;
  userId: string;
  name: string;
  deletedAt: Date | null;
  content: unknown;
  ydoc: Uint8Array<ArrayBuffer> | null;
  docVersion: number;
  docGeneration: number;
  user: { name: string | null };
};

type SyncContext = {
  userId: string;
  entryId: string;
  request: SyncRequest;
  userAgent: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function countSeedBlocks(value: unknown, depth: number, counter: { count: number }) {
  if (depth > 32) {
    throw new SyncRequestError(400, "Invalid seed blocks");
  }
  if (!Array.isArray(value)) {
    throw new SyncRequestError(400, "Invalid seed blocks");
  }

  for (const item of value) {
    counter.count += 1;
    if (counter.count > 10_000) {
      throw new SyncRequestError(400, "Seed has too many blocks");
    }
    if (!isRecord(item)) {
      throw new SyncRequestError(400, "Invalid seed blocks");
    }
    if (
      typeof item.id !== "string" ||
      typeof item.type !== "string" ||
      !isRecord(item.props)
    ) {
      throw new SyncRequestError(400, "Invalid seed blocks");
    }
    if (item.children !== undefined) {
      countSeedBlocks(item.children, depth + 1, counter);
    }
  }
}

function assertValidSeedBlocks(seed: unknown): asserts seed is Block[] {
  countSeedBlocks(seed, 0, { count: 0 });
}

function decodeStateVector(value: string): Uint8Array {
  const bytes = decodeBase64(value);
  try {
    Y.decodeStateVector(bytes);
  } catch {
    throw new SyncRequestError(400, "Invalid state vector");
  }
  return bytes;
}

function decodeUpdate(update: string | string[] | undefined): Uint8Array | null {
  if (!update || update.length === 0) return null;

  const bytes = decodeUpdatePayload(update);
  const probe = new Y.Doc();
  try {
    Y.applyUpdate(probe, bytes);
  } catch {
    throw new SyncRequestError(400, "Invalid Yjs update");
  } finally {
    probe.destroy();
  }
  return bytes;
}

function assertUpdateFitsLimit(update: Uint8Array): void {
  try {
    assertUpdateWithinLimit(update);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new SyncRequestError(413, DOCUMENT_TOO_LARGE_MESSAGE);
    }
    throw error;
  }
}

function encodeSyncUpdate(update: Uint8Array): string | string[] {
  assertUpdateFitsLimit(update);
  return encodeUpdatePayload(update);
}

function encodeFullState(doc: Y.Doc): string | string[] {
  return encodeSyncUpdate(encodeYjsState(doc));
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function getSeedFallbackBlocks(content: unknown): Block[] {
  return Array.isArray(content) ? (content as Block[]) : [];
}

function createSeededRandom(seed: string): () => number {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    state ^= seed.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }

  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296;
  };
}

async function findOwnedEntry(
  userId: string,
  entryId: string,
): Promise<OwnedEntry> {
  const entry = await prisma.entry.findUnique({
    where: { id: entryId },
    select: {
      id: true,
      userId: true,
      name: true,
      deletedAt: true,
      content: true,
      ydoc: true,
      docVersion: true,
      docGeneration: true,
      user: { select: { name: true } },
    },
  });

  if (!entry || entry.userId !== userId) {
    throw new SyncRequestError(404, "Entry not found");
  }
  if (entry.deletedAt !== null) {
    throw new SyncRequestError(410, "Entry is in the trash");
  }

  return entry;
}

function createFullStateDocument(
  entry: OwnedEntry,
  version: number,
  generation: number,
  update: string | string[],
  entryName: string,
  peers: PresencePeer[],
  reset: boolean,
): SyncResponse {
  return {
    documents: [
      {
        documentId: entry.id,
        version,
        generation,
        update,
        reset,
      },
    ],
    peers,
    entryName,
  };
}

async function updatePresenceAndGetPeers({
  entry,
  request,
  userAgent,
}: {
  entry: OwnedEntry;
  request: SyncRequest;
  userAgent: string | null;
}): Promise<PresencePeer[]> {
  const accountName = entry.user.name;
  const identity = createPresenceIdentity({
    accountName,
    deviceLabel: getDeviceLabel(userAgent),
    sessionId: request.sessionId,
    // Sin cuenta, el alias debe mantenerse estable entre heartbeats.
    random: accountName
      ? undefined
      : createSeededRandom(`${request.sessionId}:${entry.id}`),
  });
  const awarenessBytes = request.awareness
    ? decodeBase64(request.awareness)
    : null;
  const now = new Date();

  await prisma.entryPresence.upsert({
    where: {
      entryId_sessionId: {
        entryId: entry.id,
        sessionId: request.sessionId,
      },
    },
    update: {
      name: identity.name,
      color: identity.color,
      awareness: awarenessBytes,
      lastSeenAt: now,
    },
    create: {
      entryId: entry.id,
      sessionId: request.sessionId,
      name: identity.name,
      color: identity.color,
      awareness: awarenessBytes,
      lastSeenAt: now,
    },
  });

  const staleBefore = new Date(now.getTime() - PRESENCE_TTL_MS);
  await prisma.entryPresence.deleteMany({
    where: { entryId: entry.id, lastSeenAt: { lt: staleBefore } },
  });

  const presences = await prisma.entryPresence.findMany({
    where: {
      entryId: entry.id,
      sessionId: { not: request.sessionId },
      lastSeenAt: { gte: staleBefore },
    },
    orderBy: { lastSeenAt: "desc" },
    select: { sessionId: true, name: true, color: true, awareness: true },
  });

  return presences.map((presence) => ({
    sessionId: presence.sessionId,
    name: presence.name,
    color: presence.color,
    ...(presence.awareness
      ? { awareness: encodeBase64(presence.awareness) }
      : {}),
  }));
}

export async function synchronizeEntry({
  userId,
  entryId,
  request,
  userAgent,
}: SyncContext): Promise<SyncResponse> {
  if (request.documents.length !== 1) {
    throw new SyncRequestError(
      400,
      "Exactly one document is required for an entry sync",
    );
  }

  const documentRequest = request.documents[0];
  if (documentRequest.documentId !== entryId) {
    throw new SyncRequestError(400, "Document id does not match the entry");
  }

  const stateVector = decodeStateVector(documentRequest.stateVector);
  const clientUpdate = decodeUpdate(documentRequest.update);
  if (documentRequest.seed !== undefined) {
    assertValidSeedBlocks(documentRequest.seed);
  }
  const seedBlocks = documentRequest.seed ?? null;

  let entry = await findOwnedEntry(userId, entryId);
  const peers = await updatePresenceAndGetPeers({ entry, request, userAgent });

  for (let attempt = 0; attempt < MAX_MERGE_ATTEMPTS; attempt += 1) {
    if (entry.ydoc === null) {
      const sourceBlocks = seedBlocks ?? getSeedFallbackBlocks(entry.content);
      let seeded;
      try {
        seeded = seedEntryDocument(sourceBlocks);
      } catch {
        throw new SyncRequestError(400, "Invalid seed blocks");
      }

      const nextVersion = entry.docVersion + 1;
      const seededUpdate = encodeFullState(seeded.doc);
      const updated = await prisma.entry.updateMany({
        where: {
          id: entry.id,
          userId,
          deletedAt: null,
          ydoc: null,
          docVersion: entry.docVersion,
          docGeneration: entry.docGeneration,
        },
        data: {
          ydoc: seeded.ydoc,
          content: seeded.blocks as object,
          plainText: seeded.plainText,
          docVersion: nextVersion,
        },
      });

      if (updated.count === 0) {
        entry = await findOwnedEntry(userId, entryId);
        continue;
      }

      return createFullStateDocument(
        entry,
        nextVersion,
        entry.docGeneration,
        seededUpdate,
        entry.name,
        peers,
        true,
      );
    }

    if (documentRequest.generation !== entry.docGeneration) {
      let serverDocument;
      try {
        serverDocument = loadEntryDocument(entry.ydoc);
      } catch {
        throw new SyncRequestError(500, "Stored document is invalid");
      }
      return createFullStateDocument(
        entry,
        entry.docVersion,
        entry.docGeneration,
        encodeFullState(serverDocument.doc),
        entry.name,
        peers,
        true,
      );
    }

    // El cliente creyó que el servidor aún no tenía Yjs y mandó una semilla
    // local. Si otra pestaña ya sembró, no mezclamos dos documentos con
    // identidades Yjs distintas: devolvemos el estado del servidor.
    if (documentRequest.seed !== undefined) {
      let serverDocument;
      try {
        serverDocument = loadEntryDocument(entry.ydoc);
      } catch {
        throw new SyncRequestError(500, "Stored document is invalid");
      }
      return createFullStateDocument(
        entry,
        entry.docVersion,
        entry.docGeneration,
        encodeFullState(serverDocument.doc),
        entry.name,
        peers,
        true,
      );
    }

    const currentYdoc = entry.ydoc;
    let mergedDocument: { doc: Y.Doc };
    try {
      mergedDocument = loadEntryDocument(currentYdoc);
    } catch {
      throw new SyncRequestError(500, "Stored document is invalid");
    }
    const beforeState = encodeYjsState(mergedDocument.doc);
    if (clientUpdate) {
      try {
        applyYjsUpdate(mergedDocument.doc, clientUpdate);
      } catch {
        throw new SyncRequestError(400, "Invalid Yjs update");
      }
    }

    let mergedState: Uint8Array<ArrayBuffer>;
    try {
      mergedState = encodeYjsState(mergedDocument.doc);
    } catch {
      throw new SyncRequestError(400, "Invalid Yjs update");
    }

    if (bytesEqual(beforeState, mergedState)) {
      const responseUpdate = encodeYjsDiff(mergedDocument.doc, stateVector);
      return {
        documents: [
          {
            documentId: entry.id,
            version: entry.docVersion,
            generation: entry.docGeneration,
            update: encodeSyncUpdate(responseUpdate),
          },
        ],
        peers,
        entryName: entry.name,
      };
    }

    assertUpdateFitsLimit(mergedState);

    let derived;
    try {
      derived = deriveEntryDocumentState(mergedDocument.doc);
    } catch {
      throw new SyncRequestError(400, "Invalid Yjs document");
    }

    await maybeSnapshot(
      entry.id,
      userId,
      entry.name,
      entry.content,
      entry.ydoc,
    );

    const nextVersion = entry.docVersion + 1;
    const updated = await prisma.entry.updateMany({
      where: {
        id: entry.id,
        userId,
        deletedAt: null,
        docVersion: entry.docVersion,
        docGeneration: entry.docGeneration,
      },
      data: {
        ydoc: mergedState,
        content: derived.blocks as object,
        plainText: derived.plainText,
        docVersion: nextVersion,
      },
    });

    if (updated.count === 0) {
      entry = await findOwnedEntry(userId, entryId);
      continue;
    }

    const responseUpdate = encodeYjsDiff(mergedDocument.doc, stateVector);
    return {
      documents: [
        {
          documentId: entry.id,
          version: nextVersion,
          generation: entry.docGeneration,
          update: encodeSyncUpdate(responseUpdate),
        },
      ],
      peers,
      entryName: entry.name,
    };
  }

  throw new SyncRequestError(409, "Sync conflict; please retry");
}
