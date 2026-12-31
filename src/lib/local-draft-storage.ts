// Apertura y errores de la base IndexedDB de borradores locales por usuario.
const DATABASE_PREFIX = "lorebook-local-drafts:";
export const LOCAL_DRAFTS_STORE = "drafts";
const INDEXEDDB_UNAVAILABLE = "IndexedDB is not available for local drafts";

function databaseName(userId: string): string {
  return `${DATABASE_PREFIX}${encodeURIComponent(userId)}`;
}

export function openLocalDraftDatabase(
  userId: string,
): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error(INDEXEDDB_UNAVAILABLE));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName(userId), 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(LOCAL_DRAFTS_STORE)) {
        database.createObjectStore(LOCAL_DRAFTS_STORE, { keyPath: "id" });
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

export function localDraftTransactionError(
  transaction: IDBTransaction,
): Error {
  return transaction.error ?? new Error("Local draft transaction failed");
}
