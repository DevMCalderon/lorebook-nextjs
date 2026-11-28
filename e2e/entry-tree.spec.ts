import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { TEST_USER_A_ID } from "./test-users";

// El cliente generado por Prisma usa `import.meta`, que Playwright carga como CJS.
// Para sembrar la base de pruebas usamos `pg` directamente.
const testNamePrefix = `E2E nested tree ${Date.now()}`;
const parentName = `${testNamePrefix} parent`;
const childName = `${testNamePrefix} child`;
const grandchildName = `${testNamePrefix} grandchild`;
const parentId = randomUUID();
const childId = randomUUID();
const grandchildId = randomUUID();

let database: Client | undefined;

async function insertEntry(
  client: Client,
  entry: { id: string; name: string; parentId: string | null },
) {
  await client.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      entry.id,
      TEST_USER_A_ID,
      entry.name,
      "character",
      JSON.stringify([]),
      "",
      entry.parentId,
    ],
  );
}

test.beforeAll(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  database = client;

  await insertEntry(client, {
    id: parentId,
    name: parentName,
    parentId: null,
  });
  await insertEntry(client, {
    id: childId,
    name: childName,
    parentId,
  });
  await insertEntry(client, {
    id: grandchildId,
    name: grandchildName,
    parentId: childId,
  });
});

test.afterAll(async () => {
  if (!database) {
    return;
  }

  try {
    await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [grandchildId]);
    await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [childId]);
    await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [parentId]);
  } finally {
    await database.end();
  }
});

test("nested collapse arrows reflect only their own state", async ({ page }) => {
  await page.goto("/");

  const parentToggle = page.getByRole("button", {
    name: `Toggle children of ${parentName}`,
  });
  await expect(parentToggle).toBeVisible();
  await parentToggle.click();

  const childToggle = page.getByRole("button", {
    name: `Toggle children of ${childName}`,
  });
  await expect(childToggle).toBeVisible();

  const childChevron = childToggle.locator("svg");
  await expect(childChevron).toHaveCSS("rotate", "none");

  await childToggle.click();
  await expect(childChevron).toHaveCSS("rotate", "90deg");

  await childToggle.click();
  await expect(childChevron).toHaveCSS("rotate", "none");
});
