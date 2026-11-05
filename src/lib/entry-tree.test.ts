import { describe, expect, it } from "vitest";
import { getAncestorIds, type EntryListItem } from "./entry-tree";

function makeEntry(id: string, parentId: string | null = null): EntryListItem {
  return {
    id,
    name: id,
    type: "character",
    parentId,
    updatedAt: new Date(0),
  };
}

describe("getAncestorIds", function () {
  it("returns every ancestor up to the root", function () {
    const entries = [
      makeEntry("root"),
      makeEntry("child", "root"),
      makeEntry("grandchild", "child"),
      makeEntry("other"),
    ];

    expect(getAncestorIds(entries, "grandchild")).toEqual(
      new Set(["child", "root"]),
    );
  });

  it("returns an empty set for a root entry", function () {
    const entries = [makeEntry("root"), makeEntry("child", "root")];

    expect(getAncestorIds(entries, "root")).toEqual(new Set());
  });

  it("returns an empty set when the entry does not exist", function () {
    expect(getAncestorIds([makeEntry("root")], "missing")).toEqual(new Set());
  });

  it("stops when the parent chain has a cycle", function () {
    const entries = [makeEntry("a", "b"), makeEntry("b", "a")];

    expect(getAncestorIds(entries, "a")).toEqual(new Set(["b"]));
  });
});
