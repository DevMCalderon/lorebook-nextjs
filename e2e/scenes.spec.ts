import { expect, test } from "@playwright/test";
import { Client } from "pg";

const sceneName = `E2E scene ${Date.now()}`;

let database: Client | undefined;

test.beforeAll(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  database = client;
});

test.afterAll(async () => {
  if (!database) return;

  try {
    // Scene borra sus fragments en cascada.
    await database.query(`DELETE FROM "scenes" WHERE "name" = $1`, [sceneName]);
  } finally {
    await database.end();
  }
});

test("a scene creates fragments, keeps the newest first and flushes on close", async ({
  page,
}) => {
  test.setTimeout(60_000);

  await page.goto("/scenes");
  await page.getByRole("button", { name: "New scene" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  await dialog.getByRole("textbox", { name: "Scene name" }).fill(sceneName);

  await dialog.getByRole("button", { name: "New fragment" }).click();
  await expect(dialog.getByRole("textbox", { name: "Fragment title" })).toHaveCount(1);

  await dialog
    .getByRole("textbox", { name: "Fragment title" })
    .fill("First fragment");

  const editors = dialog.locator(".bn-editor");
  await editors.first().click();
  await page.keyboard.type("First fragment text");

  await dialog.getByRole("button", { name: "New fragment" }).click();
  await expect(dialog.getByRole("textbox", { name: "Fragment title" })).toHaveCount(2);

  const fragmentTitles = dialog.getByRole("textbox", {
    name: "Fragment title",
  });
  await fragmentTitles.first().fill("Second fragment");

  // El fragment nuevo va arriba: el primero del DOM es el más reciente.
  await expect(fragmentTitles.nth(0)).toHaveValue("Second fragment");
  await expect(fragmentTitles.nth(1)).toHaveValue("First fragment");

  await editors.first().click();
  await page.keyboard.type("Second fragment text");

  // Cerramos sin esperar al debounce. El cierre debe guardar lo pendiente.
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const sceneListItem = page
    .getByRole("listitem")
    .filter({ hasText: sceneName });
  await expect(sceneListItem).toBeVisible();
  await expect(sceneListItem.getByText("2 fragments")).toBeVisible();

  const sceneResult = await database?.query(
    `SELECT "id" FROM "scenes" WHERE "name" = $1`,
    [sceneName],
  );
  expect(sceneResult?.rowCount).toBe(1);

  const sceneId = sceneResult?.rows[0].id as string;
  const fragmentsResult = await database?.query(
    `SELECT "title", "textFragment" FROM "fragments" WHERE "sceneId" = $1`,
    [sceneId],
  );

  const fragmentsByTitle = Object.fromEntries(
    (fragmentsResult?.rows ?? []).map((row) => [row.title, row.textFragment]),
  );

  expect(fragmentsByTitle["First fragment"]).toContain("First fragment text");
  expect(fragmentsByTitle["Second fragment"]).toContain("Second fragment text");
});
