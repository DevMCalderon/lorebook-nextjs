import { describe, expect, it } from "vitest";
import {
  buildTrashGroups,
  getPermanentDeletionOrder,
  getSubtreeIds,
  getTrashExpiresAt,
  TRASH_RETENTION_DAYS,
  type TrashedEntry,
} from "./trash";

function makeTrashedEntry(
  id: string,
  {
    parentId = null,
    deletedBatchId = id,
    deletedAt = new Date("2026-01-01T00:00:00.000Z"),
    name = id,
  }: {
    parentId?: string | null;
    deletedBatchId?: string | null;
    deletedAt?: Date;
    name?: string;
  } = {},
): TrashedEntry {
  return {
    id,
    name,
    type: "character",
    parentId,
    deletedAt,
    deletedBatchId,
  };
}

describe("getTrashExpiresAt", function () {
  it("adds the retention period to the deletion date", function () {
    const deletedAt = new Date("2026-01-01T00:00:00.000Z");
    const expiresAt = new Date("2026-01-31T00:00:00.000Z");

    expect(getTrashExpiresAt(deletedAt)).toEqual(expiresAt);
  });

  it("uses 30 days of retention", function () {
    expect(TRASH_RETENTION_DAYS).toBe(30);
  });
});

describe("buildTrashGroups", function () {
  it("groups a parent with its descendants and puts the root first", function () {
    const deletedAt = new Date("2026-01-01T00:00:00.000Z");
    const entries = [
      makeTrashedEntry("child-b", { parentId: "parent", deletedBatchId: "parent", name: "B", deletedAt }),
      makeTrashedEntry("parent", { deletedAt, name: "Parent" }),
      makeTrashedEntry("child-a", { parentId: "parent", deletedBatchId: "parent", name: "A", deletedAt }),
    ];

    const groups = buildTrashGroups(entries);

    expect(groups).toHaveLength(1);
    expect(groups[0].batchId).toBe("parent");
    expect(groups[0].root.id).toBe("parent");
    expect(groups[0].entries.map((entry) => entry.id)).toEqual([
      "parent",
      "child-a",
      "child-b",
    ]);
  });

  it("keeps deletions from different batches in separate groups", function () {
    const entries = [
      makeTrashedEntry("older", { deletedAt: new Date("2026-01-01T00:00:00.000Z") }),
      makeTrashedEntry("newer", { deletedAt: new Date("2026-02-01T00:00:00.000Z") }),
    ];

    const groups = buildTrashGroups(entries);

    expect(groups.map((group) => group.batchId)).toEqual(["newer", "older"]);
  });

  it("ignores entries without a deletion batch", function () {
    const entries = [makeTrashedEntry("no-batch", { deletedBatchId: null })];

    expect(buildTrashGroups(entries)).toEqual([]);
  });
});

describe("getSubtreeIds", function () {
  it("includes the root and its descendants", function () {
    const entries = [
      { id: "parent", parentId: null },
      { id: "child", parentId: "parent" },
      { id: "grandchild", parentId: "child" },
      { id: "other", parentId: null },
    ];

    expect(getSubtreeIds(entries, "parent")).toEqual(
      new Set(["parent", "child", "grandchild"]),
    );
  });

  it("does not include unrelated branches", function () {
    const entries = [
      { id: "a", parentId: null },
      { id: "a-child", parentId: "a" },
      { id: "b", parentId: null },
      { id: "b-child", parentId: "b" },
    ];

    expect(getSubtreeIds(entries, "b")).toEqual(new Set(["b", "b-child"]));
  });
});

describe("getPermanentDeletionOrder", function () {
  it("returns descendants before their parents", function () {
    const entries = [
      { id: "grandparent", parentId: null },
      { id: "parent", parentId: "grandparent" },
      { id: "child", parentId: "parent" },
    ];

    expect(getPermanentDeletionOrder(entries)).toEqual([
      "child",
      "parent",
      "grandparent",
    ]);
  });

  it("handles several independent roots", function () {
    const entries = [
      { id: "root-a", parentId: null },
      { id: "root-b", parentId: null },
      { id: "child-a", parentId: "root-a" },
    ];

    const order = getPermanentDeletionOrder(entries);

    expect(order.indexOf("child-a")).toBeLessThan(order.indexOf("root-a"));
    expect(order).toContain("root-b");
  });

  it("treats a parent outside the deletion set as a root", function () {
    const entries = [{ id: "child", parentId: "still-alive" }];

    expect(getPermanentDeletionOrder(entries)).toEqual(["child"]);
  });

  it("does not recurse forever when the data has a cycle", function () {
    const entries = [
      { id: "a", parentId: "b" },
      { id: "b", parentId: "a" },
    ];

    expect(getPermanentDeletionOrder(entries)).toHaveLength(2);
  });
});
