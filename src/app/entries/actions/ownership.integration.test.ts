import { randomUUID } from "node:crypto";
import type { Block } from "@blocknote/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  createEntry,
  deleteEntry,
  getEntries,
  getEntry,
  getEntryTitle,
  searchEntriesByContent,
  setEntryParent,
  updateEntryTitle,
} from "./entry-actions";
import {
  createFragment,
  updateFragment,
} from "@/app/entries/scenes/actions/fragment-actions";
import {
  createScene,
  getScene,
  updateSceneName,
} from "@/app/entries/scenes/actions/scene-actions";
import {
  deleteBatchPermanently,
  getTrashGroups,
  restoreEntry,
} from "@/app/trash/actions/trash-actions";
import { getEntryVersions, restoreVersion } from "./version-actions";

const authState = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/require-user-id", () => ({
  requireUserId: async () => authState.userId,
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

const userAId = randomUUID();
const userBId = randomUUID();

let entryAId = "";
let entryBId = "";
let entryBOtherId = "";
let sceneAId = "";
let sceneBId = "";
let fragmentBId = "";
let versionBId = "";

function asUserA() {
  authState.userId = userAId;
}

function asUserB() {
  authState.userId = userBId;
}

beforeAll(async () => {
  await prisma.user.createMany({
    data: [
      { id: userAId, email: `${userAId}@lorebook.test`, name: "Ownership A" },
      { id: userBId, email: `${userBId}@lorebook.test`, name: "Ownership B" },
    ],
  });

  asUserA();
  entryAId = await createEntry("User A entry", []);
  const sceneAResult = await createScene(entryAId, "User A scene");
  if (!sceneAResult.ok) throw new Error(sceneAResult.error);
  sceneAId = sceneAResult.sceneId;

  asUserB();
  entryBId = await createEntry("User B entry", []);
  entryBOtherId = await createEntry("User B other entry", []);
  const sceneBResult = await createScene(entryBId, "User B scene");
  if (!sceneBResult.ok) throw new Error(sceneBResult.error);
  sceneBId = sceneBResult.sceneId;
  const fragmentBResult = await createFragment(sceneBId);
  if (!fragmentBResult.ok) throw new Error(fragmentBResult.error);
  fragmentBId = fragmentBResult.fragment.id;

  const versionB = await prisma.entryVersion.create({
    data: {
      entryId: entryBId,
      name: "User B old version",
      content: [],
    },
  });
  versionBId = versionB.id;

  await prisma.entry.update({
    where: { id: entryBId },
    data: { plainText: "private text that only user B should find" },
  });
}, 60_000);

afterAll(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: [userAId, userBId] } },
  });
}, 60_000);

describe("entry ownership", () => {
  it("does not list or read another user's entries", async () => {
    asUserA();

    const entries = await getEntries();
    expect(entries.map((entry) => entry.id)).toContain(entryAId);
    expect(entries.map((entry) => entry.id)).not.toContain(entryBId);

    await expect(getEntry(entryBId)).resolves.toBeNull();
    await expect(getEntryTitle(entryBId)).resolves.toBeNull();
    await expect(searchEntriesByContent("private text")).resolves.toEqual({
      matches: [],
      hasMore: false,
    });
  });

  it("does not update or reparent another user's entry", async () => {
    asUserA();

    await expect(updateEntryTitle(entryBId, "hacked by A")).resolves.toEqual({
      ok: false,
      error: "Entry not found.",
    });
    await expect(setEntryParent(entryAId, entryBId)).resolves.toEqual({
      ok: false,
      error: "Parent entry not found.",
    });

    asUserB();
    const entryB = await getEntry(entryBId);
    expect(entryB?.name).toBe("User B entry");
    expect(entryB?.parentId).toBeNull();
  });

  it("does not soft-delete or restore another user's entry", async () => {
    asUserB();
    await deleteEntry(entryBId);

    asUserA();
    await expect(deleteEntry(entryBId)).resolves.toEqual({
      ok: false,
      error: "Entry not found.",
    });
    await restoreEntry(entryBId);
    await deleteBatchPermanently(entryBId);

    asUserA();
    const trashGroups = await getTrashGroups();
    expect(trashGroups).toHaveLength(0);

    asUserB();
    await expect(getEntry(entryBId)).resolves.toBeNull();
    await restoreEntry(entryBId);
    await expect(getEntry(entryBId)).resolves.not.toBeNull();
  });

  it("does not restore a version from another user's entry", async () => {
    asUserA();

    await expect(getEntryVersions(entryBId)).resolves.toEqual([]);
    await expect(restoreVersion(entryBId, versionBId)).rejects.toThrow(
      "version not found",
    );
  });
});

describe("scene ownership", () => {
  it("does not read or modify another user's scene", async () => {
    asUserA();

    await expect(getScene(entryBId, sceneBId)).resolves.toBeNull();
    await expect(updateSceneName(sceneBId, "hacked")).resolves.toEqual({
      ok: false,
      code: "not_found",
      error: "Scene not found.",
    });
    await expect(createFragment(sceneBId)).resolves.toEqual({
      ok: false,
      code: "not_found",
      error: "Scene not found.",
    });

    const sceneA = await getScene(entryAId, sceneAId);
    expect(sceneA?.name).toBe("User A scene");
  });

  it("does not read a scene through a different entry of the same user", async () => {
    asUserB();

    await expect(getScene(entryBOtherId, sceneBId)).resolves.toBeNull();
    await expect(getScene(entryBId, sceneBId)).resolves.not.toBeNull();
  });

  it("does not modify another user's fragment", async () => {
    asUserA();

    await expect(
      updateFragment(fragmentBId, "hacked", []),
    ).resolves.toEqual({
      ok: false,
      code: "not_found",
      error: "Fragment not found.",
    });

    asUserB();
    const sceneB = await getScene(entryBId, sceneBId);
    expect(sceneB?.fragments[0]?.title).toBe("");
  });

  it("reports scenes and fragments of a soft-deleted entry as not found", async () => {
    asUserA();
    const entryId = await createEntry("Entry to soft-delete", []);
    const sceneResult = await createScene(entryId, "Scene before deletion");
    if (!sceneResult.ok) throw new Error(sceneResult.error);
    const fragmentResult = await createFragment(sceneResult.sceneId);
    if (!fragmentResult.ok) throw new Error(fragmentResult.error);

    await deleteEntry(entryId);

    await expect(
      updateSceneName(sceneResult.sceneId, "Should not save"),
    ).resolves.toEqual({
      ok: false,
      code: "not_found",
      error: "Scene not found.",
    });
    await expect(createFragment(sceneResult.sceneId)).resolves.toEqual({
      ok: false,
      code: "not_found",
      error: "Scene not found.",
    });
    await expect(
      updateFragment(fragmentResult.fragment.id, "Should not save", []),
    ).resolves.toEqual({
      ok: false,
      code: "not_found",
      error: "Fragment not found.",
    });
    await expect(createScene(entryId, "Should not create")).resolves.toEqual({
      ok: false,
      code: "not_found",
      error: "Entry not found.",
    });
  });

  it("updates a fragment and bumps its scene updatedAt", async () => {
    asUserA();
    const sceneResult = await createScene(entryAId, "Fragment update scene");
    if (!sceneResult.ok) throw new Error(sceneResult.error);
    const sceneId = sceneResult.sceneId;
    const fragmentResult = await createFragment(sceneId);
    if (!fragmentResult.ok) throw new Error(fragmentResult.error);
    const fragment = fragmentResult.fragment;

    await prisma.scene.update({
      where: { id: sceneId },
      data: { updatedAt: new Date(0) },
    });

    const content: Block[] = [
      {
        id: "fragment-block",
        type: "paragraph",
        props: {
          backgroundColor: "default",
          textColor: "default",
          textAlignment: "left",
        },
        content: [{ type: "text", text: "Updated fragment body", styles: {} }],
        children: [],
      },
    ];

    await expect(
      updateSceneName(sceneId, " Updated scene name "),
    ).resolves.toEqual({ ok: true });
    await expect(
      updateFragment(fragment.id, " Updated fragment title ", content),
    ).resolves.toEqual({ ok: true });

    const [updatedFragment, updatedScene] = await Promise.all([
      prisma.fragment.findUniqueOrThrow({ where: { id: fragment.id } }),
      prisma.scene.findUniqueOrThrow({ where: { id: sceneId } }),
    ]);
    expect(updatedFragment.title).toBe("Updated fragment title");
    expect(updatedFragment.content).toEqual(content);
    expect(updatedFragment.textFragment).toContain("Updated fragment body");
    expect(updatedScene.name).toBe("Updated scene name");
    expect(updatedScene.updatedAt.getTime()).toBeGreaterThan(0);
  });
});
