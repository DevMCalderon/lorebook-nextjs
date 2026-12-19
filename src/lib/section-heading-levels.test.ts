// Pruebas de los niveles de heading que puede elegir el usuario para la
// sección nueva, incluida la validación que comparten cliente y servidor.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SECTION_HEADING_LEVEL,
  SECTION_HEADING_LEVELS,
  getSectionHeadingLabel,
  isSectionHeadingLevel,
  sectionHeadingLevelSchema,
} from "./section-heading-levels";

describe("SECTION_HEADING_LEVELS", function () {
  it("offers every level the editor supports", function () {
    expect(SECTION_HEADING_LEVELS).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("keeps level 4 as the default to preserve the current behavior", function () {
    expect(DEFAULT_SECTION_HEADING_LEVEL).toBe(4);
  });
});

describe("sectionHeadingLevelSchema", function () {
  it("accepts the whole supported range", function () {
    for (const level of SECTION_HEADING_LEVELS) {
      expect(sectionHeadingLevelSchema.parse(level)).toBe(level);
    }
  });

  it("rejects levels outside the range and non-integers", function () {
    expect(sectionHeadingLevelSchema.safeParse(0).success).toBe(false);
    expect(sectionHeadingLevelSchema.safeParse(7).success).toBe(false);
    expect(sectionHeadingLevelSchema.safeParse(4.5).success).toBe(false);
    expect(sectionHeadingLevelSchema.safeParse(Number.NaN).success).toBe(false);
  });

  it("rejects values that are not numbers", function () {
    expect(sectionHeadingLevelSchema.safeParse("4").success).toBe(false);
    expect(sectionHeadingLevelSchema.safeParse(null).success).toBe(false);
    expect(sectionHeadingLevelSchema.safeParse(undefined).success).toBe(false);
  });
});

describe("isSectionHeadingLevel", function () {
  it("narrows valid levels", function () {
    expect(isSectionHeadingLevel(1)).toBe(true);
    expect(isSectionHeadingLevel(6)).toBe(true);
  });

  it("rejects anything else", function () {
    expect(isSectionHeadingLevel(0)).toBe(false);
    expect(isSectionHeadingLevel(7)).toBe(false);
    expect(isSectionHeadingLevel("4")).toBe(false);
    expect(isSectionHeadingLevel(null)).toBe(false);
  });
});

describe("getSectionHeadingLabel", function () {
  it("labels each level for the interface", function () {
    expect(getSectionHeadingLabel(1)).toBe("Heading 1");
    expect(getSectionHeadingLabel(4)).toBe("Heading 4");
    expect(getSectionHeadingLabel(6)).toBe("Heading 6");
  });
});
