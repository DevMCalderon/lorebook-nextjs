"use client";

// Descarta un borrador que aún no existe en servidor: los metadatos son el
// punto de confirmación y la persistencia Yjs se limpia después por UUID.
import { deleteLocalEntryPersistence } from "@/lib/collaboration/client-session";
import { deleteLocalDraft, getLocalDraft } from "@/lib/local-drafts";
import { NonRetryableSaveError } from "@/lib/save-errors";
import { isLocalDraftMaterializing } from "./materialize-local-draft";

export async function discardLocalDraft(
  userId: string,
  draftId: string,
): Promise<void> {
  if (isLocalDraftMaterializing(userId, draftId)) {
    throw new NonRetryableSaveError(
      "The local draft is being created. Wait for it to finish before discarding it.",
    );
  }

  const draft = await getLocalDraft(userId, draftId);
  if (!draft) return;
  if (draft.status !== "local") {
    throw new NonRetryableSaveError(
      "A created entry must be deleted from the server, not discarded locally.",
    );
  }

  const deleted = await deleteLocalDraft(userId, draftId);
  if (!deleted) return;

  try {
    await deleteLocalEntryPersistence(draftId);
  } catch (error) {
    throw new NonRetryableSaveError(
      "The local draft was removed, but its document could not be cleaned up.",
      error,
    );
  }
}
