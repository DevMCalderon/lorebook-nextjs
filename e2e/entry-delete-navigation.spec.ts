import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { TEST_USER_A_ID } from "./test-users";

// Cubre a dónde navega EntryRow al borrar: al padre si desaparece la entry
// abierta, al inicio si no tiene padre, y sin moverse si la entry abierta sigue viva.
const testNamePrefix = `E2E delete navigation ${Date.now()}`;
const createdIds: string[] = [];

let database: Client | undefined;

async function insertEntry(name: string, parentId: string | null = null) {
  if (!database) throw new Error("Database is not connected.");

  const id = randomUUID();
  createdIds.push(id);

  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      id,
      TEST_USER_A_ID,
      name,
      "character",
      JSON.stringify([]),
      "",
      parentId,
    ],
  );

  return id;
}

async function deleteFromExplorer(page: Page, name: string) {
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();

  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog).toBeHidden();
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
      `UPDATE "Entry" SET "parentId" = NULL WHERE "id" = ANY($1::text[])`,
      [createdIds],
    );
    await database.query(`DELETE FROM "Entry" WHERE "id" = ANY($1::text[])`, [
      createdIds,
    ]);
  } finally {
    await database.end();
  }
});

test("deleting the open child entry redirects to its parent", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const parentName = `${testNamePrefix} parent`;
  const childName = `${testNamePrefix} child`;
  const parentId = await insertEntry(parentName);
  const childId = await insertEntry(childName, parentId);

  await page.goto(`/entries/${parentId}`);
  const parentToggle = page.getByRole("button", {
    name: `Toggle children of ${parentName}`,
  });
  await expect(parentToggle).toBeVisible({ timeout: 15_000 });
  await parentToggle.click();
  const childLink = page.getByRole("link", { name: childName, exact: true });
  await expect(childLink).toBeVisible({ timeout: 15_000 });
  await childLink.click();
  await expect(page).toHaveURL(new RegExp(`/entries/${childId}$`));

  await deleteFromExplorer(page, childName);

  await expect(page).toHaveURL(new RegExp(`/entries/${parentId}$`), {
    timeout: 15_000,
  });
  await expect(page.locator('input[title="Document title"]')).toHaveValue(
    parentName,
    { timeout: 15_000 },
  );
  await expect(
    page.getByRole("link", { name: childName, exact: true }),
  ).toHaveCount(0);
});

test("deleting the open root entry redirects to the home page", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const rootName = `${testNamePrefix} root`;
  const rootId = await insertEntry(rootName);

  await page.goto(`/entries/${rootId}`);
  await expect(
    page.getByRole("button", { name: `Actions for ${rootName}` }),
  ).toBeVisible({ timeout: 15_000 });

  await deleteFromExplorer(page, rootName);

  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Actions for ${rootName}` }),
  ).toHaveCount(0);
});

test("deleting an unrelated entry keeps the current entry open", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const viewedName = `${testNamePrefix} viewed`;
  const otherParentName = `${testNamePrefix} other parent`;
  const otherChildName = `${testNamePrefix} other child`;
  const viewedId = await insertEntry(viewedName);
  const otherParentId = await insertEntry(otherParentName);
  await insertEntry(otherChildName, otherParentId);

  await page.goto(`/entries/${viewedId}`);
  await expect(
    page.getByRole("button", { name: `Toggle children of ${otherParentName}` }),
  ).toBeVisible({ timeout: 15_000 });
  await page
    .getByRole("button", { name: `Toggle children of ${otherParentName}` })
    .click();
  await expect(
    page.getByRole("button", { name: `Actions for ${otherChildName}` }),
  ).toBeVisible();

  await deleteFromExplorer(page, otherChildName);

  await expect(
    page.getByRole("button", { name: `Actions for ${otherChildName}` }),
  ).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/entries/${viewedId}$`));
  await expect(page.locator('input[title="Document title"]')).toHaveValue(
    viewedName,
  );
});
