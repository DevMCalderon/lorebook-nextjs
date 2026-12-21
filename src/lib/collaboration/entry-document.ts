// Conversión entre bloques de BlockNote y el Y.Doc de una entry. Se usa tanto
// al sembrar documentos nuevos como al derivar content/plainText en el servidor.
import { BlockNoteEditor, type Block } from "@blocknote/core";
import { entryEditorSchema } from "@/components/entry-editor-schema";
import { blocksToPlainText } from "@/lib/blocks";
import * as Y from "yjs";
import {
  DEFAULT_DOCUMENT_FRAGMENT,
  applyYjsUpdate,
  encodeYjsState,
  readYDocBlocks,
  seedYDocFromBlocks,
  toBinaryBytes,
} from "./yjs-document";

export type EntryDocumentState = {
  doc: Y.Doc;
  blocks: Block[];
  plainText: string;
};

export function createEntryDocumentEditor(): BlockNoteEditor {
  return BlockNoteEditor.create({ schema: entryEditorSchema });
}

export function seedEntryDocument(
  blocks: Block[],
  fragmentName: string = DEFAULT_DOCUMENT_FRAGMENT,
): EntryDocumentState & { ydoc: Uint8Array<ArrayBuffer> } {
  const editor = createEntryDocumentEditor();
  const doc = seedYDocFromBlocks(editor, blocks, fragmentName);
  const normalizedBlocks = readYDocBlocks(editor, doc, fragmentName);

  return {
    doc,
    blocks: normalizedBlocks,
    plainText: blocksToPlainText(normalizedBlocks),
    ydoc: encodeYjsState(doc),
  };
}

export function deriveEntryDocumentState(
  doc: Y.Doc,
  fragmentName: string = DEFAULT_DOCUMENT_FRAGMENT,
): EntryDocumentState {
  const editor = createEntryDocumentEditor();
  const blocks = readYDocBlocks(editor, doc, fragmentName);

  return {
    doc,
    blocks,
    plainText: blocksToPlainText(blocks),
  };
}

export function createEntryYDocFromState(ydoc: Uint8Array): Y.Doc {
  const doc = new Y.Doc();
  applyYjsUpdate(doc, ydoc);
  return doc;
}

export function loadEntryDocument(
  ydoc: Uint8Array,
  fragmentName: string = DEFAULT_DOCUMENT_FRAGMENT,
): EntryDocumentState & { ydoc: Uint8Array<ArrayBuffer> } {
  const doc = createEntryYDocFromState(ydoc);

  return {
    ...deriveEntryDocumentState(doc, fragmentName),
    ydoc: toBinaryBytes(ydoc),
  };
}

export function createEmptyStateVector(): Uint8Array<ArrayBuffer> {
  const doc = new Y.Doc();
  const stateVector = Y.encodeStateVector(doc);
  doc.destroy();
  return toBinaryBytes(stateVector);
}
