// Conecta la sesión de colaboración (Y.Doc, IndexedDB y polling) con React y
// expone el documento activo, su estado de sincronización y helpers de flush.
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Block } from "@blocknote/core";
import type { Awareness } from "y-protocols/awareness";
import type * as Y from "yjs";
import {
  EntryCollaborationClient,
  type CollaborationSnapshot,
  type DocumentBundle,
} from "@/lib/collaboration/client-session";
import { decodeBase64 } from "@/lib/collaboration/protocol";
import {
  createPresenceIdentity,
  getDeviceLabel,
  type PresenceIdentity,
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
  entryId: string | null;
  initialYdocState: string | null;
  initialContent?: Block[];
  initialVersion: number;
  initialGeneration: number;
  initialName: string;
  accountName: string | null;
  pollIntervalMs: number;
};

// La sesión se crea una vez por entry: EntryEditor remonta el editor cuando
// cambia el entryId (por ejemplo al pasar de /entries/new a /entries/[id]).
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
  const [replacementBundle, setReplacementBundle] =
    useState<DocumentBundle | null>(null);

  const [client] = useState<EntryCollaborationClient | null>(() => {
    if (!entryId) return null;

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
    client ? client.getSnapshot() : null,
  );
  const snapshotRef = useRef<CollaborationSnapshot | null>(snapshot);

  useEffect(() => {
    if (!client) return;

    const unsubscribe = client.subscribe((nextSnapshot) => {
      snapshotRef.current = nextSnapshot;
      setSnapshot(nextSnapshot);
    });
    void client.start();
    return () => {
      unsubscribe();
      client.stop();
    };
  }, [client]);

  const identity: PresenceIdentity | null = client
    ? client.getIdentity()
    : null;
  const bundle: DocumentBundle | null =
    replacementBundle ?? client?.getBundle() ?? null;

  const collaboration: HookCollaborationSettings | null =
    bundle && identity
      ? {
          doc: bundle.doc,
          awareness: bundle.awareness,
          user: {
            id: identity.sessionId,
            name: identity.name,
            color: identity.color,
          },
        }
      : null;

  return {
    collaboration,
    snapshot,
    getLatestSnapshot: () => snapshotRef.current,
    confirmServerEntryName: (entryName: string) => {
      client?.confirmServerEntryName(entryName);
    },
    flush: async () => {
      await client?.flush();
    },
    retry: async () => {
      await client?.retry();
    },
  };
}
