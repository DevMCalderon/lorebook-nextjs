// Pruebas de los bloques que componen la sección nueva insertada al inicio
// de una entry, para cada nivel de heading que el usuario puede elegir.
import { describe, expect, it } from "vitest";
import { getHeadingPrefix } from "@/lib/heading-prefix";
import { SECTION_HEADING_LEVELS } from "@/lib/section-heading-levels";
import { createNewSectionBlocks } from "./new-section-blocks";

describe("createNewSectionBlocks", function () {
  it("starts with an empty heading at the requested level", function () {
    for (const level of SECTION_HEADING_LEVELS) {
      const [heading] = createNewSectionBlocks(level);

      expect(heading).toEqual({
        type: "heading",
        props: { level },
        content: getHeadingPrefix(level),
      });
    }
  });

  it("keeps the default level's markdown prefix", function () {
    const [heading] = createNewSectionBlocks(4);

    expect(heading.content).toBe("#### ");
  });

  it("follows the heading with an empty paragraph for the section content", function () {
    const [, paragraph] = createNewSectionBlocks(2);

    expect(paragraph).toEqual({ type: "paragraph", content: "" });
  });

  it("returns two blocks without ids so BlockNote generates them on insert", function () {
    const blocks = createNewSectionBlocks(1);

    expect(blocks).toHaveLength(2);
    expect(blocks.every((block) => block.id === undefined)).toBe(true);
  });
});
