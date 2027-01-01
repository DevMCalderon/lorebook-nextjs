// Sesión cliente de edición colaborativa de una entry: mantiene el Y.Doc,
// IndexedDB, awareness y el bucle de polling con reintentos y resets.
import type { Block } from "@blocknote/core";
import { IndexeddbPersistence } from "y-indexeddb";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import * as Y from "yjs";
import {
  isRetryableSaveError,
  NonRetryableSaveError,
} from "../save-errors";
import {
  createEntryYDocFromState,
  createEmptyStateVector,
  seedEntryDocument,
} from "./entry-document";
import { getPresenceColor, type PresenceIdentity } from "./presence";
import {
  decodeBase64,
  decodeUpdatePayload,
  encodeBase64,
  encodeUpdatePayload,
  MAX_SYNC_UPDATE_BYTES,
  syncResponseSchema,
  type PresencePeer,
  type SyncRequest,
  type SyncResponse,
} from "./protocol";
import {
  DEFAULT_DOCUMENT_FRAGMENT,
  encodeYjsDiff,
  encodeYjsStateVector,
} from "./yjs-document";

const AUTOSAVE_DEBOUNCE_MS = 1500;
const PERSISTENCE_SYNC_TIMEOUT_MS = 3000;
const PERSISTENCE_POINTER_TIMEOUT_MS = 3000;
const SYNC_REQUEST_TIMEOUT_MS = 15000;
const REMOTE_ORIGIN = Symbol("remote-sync");
const ACK_STORAGE_PREFIX = "lorebook-collab-ack";
const PERSISTENCE_CACHE_STORAGE_PREFIX = "lorebook-collab-persistence";
const PERSISTENCE_CACHE_DB_NAME = "lorebook-collab-persistence-meta";
const PERSISTENCE_CACHE_STORE_NAME = "entries";

export type CollaborationStatus =
  | "connecting"
  | "pending"
  | "saving"
  | "synced"
  | "offline"
  | "error";

export type CollaborationSnapshot = {
  status: CollaborationStatus;
  error: string | null;
  version: number;
  generation: number;
  serverEntryName: string;
  serverEntryNameRevision: number;
  peers: PresencePeer[];
  hasPendingChanges: boolean;
  initialSyncComplete: boolean;
};

export type DocumentBundle = {
  doc: Y.Doc;
  awareness: Awareness;
  generation: number;
  version: number;
  instanceId: number;
};

type ClientOptions = {
  entryId: string;
  initialYdoc: Uint8Array | null;
  initialContent: Block[];
  initialVersion: number;
  initialGeneration: number;
  initialName: string;
  identity: PresenceIdentity;
  pollIntervalMs: number;
  onDocumentReplaced?: (bundle: DocumentBundle) => void;
};

type DocumentResponse = SyncResponse["documents"][number];

type PersistenceCacheRecord = {
  generation: number;
  version: number;
};

type PendingRecoverySnapshot = {
  databaseName: string;
  snapshot: Uint8Array;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function getPersistenceName(entryId: string, generation: number): string {
  return `lorebook-entry:${entryId}:g${generation}`;
}

function getResetPersistenceName(
  entryId: string,
  generation: number,
  resetVersion: number,
): string {
  return `${getPersistenceName(entryId, generation)}:c${resetVersion}`;
}

// Nombre aparte de la caché activa para no mezclar ediciones tardías del
// documento anterior con el documento canónico del reset.
function getRecoveryPersistenceName(
  entryId: string,
  generation: number,
): string {
  return `${getPersistenceName(entryId, generation)}:recovery`;
}

function getPersistenceCacheStorageKey(entryId: string): string {
  return `${PERSISTENCE_CACHE_STORAGE_PREFIX}:${entryId}`;
}

function getResetPersistenceNameForRecord(
  entryId: string,
  generation: number,
  version: number,
  record: PersistenceCacheRecord,
): string {
  return getResetPersistenceName(
    entryId,
    generation,
    record.generation === generation ? record.version : version,
  );
}

function parsePersistenceCacheRecord(
  value: unknown,
): PersistenceCacheRecord | null {
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.generation) ||
    !isNonNegativeInteger(value.version)
  ) {
    return null;
  }
  return { generation: value.generation, version: value.version };
}

function isNewerPersistenceRecord(
  candidate: PersistenceCacheRecord,
  current: PersistenceCacheRecord | null,
): boolean {
  if (!current) return true;
  if (candidate.generation !== current.generation) {
    return candidate.generation > current.generation;
  }
  return candidate.version > current.version;
}

function pickNewerPersistenceRecord(
  candidate: PersistenceCacheRecord,
  current: PersistenceCacheRecord | null,
): PersistenceCacheRecord {
  if (current && isNewerPersistenceRecord(current, candidate)) {
    return current;
  }
  return candidate;
}

function readLocalPersistenceCacheRecord(
  entryId: string,
): PersistenceCacheRecord | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const stored = localStorage.getItem(getPersistenceCacheStorageKey(entryId));
    if (!stored) return null;
    return parsePersistenceCacheRecord(JSON.parse(stored));
  } catch {
    return null;
  }
}

function writeLocalPersistenceCacheRecord(
  entryId: string,
  record: PersistenceCacheRecord,
): PersistenceCacheRecord {
  try {
    if (typeof localStorage === "undefined") return record;
    const current = readLocalPersistenceCacheRecord(entryId);
    const effective = pickNewerPersistenceRecord(record, current);
    if (isNewerPersistenceRecord(effective, current)) {
      localStorage.setItem(
        getPersistenceCacheStorageKey(entryId),
        JSON.stringify(effective),
      );
    }
    return effective;
  } catch {
    // Sin localStorage queda el registro durable de IndexedDB.
    return record;
  }
}

function openPersistenceCacheDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PERSISTENCE_CACHE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PERSISTENCE_CACHE_STORE_NAME)) {
        database.createObjectStore(PERSISTENCE_CACHE_STORE_NAME);
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => {
      reject(request.error ?? new Error("Could not open persistence metadata"));
    };
  });
}

async function readDurablePersistenceCacheRecord(
  entryId: string,
): Promise<PersistenceCacheRecord | null> {
  if (typeof indexedDB === "undefined") return null;
  let database: IDBDatabase | null = null;
  try {
    database = await openPersistenceCacheDatabase();
    const openDatabase = database;
    return await new Promise<PersistenceCacheRecord | null>((resolve) => {
      const transaction = openDatabase.transaction(
        PERSISTENCE_CACHE_STORE_NAME,
        "readonly",
      );
      const request = transaction
        .objectStore(PERSISTENCE_CACHE_STORE_NAME)
        .get(entryId);
      let record: PersistenceCacheRecord | null = null;
      request.onsuccess = () => {
        record = parsePersistenceCacheRecord(request.result);
      };
      transaction.oncomplete = () => resolve(record);
      transaction.onerror = () => resolve(null);
      transaction.onabort = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    database?.close();
  }
}

async function writePersistenceDocumentSnapshot(
  databaseName: string,
  snapshot: Uint8Array,
): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  let database: IDBDatabase | null = null;
  try {
    database = await new Promise<IDBDatabase | null>((resolve) => {
      const request = indexedDB.open(databaseName);
      request.onupgradeneeded = () => {
        const opened = request.result;
        if (!opened.objectStoreNames.contains("updates")) {
          opened.createObjectStore("updates", { autoIncrement: true });
        }
        if (!opened.objectStoreNames.contains("custom")) {
          opened.createObjectStore("custom");
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
    if (!database) return false;
    const openDatabase = database;
    return await new Promise<boolean>((resolve) => {
      const transaction = openDatabase.transaction("updates", "readwrite");
      transaction.objectStore("updates").put(snapshot);
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => resolve(false);
      transaction.onabort = () => resolve(false);
    });
  } catch {
    // Si IndexedDB no está disponible, la copia no quedó confirmada.
    return false;
  } finally {
    database?.close();
  }
}

async function writeDurablePersistenceCacheRecord(
  entryId: string,
  record: PersistenceCacheRecord,
): Promise<PersistenceCacheRecord> {
  if (typeof indexedDB === "undefined") return record;
  let database: IDBDatabase | null = null;
  try {
    database = await openPersistenceCacheDatabase();
    const openDatabase = database;
    return await new Promise<PersistenceCacheRecord>((resolve) => {
      let effective = record;
      let current: PersistenceCacheRecord | null = null;
      const transaction = openDatabase.transaction(
        PERSISTENCE_CACHE_STORE_NAME,
        "readwrite",
      );
      const store = transaction.objectStore(PERSISTENCE_CACHE_STORE_NAME);
      const readRequest = store.get(entryId);
      readRequest.onsuccess = () => {
        current = parsePersistenceCacheRecord(readRequest.result);
        effective = pickNewerPersistenceRecord(record, current);
        if (isNewerPersistenceRecord(effective, current)) {
          store.put(effective, entryId);
        }
      };
      transaction.oncomplete = () => resolve(effective);
      // Si la escritura aborta, el registro nuevo no quedó guardado: devolver
      // el puntero durable anterior evita abrir una caché que la recarga no verá.
      transaction.onerror = () => resolve(current ?? effective);
      transaction.onabort = () => resolve(current ?? effective);
    });
  } catch {
    // IndexedDB puede estar bloqueada; el puntero de localStorage sigue disponible.
    return record;
  } finally {
    database?.close();
  }
}

async function readPersistenceDoc(
  databaseName: string,
): Promise<Y.Doc | null> {
  if (typeof indexedDB === "undefined") return null;
  let database: IDBDatabase | null = null;
  try {
    database = await new Promise<IDBDatabase | null>((resolve) => {
      const request = indexedDB.open(databaseName);
      request.onsuccess = () => {
        const opened = request.result;
        opened.onversionchange = () => opened.close();
        resolve(opened);
      };
      request.onerror = () => resolve(null);
    });
    if (!database) return null;
    const openDatabase = database;
    const updates = await new Promise<Uint8Array[] | null>((resolve) => {
      if (!openDatabase.objectStoreNames.contains("updates")) {
        resolve(null);
        return;
      }
      const transaction = openDatabase.transaction("updates", "readonly");
      const request = transaction.objectStore("updates").getAll();
      let values: Uint8Array[] = [];
      request.onsuccess = () => {
        if (Array.isArray(request.result)) {
          values = request.result.filter(
            (value): value is Uint8Array => value instanceof Uint8Array,
          );
        }
      };
      transaction.oncomplete = () => resolve(values);
      transaction.onerror = () => resolve(null);
      transaction.onabort = () => resolve(null);
    });
    if (!updates || updates.length === 0) return null;
    const legacyDoc = new Y.Doc();
    try {
      for (const update of updates) {
        Y.applyUpdate(legacyDoc, update, "legacy-persistence");
      }
    } catch {
      legacyDoc.destroy();
      return null;
    }
    return legacyDoc;
  } catch {
    return null;
  } finally {
    database?.close();
  }
}

function parseResetPersistenceVersion(
  databaseName: string,
  resetPrefix: string,
): number | null {
  if (!databaseName.startsWith(resetPrefix)) return null;
  const rawVersion = databaseName.slice(resetPrefix.length);
  if (!/^\d+$/.test(rawVersion)) return null;
  const version = Number(rawVersion);
  return Number.isSafeInteger(version) ? version : null;
}

async function listPersistenceDatabaseNames(): Promise<string[]> {
  if (typeof indexedDB === "undefined") return [];
  if (typeof indexedDB.databases !== "function") return [];
  try {
    const databases = await indexedDB.databases();
    return databases
      .map((database) => database.name)
      .filter((name): name is string => typeof name === "string");
  } catch {
    return [];
  }
}

async function findLatestResetPersistenceVersion(
  entryId: string,
  generation: number,
): Promise<number | null> {
  const legacyName = getPersistenceName(entryId, generation);
  const resetPrefix = `${legacyName}:c`;
  const databaseNames = await listPersistenceDatabaseNames();
  let latestVersion: number | null = null;
  for (const databaseName of databaseNames) {
    const resetVersion = parseResetPersistenceVersion(
      databaseName,
      resetPrefix,
    );
    if (
      resetVersion !== null &&
      (latestVersion === null || resetVersion > latestVersion)
    ) {
      latestVersion = resetVersion;
    }
  }
  return latestVersion;
}

async function readRecoverablePersistenceDocs(
  entryId: string,
  generation: number,
  activeResetVersion: number | null,
): Promise<Y.Doc[]> {
  const legacyName = getPersistenceName(entryId, generation);
  const resetPrefix = `${legacyName}:c`;
  const recoveryName = getRecoveryPersistenceName(entryId, generation);
  const databaseNames = await listPersistenceDatabaseNames();
  const candidates: Array<{ name: string; order: number }> = [];
  for (const databaseName of databaseNames) {
    if (databaseName === recoveryName) {
      candidates.push({ name: databaseName, order: Number.MAX_SAFE_INTEGER });
      continue;
    }
    if (activeResetVersion === null) continue;
    if (databaseName === legacyName) {
      candidates.push({ name: databaseName, order: -1 });
      continue;
    }
    const resetVersion = parseResetPersistenceVersion(
      databaseName,
      resetPrefix,
    );
    // Incluye también cachés posteriores al puntero: si falló su publicación,
    // son huérfanas y pueden contener ediciones locales aún sin sincronizar.
    if (resetVersion !== null && resetVersion !== activeResetVersion) {
      candidates.push({ name: databaseName, order: resetVersion });
    }
  }
  candidates.sort((first, second) => first.order - second.order);

  const docs: Y.Doc[] = [];
  for (const candidate of candidates) {
    const doc = await readPersistenceDoc(candidate.name);
    if (doc) docs.push(doc);
  }
  return docs;
}

type LegacyPersistenceReference = {
  targetSatisfied: boolean;
  referencedKey: string | null;
};

type LegacyPersistenceStruct = {
  key: string;
  struct: Y.Item | Y.GC | Y.Skip;
  references: LegacyPersistenceReference[];
  hasDocumentRoot: boolean;
  hasItem: boolean;
};

type LegacyStructInterval = {
  clock: number;
  length: number;
  key: string;
};

function getStructKey(clientId: number, clock: number): string {
  return `${clientId}:${clock}`;
}

function findStructKeyForId(
  intervalsByClient: Map<number, LegacyStructInterval[]>,
  id: Y.ID,
): string | null {
  const intervals = intervalsByClient.get(id.client);
  if (!intervals || intervals.length === 0) return null;
  let low = 0;
  let high = intervals.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const interval = intervals[middle];
    if (id.clock < interval.clock) {
      high = middle - 1;
    } else if (id.clock >= interval.clock + interval.length) {
      low = middle + 1;
    } else {
      return interval.key;
    }
  }
  return null;
}

function filterLegacyPersistenceDoc(target: Y.Doc, legacy: Y.Doc): boolean {
  const targetClients = Y.decodeStateVector(encodeYjsStateVector(target));
  const decoded = Y.decodeUpdate(Y.encodeStateAsUpdate(legacy));
  const structs = new Map<string, LegacyPersistenceStruct>();
  const intervalsByClient = new Map<number, LegacyStructInterval[]>();

  for (const struct of decoded.structs) {
    const key = getStructKey(struct.id.client, struct.id.clock);
    structs.set(key, {
      key,
      struct,
      references: [],
      hasDocumentRoot: false,
      hasItem: struct instanceof Y.Item,
    });
    const intervals = intervalsByClient.get(struct.id.client) ?? [];
    intervals.push({
      clock: struct.id.clock,
      length: struct.length,
      key,
    });
    intervalsByClient.set(struct.id.client, intervals);
  }
  for (const intervals of intervalsByClient.values()) {
    intervals.sort((first, second) => first.clock - second.clock);
  }

  for (const node of structs.values()) {
    if (!(node.struct instanceof Y.Item)) continue;
    const addReference = (value: unknown) => {
      if (!(value instanceof Y.ID)) return;
      const targetClock = targetClients.get(value.client);
      const targetSatisfied =
        targetClock !== undefined && value.clock < targetClock;
      node.references.push({
        targetSatisfied,
        referencedKey: targetSatisfied
          ? null
          : findStructKeyForId(intervalsByClient, value),
      });
    };
    addReference(node.struct.origin);
    addReference(node.struct.rightOrigin);
    addReference(node.struct.parent);
    if (
      typeof node.struct.parent === "string" &&
      node.struct.parent === DEFAULT_DOCUMENT_FRAGMENT
    ) {
      node.hasDocumentRoot = true;
    }
  }

  // Acepta structs solo si todas sus dependencias ya pertenecen al documento
  // canónico o a structs aceptados. Así una edición con referencias mutuas
  // entre clientes de la misma línea sobrevive, pero una edición que tiende un
  // puente hacia una semilla vieja no arrastra esa semilla de vuelta.
  const acceptedKeys = new Set<string>();
  const requiredGcKeys = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of structs.values()) {
      if (!node.hasItem || acceptedKeys.has(node.key)) continue;
      if (!(node.struct instanceof Y.Item)) continue;
      let unresolved = false;
      let lineageAnchor = false;
      const gcDependencies: string[] = [];
      for (const reference of node.references) {
        if (reference.targetSatisfied) {
          lineageAnchor = true;
          continue;
        }
        if (reference.referencedKey === null) {
          unresolved = true;
          break;
        }
        const referencedNode = structs.get(reference.referencedKey);
        if (!referencedNode) {
          unresolved = true;
          break;
        }
        if (referencedNode.struct instanceof Y.GC) {
          gcDependencies.push(reference.referencedKey);
          continue;
        }
        if (referencedNode.struct instanceof Y.Skip) {
          unresolved = true;
          break;
        }
        if (acceptedKeys.has(reference.referencedKey)) {
          lineageAnchor = true;
          continue;
        }
        unresolved = true;
        break;
      }
      if (unresolved) continue;
      const clientInTarget = targetClients.has(node.struct.id.client);
      const independentRootEdit =
        node.references.length === 0 && !node.hasDocumentRoot;
      if (!lineageAnchor && !clientInTarget && !independentRootEdit) continue;
      acceptedKeys.add(node.key);
      for (const key of gcDependencies) requiredGcKeys.add(key);
      changed = true;
    }
  }

  const includedKeys = new Set([...acceptedKeys, ...requiredGcKeys]);
  let hasIncludedStructs = false;
  for (const [clientId, clientStructs] of Array.from(
    legacy.store.clients.entries(),
  )) {
    let includedCount = 0;
    const filteredStructs: Array<Y.GC | Y.Item> = [];
    for (const struct of clientStructs) {
      const key = getStructKey(struct.id.client, struct.id.clock);
      if (includedKeys.has(key)) {
        includedCount += 1;
        filteredStructs.push(struct);
      } else {
        // Conserva los relojes contiguos del cliente para que sus ediciones
        // compatibles posteriores se integren sin reintroducir la semilla vieja.
        filteredStructs.push(new Y.GC(struct.id, struct.length));
      }
    }
    if (includedCount === 0) {
      legacy.store.clients.delete(clientId);
    } else {
      hasIncludedStructs = true;
      if (includedCount < clientStructs.length) {
        legacy.store.clients.set(clientId, filteredStructs);
      }
    }
  }
  if (!hasIncludedStructs) return false;
  Y.applyUpdate(target, Y.encodeStateAsUpdate(legacy));
  return true;
}

function deleteSetContains(
  container: ReturnType<typeof Y.createDeleteSetFromStructStore>,
  candidate: ReturnType<typeof Y.createDeleteSetFromStructStore>,
): boolean {
  for (const [client, items] of candidate.clients) {
    const own = container.clients.get(client);
    if (!own) return false;
    for (const item of items) {
      let cursor = item.clock;
      const end = item.clock + item.len;
      for (const range of own) {
        if (range.clock + range.len <= cursor) continue;
        if (range.clock > cursor) break;
        cursor = Math.max(cursor, range.clock + range.len);
        if (cursor >= end) break;
      }
      if (cursor < end) return false;
    }
  }
  return true;
}

function hasUnacknowledgedChanges(
  doc: Y.Doc,
  ackedStateVector: Uint8Array | null,
  ackedDeleteSet: ReturnType<typeof Y.createDeleteSetFromStructStore>,
): boolean {
  const pendingUpdate = encodeYjsDiff(
    doc,
    ackedStateVector ?? createEmptyStateVector(),
  );
  const decodedPending = Y.decodeUpdate(pendingUpdate);
  const currentDeleteSet = Y.createDeleteSetFromStructStore(doc.store);
  return (
    decodedPending.structs.length > 0 ||
    !Y.equalDeleteSets(ackedDeleteSet, currentDeleteSet)
  );
}

async function readPersistenceCacheRecord(
  entryId: string,
): Promise<PersistenceCacheRecord | null> {
  const local = readLocalPersistenceCacheRecord(entryId);
  const durable = await readDurablePersistenceCacheRecord(entryId);
  if (!local) return durable;
  if (!durable) return local;
  return pickNewerPersistenceRecord(local, durable);
}

async function writePersistenceCacheRecord(
  entryId: string,
  record: PersistenceCacheRecord,
): Promise<PersistenceCacheRecord> {
  const localEffective = writeLocalPersistenceCacheRecord(entryId, record);
  const durableEffective = await writeDurablePersistenceCacheRecord(
    entryId,
    localEffective,
  );
  // Si IndexedDB conservaba un registro posterior, se sube también a
  // localStorage para que ambos almacenes apunten a la misma caché.
  return writeLocalPersistenceCacheRecord(entryId, durableEffective);
}

function getAckStorageKey(entryId: string, generation: number): string {
  return `${ACK_STORAGE_PREFIX}:${entryId}:g${generation}`;
}

function deleteIndexedDbDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => {
      reject(request.error ?? new Error("Could not delete local entry data"));
    };
    request.onblocked = () => {
      reject(new Error("Local entry data is still open in another tab"));
    };
  });
}

// Solo se usa al descartar un borrador que nunca llegó al servidor. Borra las
// cachés Yjs y los punteros que conoce la sesión sin tocar otras entries.
export async function deleteLocalEntryPersistence(
  entryId: string,
): Promise<void> {
  const baseName = getPersistenceName(entryId, 0);
  const databaseNames = new Set<string>([baseName]);

  if (
    typeof indexedDB !== "undefined" &&
    typeof indexedDB.databases === "function"
  ) {
    try {
      const databases = await indexedDB.databases();
      for (const database of databases) {
        if (
          database.name === baseName ||
          database.name?.startsWith(`${baseName}:`)
        ) {
          databaseNames.add(database.name);
        }
      }
    } catch {
      // Sin enumeración seguimos borrando la caché base conocida.
    }
  }

  let firstError: unknown = null;
  if (typeof indexedDB !== "undefined") {
    for (const name of databaseNames) {
      try {
        await deleteIndexedDbDatabase(name);
      } catch (error) {
        firstError ??= error;
      }
    }
  }

  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(getPersistenceCacheStorageKey(entryId));
    }
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(getAckStorageKey(entryId, 0));
    }
  } catch (error) {
    firstError ??= error;
  }

  if (firstError) throw firstError;
}

// y-indexeddb 9.x no rechaza whenSynced cuando IndexedDB no abre: la apertura
// interna rechaza y la espera de sincronización queda pendiente para siempre.
// Esperamos primero a la apertura para que ese fallo llegue al catch y active
// el fallback en memoria; después, la sincronización inicial normal.
// Limitación conocida de y-indexeddb 9.0.12 (última publicada): su constructor
// encadena _db.then(...) sin catch, así que ese fallo deja además un rechazo
// no manejado en consola aunque el fallback funcione. La E2E de colaboración
// con IndexedDB bloqueado cubre el comportamiento real.
async function waitForPersistenceSync(
  persistence: IndexeddbPersistence,
): Promise<void> {
  const openPromise = (
    persistence as IndexeddbPersistence & { _db?: Promise<unknown> }
  )._db;
  if (openPromise) await openPromise;
  await persistence.whenSynced;
}

// Si IndexedDB no abre o no responde a tiempo, la sesión sigue en memoria y la
// recuperación se reconcilia cuando la lectura termina.
async function withTimeout<T>(
  promise: Promise<T>,
  fallback: T,
  timeoutMs: number,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timeout = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export class EntryCollaborationClient {
  private readonly entryId: string;
  private readonly identity: PresenceIdentity;
  private readonly pollIntervalMs: number;
  private readonly onDocumentReplaced?: (bundle: DocumentBundle) => void;
  private readonly initialHasServerDoc: boolean;

  private doc: Y.Doc;
  private awareness: Awareness;
  private persistence: IndexeddbPersistence | null = null;
  private persistenceReadyPromise: Promise<void> = Promise.resolve();
  private persistencePending = false;
  private persistenceStartupId = 0;
  private persistenceStartupDelayed = false;
  private replacementPersistenceName: string | null = null;
  private pendingRecoverySnapshot: PendingRecoverySnapshot | null = null;

  private version: number;
  private generation: number;
  private serverEntryNameRevision = 0;
  private syncRequestSerial = 0;
  private ignoredEntryNameSyncRequestSerial = -1;
  private seedBlocks: Block[] | null;
  private ackedStateVector: Uint8Array | null;
  private ackedDeleteSet: ReturnType<typeof Y.createDeleteSetFromStructStore>;
  private dirty = false;
  private localRevision = 0;
  private instanceId = 0;

  private snapshot: CollaborationSnapshot;
  private listeners = new Set<(snapshot: CollaborationSnapshot) => void>();
  private syncRequested = false;
  private activeSync: Promise<void> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private disposeTimer: ReturnType<typeof setTimeout> | null = null;

  private started = false;
  private stopped = false;
  private releasing = false;
  private disposed = false;
  private initialized = false;
  private syncActivated = false;
  private pollingAttached = false;
  private initPromise: Promise<void> | null = null;
  private releasePromise: Promise<void> | null = null;

  private readonly handleDocUpdate = (
    _update: Uint8Array,
    origin: unknown,
  ) => {
    if (
      origin === REMOTE_ORIGIN ||
      (this.persistence !== null && origin === this.persistence)
    ) {
      return;
    }
    this.markLocalChange();
  };

  private readonly handleVisibilityChange = () => {
    if (typeof document === "undefined") return;
    if (document.visibilityState === "hidden") {
      this.pausePolling();
      return;
    }
    this.resumePolling();
    this.triggerSync();
  };

  private readonly handleOnline = () => {
    this.triggerSync();
  };

  private readonly handleOffline = () => {
    this.setSnapshot({ status: "offline", error: null });
  };

  constructor(options: ClientOptions) {
    this.entryId = options.entryId;
    this.identity = options.identity;
    this.pollIntervalMs = options.pollIntervalMs;
    this.onDocumentReplaced = options.onDocumentReplaced;
    this.initialHasServerDoc = options.initialYdoc !== null;
    this.version = options.initialVersion;
    this.generation = options.initialGeneration;
    this.seedBlocks = options.initialYdoc === null ? options.initialContent : null;

    this.doc = options.initialYdoc
      ? createEntryYDocFromState(options.initialYdoc)
      : seedEntryDocument(options.initialContent).doc;
    this.awareness = this.createAwareness(this.doc);
    this.doc.on("update", this.handleDocUpdate);
    // Si el documento inicial vino del servidor, ese estado ya está confirmado:
    // mandarlo entero como update duplicaría el documento en el cuerpo. Solo
    // hay que enviar las ediciones locales que no estén en ese estado.
    this.ackedStateVector = options.initialYdoc
      ? encodeYjsStateVector(this.doc)
      : this.loadAckedStateVector();
    this.ackedDeleteSet = Y.createDeleteSetFromStructStore(this.doc.store);
    this.snapshot = {
      status: "connecting",
      error: null,
      version: this.version,
      generation: this.generation,
      serverEntryName: options.initialName,
      serverEntryNameRevision: 0,
      peers: [],
      hasPendingChanges: false,
      initialSyncComplete: false,
    };
  }

  getEntryId(): string {
    return this.entryId;
  }

  getIdentity(): PresenceIdentity {
    return this.identity;
  }

  getBundle(): DocumentBundle {
    return {
      doc: this.doc,
      awareness: this.awareness,
      generation: this.generation,
      version: this.version,
      instanceId: this.instanceId,
    };
  }

  getSnapshot(): CollaborationSnapshot {
    return this.snapshot;
  }

  // Publica un título leído directamente tras un guardado local y descarta
  // los sondeos que ya estaban en vuelo, que pudieron leer el valor anterior.
  confirmServerEntryName(entryName: string): void {
    if (this.disposed) return;
    this.ignoredEntryNameSyncRequestSerial = this.syncRequestSerial;
    this.serverEntryNameRevision += 1;
    this.setSnapshot({
      serverEntryName: entryName,
      serverEntryNameRevision: this.serverEntryNameRevision,
    });
  }

  subscribe(listener: (snapshot: CollaborationSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): Promise<void> {
    this.syncActivated = true;
    return this.beginSync(this.startLocalSession());
  }

  startLocal(): Promise<void> {
    return this.startLocalSession();
  }

  async activateSync(baseState: Uint8Array): Promise<void> {
    if (this.disposed) return;
    if (this.syncActivated) {
      throw new Error("Sync is already active");
    }
    if (this.seedBlocks !== null) {
      throw new Error(
        "Cannot activate sync from a baseline while seed blocks are pending",
      );
    }
    const localReady = this.startLocalSession();
    await localReady;
    if (this.disposed || this.stopped || this.releasing) return;
    if (this.syncActivated) {
      throw new Error("Sync is already active");
    }
    if (this.persistencePending) {
      throw new Error("Local changes are still loading. Please try again.");
    }
    this.applySyncBaseline(baseState);
    this.syncActivated = true;
    await this.beginSync(Promise.resolve());
  }

  private startLocalSession(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.disposeTimer) {
      clearTimeout(this.disposeTimer);
      this.disposeTimer = null;
    }
    this.stopped = false;
    this.releasing = false;

    if (!this.initPromise) {
      this.started = true;
      this.initPromise = this.initializeLocal();
    }

    return this.initPromise;
  }

  private async beginSync(localReady: Promise<void>): Promise<void> {
    await localReady;
    if (
      this.disposed ||
      this.stopped ||
      this.releasing ||
      !this.syncActivated
    ) {
      return;
    }
    this.attachPolling();
    try {
      await this.syncNow();
    } catch {
      // El error ya quedó reflejado en el snapshot para la interfaz.
    }
  }

  stop(): void {
    this.stopped = true;
    this.detach();
    if (!this.disposeTimer) {
      this.disposeTimer = setTimeout(() => {
        this.disposeTimer = null;
        this.dispose();
      }, 0);
    }
  }

  // Deja de escuchar la UI sin destruir el documento: el drenado posterior
  // puede seguir usando la sesión para subir cambios pendientes.
  detach(): void {
    if (this.disposed) return;
    this.releasing = true;
    this.detachPolling();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleOnline);
      window.removeEventListener("offline", this.handleOffline);
    }
    this.clearDebounceTimer();
  }

  hasPendingSyncWork(): boolean {
    return (
      !this.disposed &&
      (this.dirty ||
        this.seedBlocks !== null ||
        this.persistencePending ||
        this.pendingRecoverySnapshot !== null)
    );
  }

  release(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.releasePromise) return this.releasePromise;
    if (this.disposeTimer) {
      clearTimeout(this.disposeTimer);
      this.disposeTimer = null;
    }
    this.stopped = false;
    this.detach();
    this.releasePromise = this.drainBeforeRelease().finally(() => {
      this.releasePromise = null;
    });
    return this.releasePromise;
  }

  private async drainBeforeRelease(): Promise<void> {
    try {
      if (this.initPromise) {
        await withTimeout<void>(
          this.initPromise,
          undefined,
          PERSISTENCE_SYNC_TIMEOUT_MS,
        );
      }
      if (this.disposed) return;

      if (!this.syncActivated) {
        const recovered = await this.waitForPendingRecovery();
        if (this.disposed) return;
        if (!recovered) {
          throw new Error(
            "Local changes are still loading. Please try again.",
          );
        }
        if (
          this.persistence === null &&
          (this.dirty || this.seedBlocks !== null)
        ) {
          throw new Error("Could not save local changes. Please try again.");
        }
        if (!this.stopped) {
          this.dispose();
        }
        return;
      }

      while (!this.disposed && !this.stopped) {
        if (this.dirty || this.seedBlocks !== null) {
          await this.syncNow();
          continue;
        }
        const recovered = await this.waitForPendingRecovery();
        if (this.disposed) return;
        if (!recovered) {
          throw new Error(
            "Local changes are still loading. Please try again.",
          );
        }
        if (
          this.dirty ||
          this.seedBlocks !== null ||
          this.persistencePending
        ) {
          continue;
        }
        break;
      }
      if (!this.disposed && !this.stopped) {
        this.dispose();
      }
    } catch (error) {
      if (!isRetryableSaveError(error)) {
        this.dispose();
      }
      throw error;
    }
  }

  flush(): Promise<void> {
    if (!this.syncActivated) {
      return Promise.reject(new Error("Sync is not active"));
    }
    this.clearDebounceTimer();
    if (!this.dirty) {
      return Promise.resolve();
    }
    return this.syncNow();
  }

  retry(): Promise<void> {
    if (!this.syncActivated) {
      return Promise.reject(new Error("Sync is not active"));
    }
    return this.syncNow();
  }

  private async waitForPersistenceReady(): Promise<void> {
    if (this.persistenceStartupDelayed) return;
    const ready = await withTimeout(
      this.persistenceReadyPromise.then(() => true),
      false,
      PERSISTENCE_SYNC_TIMEOUT_MS,
    );
    if (!ready) {
      this.persistenceStartupDelayed = true;
    }
  }

  private trackPersistenceStartup(task: Promise<void>): void {
    const startupId = ++this.persistenceStartupId;
    this.persistencePending = true;
    this.persistenceReadyPromise = task.finally(() => {
      if (this.persistenceStartupId === startupId) {
        this.persistencePending = false;
      }
    });
  }

  private async waitForPendingRecovery(): Promise<boolean> {
    if (!this.persistencePending) return true;
    const startupId = this.persistenceStartupId;
    const recovered = await withTimeout(
      this.persistenceReadyPromise.then(() => true),
      false,
      PERSISTENCE_SYNC_TIMEOUT_MS,
    );
    // Un reset puede reemplazar la tarea mientras se espera: hay que evaluar
    // la recuperación vigente, no solo la que se capturó al empezar.
    if (this.persistenceStartupId !== startupId) {
      return this.waitForPendingRecovery();
    }
    return recovered;
  }

  private async persistPendingRecoverySnapshot(): Promise<boolean> {
    const pending = this.pendingRecoverySnapshot;
    if (!pending) return true;
    const persisted = await withTimeout(
      writePersistenceDocumentSnapshot(pending.databaseName, pending.snapshot),
      false,
      PERSISTENCE_SYNC_TIMEOUT_MS,
    );
    if (persisted && this.pendingRecoverySnapshot === pending) {
      this.pendingRecoverySnapshot = null;
    }
    return persisted;
  }

  private startReplacementPersistence(persistenceName: string): void {
    this.replacementPersistenceName = persistenceName;
    this.persistenceStartupDelayed = false;
    this.trackPersistenceStartup(
      this.startPersistenceForCurrentDoc(persistenceName),
    );
  }

  private async initializeLocal(): Promise<void> {
    if (this.disposed) return;
    this.setSnapshot({ status: "connecting", error: null });
    this.persistenceStartupDelayed = false;
    this.trackPersistenceStartup(this.startInitialPersistence());
    await this.waitForPersistenceReady();
    this.initialized = true;
  }

  private attachPolling(): void {
    if (this.pollingAttached || this.disposed) return;
    this.pollingAttached = true;

    if (typeof document !== "undefined") {
      document.addEventListener(
        "visibilitychange",
        this.handleVisibilityChange,
      );
      if (document.visibilityState !== "hidden") {
        this.startPollInterval();
      }
    } else {
      this.startPollInterval();
    }

    if (typeof window !== "undefined") {
      window.addEventListener("online", this.handleOnline);
      window.addEventListener("offline", this.handleOffline);
    }
  }

  private detachPolling(): void {
    this.pollingAttached = false;
    this.pausePolling();
    if (typeof document !== "undefined") {
      document.removeEventListener(
        "visibilitychange",
        this.handleVisibilityChange,
      );
    }
  }

  private startPollInterval(): void {
    if (this.pollTimer !== null || this.disposed) return;
    this.pollTimer = setInterval(() => {
      // Un sondeo que llega con una sincronización en curso no se encola: el
      // próximo tick reintentará. Si no, una red más lenta que el intervalo
      // mantiene el drenado activo para siempre y bloquea los flush de guardado.
      if (this.activeSync) return;
      this.triggerSync();
    }, this.pollIntervalMs);
  }

  private pausePolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private resumePolling(): void {
    if (!this.pollingAttached) return;
    this.startPollInterval();
  }

  private triggerSync(): void {
    if (!this.syncActivated) return;
    void this.syncNow().catch(() => {
      // El fallo queda reflejado en el snapshot.
    });
  }

  private createAwareness(doc: Y.Doc): Awareness {
    const awareness = new Awareness(doc);
    awareness.setLocalStateField("user", {
      id: this.identity.sessionId,
      name: this.identity.name,
      color: this.identity.color,
    });
    return awareness;
  }

  private isCurrentDocument(doc: Y.Doc, generation: number): boolean {
    return !this.disposed && this.doc === doc && this.generation === generation;
  }

  private async startInitialPersistence(): Promise<void> {
    const initialDoc = this.doc;
    const initialGeneration = this.generation;
    const persistenceName =
      await this.resolveInitialPersistenceName(initialGeneration);
    if (!this.isCurrentDocument(initialDoc, initialGeneration)) return;
    const legacyName = getPersistenceName(this.entryId, initialGeneration);
    const resetVersion = parseResetPersistenceVersion(
      persistenceName,
      `${legacyName}:c`,
    );
    const recoverableDocs = await readRecoverablePersistenceDocs(
      this.entryId,
      initialGeneration,
      resetVersion,
    );
    try {
      if (!this.isCurrentDocument(initialDoc, initialGeneration)) return;
      for (const legacyDoc of recoverableDocs) {
        try {
          filterLegacyPersistenceDoc(this.doc, legacyDoc);
        } catch {
          // Una caché histórica dañada no debe impedir abrir la caché actual.
        }
      }
    } finally {
      for (const legacyDoc of recoverableDocs) {
        legacyDoc.destroy();
      }
    }
    if (!this.isCurrentDocument(initialDoc, initialGeneration)) return;
    await this.startPersistenceForCurrentDoc(persistenceName);
  }

  private async resolveInitialPersistenceName(
    generation: number,
  ): Promise<string> {
    if (this.initialHasServerDoc) {
      const stored = await readPersistenceCacheRecord(this.entryId);
      if (stored) {
        // Si localStorage e IndexedDB quedaron desincronizados tras un fallo de
        // escritura, ambos deben apuntar al registro más reciente antes de
        // elegir la caché para que una recarga posterior no vuelva a la vieja.
        const effective = await writePersistenceCacheRecord(
          this.entryId,
          stored,
        );
        if (effective.generation === generation) {
          return getResetPersistenceName(
            this.entryId,
            generation,
            effective.version,
          );
        }
      }
      // Sin puntero (o con uno de otra generación), una caché de reset
      // huérfana es la única forma de recuperar ediciones si falló la
      // publicación del puntero.
      const orphanVersion = await findLatestResetPersistenceVersion(
        this.entryId,
        generation,
      );
      if (orphanVersion !== null) {
        return getResetPersistenceName(
          this.entryId,
          generation,
          orphanVersion,
        );
      }
    }
    // Sin puntero se conserva el nombre histórico para no abandonar cachés
    // existentes con ediciones que aún no se sincronizaron.
    return getPersistenceName(this.entryId, generation);
  }

  private clearReplacementPersistenceName(persistenceName: string): void {
    if (this.replacementPersistenceName === persistenceName) {
      this.replacementPersistenceName = null;
    }
  }

  private async startPersistenceForCurrentDoc(
    persistenceName: string,
  ): Promise<void> {
    if (typeof indexedDB === "undefined") {
      this.clearReplacementPersistenceName(persistenceName);
      return;
    }

    let persistence: IndexeddbPersistence | null = null;
    try {
      const openedPersistence = new IndexeddbPersistence(
        persistenceName,
        this.doc,
      );
      persistence = openedPersistence;
      this.persistence = openedPersistence;
      const reconcileRecoveredChanges = () => {
        if (this.disposed || this.persistence !== openedPersistence) return;
        // y-indexeddb aplica las ediciones recuperadas con el proveedor como
        // origen, que handleDocUpdate ignora; si superan el estado confirmado
        // hay que marcarlas como pendientes para que flush y la UI las vean.
        if (
          hasUnacknowledgedChanges(
            this.doc,
            this.ackedStateVector,
            this.ackedDeleteSet,
          )
        ) {
          this.markLocalChange();
        }
      };
      // La espera completa queda registrada para release(); la UI deja de
      // bloquearse mediante waitForPersistenceReady().
      await waitForPersistenceSync(openedPersistence);
      if (this.disposed) {
        if (this.persistence === openedPersistence) {
          this.persistence = null;
        }
        this.clearReplacementPersistenceName(persistenceName);
        void openedPersistence.destroy().catch(() => {});
        return;
      }
      if (this.persistence !== openedPersistence) return;
      reconcileRecoveredChanges();
      this.clearReplacementPersistenceName(persistenceName);
    } catch {
      // Sin IndexedDB la edición sigue funcionando en memoria.
      if (persistence && this.persistence === persistence) {
        this.persistence = null;
      }
      this.clearReplacementPersistenceName(persistenceName);
      if (persistence) {
        void persistence.destroy().catch(() => {});
      }
    }
  }

  private applySyncBaseline(baseState: Uint8Array): void {
    const baseDoc = createEntryYDocFromState(baseState);
    try {
      const baseVector = encodeYjsStateVector(baseDoc);
      const localClocks = Y.decodeStateVector(
        encodeYjsStateVector(this.doc),
      );
      for (const [client, clock] of Y.decodeStateVector(baseVector)) {
        if ((localClocks.get(client) ?? 0) < clock) {
          throw new Error(
            "Sync baseline is not contained in the local document",
          );
        }
      }
      const baseDeleteSet = Y.createDeleteSetFromStructStore(baseDoc.store);
      if (
        !deleteSetContains(
          Y.createDeleteSetFromStructStore(this.doc.store),
          baseDeleteSet,
        )
      ) {
        throw new Error(
          "Sync baseline is not contained in the local document",
        );
      }
      this.ackedStateVector = baseVector;
      this.ackedDeleteSet = baseDeleteSet;
      const hasPendingChanges = hasUnacknowledgedChanges(
        this.doc,
        this.ackedStateVector,
        this.ackedDeleteSet,
      );
      this.dirty = this.dirty || hasPendingChanges;
      if (hasPendingChanges && !this.snapshot.hasPendingChanges) {
        this.setSnapshot({
          status: "pending",
          error: null,
          hasPendingChanges: true,
        });
      }
    } finally {
      baseDoc.destroy();
    }
  }

  private loadAckedStateVector(): Uint8Array | null {
    if (typeof sessionStorage === "undefined") return null;
    try {
      const stored = sessionStorage.getItem(
        getAckStorageKey(this.entryId, this.generation),
      );
      if (!stored) return null;
      const bytes = decodeBase64(stored);
      Y.decodeStateVector(bytes);
      return bytes;
    } catch {
      return null;
    }
  }

  private storeAckedStateVector(bytes: Uint8Array): void {
    if (typeof sessionStorage === "undefined") return;
    try {
      sessionStorage.setItem(
        getAckStorageKey(this.entryId, this.generation),
        encodeBase64(bytes),
      );
    } catch {
      // El almacenamiento de sesión puede estar lleno o bloqueado.
    }
  }

  private setSnapshot(update: Partial<CollaborationSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...update };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private markLocalChange(): void {
    this.dirty = true;
    this.localRevision += 1;
    if (!this.stopped && !this.disposed) {
      this.setSnapshot({
        status: "pending",
        error: null,
        hasPendingChanges: true,
      });
    }
    this.clearDebounceTimer();
    if (
      this.stopped ||
      this.releasing ||
      this.disposed ||
      !this.syncActivated
    ) {
      return;
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.triggerSync();
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  private syncNow(): Promise<void> {
    if (this.disposed || !this.syncActivated) return Promise.resolve();
    this.syncRequested = true;

    if (this.activeSync) return this.activeSync;

    const active = this.drainSyncQueue().finally(() => {
      if (this.activeSync === active) {
        this.activeSync = null;
      }
    });
    this.activeSync = active;
    return active;
  }

  private async drainSyncQueue(): Promise<void> {
    while (this.syncRequested && !this.disposed) {
      this.syncRequested = false;
      await this.performSync();
    }
  }

  private buildRequest(): SyncRequest {
    const stateVector = encodeYjsStateVector(this.doc);
    // Con seed el servidor siembra desde los bloques y devuelve su estado
    // completo; mandar también el update duplicaría el documento en el cuerpo.
    const update = this.seedBlocks
      ? null
      : encodeYjsDiff(
          this.doc,
          this.ackedStateVector ?? createEmptyStateVector(),
        );
    if (update && update.length > MAX_SYNC_UPDATE_BYTES) {
      throw new HttpSyncError(413);
    }
    const awarenessUpdate = encodeAwarenessUpdate(this.awareness, [
      this.awareness.clientID,
    ]);

    return {
      sessionId: this.identity.sessionId,
      documents: [
        {
          documentId: this.entryId,
          version: this.version,
          generation: this.generation,
          stateVector: encodeBase64(stateVector),
          ...(update && update.length > 0
            ? { update: encodeUpdatePayload(update) }
            : {}),
          ...(this.seedBlocks ? { seed: this.seedBlocks } : {}),
        },
      ],
      awareness: encodeBase64(awarenessUpdate),
    };
  }

  private async performSync(): Promise<void> {
    await this.waitForPersistenceReady();
    if (this.disposed) return;

    this.clearDebounceTimer();

    if (this.pendingRecoverySnapshot) {
      const persisted = await this.persistPendingRecoverySnapshot();
      if (this.disposed) return;
      if (!persisted) {
        this.setSnapshot({
          status: "error",
          error: "Could not save local changes",
        });
        throw new Error("Could not save local changes. Please try again.");
      }
      if (
        !hasUnacknowledgedChanges(
          this.doc,
          this.ackedStateVector,
          this.ackedDeleteSet,
        )
      ) {
        this.finishSuccessfulSync(this.localRevision);
        return;
      }
      this.clearDebounceTimer();
    }

    const sentRevision = this.localRevision;
    const currentDoc = this.doc;
    const currentAwareness = this.awareness;
    const sentStateVector = encodeYjsStateVector(currentDoc);
    if (this.dirty) {
      this.setSnapshot({ status: "saving", error: null });
    } else if (this.snapshot.status === "pending") {
      this.setSnapshot({ status: "saving", error: null });
    }

    let response: SyncResponse;
    const syncRequestSerial = ++this.syncRequestSerial;
    const requestController = new AbortController();
    let requestTimeout: ReturnType<typeof setTimeout> | null = null;
    const timeoutRejection = new Promise<never>((_, reject) => {
      requestTimeout = setTimeout(() => {
        requestController.abort();
        reject(new Error("Sync request timed out"));
      }, SYNC_REQUEST_TIMEOUT_MS);
    });
    // Solo los cambios emitidos mientras la petición está en vuelo deben
    // sobrevivir a un reset; el estado anterior ya lo descartó el servidor.
    const lateUpdates: Uint8Array[] = [];
    const recordLateUpdate = (update: Uint8Array, origin: unknown) => {
      if (
        origin === REMOTE_ORIGIN ||
        (this.persistence !== null && origin === this.persistence)
      ) {
        return;
      }
      lateUpdates.push(update);
    };
    currentDoc.on("update", recordLateUpdate);
    try {
      const request = this.buildRequest();
      const result = await Promise.race([
        fetch(`/api/entries/${encodeURIComponent(this.entryId)}/sync`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request),
          credentials: "same-origin",
          cache: "no-store",
          signal: requestController.signal,
        }),
        timeoutRejection,
      ]);

      if (!result.ok) {
        throw new HttpSyncError(result.status);
      }

      const parsed = syncResponseSchema.safeParse(
        await Promise.race([result.json(), timeoutRejection]),
      );
      if (!parsed.success) {
        throw new Error("Invalid sync response");
      }
      response = parsed.data;
    } catch (error) {
      if (error instanceof HttpSyncError) {
        const message =
          error.status === 401
            ? "Could not sync: session expired"
            : error.status === 404 || error.status === 410
              ? "This entry is no longer available"
              : error.status === 413
                ? "This entry is too large to sync"
                : "Could not sync";
        this.setSnapshot({ status: "error", error: message });
        if (
          error.status === 400 ||
          error.status === 404 ||
          error.status === 410 ||
          error.status === 413
        ) {
          throw new NonRetryableSaveError(message);
        }
      } else if (error instanceof TypeError) {
        this.setSnapshot({ status: "offline", error: null });
      } else {
        this.setSnapshot({ status: "error", error: "Could not sync" });
      }
      throw error;
    } finally {
      if (requestTimeout) clearTimeout(requestTimeout);
      currentDoc.off("update", recordLateUpdate);
    }

    if (this.disposed || this.stopped) return;
    if (this.doc !== currentDoc || this.awareness !== currentAwareness) return;

    const documentResponse = response.documents.find(
      (document) => document.documentId === this.entryId,
    );
    if (!documentResponse) {
      this.setSnapshot({ status: "error", error: "Could not sync" });
      throw new Error("Sync response did not include the entry document");
    }

    this.seedBlocks = null;

    if (
      response.entryName !== undefined &&
      syncRequestSerial > this.ignoredEntryNameSyncRequestSerial
    ) {
      this.serverEntryNameRevision += 1;
      this.setSnapshot({
        serverEntryName: response.entryName,
        serverEntryNameRevision: this.serverEntryNameRevision,
      });
    }

    try {
      const updatePayload = documentResponse.update;
      if (documentResponse.reset) {
        if (!updatePayload || updatePayload.length === 0) {
          throw new Error("Reset response is missing the full document state");
        }
        await this.replaceDocument(
          documentResponse,
          sentStateVector,
          lateUpdates,
        );
        if (this.pendingRecoverySnapshot) {
          throw new Error("Could not save local changes. Please try again.");
        }
      } else if (documentResponse.generation !== this.generation) {
        if (!updatePayload || updatePayload.length === 0) {
          throw new Error("Generation changed without a document state");
        }
        await this.replaceDocument(
          { ...documentResponse, reset: true },
          sentStateVector,
          lateUpdates,
        );
        if (this.pendingRecoverySnapshot) {
          throw new Error("Could not save local changes. Please try again.");
        }
      } else {
        if (updatePayload && updatePayload.length > 0) {
          Y.applyUpdate(
            this.doc,
            decodeUpdatePayload(updatePayload),
            REMOTE_ORIGIN,
          );
        }
        this.version = documentResponse.version;
        this.finishSuccessfulSync(sentRevision);
      }

      if (response.peers) {
        this.applyPeers(response.peers);
      }
    } catch (error) {
      this.setSnapshot({ status: "error", error: "Could not sync" });
      throw error;
    }
  }

  private finishSuccessfulSync(sentRevision: number): void {
    if (this.localRevision === sentRevision) {
      this.dirty = false;
      const stateVector = encodeYjsStateVector(this.doc);
      this.ackedStateVector = stateVector;
      this.ackedDeleteSet = Y.createDeleteSetFromStructStore(this.doc.store);
      this.storeAckedStateVector(stateVector);
      this.setSnapshot({
        status: "synced",
        error: null,
        version: this.version,
        generation: this.generation,
        hasPendingChanges: false,
        initialSyncComplete: true,
      });
    } else {
      this.setSnapshot({
        status: "pending",
        error: null,
        version: this.version,
        generation: this.generation,
        hasPendingChanges: true,
        initialSyncComplete: true,
      });
    }
  }

  private async replaceDocument(
    documentResponse: DocumentResponse,
    sentStateVector: Uint8Array,
    lateUpdates: Uint8Array[],
  ): Promise<void> {
    if (!documentResponse.update || documentResponse.update.length === 0) {
      throw new Error("Reset response is missing the full document state");
    }
    const stateBytes = decodeUpdatePayload(documentResponse.update);
    const newDoc = createEntryYDocFromState(stateBytes);
    const nextGeneration = documentResponse.generation;
    const nextVersion = documentResponse.version;
    const oldDoc = this.doc;
    const oldPersistence = this.persistence;
    const oldPersistenceDestroyed = oldPersistence
      ? withTimeout<void>(
          oldPersistence.destroy().catch(() => {
            // Si IndexedDB falla, el documento nuevo sigue siendo válido en memoria.
          }),
          undefined,
          PERSISTENCE_SYNC_TIMEOUT_MS,
        )
      : Promise.resolve();
    const provisionalRecord = pickNewerPersistenceRecord(
      { generation: nextGeneration, version: nextVersion },
      readLocalPersistenceCacheRecord(this.entryId),
    );
    const nextAckedStateVector = encodeYjsStateVector(newDoc);
    const nextAckedDeleteSet = Y.createDeleteSetFromStructStore(newDoc.store);
    const hasLateLocalEdits = lateUpdates.length > 0;
    let recoverySnapshot: Uint8Array | null = null;
    let recoveredChanges = false;
    if (hasLateLocalEdits) {
      // Se parte del documento canónico y solo se aplican los cambios hechos
      // durante la petición, para no resucitar ediciones que el reset descartó.
      const recoveryDoc = createEntryYDocFromState(stateBytes);
      try {
        // Los relojes previos al envío se rellenan con GC para que las
        // ediciones tardías del mismo cliente sigan siendo contiguas.
        const recoveryState = Y.decodeStateVector(
          encodeYjsStateVector(recoveryDoc),
        );
        for (const [client, sentClock] of Y.decodeStateVector(sentStateVector)) {
          const currentClock = recoveryState.get(client) ?? 0;
          if (sentClock <= currentClock) continue;
          const placeholder = new Y.GC(
            new Y.ID(client, currentClock),
            sentClock - currentClock,
          );
          const clientStructs = recoveryDoc.store.clients.get(client);
          if (clientStructs) {
            clientStructs.push(placeholder);
          } else {
            recoveryDoc.store.clients.set(client, [placeholder]);
          }
        }
        for (const lateUpdate of lateUpdates) {
          Y.applyUpdate(recoveryDoc, lateUpdate, REMOTE_ORIGIN);
        }
        recoverySnapshot = Y.encodeStateAsUpdate(recoveryDoc);
        try {
          filterLegacyPersistenceDoc(newDoc, recoveryDoc);
        } catch {
          // La copia durable sigue disponible aunque falle el filtrado.
        }
      } finally {
        recoveryDoc.destroy();
      }
      recoveredChanges = hasUnacknowledgedChanges(
        newDoc,
        nextAckedStateVector,
        nextAckedDeleteSet,
      );
    }
    const recoveryPersistenceName = getRecoveryPersistenceName(
      this.entryId,
      nextGeneration,
    );
    const recoveryPersistedPromise = recoverySnapshot
      ? withTimeout<boolean>(
          writePersistenceDocumentSnapshot(
            recoveryPersistenceName,
            recoverySnapshot,
          ),
          false,
          PERSISTENCE_SYNC_TIMEOUT_MS,
        )
      : Promise.resolve(true);
    // No se borra la base con clearDocument: es compartida entre pestañas y
    // deleteDatabase cerraría sus conexiones activas, dejando proveedores de
    // y-indexeddb escribiendo sobre una conexión cerrada (InvalidStateError).

    // El documento se sustituye antes de esperar la persistencia: si el editor
    // sigue ligado a oldDoc durante la espera, una edición local referencia
    // estructuras que newDoc no tiene y Yjs la deja sin integrar.
    this.persistence = null;
    this.replacementPersistenceName = getResetPersistenceNameForRecord(
      this.entryId,
      nextGeneration,
      nextVersion,
      provisionalRecord,
    );
    oldDoc.off("update", this.handleDocUpdate);
    this.generation = nextGeneration;
    this.version = nextVersion;
    this.doc = newDoc;
    this.awareness = this.createAwareness(newDoc);
    this.seedBlocks = null;
    // La sesión sigue pendiente mientras se conserva la copia de recuperación
    // o hasta que se sincronicen las ediciones tardías ya integradas.
    this.dirty = recoveredChanges || recoverySnapshot !== null;
    this.localRevision = 0;
    this.instanceId += 1;
    this.ackedStateVector = nextAckedStateVector;
    this.ackedDeleteSet = nextAckedDeleteSet;
    this.storeAckedStateVector(this.ackedStateVector);
    this.doc.on("update", this.handleDocUpdate);
    this.setSnapshot({
      status: this.dirty ? "pending" : "synced",
      error: null,
      version: this.version,
      generation: this.generation,
      peers: [],
      hasPendingChanges: this.dirty,
      initialSyncComplete: true,
    });
    this.onDocumentReplaced?.(this.getBundle());

    // El reset estrena identidad de caché para no mezclar la semilla local
    // antigua con el documento canónico aunque la generación no cambie. Si el
    // puntero ya apunta a un reset más reciente de la misma generación, se
    // reutiliza esa identidad para que la recarga no pierda ediciones locales.
    const pointerRecordPromise = writePersistenceCacheRecord(this.entryId, {
      generation: nextGeneration,
      version: nextVersion,
    });
    let effectiveRecord: PersistenceCacheRecord | null;
    let recoveryPersisted = true;
    try {
      effectiveRecord = await withTimeout<PersistenceCacheRecord | null>(
        pointerRecordPromise,
        null,
        PERSISTENCE_POINTER_TIMEOUT_MS,
      );
      recoveryPersisted = await recoveryPersistedPromise;
    } catch (error) {
      await recoveryPersistedPromise;
      await oldPersistenceDestroyed;
      oldDoc.destroy();
      if (this.disposed) return;
      throw error;
    }
    if (recoverySnapshot !== null && !recoveryPersisted) {
      // Sin copia confirmada, la edición tardía no puede marcarse como
      // guardada: se conserva en memoria para que Retry repita la escritura.
      if (this.disposed) {
        void writePersistenceDocumentSnapshot(
          recoveryPersistenceName,
          recoverySnapshot,
        );
      } else {
        this.pendingRecoverySnapshot = {
          databaseName: recoveryPersistenceName,
          snapshot: recoverySnapshot,
        };
      }
    }
    if (
      !this.disposed &&
      !recoveredChanges &&
      this.localRevision === 0 &&
      this.dirty &&
      this.pendingRecoverySnapshot === null
    ) {
      this.dirty = false;
      this.setSnapshot({
        status: "synced",
        error: null,
        version: this.version,
        generation: this.generation,
        hasPendingChanges: false,
      });
    }
    await oldPersistenceDestroyed;
    oldDoc.destroy();
    if (this.disposed) return;

    if (effectiveRecord === null) {
      // Si el puntero durable tarda, no abrimos una caché provisional que la
      // siguiente recarga podría no encontrar: esperamos el registro efectivo
      // y las ediciones hechas mientras tanto quedarán en memoria hasta abrirla.
      void pointerRecordPromise
        .then((lateRecord) => {
          if (
            this.disposed ||
            this.doc !== newDoc ||
            this.generation !== nextGeneration
          ) {
            return;
          }
          this.startReplacementPersistence(
            getResetPersistenceNameForRecord(
              this.entryId,
              nextGeneration,
              nextVersion,
              lateRecord,
            ),
          );
        })
        .catch(() => {
          if (
            this.disposed ||
            this.doc !== newDoc ||
            this.generation !== nextGeneration
          ) {
            return;
          }
          this.startReplacementPersistence(
            getResetPersistenceNameForRecord(
              this.entryId,
              nextGeneration,
              nextVersion,
              provisionalRecord,
            ),
          );
        });
      return;
    }

    this.startReplacementPersistence(
      getResetPersistenceNameForRecord(
        this.entryId,
        nextGeneration,
        nextVersion,
        effectiveRecord,
      ),
    );
    await this.waitForPersistenceReady();
  }

  private applyPeers(peers: PresencePeer[]): void {
    const activeSessions = new Set(peers.map((peer) => peer.sessionId));

    for (const peer of peers) {
      if (!peer.awareness) continue;
      try {
        applyAwarenessUpdate(
          this.awareness,
          decodeBase64(peer.awareness),
          REMOTE_ORIGIN,
        );
      } catch {
        // Una actualización de presencia ajena corrupta no debe romper la edición.
      }
    }

    const staleClientIds: number[] = [];
    for (const [clientId, state] of this.awareness.getStates()) {
      if (clientId === this.awareness.clientID) continue;
      const user = isRecord(state) && isRecord(state.user) ? state.user : null;
      const sessionId =
        user && typeof user.id === "string" ? user.id : null;
      if (!sessionId || !activeSessions.has(sessionId)) {
        staleClientIds.push(clientId);
      }
    }
    if (staleClientIds.length > 0) {
      removeAwarenessStates(this.awareness, staleClientIds, REMOTE_ORIGIN);
    }

    this.setSnapshot({ peers });
  }

  private dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachPolling();
    this.clearDebounceTimer();
    const recoveryPersistenceName = this.replacementPersistenceName;
    const recoverySnapshot =
      recoveryPersistenceName !== null && this.dirty
        ? Y.encodeStateAsUpdate(this.doc)
        : null;
    const pendingRecovery = this.pendingRecoverySnapshot;
    this.replacementPersistenceName = null;
    this.pendingRecoverySnapshot = null;

    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleOnline);
      window.removeEventListener("offline", this.handleOffline);
    }

    this.doc.off("update", this.handleDocUpdate);
    const persistence = this.persistence;
    this.persistence = null;
    if (persistence) {
      void persistence.destroy().catch(() => {});
    }
    try {
      this.awareness.destroy();
    } catch {
      // La instancia pudo quedar destruida junto con el documento.
    }
    this.doc.destroy();
    if (recoveryPersistenceName && recoverySnapshot) {
      void writePersistenceDocumentSnapshot(
        recoveryPersistenceName,
        recoverySnapshot,
      );
    }
    if (pendingRecovery) {
      void writePersistenceDocumentSnapshot(
        pendingRecovery.databaseName,
        pendingRecovery.snapshot,
      );
    }
  }
}

class HttpSyncError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Sync request failed with status ${status}`);
    this.name = "HttpSyncError";
    this.status = status;
  }
}

export function createClientPresenceIdentity(
  sessionId: string,
  name: string,
): PresenceIdentity {
  return {
    sessionId,
    name,
    color: getPresenceColor(sessionId),
  };
}
