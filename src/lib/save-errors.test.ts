// Pruebas de la clasificación compartida de errores de guardado.
import { describe, expect, it } from "vitest";
import { isRetryableSaveError, NonRetryableSaveError } from "./save-errors";

describe("save errors", () => {
  it("keeps transient and unknown errors retryable", () => {
    expect(isRetryableSaveError(new Error("Offline"))).toBe(true);
    expect(isRetryableSaveError("Unexpected failure")).toBe(true);
    expect(isRetryableSaveError(null)).toBe(true);
    expect(isRetryableSaveError(undefined)).toBe(true);
    expect(isRetryableSaveError("")).toBe(true);
  });

  it("classifies a non-retryable save error as definitive", () => {
    expect(
      isRetryableSaveError(new NonRetryableSaveError("Scene not found.")),
    ).toBe(false);
  });
});
