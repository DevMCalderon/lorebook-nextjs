import type { Block } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { FRAGMENT_TEXT_MAX_LENGTH, getFragmentPlainText } from "./fragments";

function paragraph(text: string, children: Block[] = []): Block {
  return {
    id: text,
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text, styles: {} }],
    children,
  };
}

describe("getFragmentPlainText", () => {
  it("joins the text of every block", () => {
    expect(
      getFragmentPlainText([paragraph("First"), paragraph("Second")]),
    ).toBe("First Second");
  });

  it("includes nested block text", () => {
    expect(
      getFragmentPlainText([paragraph("Parent", [paragraph("Child")])]),
    ).toBe("Parent Child");
  });

  it("returns an empty string when there are no blocks", () => {
    expect(getFragmentPlainText([])).toBe("");
  });

  it("truncates text to the fragment limit", () => {
    const longText = "a".repeat(FRAGMENT_TEXT_MAX_LENGTH + 50);
    const result = getFragmentPlainText([paragraph(longText)]);

    expect(result).toHaveLength(FRAGMENT_TEXT_MAX_LENGTH);
    expect(result).toBe("a".repeat(FRAGMENT_TEXT_MAX_LENGTH));
  });
});
