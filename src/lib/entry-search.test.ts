import { describe, expect, it } from "vitest";
import { buildSnippet, normalizeSearchTerm } from "./entry-search";

describe("normalizeSearchTerm", function () {
  it("lowercases, trims and removes diacritics", function () {
    expect(normalizeSearchTerm("  CAFÉ Crème  ")).toBe("cafe creme");
  });

  it("keeps non-latin characters untouched", function () {
    expect(normalizeSearchTerm("Ægir")).toBe("ægir");
  });
});

describe("buildSnippet", function () {
  it("returns null when the term is empty or missing", function () {
    expect(buildSnippet("The warm café", "   ")).toBeNull();
    expect(buildSnippet("The warm café", "tea")).toBeNull();
  });

  it("matches case and accent insensitive and preserves the original text", function () {
    const snippet = buildSnippet("The old sailor drank a warm café.", "CAFE");

    expect(snippet).not.toBeNull();
    expect(snippet?.match).toBe("café");
    expect(snippet?.before).toBe("The old sailor drank a warm ");
    expect(snippet?.after).toBe(".");
  });

  it("returns the whole text without ellipsis when it is short", function () {
    const snippet = buildSnippet("café", "cafe");

    expect(snippet).toEqual({ before: "", match: "café", after: "" });
  });

  it("adds ellipsis and cuts on word boundaries when the text is long", function () {
    const plainText =
      "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod " +
      "tempor incididunt ut labore et dolore magna aliqua café ut enim ad minim " +
      "veniam quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea";

    const snippet = buildSnippet(plainText, "cafe");

    expect(snippet).not.toBeNull();
    expect(snippet?.match).toBe("café");
    expect(snippet?.before.startsWith("…")).toBe(true);
    expect(snippet?.before.endsWith(" ")).toBe(true);
    expect(snippet?.after.startsWith(" ")).toBe(true);
    expect(snippet?.after.endsWith("…")).toBe(true);
    expect(`${snippet?.before}${snippet?.match}${snippet?.after}`).not.toContain(
      "  ",
    );
  });

  it("collapses newlines and repeated whitespace", function () {
    const snippet = buildSnippet("Line one\n\nline two   café\nline three", "cafe");

    expect(snippet?.before).toBe("Line one line two ");
    expect(snippet?.after).toBe(" line three");
  });

  it("uses the first occurrence when the term appears several times", function () {
    const snippet = buildSnippet("café and later another café", "cafe");

    expect(snippet?.match).toBe("café");
    expect(snippet?.after).toBe(" and later another café");
  });
});
