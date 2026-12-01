import { describe, expect, it } from "vitest";
import { getSafeRedirectPath } from "./safe-redirect";

describe("getSafeRedirectPath", () => {
  it("keeps internal paths", () => {
    expect(getSafeRedirectPath("/entries/123")).toBe("/entries/123");
    expect(
      getSafeRedirectPath("/entries/123/scenes/456?tab=fragments"),
    ).toBe("/entries/123/scenes/456?tab=fragments");
  });

  it("rejects absolute and protocol-relative URLs", () => {
    expect(getSafeRedirectPath("https://evil.example")).toBe("/");
    expect(getSafeRedirectPath("//evil.example")).toBe("/");
    expect(getSafeRedirectPath("/\\evil.example")).toBe("/");
  });

  it("rejects empty or non-path values", () => {
    expect(getSafeRedirectPath("")).toBe("/");
    expect(getSafeRedirectPath("entries")).toBe("/");
    expect(getSafeRedirectPath(null)).toBe("/");
    expect(getSafeRedirectPath(undefined)).toBe("/");
    expect(getSafeRedirectPath(42)).toBe("/");
  });

  it("uses the provided fallback", () => {
    expect(getSafeRedirectPath("https://evil.example", "/signin")).toBe(
      "/signin",
    );
  });
});
