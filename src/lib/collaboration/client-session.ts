// Sesión cliente de edición colaborativa de una entry: mantiene el Y.Doc,
// IndexedDB, awareness y el bucle de polling con reintentos y resets.
import type { Block } from "@blocknote/core";
import { clearDocument, IndexeddbPersistence } from "y-indexeddb";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import * as Y from "yjs";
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
  encodeYjsDiff,
  encodeYjsStateVector,
} from "./yjs-document";

const AUTOSAVE_DEBOUNCE_MS = 1500;
const REMOTE_ORIGIN = Symbol("remote-sync");
const ACK_STORAGE_PREFIX = "lorebook-collab-ack";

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getPersistenceName(entryId: string, generation: number): string {
  return `lorebook-entry:${entryId}:g${generation}`;
}

function getAckStorageKey(entryId: string, generation: number): string {
  return `${ACK_STORAGE_PREFIX}:${entryId}:g${generation}`;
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
  if (!openPromise) {
    await persistence.whenSynced;
    return;
  }

  await openPromise;
  await persistence.whenSynced;
}

export class EntryCollaborationClient {
  private readonly entryId: string;
  private readonly identity: PresenceIdentity;
  private readonly pollIntervalMs: number;
  private readonly onDocumentReplaced?: (bundle: DocumentBundle) => void;

  private doc: Y.Doc;
  private awareness: Awareness;
  private persistence: IndexeddbPersistence | null = null;
  private persistenceReadyPromise: Promise<void> = Promise.resolve();

  private version: number;
  private generation: number;
  private seedBlocks: Block[] | null;
  private ackedStateVector: Uint8Array | null;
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
  private disposed = false;
  private initialized = false;
  private pollingAttached = false;
  private initPromise: Promise<void> | null = null;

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
    this.ackedStateVector =
      this.loadAckedStateVector() ??
      (options.initialYdoc ? encodeYjsStateVector(this.doc) : null);
    this.snapshot = {
      status: "connecting",
      error: null,
      version: this.version,
      generation: this.generation,
      serverEntryName: options.initialName,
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

  subscribe(listener: (snapshot: CollaborationSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.disposeTimer) {
      clearTimeout(this.disposeTimer);
      this.disposeTimer = null;
    }
    this.stopped = false;

    if (!this.initPromise) {
      this.started = true;
      this.initPromise = this.initialize();
    } else {
      if (!this.pollingAttached) {
        this.attachPolling();
      }
      if (this.initialized) {
        this.triggerSync();
      }
    }

    return this.initPromise;
  }

  stop(): void {
    this.stopped = true;
    this.detachPolling();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleOnline);
      window.removeEventListener("offline", this.handleOffline);
    }
    if (!this.disposeTimer) {
      this.disposeTimer = setTimeout(() => {
        this.disposeTimer = null;
        this.dispose();
      }, 0);
    }
  }

  flush(): Promise<void> {
    this.clearDebounceTimer();
    if (!this.dirty) {
      return Promise.resolve();
    }
    return this.syncNow();
  }

  retry(): Promise<void> {
    return this.syncNow();
  }

  private async initialize(): Promise<void> {
    if (this.disposed) return;
    this.setSnapshot({ status: "connecting", error: null });
    this.persistenceReadyPromise = this.startPersistenceForCurrentDoc();
    await this.persistenceReadyPromise;
    this.initialized = true;
    if (this.disposed || this.stopped) return;

    this.attachPolling();
    try {
      await this.syncNow();
    } catch {
      // El error ya quedó reflejado en el snapshot para la interfaz.
    }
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

  private async startPersistenceForCurrentDoc(): Promise<void> {
    if (typeof indexedDB === "undefined") return;

    let persistence: IndexeddbPersistence | null = null;
    try {
      persistence = new IndexeddbPersistence(
        getPersistenceName(this.entryId, this.generation),
        this.doc,
      );
      this.persistence = persistence;
      await waitForPersistenceSync(persistence);
    } catch {
      // Sin IndexedDB la edición sigue funcionando en memoria.
      if (persistence && this.persistence === persistence) {
        this.persistence = null;
      }
      if (persistence) {
        void persistence.destroy().catch(() => {});
      }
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
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.triggerSync();
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  private syncNow(): Promise<void> {
    if (this.disposed) return Promise.resolve();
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
    await this.persistenceReadyPromise;
    if (this.disposed) return;

    this.clearDebounceTimer();

    const sentRevision = this.localRevision;
    const currentDoc = this.doc;
    const currentAwareness = this.awareness;
    if (this.dirty) {
      this.setSnapshot({ status: "saving", error: null });
    } else if (this.snapshot.status === "pending") {
      this.setSnapshot({ status: "saving", error: null });
    }

    let response: SyncResponse;
    try {
      const request = this.buildRequest();
      const result = await fetch(
        `/api/entries/${encodeURIComponent(this.entryId)}/sync`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request),
          credentials: "same-origin",
          cache: "no-store",
        },
      );

      if (!result.ok) {
        throw new HttpSyncError(result.status);
      }

      const parsed = syncResponseSchema.safeParse(await result.json());
      if (!parsed.success) {
        throw new Error("Invalid sync response");
      }
      response = parsed.data;
    } catch (error) {
      if (error instanceof HttpSyncError) {
        this.setSnapshot({
          status: "error",
          error:
            error.status === 401
              ? "Could not sync: session expired"
              : error.status === 404 || error.status === 410
                ? "This entry is no longer available"
                : error.status === 413
                  ? "This entry is too large to sync"
                  : "Could not sync",
        });
      } else if (error instanceof TypeError) {
        this.setSnapshot({ status: "offline", error: null });
      } else {
        this.setSnapshot({ status: "error", error: "Could not sync" });
      }
      throw error;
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

    if (response.entryName !== undefined) {
      this.setSnapshot({ serverEntryName: response.entryName });
    }

    try {
      const updatePayload = documentResponse.update;
      if (documentResponse.reset) {
        if (!updatePayload || updatePayload.length === 0) {
          throw new Error("Reset response is missing the full document state");
        }
        await this.replaceDocument(documentResponse);
      } else if (documentResponse.generation !== this.generation) {
        if (!updatePayload || updatePayload.length === 0) {
          throw new Error("Generation changed without a document state");
        }
        await this.replaceDocument({ ...documentResponse, reset: true });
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
  ): Promise<void> {
    if (!documentResponse.update || documentResponse.update.length === 0) {
      throw new Error("Reset response is missing the full document state");
    }
    const stateBytes = decodeUpdatePayload(documentResponse.update);
    const newDoc = createEntryYDocFromState(stateBytes);
    const oldDoc = this.doc;
    const oldPersistence = this.persistence;

    this.persistence = null;
    this.doc.off("update", this.handleDocUpdate);
    oldDoc.off("update", this.handleDocUpdate);

    if (oldPersistence) {
      const oldPersistenceName = oldPersistence.name;
      try {
        await oldPersistence.destroy();
      } catch {
        // Si IndexedDB falla, el documento nuevo sigue siendo válido en memoria.
      }
      try {
        await clearDocument(oldPersistenceName);
      } catch {
        // El borrado es best-effort; el estado nuevo se persiste igualmente.
      }
    }
    oldDoc.destroy();

    this.generation = documentResponse.generation;
    this.version = documentResponse.version;
    this.doc = newDoc;
    this.awareness = this.createAwareness(newDoc);
    this.seedBlocks = null;
    this.dirty = false;
    this.localRevision = 0;
    this.instanceId += 1;
    this.doc.on("update", this.handleDocUpdate);
    this.ackedStateVector = encodeYjsStateVector(newDoc);
    this.storeAckedStateVector(this.ackedStateVector);

    this.persistenceReadyPromise = this.startPersistenceForCurrentDoc();
    this.setSnapshot({
      status: "synced",
      error: null,
      version: this.version,
      generation: this.generation,
      peers: [],
      hasPendingChanges: false,
      initialSyncComplete: true,
    });
    this.onDocumentReplaced?.(this.getBundle());
    await this.persistenceReadyPromise;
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
