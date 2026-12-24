import type { Block } from "@blocknote/core";
import { BlockNoteEditor } from "@blocknote/core";
import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { entryEditorSchema } from "@/components/entry-editor-schema";
import { FRAGMENT_TEXT_MAX_LENGTH } from "@/lib/fragments";
import {
  applyYjsUpdate,
  encodeYjsDiff,
  encodeYjsState,
  encodeYjsStateVector,
  getYDocFragmentText,
  getYDocPlainText,
  readYDocBlocks,
  seedYDocFromBlocks,
} from "./yjs-document";

const defaultParagraphProps = {
  backgroundColor: "default",
  textColor: "default",
  textAlignment: "left",
} as const;

function createEditor(): BlockNoteEditor {
  return BlockNoteEditor.create({ schema: entryEditorSchema });
}

function paragraph(text: string, children: Block[] = []): Block {
  return {
    id: `paragraph-${text}`,
    type: "paragraph",
    props: { ...defaultParagraphProps },
    content: [{ type: "text", text, styles: {} }],
    children,
  };
}

function heading(level: number, text: string): Block {
  return {
    id: `heading-${text}`,
    type: "heading",
    props: {
      ...defaultParagraphProps,
      level,
      isToggleable: false,
    },
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}

function getFirstBlockText(blocks: Block[]): string {
  const content = blocks[0]?.content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => ("text" in item ? item.text : ""))
    .join("");
}

describe("seedYDocFromBlocks", () => {
  it("creates an empty document from empty blocks", () => {
    const editor = createEditor();
    const doc = seedYDocFromBlocks(editor, []);

    expect(readYDocBlocks(editor, doc)).toEqual([]);
    expect(getYDocPlainText(editor, doc)).toBe("");
  });

  it("round-trips paragraphs, links and nested blocks", () => {
    const editor = createEditor();
    const blocks: Block[] = [
      {
        id: "link-block",
        type: "paragraph",
        props: { ...defaultParagraphProps },
        content: [
          {
            type: "link",
            href: "https://example.com",
            content: [{ type: "text", text: "Enlace", styles: {} }],
          },
        ],
        children: [paragraph("Hijo ñandú 🚀")],
      },
    ];

    const result = readYDocBlocks(editor, seedYDocFromBlocks(editor, blocks));

    expect(result).toHaveLength(1);
    expect(result[0].content).toEqual([
      {
        type: "link",
        href: "https://example.com",
        content: [{ type: "text", text: "Enlace", styles: {} }],
      },
    ]);
    expect(result[0].children).toHaveLength(1);
    expect(getFirstBlockText(result[0].children)).toBe("Hijo ñandú 🚀");
  });

  it("applies the heading prefix once when seeding", () => {
    const editor = createEditor();
    const doc = seedYDocFromBlocks(editor, [heading(2, "Título")]);

    expect(getFirstBlockText(readYDocBlocks(editor, doc))).toBe("## Título");
  });

  it("does not duplicate a heading prefix that already exists", () => {
    const editor = createEditor();
    const doc = seedYDocFromBlocks(editor, [heading(3, "### Título")]);

    expect(getFirstBlockText(readYDocBlocks(editor, doc))).toBe("### Título");
  });

  it("derives plain text from nested blocks", () => {
    const editor = createEditor();
    const doc = seedYDocFromBlocks(editor, [
      paragraph("Padre", [paragraph("Hijo")]),
    ]);

    expect(getYDocPlainText(editor, doc)).toBe("Padre Hijo");
  });
});

describe("getYDocFragmentText", () => {
  it("truncates to the fragment search limit", () => {
    const editor = createEditor();
    const longText = "a".repeat(FRAGMENT_TEXT_MAX_LENGTH + 100);
    const doc = seedYDocFromBlocks(editor, [paragraph(longText)]);

    expect(getYDocPlainText(editor, doc)).toHaveLength(
      FRAGMENT_TEXT_MAX_LENGTH + 100,
    );
    expect(getYDocFragmentText(editor, doc)).toHaveLength(
      FRAGMENT_TEXT_MAX_LENGTH,
    );
  });
});

describe("Yjs updates", () => {
  it("merges concurrent edits from two documents", () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    docA.getText("notes").insert(0, "A");
    docB.getText("notes").insert(0, "B");

    const updateA = encodeYjsState(docA);
    const updateB = encodeYjsState(docB);

    applyYjsUpdate(docA, updateB);
    applyYjsUpdate(docB, updateA);

    const merged = docA.getText("notes").toString();
    expect(merged).toBe(docB.getText("notes").toString());
    expect(merged).toContain("A");
    expect(merged).toContain("B");
  });

  it("sends only missing updates for a known state vector", () => {
    const source = new Y.Doc();
    source.getText("notes").insert(0, "hola");
    const target = new Y.Doc();
    const stateVector = encodeYjsStateVector(target);

    const diff = encodeYjsDiff(source, stateVector);
    applyYjsUpdate(target, diff);

    expect(target.getText("notes").toString()).toBe("hola");
  });

  it("is idempotent when the same update is applied twice", () => {
    const source = new Y.Doc();
    source.getText("notes").insert(0, "hola");
    const update = encodeYjsState(source);
    const target = new Y.Doc();

    applyYjsUpdate(target, update);
    applyYjsUpdate(target, update);

    expect(target.getText("notes").toString()).toBe("hola");
  });
});
