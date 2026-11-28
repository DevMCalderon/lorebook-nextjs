import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { TEST_USER_A_ID } from "./test-users";

// El cliente generado por Prisma usa `import.meta`, que Playwright carga como CJS.
const testNamePrefix = `E2E trash ${Date.now()}`;
const parentName = `${testNamePrefix} parent`;
const childName = `${testNamePrefix} child`;
const parentId = randomUUID();
const childId = randomUUID();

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

async function moveToTrash(page: Page, name: string) {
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
});

test.afterAll(async () => {
  if (!database) return;

  try {
    await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [childId]);
    await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [parentId]);
  } finally {
    await database.end();
  }
});

test("a branch can be moved to trash, restored and deleted forever", async ({
  page,
}) => {
  test.setTimeout(120_000);

  await page.goto("/");
  await expect(
    page.getByRole("button", { name: `Actions for ${parentName}` }),
  ).toBeVisible({ timeout: 15_000 });

  // Los hijos empiezan plegados: los abrimos para comprobar que la rama
  // existe antes de moverla a la papelera.
  await page
    .getByRole("button", { name: `Toggle children of ${parentName}` })
    .click();
  await expect(
    page.getByRole("button", { name: `Actions for ${childName}` }),
  ).toBeVisible();

  await moveToTrash(page, parentName);

  // Toda la rama desaparece del inicio.
  await expect(
    page.getByRole("button", { name: `Actions for ${parentName}` }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: `Actions for ${childName}` }),
  ).toHaveCount(0);

  // La papelera muestra la entry raíz y las sub-entries del mismo lote.
  await page.getByRole("link", { name: "Trash", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Trash" })).toBeVisible();

  const trashItem = page.getByRole("listitem").filter({ hasText: parentName });
  await expect(trashItem).toBeVisible();
  await expect(trashItem.getByText(childName)).toBeVisible();

  // Restaurar devuelve la rama completa.
  await trashItem.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText("Trash is empty.")).toBeVisible();

  await page.goto("/");
  await expect(
    page.getByRole("button", { name: `Actions for ${parentName}` }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: `Toggle children of ${parentName}` })
    .click();
  await expect(
    page.getByRole("button", { name: `Actions for ${childName}` }),
  ).toBeVisible();

  // Borrar de nuevo y eliminar definitivamente desde la papelera.
  await moveToTrash(page, parentName);
  await page.getByRole("link", { name: "Trash", exact: true }).click();

  const trashItemAgain = page
    .getByRole("listitem")
    .filter({ hasText: parentName });
  await expect(trashItemAgain).toBeVisible();
  await trashItemAgain.getByRole("button", { name: "Delete forever" }).click();

  const confirmDialog = page.getByRole("alertdialog");
  await expect(confirmDialog).toBeVisible();
  await confirmDialog
    .getByRole("button", { name: "Delete forever", exact: true })
    .click();

  await expect(page.getByText("Trash is empty.")).toBeVisible();

  const remaining = await database?.query(
    `SELECT COUNT(*)::int AS count FROM "Entry" WHERE "id" = ANY($1::text[])`,
    [[parentId, childId]],
  );
  expect(remaining?.rows[0].count).toBe(0);
});
