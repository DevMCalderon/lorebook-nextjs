"use server";

// Crea una entry borrador con el UUID y la semilla Yjs generados en el cliente.
// Los reintentos se verifican con un comprobante inmutable de la creación.
import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { loadEntryDocument } from "@/lib/collaboration/entry-document";
import { withEntryTreeLock } from "@/lib/entry-tree-lock";
import {
  DOCUMENT_TOO_LARGE_MESSAGE,
  MAX_SYNC_UPDATE_BYTES,
  decodeBase64,
} from "@/lib/collaboration/protocol";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import { revalidatePath } from "next/cache";
import { z } from "zod";

const INVALID_DRAFT_ERROR = "Invalid entry draft.";
const PARENT_NOT_FOUND_ERROR = "Parent entry not found.";
const CONFLICT_ERROR = "Could not create this entry.";

const MAX_SEED_BASE64_LENGTH = Math.ceil(MAX_SYNC_UPDATE_BYTES / 3) * 4;

const createDraftEntrySchema = z
  .object({
    entryId: z.uuid(),
    // Las entries existentes pueden tener cuid, no solo UUID.
    parentId: z.string().min(1).max(64).nullable().optional(),
    seedYdoc: z.string().min(1),
  })
  .strict();

const draftEntrySelect = {
  id: true,
  userId: true,
  name: true,
  type: true,
  parentId: true,
  deletedAt: true,
  draftCreationDigest: true,
  docVersion: true,
  docGeneration: true,
} as const;

export type CreateDraftEntryInput = {
  entryId: string;
  parentId?: string | null;
  seedYdoc: string;
};

export type CreatedEntryMetadata = {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  docVersion: number;
  docGeneration: number;
};

export type CreateDraftEntryResult =
  | { ok: true; entry: CreatedEntryMetadata }
  // rowAbsent confirma que este intento no dejó ninguna fila con ese UUID.
  | { ok: false; error: string; rowAbsent?: true };

type DraftCreationOutcome = {
  result: CreateDraftEntryResult;
  created: boolean;
};

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function creationDigest(
  userId: string,
  entryId: string,
  parentId: string | null,
  seedYdoc: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const hash = createHash("sha256");
  hash.update("lorebook-draft-creation-v1\0");
  hash.update(JSON.stringify([userId, entryId, parentId]));
  hash.update("\0");
  hash.update(seedYdoc);
  return new Uint8Array(hash.digest());
}

function parseSeedDocument(seedYdoc: string) {
  if (seedYdoc.length > MAX_SEED_BASE64_LENGTH) {
    return { ok: false as const, error: DOCUMENT_TOO_LARGE_MESSAGE };
  }

  let seedBytes: Uint8Array<ArrayBuffer>;
  try {
    seedBytes = decodeBase64(seedYdoc);
  } catch {
    return { ok: false as const, error: INVALID_DRAFT_ERROR };
  }

  if (seedBytes.length > MAX_SYNC_UPDATE_BYTES) {
    return { ok: false as const, error: DOCUMENT_TOO_LARGE_MESSAGE };
  }

  let parsed: ReturnType<typeof loadEntryDocument> | null = null;
  try {
    parsed = loadEntryDocument(seedBytes);
    return {
      ok: true as const,
      ydoc: parsed.ydoc,
      blocks: parsed.blocks,
      plainText: parsed.plainText,
    };
  } catch {
    return { ok: false as const, error: INVALID_DRAFT_ERROR };
  } finally {
    parsed?.doc.destroy();
  }
}

function toEntryMetadata(entry: {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  docVersion: number;
  docGeneration: number;
}): CreatedEntryMetadata {
  return {
    id: entry.id,
    name: entry.name,
    type: entry.type,
    parentId: entry.parentId,
    docVersion: entry.docVersion,
    docGeneration: entry.docGeneration,
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

type ExistingDraftEntry = {
  id: string;
  userId: string;
  name: string;
  type: string;
  parentId: string | null;
  deletedAt: Date | null;
  draftCreationDigest: Uint8Array | null;
  docVersion: number;
  docGeneration: number;
};

function resolveExistingDraft(
  existing: ExistingDraftEntry,
  userId: string,
  expectedDigest: Uint8Array,
): CreateDraftEntryResult {
  if (
    existing.userId !== userId ||
    existing.deletedAt !== null ||
    existing.draftCreationDigest === null ||
    !bytesEqual(new Uint8Array(existing.draftCreationDigest), expectedDigest)
  ) {
    return { ok: false, error: CONFLICT_ERROR };
  }

  return { ok: true, entry: toEntryMetadata(existing) };
}

export async function createDraftEntry(
  input: CreateDraftEntryInput,
): Promise<CreateDraftEntryResult> {
  const userId = await requireUserId();
  const parsedInput = createDraftEntrySchema.safeParse(input);
  if (!parsedInput.success) {
    return { ok: false, error: INVALID_DRAFT_ERROR, rowAbsent: true };
  }

  const entryId = parsedInput.data.entryId;
  const parentId = parsedInput.data.parentId ?? null;
  const parsedSeed = parseSeedDocument(parsedInput.data.seedYdoc);
  if (!parsedSeed.ok) {
    return { ok: false, error: parsedSeed.error, rowAbsent: true };
  }
  const expectedDigest = creationDigest(
    userId,
    entryId,
    parentId,
    parsedSeed.ydoc,
  );

  try {
    const outcome = await withEntryTreeLock<DraftCreationOutcome>(
      userId,
      async (transaction) => {
        const existing = await transaction.entry.findUnique({
          where: { id: entryId },
          select: draftEntrySelect,
        });
        if (existing) {
          return {
            result: resolveExistingDraft(existing, userId, expectedDigest),
            created: false,
          };
        }

        if (parentId !== null) {
          const parent = await transaction.entry.findFirst({
            where: { id: parentId, userId, deletedAt: null },
            select: { id: true },
          });
          if (!parent) {
            return {
              result: {
                ok: false,
                error: PARENT_NOT_FOUND_ERROR,
                rowAbsent: true,
              },
              created: false,
            };
          }
        }

        const createdEntry = await transaction.entry.create({
          data: {
            id: entryId,
            userId,
            name: "Untitled",
            type: "character",
            content: parsedSeed.blocks as object,
            plainText: parsedSeed.plainText,
            ydoc: parsedSeed.ydoc,
            docVersion: 1,
            docGeneration: 0,
            parentId,
            draftCreationDigest: expectedDigest,
          },
          select: draftEntrySelect,
        });

        return {
          result: { ok: true, entry: toEntryMetadata(createdEntry) },
          created: true,
        };
      },
    );

    if (outcome.created) {
      revalidatePath("/");
    }
    return outcome.result;
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;

    // Otra llamada con el mismo UUID pudo insertar entre la lectura y el alta.
    const existingAfterRace = await prisma.entry.findUnique({
      where: { id: entryId },
      select: draftEntrySelect,
    });
    if (!existingAfterRace) {
      return { ok: false, error: CONFLICT_ERROR };
    }
    return resolveExistingDraft(existingAfterRace, userId, expectedDigest);
  }
}
