import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeIndexedDb } from "../../test-support/fakeIndexeddb";
import {
  createLocalDraft,
  deleteLocalDraft,
  getLocalDraft,
  listLocalDrafts,
  markLocalDraftCreated,
  setLocalDraftCreationState,
  updateLocalDraftTitle,
} from "./local-drafts";

const userA = "user-a";
const userB = "user-b";
const seed = new Uint8Array([1, 2, 3, 4]);

async function putStoredDraft(value: unknown): Promise<void> {
  const request = indexedDB.open(
    `lorebook-local-drafts:${encodeURIComponent(userA)}`,
  );
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("drafts", "readwrite");
      transaction.objectStore("drafts").put(value);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

beforeEach(() => {
  vi.stubGlobal("indexedDB", createFakeIndexedDb().indexedDB);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("local drafts", () => {
  it("guarda la semilla exacta y aísla los borradores entre usuarios", async () => {
    const draft = await createLocalDraft(userA, {
      parentId: "parent-1",
      title: "Idea",
      seedYdoc: seed,
    });

    expect(draft.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(draft).toMatchObject({
      userId: userA,
      parentId: "parent-1",
      title: "Idea",
      status: "local",
    });
    expect(await getLocalDraft(userA, draft.id)).toEqual(draft);
    expect(await getLocalDraft(userB, draft.id)).toBeNull();
    expect(await listLocalDrafts(userA)).toEqual([draft]);
    expect(await listLocalDrafts(userB)).toEqual([]);
    await expect(
      updateLocalDraftTitle(userB, draft.id, "Other user"),
    ).rejects.toThrow("Local draft not found");
    expect(await deleteLocalDraft(userB, draft.id)).toBeNull();
    expect(await getLocalDraft(userA, draft.id)).toEqual(draft);
  });

  it("solo permite cambiar el título mientras el borrador es local", async () => {
    const draft = await createLocalDraft(userA, {
      title: "Initial",
      seedYdoc: seed,
    });

    const updated = await updateLocalDraftTitle(
      userA,
      draft.id,
      "Updated title",
    );
    expect(updated.title).toBe("Updated title");
    expect(Array.from(updated.seedYdoc)).toEqual(Array.from(seed));

    expect(
      await markLocalDraftCreated(userA, draft.id, "Stale title"),
    ).toBeNull();
    expect((await getLocalDraft(userA, draft.id))?.status).toBe("local");

    const created = await markLocalDraftCreated(
      userA,
      draft.id,
      "Updated title",
    );
    expect(created?.status).toBe("created");
    await expect(
      updateLocalDraftTitle(userA, draft.id, "Late title"),
    ).rejects.toThrow("already created");
    expect(await deleteLocalDraft(userA, draft.id)).toBeNull();
    expect((await getLocalDraft(userA, draft.id))?.status).toBe("created");
  });

  it("protege el borrador mientras se crea y permite editar su título", async () => {
    const draft = await createLocalDraft(userA, { seedYdoc: seed });

    expect(await setLocalDraftCreationState(userB, draft.id, "creating")).toBeNull();
    await setLocalDraftCreationState(userA, draft.id, "creating");
    expect(await deleteLocalDraft(userA, draft.id)).toBeNull();
    await updateLocalDraftTitle(userA, draft.id, "Pending");
    expect(await getLocalDraft(userA, draft.id)).toMatchObject({
      title: "Pending",
      status: "creating",
    });

    await setLocalDraftCreationState(userA, draft.id, "local", 1);
    expect((await getLocalDraft(userA, draft.id))?.status).toBe("local");

    await markLocalDraftCreated(userA, draft.id, "Pending");
    expect(
      await setLocalDraftCreationState(userA, draft.id, "local", 1),
    ).toMatchObject({ status: "created" });
  });

  it("solo vuelve a local cuando no queda ningún intento abierto", async () => {
    const draft = await createLocalDraft(userA, { seedYdoc: seed });

    // Dos reclamaciones seguidas reciben números distintos y quedan abiertas.
    const first = await setLocalDraftCreationState(userA, draft.id, "creating");
    expect(first).toMatchObject({
      status: "creating",
      creationAttempt: 1,
      openAttempts: [1],
    });
    expect(
      await setLocalDraftCreationState(userA, draft.id, "creating"),
    ).toMatchObject({ creationAttempt: 2, openAttempts: [1, 2] });

    // El intento 2 confirma que no hay fila, pero el 1 sigue abierto.
    expect(
      await setLocalDraftCreationState(userA, draft.id, "local", 2),
    ).toMatchObject({ status: "creating", openAttempts: [1] });
    expect(await deleteLocalDraft(userA, draft.id)).toBeNull();
    expect(
      await setLocalDraftCreationState(userA, draft.id, "local", undefined),
    ).toMatchObject({ status: "creating", openAttempts: [1] });

    // Cuando el último intento también se libera, el descarte es seguro.
    expect(
      await setLocalDraftCreationState(userA, draft.id, "local", 1),
    ).toMatchObject({ status: "local", openAttempts: [] });
  });

  it("mantiene la protección aunque otro intento se libere", async () => {
    const draft = await createLocalDraft(userA, { seedYdoc: seed });

    await setLocalDraftCreationState(userA, draft.id, "creating");
    await setLocalDraftCreationState(userA, draft.id, "creating");
    await setLocalDraftCreationState(userA, draft.id, "local", 2);

    expect((await getLocalDraft(userA, draft.id))?.status).toBe("creating");
    expect(await deleteLocalDraft(userA, draft.id)).toBeNull();
  });

  it("trata un borrador antiguo en creating sin lista como intento abierto", async () => {
    const draft = await createLocalDraft(userA, { seedYdoc: seed });
    await putStoredDraft({ ...draft, status: "creating", creationAttempt: 1 });

    expect(
      await setLocalDraftCreationState(userA, draft.id, "local", 1),
    ).toMatchObject({ status: "creating" });
    expect(await deleteLocalDraft(userA, draft.id)).toBeNull();
    expect(
      await setLocalDraftCreationState(userA, draft.id, "creating"),
    ).toMatchObject({ creationAttempt: 2, openAttempts: [0, 2] });
    expect(
      await setLocalDraftCreationState(userA, draft.id, "local", 2),
    ).toMatchObject({ status: "creating", openAttempts: [0] });
  });

  it("elimina el borrador solo del usuario que lo posee", async () => {
    const draft = await createLocalDraft(userA, {
      title: "Delete me",
      seedYdoc: seed,
    });

    expect(await deleteLocalDraft(userA, draft.id)).toEqual(draft);
    expect(await getLocalDraft(userA, draft.id)).toBeNull();
    expect(await listLocalDrafts(userA)).toEqual([]);
  });

  it("falla explícitamente cuando IndexedDB no está disponible", async () => {
    vi.stubGlobal("indexedDB", undefined);

    await expect(
      createLocalDraft(userA, { title: "Offline", seedYdoc: seed }),
    ).rejects.toThrow("IndexedDB is not available");
    await expect(listLocalDrafts(userA)).rejects.toThrow(
      "IndexedDB is not available",
    );
  });
});
