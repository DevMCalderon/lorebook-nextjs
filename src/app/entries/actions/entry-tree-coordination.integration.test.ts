// Cubre la coordinación entre crear entries y borrar ramas: ambos órdenes de
// intercalado deben evitar hijos activos bajo un padre borrado.
import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedEntryDocument } from "@/lib/collaboration/entry-document";
import { encodeBase64 } from "@/lib/collaboration/protocol";
import { prisma } from "@/lib/prisma";
import { createEntry, deleteEntry } from "./entry-actions";
import {
  createDraftEntry,
  type CreateDraftEntryInput,
  type CreateDraftEntryResult,
} from "./entry-creation-actions";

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
let emptySeed = "";

function createDeferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function waitForPendingRequest(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 25));
}

function interceptTransactions(
  instrument: (
    transaction: Prisma.TransactionClient,
    callIndex: number,
  ) => Prisma.TransactionClient,
  onTransactionStart?: (callIndex: number) => void,
) {
  const originalTransaction = prisma.$transaction.bind(prisma);
  let callIndex = 0;

  return vi.spyOn(prisma, "$transaction").mockImplementation((async (
    callback: unknown,
  ) => {
    callIndex += 1;
    onTransactionStart?.(callIndex);
    if (typeof callback !== "function") {
      throw new Error("Expected an interactive transaction.");
    }

    return originalTransaction(async (transaction) => {
      const instrumentedTransaction = instrument(transaction, callIndex);
      const runTransaction = callback as unknown as (
        transaction: Prisma.TransactionClient,
      ) => Promise<unknown>;
      return runTransaction(instrumentedTransaction);
    });
  }) as typeof prisma.$transaction);
}

function makeDraftInput(parentId: string): CreateDraftEntryInput {
  return {
    entryId: randomUUID(),
    parentId,
    seedYdoc: emptySeed,
  };
}

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@lorebook.test`,
      name: "Tree coordination",
    },
  });
  emptySeed = encodeBase64(seedEntryDocument([]).ydoc);
  authState.userId = userId;
}, 60_000);

beforeEach(() => {
  authState.userId = userId;
  revalidatePathMock.mockClear();
});

afterAll(async () => {
  await prisma.entry.updateMany({
    where: { userId },
    data: { parentId: null },
  });
  await prisma.entry.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
}, 60_000);

describe("entry tree coordination", () => {
  it("rechaza un borrador si el borrado del padre obtiene el turno primero", async () => {
    const parentId = await createEntry("Parent deleted first", []);
    const draftInput = makeDraftInput(parentId);
    const deletePaused = createDeferred();
    const releaseDelete = createDeferred();
    const secondTransactionStarted = createDeferred();

    const transactionSpy = interceptTransactions(
      (transaction, callIndex) => {
        if (callIndex !== 1) return transaction;

        const entryDelegate = transaction.entry;
        return new Proxy(transaction, {
          get(target, property, receiver) {
            if (property !== "entry") {
              return Reflect.get(target, property, receiver);
            }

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
                  deletePaused.resolve();
                  await releaseDelete.promise;
                  return entryDelegate.updateMany(
                    ...(args as Parameters<typeof entryDelegate.updateMany>),
                  );
                };
              },
            });
          },
        });
      },
      (callIndex) => {
        if (callIndex === 2) secondTransactionStarted.resolve();
      },
    );

    let deletePromise: ReturnType<typeof deleteEntry> | null = null;
    let createPromise: Promise<CreateDraftEntryResult> | null = null;

    try {
      deletePromise = deleteEntry(parentId);
      await deletePaused.promise;
      createPromise = createDraftEntry(draftInput);
      await secondTransactionStarted.promise;
      await waitForPendingRequest();

      releaseDelete.resolve();
      await expect(deletePromise).resolves.toEqual({
        ok: true,
        deletedIds: [parentId],
        parentId: null,
      });
      await expect(createPromise).resolves.toEqual({
        ok: false,
        error: "Parent entry not found.",
        rowAbsent: true,
      });
    } finally {
      releaseDelete.resolve();
      if (deletePromise) await deletePromise.catch(() => undefined);
      if (createPromise) await createPromise.catch(() => undefined);
      transactionSpy.mockRestore();
    }

    await expect(
      prisma.entry.count({ where: { parentId, deletedAt: null } }),
    ).resolves.toBe(0);
    await expect(
      prisma.entry.findUnique({ where: { id: draftInput.entryId } }),
    ).resolves.toBeNull();
  });

  it("incluye en el borrado un borrador creado mientras esperaba su turno", async () => {
    const parentId = await createEntry("Branch root", []);
    const childId = await createEntry("Branch child", [], parentId);
    const draftInput = makeDraftInput(childId);
    const draftInserted = createDeferred();
    const releaseDraft = createDeferred();
    const secondTransactionStarted = createDeferred();

    const transactionSpy = interceptTransactions(
      (transaction, callIndex) => {
        if (callIndex !== 1) return transaction;

        const entryDelegate = transaction.entry;
        return new Proxy(transaction, {
          get(target, property, receiver) {
            if (property !== "entry") {
              return Reflect.get(target, property, receiver);
            }

            return new Proxy(entryDelegate, {
              get(entryTarget, entryProperty, entryReceiver) {
                if (entryProperty !== "create") {
                  return Reflect.get(
                    entryTarget,
                    entryProperty,
                    entryReceiver,
                  );
                }

                return async (...args: unknown[]) => {
                  const createdEntry = await entryDelegate.create(
                    ...(args as Parameters<typeof entryDelegate.create>),
                  );
                  draftInserted.resolve();
                  await releaseDraft.promise;
                  return createdEntry;
                };
              },
            });
          },
        });
      },
      (callIndex) => {
        if (callIndex === 2) secondTransactionStarted.resolve();
      },
    );

    let createPromise: Promise<CreateDraftEntryResult> | null = null;
    let deletePromise: ReturnType<typeof deleteEntry> | null = null;

    try {
      createPromise = createDraftEntry(draftInput);
      await draftInserted.promise;
      deletePromise = deleteEntry(parentId);
      await secondTransactionStarted.promise;
      await waitForPendingRequest();

      releaseDraft.resolve();
      await expect(createPromise).resolves.toEqual({
        ok: true,
        entry: {
          id: draftInput.entryId,
          name: "Untitled",
          type: "character",
          parentId: childId,
          docVersion: 1,
          docGeneration: 0,
        },
      });
      await expect(deletePromise).resolves.toEqual({
        ok: true,
        deletedIds: [parentId, childId, draftInput.entryId],
        parentId: null,
      });
    } finally {
      releaseDraft.resolve();
      if (createPromise) await createPromise.catch(() => undefined);
      if (deletePromise) await deletePromise.catch(() => undefined);
      transactionSpy.mockRestore();
    }

    const deletedRows = await prisma.entry.findMany({
      where: { id: { in: [parentId, childId, draftInput.entryId] } },
      select: { id: true, deletedAt: true, deletedBatchId: true },
    });
    expect(deletedRows).toHaveLength(3);
    for (const row of deletedRows) {
      expect(row.deletedAt).not.toBeNull();
      expect(row.deletedBatchId).toBe(parentId);
    }
    await expect(
      prisma.entry.count({
        where: {
          userId,
          parentId: { in: [parentId, childId, draftInput.entryId] },
          deletedAt: null,
        },
      }),
    ).resolves.toBe(0);
  });

  it("rechaza createEntry si el borrado del padre obtiene el turno primero", async () => {
    const parentId = await createEntry("Legacy parent deleted first", []);
    const deletePaused = createDeferred();
    const releaseDelete = createDeferred();
    const secondTransactionStarted = createDeferred();

    const transactionSpy = interceptTransactions(
      (transaction, callIndex) => {
        if (callIndex !== 1) return transaction;

        const entryDelegate = transaction.entry;
        return new Proxy(transaction, {
          get(target, property, receiver) {
            if (property !== "entry") {
              return Reflect.get(target, property, receiver);
            }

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
                  deletePaused.resolve();
                  await releaseDelete.promise;
                  return entryDelegate.updateMany(
                    ...(args as Parameters<typeof entryDelegate.updateMany>),
                  );
                };
              },
            });
          },
        });
      },
      (callIndex) => {
        if (callIndex === 2) secondTransactionStarted.resolve();
      },
    );

    let deletePromise: ReturnType<typeof deleteEntry> | null = null;
    let createPromise: ReturnType<typeof createEntry> | null = null;

    try {
      deletePromise = deleteEntry(parentId);
      await deletePaused.promise;
      createPromise = createEntry("Late legacy child", [], parentId);
      await secondTransactionStarted.promise;
      await waitForPendingRequest();

      releaseDelete.resolve();
      await expect(deletePromise).resolves.toEqual({
        ok: true,
        deletedIds: [parentId],
        parentId: null,
      });
      await expect(createPromise).rejects.toThrow("Parent entry not found");
    } finally {
      releaseDelete.resolve();
      if (deletePromise) await deletePromise.catch(() => undefined);
      if (createPromise) await createPromise.catch(() => undefined);
      transactionSpy.mockRestore();
    }

    await expect(
      prisma.entry.count({ where: { parentId, deletedAt: null } }),
    ).resolves.toBe(0);
  });
});
