import { describe, expect, it } from "vitest";
import {
  ENTRY_TITLE_TOO_LONG_MESSAGE,
  MAX_ENTRY_TITLE_LENGTH,
  isEntryTitleWithinLimit,
} from "./entry-title";

// El límite vive en el módulo; aquí se repite a propósito para que cambiarlo
// obligue a actualizar la prueba.
const TITLE_MAX_LENGTH = 100;

describe("entry title contract", () => {
  it("uses a 100 character limit", () => {
    expect(MAX_ENTRY_TITLE_LENGTH).toBe(TITLE_MAX_LENGTH);
    expect(ENTRY_TITLE_TOO_LONG_MESSAGE).toContain(String(TITLE_MAX_LENGTH));
  });

  it("accepts empty and exact-limit titles", () => {
    expect(isEntryTitleWithinLimit("")).toBe(true);
    expect(isEntryTitleWithinLimit("a".repeat(TITLE_MAX_LENGTH))).toBe(true);
  });

  it("rejects titles over the limit", () => {
    expect(isEntryTitleWithinLimit("a".repeat(TITLE_MAX_LENGTH + 1))).toBe(
      false,
    );
  });

  it("counts non-BMP characters as one character each", () => {
    expect(
      isEntryTitleWithinLimit("\u{20000}".repeat(TITLE_MAX_LENGTH)),
    ).toBe(true);
    expect(
      isEntryTitleWithinLimit("\u{20000}".repeat(TITLE_MAX_LENGTH + 1)),
    ).toBe(false);
  });
});
