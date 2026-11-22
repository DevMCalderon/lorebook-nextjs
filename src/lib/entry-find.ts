import type { BlockNoteEditor } from "@blocknote/core";

import { findTextMatches, type TextMatch } from "./entry-search";

export type FindMatch = {
  from: number;
  to: number;
};

export type TextRun = {
  text: string;
  positions: number[];
};

// Convierte los índices de un texto plano a posiciones de ProseMirror.
export function mapMatchesToRanges(
  run: TextRun,
  matches: TextMatch[],
): FindMatch[] {
  return matches.map((match) => ({
    from: run.positions[match.start],
    to: run.positions[match.end - 1] + 1,
  }));
}

// Recorre cada bloque de texto por separado: una coincidencia nunca cruza de
// un bloque a otro, así que reemplazarla conserva la estructura del documento.
export function collectFindMatches(
  prosemirrorDocument: BlockNoteEditor["prosemirrorState"]["doc"],
  term: string,
): FindMatch[] {
  const matches: FindMatch[] = [];

  prosemirrorDocument.descendants((node, position) => {
    if (!node.isTextblock) return true;

    const contentStart = position + 1;
    const positions: number[] = [];
    let text = "";

    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        for (let index = 0; index < child.text.length; index += 1) {
          text += child.text[index];
          positions.push(contentStart + offset + index);
        }
        return;
      }

      // Un salto de línea cuenta como un carácter y ocupa una posición.
      if (child.type.name === "hardBreak") {
        text += "\n";
        positions.push(contentStart + offset);
      }
    });

    matches.push(
      ...mapMatchesToRanges({ text, positions }, findTextMatches(text, term)),
    );

    return false;
  });

  return matches;
}
