// Estado Yjs de un documento colaborativo: semilla desde bloques, aplicación de
// deltas y derivación de bloques/texto. No conoce transporte ni interfaz.
import type { Block, BlockNoteEditor } from "@blocknote/core";
import { blocksToYDoc, yDocToBlocks } from "@blocknote/core/yjs";
import * as Y from "yjs";
import { blocksToPlainText } from "@/lib/blocks";
import { FRAGMENT_TEXT_MAX_LENGTH } from "@/lib/fragments";
import { addHeadingPrefixesToBlocks } from "@/lib/heading-prefix";

export const DEFAULT_DOCUMENT_FRAGMENT = "document";

// La normalización de encabezados se aplica solo al sembrar: si se ejecuta
// también en cambios remotos, dos clientes pueden duplicar el prefijo "# ".
export function seedYDocFromBlocks(
  editor: BlockNoteEditor,
  blocks: Block[],
  fragmentName: string = DEFAULT_DOCUMENT_FRAGMENT,
): Y.Doc {
  return blocksToYDoc(editor, addHeadingPrefixesToBlocks(blocks), fragmentName);
}

export function applyYjsUpdate(doc: Y.Doc, update: Uint8Array): void {
  Y.applyUpdate(doc, update);
}

// Prisma tipa los Bytes como Uint8Array<ArrayBuffer>; copiamos para no
// depender del buffer interno que devuelve Yjs.
export function toBinaryBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy;
}

export function encodeYjsState(doc: Y.Doc): Uint8Array<ArrayBuffer> {
  return toBinaryBytes(Y.encodeStateAsUpdate(doc));
}

export function encodeYjsStateVector(doc: Y.Doc): Uint8Array<ArrayBuffer> {
  return toBinaryBytes(Y.encodeStateVector(doc));
}

export function encodeYjsDiff(
  doc: Y.Doc,
  stateVector: Uint8Array,
): Uint8Array<ArrayBuffer> {
  return toBinaryBytes(Y.encodeStateAsUpdate(doc, stateVector));
}

export function readYDocBlocks(
  editor: BlockNoteEditor,
  doc: Y.Doc,
  fragmentName: string = DEFAULT_DOCUMENT_FRAGMENT,
): Block[] {
  return yDocToBlocks(editor, doc, fragmentName);
}

export function getYDocPlainText(
  editor: BlockNoteEditor,
  doc: Y.Doc,
  fragmentName: string = DEFAULT_DOCUMENT_FRAGMENT,
): string {
  return blocksToPlainText(readYDocBlocks(editor, doc, fragmentName));
}

export function getYDocFragmentText(
  editor: BlockNoteEditor,
  doc: Y.Doc,
  fragmentName: string = DEFAULT_DOCUMENT_FRAGMENT,
): string {
  return getYDocPlainText(editor, doc, fragmentName).slice(
    0,
    FRAGMENT_TEXT_MAX_LENGTH,
  );
}
