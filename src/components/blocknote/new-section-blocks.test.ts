// Pruebas de los bloques que componen la sección nueva insertada al inicio
// de una entry.
import { describe, expect, it } from "vitest";
import { getHeadingPrefix } from "@/lib/heading-prefix";
import { createNewSectionBlocks } from "./new-section-blocks";

describe("createNewSectionBlocks", function () {
  it("starts with an empty level 4 heading that keeps the markdown prefix", function () {
    const [heading] = createNewSectionBlocks();

    expect(heading).toEqual({
      type: "heading",
      props: { level: 4 },
      content: getHeadingPrefix(4),
    });
    expect(heading.content).toBe("#### ");
  });

  it("follows the heading with an empty paragraph for the section content", function () {
    const [, paragraph] = createNewSectionBlocks();

    expect(paragraph).toEqual({ type: "paragraph", content: "" });
  });

  it("returns two blocks without ids so BlockNote generates them on insert", function () {
    const blocks = createNewSectionBlocks();

    expect(blocks).toHaveLength(2);
    expect(blocks.every((block) => block.id === undefined)).toBe(true);
  });
});
