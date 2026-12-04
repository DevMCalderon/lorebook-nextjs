import { describe, expect, it } from "vitest";
import { normalizeFragmentTitle, normalizeSceneName } from "./scene-names";

// El límite vive en el módulo; aquí se repite a propósito para que cambiarlo
// obligue a actualizar la prueba.
const NAME_MAX_LENGTH = 200;

describe("normalizeSceneName", () => {
  it("falls back to Untitled for an empty name", () => {
    expect(normalizeSceneName("")).toBe("Untitled");
  });

  it("falls back to Untitled for a whitespace-only name", () => {
    expect(normalizeSceneName("   ")).toBe("Untitled");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeSceneName("  First scene  ")).toBe("First scene");
  });

  it("keeps a name at the length limit", () => {
    const name = "a".repeat(NAME_MAX_LENGTH);

    expect(normalizeSceneName(name)).toBe(name);
  });

  it("falls back to Untitled when the name exceeds the limit", () => {
    // Comportamiento actual: el nombre se descarta entero en lugar de
    // truncarse. Cambiarlo es una decisión de producto aparte.
    expect(normalizeSceneName("a".repeat(NAME_MAX_LENGTH + 1))).toBe(
      "Untitled",
    );
  });
});

describe("normalizeFragmentTitle", () => {
  it("keeps an empty title as an empty string", () => {
    expect(normalizeFragmentTitle("")).toBe("");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeFragmentTitle("  Opening  ")).toBe("Opening");
  });

  it("keeps a title at the length limit", () => {
    const title = "a".repeat(NAME_MAX_LENGTH);

    expect(normalizeFragmentTitle(title)).toBe(title);
  });

  it("returns an empty string when the title exceeds the limit", () => {
    // Mismo comportamiento actual que en los nombres de escena.
    expect(normalizeFragmentTitle("a".repeat(NAME_MAX_LENGTH + 1))).toBe("");
  });
});
