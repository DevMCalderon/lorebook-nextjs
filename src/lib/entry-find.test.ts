import { describe, expect, it } from "vitest";

import { findTextMatches } from "./entry-search";
import { mapMatchesToRanges } from "./entry-find";

describe("mapMatchesToRanges", function () {
  it("maps text offsets to ProseMirror positions", function () {
    const run = { text: "ab\ncd", positions: [10, 11, 12, 13, 14] };

    expect(
      mapMatchesToRanges(run, findTextMatches(run.text, "b\nc")),
    ).toEqual([{ from: 11, to: 14 }]);
  });

  it("returns one range per match", function () {
    const run = {
      text: "alpha alpha",
      positions: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    };

    expect(
      mapMatchesToRanges(run, findTextMatches(run.text, "alpha")),
    ).toEqual([
      { from: 2, to: 7 },
      { from: 8, to: 13 },
    ]);
  });
});
