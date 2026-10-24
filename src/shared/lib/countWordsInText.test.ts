import { describe, expect, it } from "vitest";
import { countWordsInText } from "./countWordsInText";

describe("countWordsInText", function () {
  it("returns 0 for an empty string", function () {
    expect(countWordsInText("")).toBe(0);
  });

  it("returns 0 for a string with only spaces", function () {
    expect(countWordsInText("   ")).toBe(0);
  });

  it("counts words separated by one or many spaces", function () {
    expect(countWordsInText("the  dragon   sleeps")).toBe(3);
  });
});
