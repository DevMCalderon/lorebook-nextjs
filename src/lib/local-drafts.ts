// Borradores locales por usuario: metadatos durables en IndexedDB con una
// semilla Yjs inmutable. El documento editable vive en la persistencia normal.
import { z } from "zod";
import { MAX_SYNC_UPDATE_BYTES } from "./collaboration/protocol";
import {
  ENTRY_TITLE_TOO_LONG_MESSAGE,
  isEntryTitleWithinLimit,
} from "./entry-title";
import {
  LOCAL_DRAFTS_STORE,
  localDraftTransactionError,
  openLocalDraftDatabase,
} from "./local-draft-storage";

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
  const database = await openLocalDraftDatabase(parsedUserId);

  try {
    return await new Promise<LocalDraft>((resolve, reject) => {
      const transaction = database.transaction(LOCAL_DRAFTS_STORE, "readwrite");
      transaction.objectStore(LOCAL_DRAFTS_STORE).add(draft);
      transaction.oncomplete = () => resolve(draft);
      transaction.onerror = () => reject(localDraftTransactionError(transaction));
      transaction.onabort = () => reject(localDraftTransactionError(transaction));
    });
  } finally {
    database.close();
  }
}

export async function getLocalDraft(
  userId: string,
  draftId: string,
): Promise<LocalDraft | null> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedDraftId = draftIdSchema.safeParse(draftId);
  if (!parsedDraftId.success) return null;
  const database = await openLocalDraftDatabase(parsedUserId);

  try {
    return await new Promise<LocalDraft | null>((resolve, reject) => {
      const transaction = database.transaction(LOCAL_DRAFTS_STORE, "readonly");
      const request = transaction
        .objectStore(LOCAL_DRAFTS_STORE)
        .get(parsedDraftId.data);
      let draft: LocalDraft | null = null;
      request.onsuccess = () => {
        try {
          draft = parseStoredDraft(request.result);
        } catch (error) {
          reject(error);
        }
      };
      transaction.oncomplete = () => resolve(draft);
      transaction.onerror = () => reject(localDraftTransactionError(transaction));
      transaction.onabort = () => reject(localDraftTransactionError(transaction));
    });
  } finally {
    database.close();
  }
}

export async function listLocalDrafts(
  userId: string,
): Promise<LocalDraft[]> {
  const parsedUserId = userIdSchema.parse(userId);
  const database = await openLocalDraftDatabase(parsedUserId);

  try {
    return await new Promise<LocalDraft[]>((resolve, reject) => {
      const transaction = database.transaction(LOCAL_DRAFTS_STORE, "readonly");
      const request = transaction.objectStore(LOCAL_DRAFTS_STORE).getAll();
      let drafts: LocalDraft[] = [];
      request.onsuccess = () => {
        try {
          drafts = (request.result as unknown[])
            .map(parseStoredDraft)
            .filter((draft): draft is LocalDraft => draft !== null)
            .sort((left, right) => left.id.localeCompare(right.id));
        } catch (error) {
          reject(error);
        }
      };
      transaction.oncomplete = () => resolve(drafts);
      transaction.onerror = () => reject(localDraftTransactionError(transaction));
      transaction.onabort = () => reject(localDraftTransactionError(transaction));
    });
  } finally {
    database.close();
  }
}

export async function updateLocalDraftTitle(
  userId: string,
  draftId: string,
  title: string,
): Promise<LocalDraft> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedDraftId = draftIdSchema.parse(draftId);
  const parsedTitle = titleSchema.parse(title);
  const database = await openLocalDraftDatabase(parsedUserId);

  try {
    return await new Promise<LocalDraft>((resolve, reject) => {
      const transaction = database.transaction(LOCAL_DRAFTS_STORE, "readwrite");
      const store = transaction.objectStore(LOCAL_DRAFTS_STORE);
      const request = store.get(parsedDraftId);
      let updated: LocalDraft | null = null;
      request.onsuccess = () => {
        try {
          const draft = parseStoredDraft(request.result);
          if (!draft) throw new Error("Local draft not found");
          if (draft.status === "created") {
            throw new Error("Local draft is already created");
          }
          updated = { ...draft, title: parsedTitle };
          store.put(updated);
        } catch (error) {
          reject(error);
        }
      };
      transaction.oncomplete = () => {
        if (updated) resolve(updated);
      };
      transaction.onerror = () => reject(localDraftTransactionError(transaction));
      transaction.onabort = () => reject(localDraftTransactionError(transaction));
    });
  } finally {
    database.close();
  }
}

function openCreationAttempts(draft: LocalDraft): number[] {
  if (draft.openAttempts) return draft.openAttempts;
  return draft.status === "creating" ? [0] : [];
}

// Un borrador `created` se devuelve sin cambios: ese estado es definitivo.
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
  const database = await openLocalDraftDatabase(parsedUserId);

  try {
    return await new Promise<LocalDraft | null>((resolve, reject) => {
      const transaction = database.transaction(LOCAL_DRAFTS_STORE, "readwrite");
      const store = transaction.objectStore(LOCAL_DRAFTS_STORE);
      const request = store.get(parsedDraftId);
      let result: LocalDraft | null = null;
      request.onsuccess = () => {
        try {
          const draft = parseStoredDraft(request.result);
          if (!draft) return;
          if (draft.status === "created") {
            result = draft;
            return;
          }
          const open = openCreationAttempts(draft);
          if (status === "local") {
            if (attempt === undefined || !open.includes(attempt)) {
              result = draft;
              return;
            }
            const remaining = open.filter((value) => value !== attempt);
            result = {
              ...draft,
              status: remaining.length === 0 ? "local" : "creating",
              openAttempts: remaining,
            };
          } else {
            const next = (draft.creationAttempt ?? 0) + 1;
            result = {
              ...draft,
              status,
              creationAttempt: next,
              openAttempts: [...open, next],
            };
          }
          store.put(result);
        } catch (error) {
          reject(error);
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(localDraftTransactionError(transaction));
      transaction.onabort = () => reject(localDraftTransactionError(transaction));
    });
  } finally {
    database.close();
  }
}

export async function markLocalDraftCreated(
  userId: string,
  draftId: string,
  expectedTitle: string,
): Promise<LocalDraft | null> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedDraftId = draftIdSchema.parse(draftId);
  const parsedTitle = titleSchema.parse(expectedTitle);
  const database = await openLocalDraftDatabase(parsedUserId);

  try {
    return await new Promise<LocalDraft | null>((resolve, reject) => {
      const transaction = database.transaction(LOCAL_DRAFTS_STORE, "readwrite");
      const store = transaction.objectStore(LOCAL_DRAFTS_STORE);
      const request = store.get(parsedDraftId);
      let result: LocalDraft | null = null;
      request.onsuccess = () => {
        try {
          const draft = parseStoredDraft(request.result);
          if (!draft) return;
          if (draft.status === "created") {
            result = draft;
            return;
          }
          if (draft.title !== parsedTitle) return;
          result = { ...draft, status: "created" };
          store.put(result);
        } catch (error) {
          reject(error);
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(localDraftTransactionError(transaction));
      transaction.onabort = () => reject(localDraftTransactionError(transaction));
    });
  } finally {
    database.close();
  }
}

export async function deleteLocalDraft(
  userId: string,
  draftId: string,
): Promise<LocalDraft | null> {
  const parsedUserId = userIdSchema.parse(userId);
  const parsedDraftId = draftIdSchema.parse(draftId);
  const database = await openLocalDraftDatabase(parsedUserId);

  try {
    return await new Promise<LocalDraft | null>((resolve, reject) => {
      const transaction = database.transaction(LOCAL_DRAFTS_STORE, "readwrite");
      const store = transaction.objectStore(LOCAL_DRAFTS_STORE);
      const request = store.get(parsedDraftId);
      let deleted: LocalDraft | null = null;
      request.onsuccess = () => {
        try {
          const draft = parseStoredDraft(request.result);
          if (!draft || draft.status !== "local") return;
          deleted = draft;
          store.delete(parsedDraftId);
        } catch (error) {
          reject(error);
        }
      };
      transaction.oncomplete = () => resolve(deleted);
      transaction.onerror = () => reject(localDraftTransactionError(transaction));
      transaction.onabort = () => reject(localDraftTransactionError(transaction));
    });
  } finally {
    database.close();
  }
}
