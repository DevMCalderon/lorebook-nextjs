// Verifica la siembra y derivación del documento Yjs de una entry usando
// BlockNote sin interfaz, incluyendo la normalización única de encabezados.
import type { Block } from "@blocknote/core";
import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import {
  createEntryYDocFromState,
  deriveEntryDocumentState,
  loadEntryDocument,
  seedEntryDocument,
} from "./entry-document";
import { DEFAULT_DOCUMENT_FRAGMENT } from "./yjs-document";

const defaultProps = {
  backgroundColor: "default",
  textColor: "default",
  textAlignment: "left",
} as const;

function paragraph(text: string, children: Block[] = []): Block {
  return {
    id: `paragraph-${text}`,
    type: "paragraph",
    props: { ...defaultProps },
    content: [{ type: "text", text, styles: {} }],
    children,
  };
}

function heading(level: number, text: string): Block {
  return {
    id: `heading-${text}`,
    type: "heading",
    props: { ...defaultProps, level, isToggleable: false },
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}

function getBlockText(blocks: Block[]): string {
  const content = blocks[0]?.content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => ("text" in item ? item.text : ""))
    .join("");
}

describe("seedEntryDocument", () => {
  it("normalizes headings once and derives plain text from them", () => {
    const seeded = seedEntryDocument([heading(2, "Título")]);

    expect(getBlockText(seeded.blocks)).toBe("## Título");
    expect(seeded.plainText).toBe("## Título");
    expect(seeded.ydoc.byteLength).toBeGreaterThan(0);
  });

  it("does not duplicate an existing heading prefix", () => {
    const seeded = seedEntryDocument([heading(3, "### Título")]);

    expect(getBlockText(seeded.blocks)).toBe("### Título");
    expect(seeded.plainText).toBe("### Título");
  });

  it("can be loaded back into a new Y.Doc with the same blocks and text", () => {
    const seeded = seedEntryDocument([
      paragraph("Padre", [paragraph("Hijo")]),
    ]);
    const loaded = loadEntryDocument(seeded.ydoc);

    expect(loaded.blocks).toEqual(seeded.blocks);
    expect(loaded.plainText).toBe("Padre Hijo");
    expect(loaded.ydoc).toEqual(seeded.ydoc);
  });
});

describe("deriveEntryDocumentState", () => {
  it("reflects changes made to the Y.Doc", () => {
    const seeded = seedEntryDocument([paragraph("Antes")]);
    const doc = createEntryYDocFromState(seeded.ydoc);
    const fragment = doc.getXmlFragment(DEFAULT_DOCUMENT_FRAGMENT);
    const blockGroup = fragment.get(0) as Y.XmlElement;
    const blockContainer = blockGroup.get(0) as Y.XmlElement;
    const paragraphNode = blockContainer.get(0) as Y.XmlElement;
    const text = paragraphNode.get(0) as Y.XmlText;

    text.insert(5, " y después");

    const derived = deriveEntryDocumentState(doc);
    expect(getBlockText(derived.blocks)).toBe("Antes y después");
    expect(derived.plainText).toBe("Antes y después");
    doc.destroy();
  });

  it("returns an empty document for an empty Y.Doc", () => {
    const doc = new Y.Doc();
    const derived = deriveEntryDocumentState(doc);

    expect(derived.blocks).toEqual([]);
    expect(derived.plainText).toBe("");
    doc.destroy();
  });
});

describe("createEntryYDocFromState", () => {
  it("rejects invalid state bytes", () => {
    expect(() => createEntryYDocFromState(new Uint8Array([255]))).toThrow();
  });
});
