// Conecta la sesión de colaboración (Y.Doc, IndexedDB y polling) con React y
// expone el documento activo, su estado de sincronización y helpers de flush.
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Block } from "@blocknote/core";
import type { Awareness } from "y-protocols/awareness";
import type * as Y from "yjs";
import { useSaveQueue } from "@/components/save-queue-provider";
import {
  EntryCollaborationClient,
  type CollaborationSnapshot,
  type DocumentBundle,
} from "@/lib/collaboration/client-session";
import { decodeBase64 } from "@/lib/collaboration/protocol";
import {
  createPresenceIdentity,
  getDeviceLabel,
} from "@/lib/collaboration/presence";

const SESSION_ID_STORAGE_KEY = "lorebook-collaboration-session-id";
const EMPTY_CONTENT: Block[] = [];

function createSessionId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function getOrCreateSessionId(): string {
  if (typeof sessionStorage === "undefined") return createSessionId();
  try {
    const existing = sessionStorage.getItem(SESSION_ID_STORAGE_KEY);
    if (existing) return existing;
    const created = createSessionId();
    sessionStorage.setItem(SESSION_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return createSessionId();
  }
}

export type CollaborationUser = {
  id: string;
  name: string;
  color: string;
};

export type HookCollaborationSettings = {
  doc: Y.Doc;
  awareness: Awareness;
  user: CollaborationUser;
};

type Options = {
  entryId: string;
  initialYdocState: string | null;
  initialContent?: Block[];
  initialVersion: number;
  initialGeneration: number;
  initialName: string;
  accountName: string | null;
  pollIntervalMs: number;
};

// La sesión se crea una vez por entry: EntryEditor remonta el editor cuando
// cambia el entryId.
export function useCollaborativeEntry({
  entryId,
  initialYdocState,
  initialContent = EMPTY_CONTENT,
  initialVersion,
  initialGeneration,
  initialName,
  accountName,
  pollIntervalMs,
}: Options) {
  const { enqueueSave, registerPendingSave } = useSaveQueue();
  const [replacementBundle, setReplacementBundle] =
    useState<DocumentBundle | null>(null);
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unregisterPendingRef = useRef<(() => void) | null>(null);

  const [client] = useState(() => {
    const identity = createPresenceIdentity({
      accountName,
      deviceLabel: getDeviceLabel(
        typeof navigator === "undefined" ? null : navigator.userAgent,
      ),
      sessionId: getOrCreateSessionId(),
    });

    return new EntryCollaborationClient({
      entryId,
      initialYdoc: initialYdocState ? decodeBase64(initialYdocState) : null,
      initialContent,
      initialVersion,
      initialGeneration,
      initialName,
      identity,
      pollIntervalMs,
      onDocumentReplaced: (bundle) => {
        // El editor debe montarse sobre el documento nuevo antes de que el
        // reemplazo espere la persistencia; así no puede editar el documento
        // anterior, cuyo manejador ya fue desconectado.
        flushSync(() => setReplacementBundle(bundle));
      },
    });
  });

  const [snapshot, setSnapshot] = useState<CollaborationSnapshot | null>(() =>
    client.getSnapshot(),
  );
  const snapshotRef = useRef<CollaborationSnapshot | null>(snapshot);

  useEffect(() => {
    if (releaseTimerRef.current) {
      clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
    const unsubscribe = client.subscribe((nextSnapshot) => {
      snapshotRef.current = nextSnapshot;
      setSnapshot(nextSnapshot);
    });
    // El cleanup de Strict Mode cancela el traspaso; renovamos el registro para
    // no acumular predicados duplicados del mismo cliente.
    unregisterPendingRef.current?.();
    const unregisterPending = registerPendingSave(() =>
      client.hasPendingSyncWork(),
    );
    unregisterPendingRef.current = unregisterPending;
    void client.start();
    return () => {
      unsubscribe();
      // El cleanup no puede esperar y Strict Mode desmonta y remonta seguido:
      // dejamos una vuelta para cancelar si la sesión vuelve a montarse. El
      // aviso de cierre sigue registrado hasta transferir la tarea a la cola.
      releaseTimerRef.current = setTimeout(() => {
        releaseTimerRef.current = null;
        if (client.hasPendingSyncWork()) {
          client.detach();
          enqueueSave({ run: () => client.release() });
        } else {
          client.stop();
        }
        unregisterPending();
        if (unregisterPendingRef.current === unregisterPending) {
          unregisterPendingRef.current = null;
        }
      }, 0);
    };
  }, [client, enqueueSave, registerPendingSave]);

  const identity = client.getIdentity();
  const bundle: DocumentBundle = replacementBundle ?? client.getBundle();

  const collaboration: HookCollaborationSettings = {
    doc: bundle.doc,
    awareness: bundle.awareness,
    user: {
      id: identity.sessionId,
      name: identity.name,
      color: identity.color,
    },
  };

  return {
    collaboration,
    snapshot,
    getLatestSnapshot: () => snapshotRef.current,
    confirmServerEntryName: (entryName: string) => {
      client.confirmServerEntryName(entryName);
    },
    flush: async () => {
      await client.flush();
    },
    retry: async () => {
      await client.retry();
    },
  };
}
