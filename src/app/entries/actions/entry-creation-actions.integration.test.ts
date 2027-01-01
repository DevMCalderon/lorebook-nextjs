// Cubre la creación de borradores con UUID y semilla Yjs del cliente contra la
// base de pruebas, incluida la idempotencia estricta y el aislamiento de datos.
import { randomUUID } from "node:crypto";
import type { Block } from "@blocknote/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadEntryDocument, seedEntryDocument } from "@/lib/collaboration/entry-document";
import {
  DOCUMENT_TOO_LARGE_MESSAGE,
  MAX_SYNC_UPDATE_BYTES,
  decodeBase64,
  encodeBase64,
} from "@/lib/collaboration/protocol";
import { prisma } from "@/lib/prisma";
import { createEntry } from "./entry-actions";
import {
  createDraftEntry,
  type CreateDraftEntryInput,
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

const userAId = randomUUID();
const userBId = randomUUID();
let emptySeed = "";
let paragraphSeed = "";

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

function encodeSeed(blocks: Block[]): string {
  return encodeBase64(seedEntryDocument(blocks).ydoc);
}

function makeInput(
  overrides: Partial<CreateDraftEntryInput> = {},
): CreateDraftEntryInput {
  return {
    entryId: randomUUID(),
    parentId: null,
    seedYdoc: emptySeed,
    ...overrides,
  };
}

function asUser(userId: string) {
  authState.userId = userId;
}

beforeAll(async () => {
  await prisma.user.createMany({
    data: [
      { id: userAId, email: `${userAId}@lorebook.test`, name: "Draft A" },
      { id: userBId, email: `${userBId}@lorebook.test`, name: "Draft B" },
    ],
  });
  emptySeed = encodeSeed([]);
  paragraphSeed = encodeSeed([makeParagraphBlock("Hola borrador")]);
  asUser(userAId);
}, 60_000);

beforeEach(() => {
  asUser(userAId);
  revalidatePathMock.mockClear();
});

afterAll(async () => {
  // Desligamos la jerarquía antes de limpiar: la FK padre-hijo usa Restrict.
  await prisma.entry.updateMany({
    where: { userId: { in: [userAId, userBId] } },
    data: { parentId: null },
  });
  await prisma.entry.deleteMany({
    where: { userId: { in: [userAId, userBId] } },
  });
  await prisma.user.deleteMany({
    where: { id: { in: [userAId, userBId] } },
  });
}, 60_000);

describe("createDraftEntry", () => {
  it("crea la entry con metadata y deriva content/plainText de la semilla Yjs", async () => {
    const parentId = await createEntry("Parent for draft", []);
    revalidatePathMock.mockClear();

    const input = makeInput({ parentId, seedYdoc: paragraphSeed });
    const result = await createDraftEntry(input);

    expect(result).toEqual({
      ok: true,
      entry: {
        id: input.entryId,
        name: "Untitled",
        type: "character",
        parentId,
        docVersion: 1,
        docGeneration: 0,
      },
    });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(revalidatePathMock).toHaveBeenCalledTimes(1);
    expect(revalidatePathMock).toHaveBeenCalledWith("/");

    const row = await prisma.entry.findUniqueOrThrow({
      where: { id: input.entryId },
    });
    expect(row.userId).toBe(userAId);
    expect(row.name).toBe("Untitled");
    expect(row.type).toBe("character");
    expect(row.parentId).toBe(parentId);
    expect(row.docVersion).toBe(1);
    expect(row.docGeneration).toBe(0);
    expect(row.deletedAt).toBeNull();
    expect(new Uint8Array(row.ydoc!)).toEqual(decodeBase64(input.seedYdoc));

    const expected = loadEntryDocument(decodeBase64(input.seedYdoc));
    try {
      expect(row.content).toEqual(expected.blocks);
      expect(row.plainText).toBe(expected.plainText);
    } finally {
      expected.doc.destroy();
    }
  });

  it("es idempotente en un reintento secuencial sin modificar la fila", async () => {
    const input = makeInput();
    const first = await createDraftEntry(input);
    expect(first.ok).toBe(true);

    const beforeRetry = await prisma.entry.findUniqueOrThrow({
      where: { id: input.entryId },
    });
    revalidatePathMock.mockClear();

    const second = await createDraftEntry(input);

    expect(second).toEqual(first);
    const afterRetry = await prisma.entry.findUniqueOrThrow({
      where: { id: input.entryId },
    });
    expect(afterRetry).toEqual(beforeRetry);
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("devuelve la metadata actual en un reintento sin sobrescribir el título", async () => {
    const input = makeInput();
    await createDraftEntry(input);
    await prisma.entry.update({
      where: { id: input.entryId },
      data: { name: "Título ya guardado" },
    });

    const retry = await createDraftEntry(input);

    expect(retry).toEqual({
      ok: true,
      entry: {
        id: input.entryId,
        name: "Título ya guardado",
        type: "character",
        parentId: null,
        docVersion: 1,
        docGeneration: 0,
      },
    });
    const row = await prisma.entry.findUniqueOrThrow({
      where: { id: input.entryId },
    });
    expect(row.name).toBe("Título ya guardado");
  });

  it("recupera la creación aunque el documento del servidor haya cambiado", async () => {
    const input = makeInput();
    await createDraftEntry(input);
    const edited = loadEntryDocument(decodeBase64(paragraphSeed));
    try {
      await prisma.entry.update({
        where: { id: input.entryId },
        data: {
          name: "Editado tras perder la respuesta",
          ydoc: edited.ydoc,
          content: edited.blocks as object,
          plainText: edited.plainText,
          docVersion: 2,
        },
      });
    } finally {
      edited.doc.destroy();
    }
    const beforeRetry = await prisma.entry.findUniqueOrThrow({
      where: { id: input.entryId },
    });
    revalidatePathMock.mockClear();

    const retry = await createDraftEntry(input);

    expect(retry).toEqual({
      ok: true,
      entry: {
        id: input.entryId,
        name: "Editado tras perder la respuesta",
        type: "character",
        parentId: null,
        docVersion: 2,
        docGeneration: 0,
      },
    });
    await expect(
      prisma.entry.findUniqueOrThrow({ where: { id: input.entryId } }),
    ).resolves.toEqual(beforeRetry);
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("resuelve dos llamadas concurrentes con éxito y una sola fila", async () => {
    const input = makeInput();

    const [first, second] = await Promise.all([
      createDraftEntry(input),
      createDraftEntry(input),
    ]);

    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    await expect(
      prisma.entry.count({ where: { id: input.entryId } }),
    ).resolves.toBe(1);
  });

  it("rechaza el mismo UUID con otro padre o distinta semilla sin tocar la fila", async () => {
    const parentAId = await createEntry("Parent A", []);
    const parentBId = await createEntry("Parent B", []);
    const input = makeInput({ parentId: parentAId });
    await createDraftEntry(input);

    await expect(
      createDraftEntry({ ...input, parentId: parentBId }),
    ).resolves.toEqual({
      ok: false,
      error: "Could not create this entry.",
    });
    await expect(
      createDraftEntry({ ...input, seedYdoc: paragraphSeed }),
    ).resolves.toEqual({
      ok: false,
      error: "Could not create this entry.",
    });

    const row = await prisma.entry.findUniqueOrThrow({
      where: { id: input.entryId },
    });
    expect(row.parentId).toBe(parentAId);
    expect(new Uint8Array(row.ydoc!)).toEqual(decodeBase64(emptySeed));
  });

  it("no permite reutilizar el UUID de otro usuario", async () => {
    asUser(userBId);
    const otherUserInput = makeInput();
    await expect(createDraftEntry(otherUserInput)).resolves.toMatchObject({
      ok: true,
    });

    asUser(userAId);
    await expect(
      createDraftEntry({ ...otherUserInput, parentId: null }),
    ).resolves.toEqual({
      ok: false,
      error: "Could not create this entry.",
    });

    const row = await prisma.entry.findUniqueOrThrow({
      where: { id: otherUserInput.entryId },
    });
    expect(row.userId).toBe(userBId);
    expect(row.name).toBe("Untitled");
    expect(row.parentId).toBeNull();
  });

  it("rechaza un UUID existente borrado lógicamente sin restaurarlo", async () => {
    const input = makeInput();
    await createDraftEntry(input);
    const deletedAt = new Date();
    await prisma.entry.update({
      where: { id: input.entryId },
      data: { deletedAt, deletedBatchId: input.entryId },
    });

    await expect(createDraftEntry(input)).resolves.toEqual({
      ok: false,
      error: "Could not create this entry.",
    });

    const row = await prisma.entry.findUniqueOrThrow({
      where: { id: input.entryId },
    });
    expect(row.deletedAt).toEqual(deletedAt);
    expect(row.deletedBatchId).toBe(input.entryId);
  });

  it("rechaza padres inexistentes, ajenos o borrados sin crear la entry", async () => {
    const missingParentInput = makeInput({ parentId: randomUUID() });
    await expect(createDraftEntry(missingParentInput)).resolves.toEqual({
      ok: false,
      error: "Parent entry not found.",
      rowAbsent: true,
    });
    await expect(
      prisma.entry.findUnique({ where: { id: missingParentInput.entryId } }),
    ).resolves.toBeNull();

    asUser(userBId);
    const foreignParentId = await createEntry("Foreign parent", []);
    asUser(userAId);
    const foreignParentInput = makeInput({ parentId: foreignParentId });
    await expect(createDraftEntry(foreignParentInput)).resolves.toEqual({
      ok: false,
      error: "Parent entry not found.",
      rowAbsent: true,
    });
    await expect(
      prisma.entry.findUnique({ where: { id: foreignParentInput.entryId } }),
    ).resolves.toBeNull();

    const deletedParentId = await createEntry("Deleted parent", []);
    await prisma.entry.update({
      where: { id: deletedParentId },
      data: { deletedAt: new Date(), deletedBatchId: deletedParentId },
    });
    const deletedParentInput = makeInput({ parentId: deletedParentId });
    await expect(createDraftEntry(deletedParentInput)).resolves.toEqual({
      ok: false,
      error: "Parent entry not found.",
      rowAbsent: true,
    });
    await expect(
      prisma.entry.findUnique({ where: { id: deletedParentInput.entryId } }),
    ).resolves.toBeNull();
  });

  it("rechaza UUID, base64 y estados Yjs inválidos sin escribir", async () => {
    const countBefore = await prisma.entry.count({
      where: { userId: { in: [userAId, userBId] } },
    });
    const ids: string[] = [];
    // Todos se rechazan antes de escribir, así que confirman que no hay fila.
    const cases: Array<CreateDraftEntryInput | null> = [
      { entryId: "not-a-uuid", parentId: null, seedYdoc: emptySeed },
      makeInput({ parentId: "" }),
      makeInput({ seedYdoc: "not base64!" }),
      makeInput({ seedYdoc: encodeBase64(new Uint8Array([1, 2, 3])) }),
      { entryId: randomUUID(), parentId: null } as unknown as CreateDraftEntryInput,
      null as unknown as CreateDraftEntryInput,
    ];
    for (const input of cases) {
      if (input) ids.push(input.entryId);
      await expect(createDraftEntry(input!)).resolves.toEqual({
        ok: false,
        error: "Invalid entry draft.",
        rowAbsent: true,
      });
    }

    await expect(
      prisma.entry.count({
        where: { userId: { in: [userAId, userBId] } },
      }),
    ).resolves.toBe(countBefore);
    for (const id of ids) {
      if (!id || id === "not-a-uuid") continue;
      await expect(
        prisma.entry.findUnique({ where: { id } }),
      ).resolves.toBeNull();
    }
  });

  it("rechaza una semilla por encima del límite de tamaño", async () => {
    const oversizedSeed = encodeBase64(
      new Uint8Array(MAX_SYNC_UPDATE_BYTES + 1),
    );
    const input = makeInput({ seedYdoc: oversizedSeed });

    await expect(createDraftEntry(input)).resolves.toEqual({
      ok: false,
      error: DOCUMENT_TOO_LARGE_MESSAGE,
      rowAbsent: true,
    });
    await expect(
      prisma.entry.findUnique({ where: { id: input.entryId } }),
    ).resolves.toBeNull();
  });
});
