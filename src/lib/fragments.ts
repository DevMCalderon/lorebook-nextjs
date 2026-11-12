import type { Block } from "@blocknote/core";
import { blocksToPlainText } from "@/lib/blocks";

// textFragment es un resumen de búsqueda: el documento completo vive en
// Fragment.content, así que aquí solo guardamos los primeros caracteres.
export const FRAGMENT_TEXT_MAX_LENGTH = 10000;

export function getFragmentPlainText(blocks: Block[]): string {
  return blocksToPlainText(blocks).slice(0, FRAGMENT_TEXT_MAX_LENGTH);
}
