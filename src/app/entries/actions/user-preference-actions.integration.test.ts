// Cubre la preferencia de nivel de heading contra la base de pruebas:
// lectura con default, creación y actualización de la fila, validación del
// nivel y aislamiento entre usuarios.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getSectionHeadingLevel } from "@/lib/user-preferences";
import { updateSectionHeadingLevel } from "./user-preference-actions";

const { authState } = vi.hoisted(() => ({ authState: { userId: "" } }));

vi.mock("@/lib/require-user-id", () => ({
  requireUserId: async () => authState.userId,
}));

const userId = randomUUID();
const otherUserId = randomUUID();

beforeAll(async () => {
  await prisma.user.createMany({
    data: [
      { id: userId, email: `${userId}@lorebook.test`, name: "Preference owner" },
      { id: otherUserId, email: `${otherUserId}@lorebook.test`, name: "Other user" },
    ],
  });
  authState.userId = userId;
}, 60_000);

afterAll(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: [userId, otherUserId] } },
  });
}, 60_000);

async function resetPreferences() {
  await prisma.userPreference.deleteMany({
    where: { userId: { in: [userId, otherUserId] } },
  });
}

describe("getSectionHeadingLevel", () => {
  it("returns the default when the user has no preference yet", async () => {
    await resetPreferences();

    await expect(getSectionHeadingLevel()).resolves.toBe(4);
  });

  it("falls back to the default when the stored value is invalid", async () => {
    await resetPreferences();
    await prisma.userPreference.create({
      data: { userId, sectionHeadingLevel: 9 },
    });

    await expect(getSectionHeadingLevel()).resolves.toBe(4);
  });
});

describe("updateSectionHeadingLevel", () => {
  it("creates the preference row on the first save", async () => {
    await resetPreferences();

    await expect(updateSectionHeadingLevel(2)).resolves.toEqual({ ok: true });
    await expect(getSectionHeadingLevel()).resolves.toBe(2);
    await expect(
      prisma.userPreference.count({ where: { userId } }),
    ).resolves.toBe(1);
  });

  it("updates the existing row instead of creating another", async () => {
    await resetPreferences();
    await updateSectionHeadingLevel(1);

    await expect(updateSectionHeadingLevel(6)).resolves.toEqual({ ok: true });
    await expect(getSectionHeadingLevel()).resolves.toBe(6);
    await expect(
      prisma.userPreference.count({ where: { userId } }),
    ).resolves.toBe(1);
  });

  it("rejects levels outside the supported range without writing", async () => {
    await resetPreferences();
    await updateSectionHeadingLevel(3);

    for (const invalidLevel of [0, 7, 4.5]) {
      const result = await updateSectionHeadingLevel(invalidLevel);
      expect(result.ok).toBe(false);
    }

    await expect(getSectionHeadingLevel()).resolves.toBe(3);
  });

  it("only changes the signed-in user's preference", async () => {
    await resetPreferences();
    await prisma.userPreference.create({
      data: { userId: otherUserId, sectionHeadingLevel: 1 },
    });

    await updateSectionHeadingLevel(5);

    await expect(getSectionHeadingLevel()).resolves.toBe(5);
    await expect(
      prisma.userPreference.findUnique({
        where: { userId: otherUserId },
        select: { sectionHeadingLevel: true },
      }),
    ).resolves.toEqual({ sectionHeadingLevel: 1 });
  });
});
