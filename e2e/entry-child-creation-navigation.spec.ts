import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { TEST_USER_A_ID } from "./test-users";

// Cubre la creación de una entry y luego una hija desde el explorador:
// el redirect tras crear y el remonte del editor al cambiar parentId.
const testNamePrefix = `E2E child creation ${Date.now()}`;

let database: Client | undefined;

async function insertEntry(name: string): Promise<string> {
  if (!database) throw new Error("Database is not connected.");

  const id = randomUUID();

  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [id, TEST_USER_A_ID, name, "character", JSON.stringify([]), "", null],
  );

  return id;
}

test.beforeAll(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  database = client;
});

test.afterAll(async () => {
  if (!database) return;

  try {
    await database.query(
      `UPDATE "Entry" SET "parentId" = NULL WHERE "userId" = $1 AND "name" LIKE $2`,
      [TEST_USER_A_ID, `${testNamePrefix}%`],
    );
    await database.query(
      `DELETE FROM "Entry" WHERE "userId" = $1 AND "name" LIKE $2`,
      [TEST_USER_A_ID, `${testNamePrefix}%`],
    );
  } finally {
    await database.end();
  }
});

test("creating an entry redirects and then creates a child from the explorer", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryName = `${testNamePrefix} parent`;
  const childName = `${testNamePrefix} child`;

  await page.goto("/");
  await page.getByRole("button", { name: "Add new" }).click();
  await page.waitForURL((url) => url.pathname === "/entries/new");

  const nameInput = page.locator('input[title="Document title"]');
  await nameInput.fill(entryName);

  await page.waitForURL(
    (url) => /^\/entries\/[a-zA-Z0-9]+$/.test(url.pathname) && url.pathname !== "/entries/new",
    { timeout: 15_000 },
  );
  const parentId = page.url().split("/").pop();
  if (!parentId) throw new Error("The created entry id is missing from the URL.");

  await expect(nameInput).toHaveValue(entryName);
  await expect(
    page.locator(`a[href="/entries/${parentId}/history"]`),
  ).toHaveCount(1);

  const addChildLink = page.locator(
    `a[aria-label="Add child of ${entryName}"]`,
  );
  await expect(addChildLink).toBeVisible({ timeout: 15_000 });
  await addChildLink.click();

  await page.waitForURL(
    (url) =>
      url.pathname === "/entries/new" &&
      url.searchParams.get("parentId") === parentId,
  );

  await expect(nameInput).toHaveValue("");
  await expect(page.locator('[title="Parent entry"]')).toContainText(entryName);

  await nameInput.fill(childName);
  await page.waitForURL(
    (url) =>
      /^\/entries\/[a-zA-Z0-9]+$/.test(url.pathname) &&
      url.pathname !== "/entries/new" &&
      !url.pathname.endsWith(parentId),
    { timeout: 15_000 },
  );

  const childResult = await database?.query(
    `SELECT "parentId" FROM "Entry" WHERE "userId" = $1 AND "name" = $2`,
    [TEST_USER_A_ID, childName],
  );
  expect(childResult?.rowCount).toBe(1);
  expect(childResult?.rows[0].parentId).toBe(parentId);
});

test("adding a child while on the new entry page resets the editor for the requested parent", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const parentName = `${testNamePrefix} existing parent`;
  const parentId = await insertEntry(parentName);

  await page.goto("/entries/new");
  const addChildLink = page.locator(
    `a[aria-label="Add child of ${parentName}"]`,
  );
  await expect(addChildLink).toBeVisible({ timeout: 15_000 });
  await addChildLink.click();

  await page.waitForURL(
    (url) =>
      url.pathname === "/entries/new" &&
      url.searchParams.get("parentId") === parentId,
  );

  await expect(page.locator('input[title="Document title"]')).toHaveValue("");
  await expect(page.locator('[title="Parent entry"]')).toContainText(parentName);
});
