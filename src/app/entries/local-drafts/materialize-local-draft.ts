"use client";

// Coordina el paso de un borrador local a fila del servidor usando siempre la
// semilla original y dejando el estado created solo tras confirmar título y fila.
import { createDraftEntry } from "@/app/entries/actions/entry-creation-actions";
import { updateEntryTitle } from "@/app/entries/actions/entry-actions";
import { encodeBase64 } from "@/lib/collaboration/protocol";
import {
  getLocalDraft,
  markLocalDraftCreated,
  setLocalDraftCreationState,
  type LocalDraft,
} from "@/lib/local-drafts";
import { NonRetryableSaveError } from "@/lib/save-errors";

const DEFAULT_SERVER_TITLE = "Untitled";
const TAB_LOCK_PREFIX = "lorebook-local-draft:";

// Reserva exclusiva por borrador: descarte y materialización no pueden
// solaparse, así que ambos registran su operación antes del primer await.
type LocalDraftOperation =
  | { kind: "materialize"; promise: Promise<LocalDraft> }
  | { kind: "discard"; promise: Promise<void> };

const operations = new Map<string, LocalDraftOperation>();

export function getLocalDraftOperation(
  userId: string,
  draftId: string,
): LocalDraftOperation | undefined {
  return operations.get(inFlightKey(userId, draftId));
}

export function startLocalDraftDiscard(
  userId: string,
  draftId: string,
  discard: () => Promise<void>,
): Promise<void> {
  const key = inFlightKey(userId, draftId);
  const task = discard().finally(() => {
    if (operations.get(key)?.promise === task) {
      operations.delete(key);
    }
  });
  operations.set(key, { kind: "discard", promise: task });
  return task;
}

function inFlightKey(userId: string, draftId: string): string {
  return `${userId}\u0000${draftId}`;
}

// Sin Web Locks no hay forma segura de coordinar las pestañas: se rechaza antes
// de leer o escribir el borrador en lugar de materializar sin exclusión.
function requireDraftTabLocks(): LockManager {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) {
    throw new NonRetryableSaveError(
      "This browser cannot safely materialize local drafts. Use a secure context in an up-to-date browser.",
    );
  }
  return locks;
}

// Reserva exclusiva entre pestañas por usuario y UUID. El Map `operations` solo
// evita solaparse dentro de esta instancia; otra pestaña puede materializar el
// mismo borrador y dejar un título viejo sobre la fila ya confirmada, así que
// la exclusión vive en el almacenamiento compartido del navegador y cubre toda
// la secuencia.
async function withDraftTabLock<T>(
  userId: string,
  draftId: string,
  task: () => Promise<T>,
): Promise<T> {
  const locks = requireDraftTabLocks();
  // lib.dom tipa request como Promise<T> con callback () => T, pero la API real
  // espera lo que devuelve el callback, así que T ya es el resultado de la tarea.
  return locks.request(
    `${TAB_LOCK_PREFIX}${inFlightKey(userId, draftId)}`,
    () => task(),
  ) as Promise<T>;
}

async function resolveDraftChain(
  userId: string,
  draftId: string,
): Promise<string[]> {
  const chain: string[] = [];
  const seen = new Set<string>();
  let currentId: string | null = draftId;

  while (currentId !== null) {
    if (seen.has(currentId)) {
      throw new NonRetryableSaveError(
        "The local draft has a cyclic parent relationship.",
      );
    }
    seen.add(currentId);
    const draft = await getLocalDraft(userId, currentId);
    if (!draft) {
      if (currentId === draftId) {
        throw new NonRetryableSaveError("Local draft not found.");
      }
      break;
    }
    chain.push(currentId);
    if (draft.status === "created") break;
    currentId = draft.parentId;
  }

  return chain.reverse();
}

function materializeDraft(
  userId: string,
  draftId: string,
): Promise<LocalDraft> {
  return withDraftTabLock(userId, draftId, () =>
    materializeDraftExclusive(userId, draftId),
  );
}

async function materializeDraftExclusive(
  userId: string,
  draftId: string,
): Promise<LocalDraft> {
  // Reclamar el borrador antes de llamar: si se pierde la respuesta, su intento
  // queda abierto y no se podrá descartar aunque otro se resuelva.
  let draft = await getLocalDraft(userId, draftId);
  if (!draft) {
    throw new NonRetryableSaveError("Local draft not found.");
  }
  if (draft.status === "created") return draft;
  const claimed = await setLocalDraftCreationState(userId, draftId, "creating");
  if (!claimed) {
    throw new NonRetryableSaveError("Local draft not found.");
  }
  if (claimed.status === "created") return claimed;
  draft = claimed;

  const result = await createDraftEntry({
    entryId: draft.id,
    parentId: draft.parentId,
    seedYdoc: encodeBase64(draft.seedYdoc),
  });
  if (!result.ok) {
    if (result.rowAbsent) {
      // Libera solo este intento; si otro sigue abierto, el borrador sigue
      // protegido contra el descarte.
      await setLocalDraftCreationState(
        userId,
        draft.id,
        "local",
        draft.creationAttempt,
      );
    }
    throw new NonRetryableSaveError(result.error);
  }

  while (true) {
    const serverTitle = draft.title || DEFAULT_SERVER_TITLE;
    const titleResult = await updateEntryTitle(draft.id, serverTitle);
    if (!titleResult.ok) {
      throw new NonRetryableSaveError(titleResult.error);
    }

    const created = await markLocalDraftCreated(
      userId,
      draft.id,
      draft.title,
    );
    if (created) return created;

    const refreshed = await getLocalDraft(userId, draft.id);
    if (!refreshed) {
      throw new NonRetryableSaveError("Local draft not found.");
    }
    if (refreshed.status === "created") return refreshed;
    draft = refreshed;
  }
}

function materializeSingleDraft(
  userId: string,
  draftId: string,
): Promise<LocalDraft> {
  const key = inFlightKey(userId, draftId);
  const existing = operations.get(key);
  if (existing?.kind === "materialize") return existing.promise;
  if (existing) {
    // El resultado de la otra operación no decide la nuestra: al terminar se
    // relee el almacenamiento para decidir con datos frescos.
    const retry = () => materializeSingleDraft(userId, draftId);
    return existing.promise.then(retry, retry);
  }

  const task = materializeDraft(userId, draftId).finally(() => {
    if (operations.get(key)?.promise === task) {
      operations.delete(key);
    }
  });
  operations.set(key, { kind: "materialize", promise: task });
  return task;
}

async function runMaterialization(
  userId: string,
  draftId: string,
): Promise<LocalDraft> {
  requireDraftTabLocks();
  const chain = await resolveDraftChain(userId, draftId);
  let result: LocalDraft | null = null;
  for (const currentId of chain) {
    result =
      currentId === draftId
        ? await materializeDraft(userId, currentId)
        : await materializeSingleDraft(userId, currentId);
  }
  if (!result) {
    throw new NonRetryableSaveError("Local draft not found.");
  }
  return result;
}

export function materializeLocalDraft(
  userId: string,
  draftId: string,
): Promise<LocalDraft> {
  const key = inFlightKey(userId, draftId);
  const existing = operations.get(key);
  if (existing?.kind === "materialize") return existing.promise;
  if (existing) {
    const retry = () => materializeLocalDraft(userId, draftId);
    return existing.promise.then(retry, retry);
  }

  const task = runMaterialization(userId, draftId).finally(() => {
    if (operations.get(key)?.promise === task) {
      operations.delete(key);
    }
  });
  operations.set(key, { kind: "materialize", promise: task });
  return task;
}
