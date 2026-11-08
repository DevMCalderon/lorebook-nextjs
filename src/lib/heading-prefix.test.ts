import { describe, expect, it } from "vitest";
import type { Block } from "@blocknote/core";
import {
  addHeadingPrefixesToBlocks,
  collectBlockStates,
  containsPrefixedHeadingHtml,
  getHeadingPrefix,
  getInlineContentText,
  removeDuplicatedHeadingPrefix,
  withHeadingPrefix,
} from "./heading-prefix";

function makeBlock(
  id: string,
  type: string,
  content: unknown,
  children: Block[] = [],
  props: Record<string, unknown> = {},
): Block {
  return {
    id,
    type,
    props,
    content,
    children,
  } as unknown as Block;
}

function makeHeading(
  id: string,
  level: number,
  content: unknown,
  children: Block[] = [],
): Block {
  return makeBlock(id, "heading", content, children, { level });
}

describe("getHeadingPrefix", function () {
  it("returns one # per level followed by a space", function () {
    expect(getHeadingPrefix(1)).toBe("# ");
    expect(getHeadingPrefix(3)).toBe("### ");
    expect(getHeadingPrefix(6)).toBe("###### ");
  });

  it("clamps levels outside the supported range", function () {
    expect(getHeadingPrefix(0)).toBe("# ");
    expect(getHeadingPrefix(9)).toBe("###### ");
  });
});

describe("getInlineContentText", function () {
  it("joins text and link content", function () {
    const content = [
      { type: "text", text: "# ", styles: {} },
      {
        type: "link",
        href: "https://example.com",
        content: [{ type: "text", text: "Title", styles: {} }],
      },
    ] as never;

    expect(getInlineContentText(content)).toBe("# Title");
  });
});

describe("withHeadingPrefix", function () {
  it("adds the prefix to a heading without one", function () {
    const block = makeHeading("heading", 2, [
      { type: "text", text: "Title", styles: {} },
    ]);

    expect(withHeadingPrefix(block).content).toEqual([
      { type: "text", text: "## ", styles: {} },
      { type: "text", text: "Title", styles: {} },
    ]);
  });

  it("leaves a heading that already has the expected prefix", function () {
    const block = makeHeading("heading", 1, [
      { type: "text", text: "# Title", styles: {} },
    ]);

    expect(withHeadingPrefix(block)).toBe(block);
  });

  it("does not duplicate a prefix split across inline content", function () {
    const block = makeHeading("heading", 1, [
      { type: "text", text: "", styles: {} },
      { type: "text", text: "# Title", styles: {} },
    ]);

    expect(withHeadingPrefix(block)).toBe(block);
  });

  it("removes a prefix that has leading whitespace", function () {
    const block = makeHeading("heading", 1, [
      { type: "text", text: " # Title", styles: {} },
    ]);

    expect(withHeadingPrefix(block).content).toEqual([
      { type: "text", text: "# ", styles: {} },
      { type: "text", text: "Title", styles: {} },
    ]);
  });

  it("replaces a prefix from a different level", function () {
    const block = makeHeading("heading", 2, [
      { type: "text", text: "# Title", styles: {} },
    ]);

    expect(withHeadingPrefix(block).content).toEqual([
      { type: "text", text: "## ", styles: {} },
      { type: "text", text: "Title", styles: {} },
    ]);
  });

  it("keeps the styles of the existing title", function () {
    const block = makeHeading("heading", 1, [
      { type: "text", text: "Title", styles: { bold: true } },
    ]);

    expect(withHeadingPrefix(block).content).toEqual([
      { type: "text", text: "# ", styles: {} },
      { type: "text", text: "Title", styles: { bold: true } },
    ]);
  });

  it("adds the prefix to an empty heading", function () {
    const block = makeHeading("heading", 1, []);

    expect(withHeadingPrefix(block).content).toEqual([
      { type: "text", text: "# ", styles: {} },
    ]);
  });

  it("does not change non-heading blocks", function () {
    const block = makeBlock("paragraph", "paragraph", [
      { type: "text", text: "Title", styles: {} },
    ]);

    expect(withHeadingPrefix(block)).toBe(block);
  });
});

describe("addHeadingPrefixesToBlocks", function () {
  it("normalizes headings at every nesting level", function () {
    const child = makeHeading("child", 2, [
      { type: "text", text: "Child", styles: {} },
    ]);
    const parent = makeHeading(
      "parent",
      1,
      [{ type: "text", text: "Parent", styles: {} }],
      [child],
    );

    const [normalizedParent] = addHeadingPrefixesToBlocks([parent]);

    expect(normalizedParent.content).toEqual([
      { type: "text", text: "# ", styles: {} },
      { type: "text", text: "Parent", styles: {} },
    ]);
    expect(normalizedParent.children[0].content).toEqual([
      { type: "text", text: "## ", styles: {} },
      { type: "text", text: "Child", styles: {} },
    ]);
  });
});

describe("removeDuplicatedHeadingPrefix", function () {
  it("removes the duplicated prefix from heading lines", function () {
    expect(removeDuplicatedHeadingPrefix("# # Title\n## ## Subtitle")).toBe(
      "# Title\n## Subtitle",
    );
  });

  it("leaves headings that are not duplicated", function () {
    expect(removeDuplicatedHeadingPrefix("# Title\n## Subtitle")).toBe(
      "# Title\n## Subtitle",
    );
  });

  it("does not touch fenced code blocks", function () {
    const markdown = "```\n# # Not a heading\n```";

    expect(removeDuplicatedHeadingPrefix(markdown)).toBe(markdown);
  });
});

describe("containsPrefixedHeadingHtml", function () {
  it("detects headings whose text starts with a prefix", function () {
    expect(containsPrefixedHeadingHtml("<h1># Title</h1>")).toBe(true);
    expect(
      containsPrefixedHeadingHtml("<h2 class=\"x\"><span>## Title</span></h2>"),
    ).toBe(true);
  });

  it("ignores headings without a prefix and plain paragraphs", function () {
    expect(containsPrefixedHeadingHtml("<h1>Title</h1>")).toBe(false);
    expect(containsPrefixedHeadingHtml("<p># Title</p>")).toBe(false);
  });
});

describe("collectBlockStates", function () {
  it("collects headings and paragraphs at every nesting level", function () {
    const child = makeHeading("child", 2, []);
    const parent = makeBlock(
      "parent",
      "paragraph",
      [],
      [child],
    );

    expect(collectBlockStates([parent])).toEqual(
      new Map([
        ["parent", { type: "paragraph", level: undefined }],
        ["child", { type: "heading", level: 2 }],
      ]),
    );
  });
});
