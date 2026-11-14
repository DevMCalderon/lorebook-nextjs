import { expect, test } from "@playwright/test";
import { Client } from "pg";

const sceneName = `E2E scene ${Date.now()}`;
const editedSceneName = `${sceneName} edited`;
const detailSceneName = `E2E scene detail ${Date.now()}`;
const editedDetailSceneName = `${detailSceneName} edited`;
const createdSceneNames = [
  sceneName,
  editedSceneName,
  detailSceneName,
  editedDetailSceneName,
];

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
    await database.query(
      `DELETE FROM "scenes" WHERE "name" = ANY($1::text[])`,
      [createdSceneNames],
    );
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

test("opens a scene from the list and persists its edits after navigating and reloading", async ({
  page,
}) => {
  test.setTimeout(90_000);

  await page.goto("/scenes");
  await page.getByRole("button", { name: "New scene" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  await dialog
    .getByRole("textbox", { name: "Scene name" })
    .fill(detailSceneName);
  await dialog.getByRole("button", { name: "New fragment" }).click();

  const dialogFragmentTitle = dialog.getByRole("textbox", {
    name: "Fragment title",
  });
  await expect(dialogFragmentTitle).toHaveCount(1);
  await dialogFragmentTitle.fill("Detail fragment");

  const dialogEditor = dialog.locator(".bn-editor").first();
  await dialogEditor.click();
  await page.keyboard.type("Original fragment text");

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const sceneListItem = page
    .getByRole("listitem")
    .filter({ hasText: detailSceneName });
  await expect(sceneListItem).toBeVisible();
  await sceneListItem.getByRole("link").click();

  await expect(page).toHaveURL(/\/scenes\/[^/]+$/);

  const nameInput = page.getByRole("textbox", { name: "Scene name" });
  await expect(nameInput).toHaveValue(detailSceneName);

  const fragmentTitle = page.getByRole("textbox", { name: "Fragment title" });
  await expect(fragmentTitle).toHaveCount(1);
  await expect(fragmentTitle).toHaveValue("Detail fragment");
  await expect(
    page.locator("[data-fragment-editor] .bn-editor"),
  ).toContainText("Original fragment text");

  await nameInput.fill(editedDetailSceneName);
  await fragmentTitle.fill("Detail fragment edited");

  const fragmentEditor = page
    .locator("[data-fragment-editor] .bn-editor")
    .first();
  await fragmentEditor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Updated fragment text");

  // Back guarda lo pendiente antes de navegar.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/\/scenes$/);

  const editedSceneListItem = page
    .getByRole("listitem")
    .filter({ hasText: editedDetailSceneName });
  await expect(editedSceneListItem).toBeVisible();

  // Reabrimos y recargamos para confirmar que nombre, título y contenido
  // quedaron guardados en la base de datos.
  await editedSceneListItem.getByRole("link").click();
  await expect(page).toHaveURL(/\/scenes\/[^/]+$/);
  await expect(page.getByRole("textbox", { name: "Scene name" })).toHaveValue(
    editedDetailSceneName,
  );
  await expect(
    page.getByRole("textbox", { name: "Fragment title" }),
  ).toHaveValue("Detail fragment edited");

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Scene name" })).toHaveValue(
    editedDetailSceneName,
  );
  await expect(
    page.getByRole("textbox", { name: "Fragment title" }),
  ).toHaveValue("Detail fragment edited");
  await expect(
    page.locator("[data-fragment-editor] .bn-editor"),
  ).toContainText("Updated fragment text");

  const sceneResult = await database?.query(
    `SELECT "id" FROM "scenes" WHERE "name" = $1`,
    [editedDetailSceneName],
  );
  expect(sceneResult?.rowCount).toBe(1);

  const sceneId = sceneResult?.rows[0].id as string;
  const fragmentsResult = await database?.query(
    `SELECT "title", "textFragment" FROM "fragments" WHERE "sceneId" = $1`,
    [sceneId],
  );

  expect(fragmentsResult?.rowCount).toBe(1);
  expect(fragmentsResult?.rows[0].title).toBe("Detail fragment edited");
  expect(fragmentsResult?.rows[0].textFragment).toContain(
    "Updated fragment text",
  );
});
