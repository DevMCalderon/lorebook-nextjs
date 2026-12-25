import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import { TEST_USER_A_ID } from "./test-users";

// Cubre la creación de entries desde el explorador: la fila se crea antes de
// abrir el editor, el título inicial se selecciona al enfocarlo y las hijas
// conservan el parentId solicitado.
const testNamePrefix = `E2E child creation ${Date.now()}`;
const createdEntryIds: string[] = [];

let database: Client | undefined;

test.beforeAll(async () => {
  database = await connectTestDatabase();
});

test.afterAll(async () => {
  if (!database) return;

  try {
    await database.query(
      `UPDATE "Entry" SET "parentId" = NULL
       WHERE "userId" = $1 AND ("name" LIKE $2 OR "id" = ANY($3::text[]))`,
      [TEST_USER_A_ID, `${testNamePrefix}%`, createdEntryIds],
    );
    await database.query(
      `DELETE FROM "Entry"
       WHERE "userId" = $1 AND ("name" LIKE $2 OR "id" = ANY($3::text[]))`,
      [TEST_USER_A_ID, `${testNamePrefix}%`, createdEntryIds],
    );
  } finally {
    await database.end();
  }
});

function getEntryIdFromUrl(pageUrl: string): string {
  const entryId = new URL(pageUrl).pathname.split("/").pop();
  if (!entryId) throw new Error("The entry id is missing from the URL.");
  return entryId;
}

async function waitForEntryUrl(
  page: import("@playwright/test").Page,
  excludedEntryId?: string,
): Promise<string> {
  await page.waitForURL(
    (url) => {
      const match = /^\/entries\/([^/]+)$/.exec(url.pathname);
      return match !== null && match[1] !== excludedEntryId;
    },
    { timeout: 15_000 },
  );
  return getEntryIdFromUrl(page.url());
}

test("creating an entry opens its editor and creates a child under it", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryName = `${testNamePrefix} parent`;
  const updatedEntryName = `${testNamePrefix} parent updated`;
  const childName = `${testNamePrefix} child`;

  await page.goto("/");
  await page.getByRole("button", { name: "Add new" }).click();

  const parentId = await waitForEntryUrl(page);
  createdEntryIds.push(parentId);

  const nameInput = page.locator('input[title="Document title"]');
  await expect(nameInput).toHaveValue("Untitled");

  await nameInput.fill(entryName);
  await expect
    .poll(
      async () => {
        const result = await database?.query(
          `SELECT "name" FROM "Entry" WHERE "id" = $1`,
          [parentId],
        );
        return result?.rows[0]?.name ?? null;
      },
      { timeout: 15_000 },
    )
    .toBe(entryName);

  // Recargamos para que el explorador reciba el nombre guardado en la lista.
  await page.reload();
  await expect(nameInput).toHaveValue(entryName);

  // Editamos el título y creamos la hija de inmediato: el guard de navegación
  // debe guardar el título pendiente antes de crear la hija.
  await nameInput.fill(updatedEntryName);
  await page
    .getByRole("button", { name: `Add child of ${entryName}` })
    .click();

  const childId = await waitForEntryUrl(page, parentId);
  createdEntryIds.push(childId);

  await expect(nameInput).toHaveValue("Untitled");
  await expect(page.locator('[title="Parent entry"]')).toContainText(
    updatedEntryName,
  );
  await expect(
    page.locator(`a[href="/entries/${childId}/history"]`),
  ).toHaveCount(1);

  const parentResult = await database?.query(
    `SELECT "name" FROM "Entry" WHERE "id" = $1`,
    [parentId],
  );
  expect(parentResult?.rows[0].name).toBe(updatedEntryName);

  const childResult = await database?.query(
    `SELECT "parentId" FROM "Entry" WHERE "id" = $1`,
    [childId],
  );
  expect(childResult?.rowCount).toBe(1);
  expect(childResult?.rows[0].parentId).toBe(parentId);

  await nameInput.fill(childName);
  await expect
    .poll(
      async () => {
        const result = await database?.query(
          `SELECT "name" FROM "Entry" WHERE "id" = $1`,
          [childId],
        );
        return result?.rows[0]?.name ?? null;
      },
      { timeout: 15_000 },
    )
    .toBe(childName);
});

test("selects the Untitled title on first focus of a new entry", async ({
  page,
}) => {
  const renamedTitle = `${testNamePrefix} renamed`;

  await page.goto("/");
  await page.getByRole("button", { name: "Add new" }).click();

  const entryId = await waitForEntryUrl(page);
  createdEntryIds.push(entryId);

  const nameInput = page.locator('input[title="Document title"]');
  await expect(nameInput).toHaveValue("Untitled");

  await nameInput.click();
  await expect
    .poll(() =>
      nameInput.evaluate((input) => {
        const titleInput = input as HTMLInputElement;
        return `${titleInput.selectionStart}-${titleInput.selectionEnd}`;
      }),
    )
    .toBe("0-8");

  await page.keyboard.type(renamedTitle);
  await expect(nameInput).toHaveValue(renamedTitle);
});
