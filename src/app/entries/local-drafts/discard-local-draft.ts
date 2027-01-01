"use client";

// Descarta un borrador que aún no existe en servidor: comparte con la
// materialización una reserva exclusiva por borrador durante toda la
// operación; los metadatos son el punto de confirmación y la persistencia
// Yjs se limpia después por UUID.
import { deleteLocalEntryPersistence } from "@/lib/collaboration/client-session";
import { deleteLocalDraft, getLocalDraft } from "@/lib/local-drafts";
import { NonRetryableSaveError } from "@/lib/save-errors";
import {
  getLocalDraftOperation,
  startLocalDraftDiscard,
} from "./materialize-local-draft";

async function discardDraft(userId: string, draftId: string): Promise<void> {
  const draft = await getLocalDraft(userId, draftId);
  if (!draft) return;
  if (draft.status === "creating") {
    throw new NonRetryableSaveError(
      "The entry may already exist on the server. Finish creating it before discarding it.",
    );
  }
  if (draft.status === "created") {
    throw new NonRetryableSaveError(
      "A created entry must be deleted from the server, not discarded locally.",
    );
  }

  const deleted = await deleteLocalDraft(userId, draftId);
  if (!deleted) {
    // Otra pestaña pudo cambiar el estado entre la lectura y el borrado.
    if (await getLocalDraft(userId, draftId)) {
      throw new NonRetryableSaveError(
        "The local draft changed and could not be discarded.",
      );
    }
    return;
  }

  try {
    await deleteLocalEntryPersistence(draftId);
  } catch (error) {
    throw new NonRetryableSaveError(
      "The local draft was removed, but its document could not be cleaned up.",
      error,
    );
  }
}

export async function discardLocalDraft(
  userId: string,
  draftId: string,
): Promise<void> {
  const existing = getLocalDraftOperation(userId, draftId);
  if (existing?.kind === "materialize") {
    throw new NonRetryableSaveError(
      "The local draft is being created. Wait for it to finish before discarding it.",
    );
  }
  if (existing) {
    const retry = () => discardLocalDraft(userId, draftId);
    return existing.promise.then(retry, retry);
  }
  return startLocalDraftDiscard(userId, draftId, () =>
    discardDraft(userId, draftId),
  );
}
