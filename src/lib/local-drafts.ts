// Borradores locales por usuario: metadatos durables en IndexedDB con una
// semilla Yjs inmutable. El documento editable vive en la persistencia normal.
import { z } from "zod";
import { MAX_SYNC_UPDATE_BYTES } from "./collaboration/protocol";
import {
  ENTRY_TITLE_TOO_LONG_MESSAGE,
  isEntryTitleWithinLimit,
} from "./entry-title";

const DATABASE_PREFIX = "lorebook-local-drafts:";
const STORE_NAME = "drafts";

// `creating`: la creación se intentó y la fila puede existir en el servidor.
export type LocalDraftStatus = "local" | "creating" | "created";

export type LocalDraft = {
  userId: string;
  id: string;
  parentId: string | null;
  title: string;
  seedYdoc: Uint8Array;
  status: LocalDraftStatus;
  // Último intento que pasó el borrador a `creating` y lista de intentos aún
  // sin resolver. Solo se vuelve a `local` cuando no queda ninguno abierto.
  creationAttempt?: number;
  openAttempts?: number[];
};

type CreateLocalDraftInput = {
  parentId?: string | null;
  title?: string;
  seedYdoc: Uint8Array;
};

const MAX_SEED_BYTES = MAX_SYNC_UPDATE_BYTES;

const userIdSchema = z.string().min(1).max(200);
const draftIdSchema = z.uuid();
const parentIdSchema = z.string().min(1).max(64).nullable();
const titleSchema = z.string().refine(isEntryTitleWithinLimit, {
  message: ENTRY_TITLE_TOO_LONG_MESSAGE,
});
const seedSchema = z
  .instanceof(Uint8Array)
  .refine(
    (seed) => seed.byteLength > 0 && seed.byteLength <= MAX_SEED_BYTES,
    "Invalid local draft seed",
  );

const createInputSchema = z.object({
  parentId: parentIdSchema.default(null),
  title: titleSchema.default("Untitled"),
  seedYdoc: seedSchema,
});

const storedDraftSchema = z
  .object({
    userId: userIdSchema,
    id: draftIdSchema,
    parentId: parentIdSchema,
    title: titleSchema,
    seedYdoc: seedSchema,
    status: z.enum(["local", "creating", "created"]),
    creationAttempt: z.number().int().min(1).optional(),
    // El 0 representa un intento antiguo en `creating` sin lista guardada.
    openAttempts: z.array(z.number().int().min(0)).optional(),
  })
  .strict();

function parseStoredDraft(value: unknown): LocalDraft | null {
  if (value === undefined) return null;
  const parsed = storedDraftSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error("Stored local draft is invalid");
  }
  return parsed.data;
}

function openLocalDraftDatabase(userId: string): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(
      new Error("IndexedDB is not available for local drafts"),
    );
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(
      `${DATABASE_PREFIX}${encodeURIComponent(userId)}`,
      1,
    );
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => {
      reject(request.error ?? new Error("Could not open local drafts"));
    };
  });
}

function transactionError(transaction: IDBTransaction): Error {
  return transaction.error ?? new Error("Local draft transaction failed");
}

function onRequestSuccess<T>(
  request: IDBRequest<T>,
  handle: (value: T) => void,
  fail: (error: unknown) => void,
): void {
  request.onsuccess = () => {
    try {
      handle(request.result);
    } catch (error) {
      fail(error);
    }
  };
}

async function withDraftTransaction<T>(
  userId: string,
  mode: IDBTransactionMode,
  action: (
    store: IDBObjectStore,
    complete: (value: T) => void,
    fail: (error: unknown) => void,
  ) => void,
): Promise<T> {
  const database = await openLocalDraftDatabase(userId);
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      let result!: T;
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transactionError(transaction));
      transaction.onabort = () => reject(transactionError(transaction));
      action(
        transaction.objectStore(STORE_NAME),
        (value) => {
          result = value;
        },
        reject,
      );
    });
  } finally {
    database.close();
  }
}

export async function createLocalDraft(
  userId: string,
  input: CreateLocalDraftInput,
): Promise<LocalDraft> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedInput = createInputSchema.parse(input);
  const draft: LocalDraft = {
    userId: parsedUserId,
    id: crypto.randomUUID(),
    parentId: parsedInput.parentId,
    title: parsedInput.title,
    seedYdoc: new Uint8Array(parsedInput.seedYdoc),
    status: "local",
  };
  return withDraftTransaction<LocalDraft>(
    parsedUserId,
    "readwrite",
    (store, complete) => {
      store.add(draft);
      complete(draft);
    },
  );
}

export async function getLocalDraft(
  userId: string,
  draftId: string,
): Promise<LocalDraft | null> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedDraftId = draftIdSchema.safeParse(draftId);
  if (!parsedDraftId.success) return null;

  return withDraftTransaction<LocalDraft | null>(
    parsedUserId,
    "readonly",
    (store, complete, fail) => {
      onRequestSuccess(
        store.get(parsedDraftId.data),
        (value) => complete(parseStoredDraft(value)),
        fail,
      );
    },
  );
}

export async function listLocalDrafts(
  userId: string,
): Promise<LocalDraft[]> {
  const parsedUserId = userIdSchema.parse(userId);

  return withDraftTransaction<LocalDraft[]>(
    parsedUserId,
    "readonly",
    (store, complete, fail) => {
      onRequestSuccess(
        store.getAll(),
        (value) =>
          complete(
            (value as unknown[])
              .map(parseStoredDraft)
              .filter((draft): draft is LocalDraft => draft !== null)
              .sort((left, right) => left.id.localeCompare(right.id)),
          ),
        fail,
      );
    },
  );
}

function updateStoredDraft(
  userId: string,
  draftId: string,
  change: (draft: LocalDraft | null) => LocalDraft | null,
): Promise<LocalDraft | null> {
  return withDraftTransaction<LocalDraft | null>(
    userId,
    "readwrite",
    (store, complete, fail) => {
      onRequestSuccess(
        store.get(draftId),
        (value) => {
          const updated = change(parseStoredDraft(value));
          if (updated) store.put(updated);
          complete(updated);
        },
        fail,
      );
    },
  );
}

export async function updateLocalDraftTitle(
  userId: string,
  draftId: string,
  title: string,
): Promise<LocalDraft> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedDraftId = draftIdSchema.parse(draftId);
  const parsedTitle = titleSchema.parse(title);
  const updated = await updateStoredDraft(
    parsedUserId,
    parsedDraftId,
    (draft) => {
      if (!draft) return null;
      if (draft.status === "created") {
        throw new Error("Local draft is already created");
      }
      return { ...draft, title: parsedTitle };
    },
  );
  if (!updated) throw new Error("Local draft not found");
  return updated;
}

function openCreationAttempts(draft: LocalDraft): number[] {
  if (draft.openAttempts) return draft.openAttempts;
  return draft.status === "creating" ? [0] : [];
}

// Reclamar (`creating`) incrementa el contador y añade el intento a la lista de
// abiertos dentro de la transacción. Liberar (`local`) quita solo ese intento y
// vuelve a `local` únicamente si no queda ninguno abierto.
export async function setLocalDraftCreationState(
  userId: string,
  draftId: string,
  status: "local" | "creating",
  attempt?: number,
): Promise<LocalDraft | null> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedDraftId = draftIdSchema.parse(draftId);

  return updateStoredDraft(parsedUserId, parsedDraftId, (draft) => {
    if (!draft || draft.status === "created") return draft;
    const open = openCreationAttempts(draft);
    if (status === "local") {
      if (attempt === undefined || !open.includes(attempt)) return draft;
      const remaining = open.filter((value) => value !== attempt);
      return {
        ...draft,
        status: remaining.length === 0 ? "local" : "creating",
        openAttempts: remaining,
      };
    }
    const next = (draft.creationAttempt ?? 0) + 1;
    return {
      ...draft,
      status,
      creationAttempt: next,
      openAttempts: [...open, next],
    };
  });
}

export async function markLocalDraftCreated(
  userId: string,
  draftId: string,
  expectedTitle: string,
): Promise<LocalDraft | null> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedDraftId = draftIdSchema.parse(draftId);
  const parsedTitle = titleSchema.parse(expectedTitle);

  return updateStoredDraft(parsedUserId, parsedDraftId, (draft) => {
    if (!draft || draft.status === "created") return draft;
    if (draft.title !== parsedTitle) return null;
    return { ...draft, status: "created" };
  });
}

export async function deleteLocalDraft(
  userId: string,
  draftId: string,
): Promise<LocalDraft | null> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedDraftId = draftIdSchema.parse(draftId);

  return withDraftTransaction<LocalDraft | null>(
    parsedUserId,
    "readwrite",
    (store, complete, fail) => {
      onRequestSuccess(
        store.get(parsedDraftId),
        (value) => {
          const draft = parseStoredDraft(value);
          if (!draft || draft.status !== "local") {
            complete(null);
            return;
          }
          store.delete(parsedDraftId);
          complete(draft);
        },
        fail,
      );
    },
  );
}
