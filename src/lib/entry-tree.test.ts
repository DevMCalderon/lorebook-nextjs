import { describe, expect, it } from "vitest";
import {
  getAncestorIds,
  getDescendantIds,
  type EntryListItem,
} from "./entry-tree";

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

describe("getDescendantIds", function () {
  it("returns every child and grandchild", function () {
    const entries = [
      makeEntry("root"),
      makeEntry("child", "root"),
      makeEntry("grandchild", "child"),
      makeEntry("other"),
    ];

    expect(getDescendantIds(entries, "root")).toEqual(
      new Set(["child", "grandchild"]),
    );
  });

  it("does not include entries from sibling branches", function () {
    const entries = [
      makeEntry("root"),
      makeEntry("child-a", "root"),
      makeEntry("child-b", "root"),
      makeEntry("grandchild-a", "child-a"),
    ];

    expect(getDescendantIds(entries, "child-a")).toEqual(
      new Set(["grandchild-a"]),
    );
  });

  it("returns an empty set for an entry without children", function () {
    const entries = [makeEntry("root"), makeEntry("child", "root")];

    expect(getDescendantIds(entries, "child")).toEqual(new Set());
  });

  it("does not loop forever when the tree has a cycle", function () {
    const entries = [makeEntry("a", "b"), makeEntry("b", "a")];

    // Los ciclos no deberían existir (setEntryParent los bloquea); esta prueba
    // solo documenta que la función termina en lugar de colgarse.
    expect(getDescendantIds(entries, "a")).toEqual(new Set(["a", "b"]));
  });
});
