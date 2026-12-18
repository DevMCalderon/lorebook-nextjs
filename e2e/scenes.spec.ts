import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import { TEST_USER_A_ID } from "./test-users";

const fragmentContent = [
  {
    id: randomUUID(),
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text: "Original fragment text", styles: {} }],
    children: [],
  },
];

let database: Client | undefined;

test.beforeAll(async () => {
  database = await connectTestDatabase();
});

test.afterAll(async () => {
  await database?.end();
});

async function createEntryFixture(name: string): Promise<string> {
  if (!database) throw new Error("Database is not connected.");

  const entryId = randomUUID();

  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt")
     VALUES ($1, $2, $3, 'character', '[]'::jsonb, '', NOW())`,
    [entryId, TEST_USER_A_ID, name],
  );

  return entryId;
}

async function createSceneFixture(
  entryId: string,
  name: string,
): Promise<string> {
  if (!database) throw new Error("Database is not connected.");

  const sceneId = randomUUID();

  await database.query(
    `INSERT INTO "scenes" ("id", "entryId", "name", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, NOW(), NOW())`,
    [sceneId, entryId, name],
  );

  await database.query(
    `INSERT INTO "fragments" ("id", "title", "content", "textFragment", "createdAt", "updatedAt", "sceneId")
     VALUES ($1, $2, $3::jsonb, $4, NOW(), NOW(), $5)`,
    [
      randomUUID(),
      "Initial fragment",
      JSON.stringify(fragmentContent),
      "Original fragment text",
      sceneId,
    ],
  );

  return sceneId;
}

test("a scene is created from its entry and only belongs to that entry", async ({
  page,
}) => {
  test.setTimeout(60_000);

  const entryName = `E2E scene entry ${Date.now()}`;
  const entryId = await createEntryFixture(entryName);
  const otherEntryId = await createEntryFixture(`${entryName} other`);
  const otherSceneName = `${entryName} other scene`;
  await createSceneFixture(otherEntryId, otherSceneName);
  const sceneName = `${entryName} scene`;

  try {
    await page.goto(`/entries/${entryId}`);

    const scenes = page.getByRole("region", { name: "Scenes" });
    await expect(scenes).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Scenes", exact: true }),
    ).toHaveCount(0);
    await expect(
      scenes.getByRole("listitem").filter({ hasText: otherSceneName }),
    ).toHaveCount(0);

    await scenes.getByRole("button", { name: "New scene" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await dialog.getByRole("textbox", { name: "Scene name" }).fill(sceneName);

    await dialog.getByRole("button", { name: "New fragment" }).click();
    await expect(
      dialog.getByRole("textbox", { name: "Fragment title" }),
    ).toHaveCount(1);

    await dialog
      .getByRole("textbox", { name: "Fragment title" })
      .fill("First fragment");

    const editors = dialog.locator(".bn-editor");
    await editors.first().click();
    await page.keyboard.type("First fragment text");

    await dialog.getByRole("button", { name: "New fragment" }).click();
    await expect(
      dialog.getByRole("textbox", { name: "Fragment title" }),
    ).toHaveCount(2);

    const fragmentTitles = dialog.getByRole("textbox", {
      name: "Fragment title",
    });
    await fragmentTitles.first().fill("Second fragment");

    // El fragment nuevo va arriba: el primero del DOM es el más reciente.
    await expect(fragmentTitles.nth(0)).toHaveValue("Second fragment");
    await expect(fragmentTitles.nth(1)).toHaveValue("First fragment");

    await editors.first().click();
    await page.keyboard.type("Second fragment text");

    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden({ timeout: 15_000 });

    const sceneListItem = scenes
      .getByRole("listitem")
      .filter({ hasText: sceneName });
    await expect(sceneListItem).toBeVisible();
    await expect(sceneListItem.getByText("2 fragments")).toBeVisible();
    await expect(
      scenes.getByRole("listitem").filter({ hasText: otherSceneName }),
    ).toHaveCount(0);

    const sceneResult = await database?.query(
      `SELECT "id", "entryId" FROM "scenes" WHERE "name" = $1`,
      [sceneName],
    );
    expect(sceneResult?.rowCount).toBe(1);
    expect(sceneResult?.rows[0].entryId).toBe(entryId);

    const sceneId = sceneResult?.rows[0].id as string;
    const fragmentsResult = await database?.query(
      `SELECT "title", "textFragment" FROM "fragments" WHERE "sceneId" = $1`,
      [sceneId],
    );

    const fragmentsByTitle = Object.fromEntries(
      (fragmentsResult?.rows ?? []).map((row) => [row.title, row.textFragment]),
    );

    expect(fragmentsByTitle["First fragment"]).toContain(
      "First fragment text",
    );
    expect(fragmentsByTitle["Second fragment"]).toContain(
      "Second fragment text",
    );
  } finally {
    await database?.query(`DELETE FROM "Entry" WHERE "id" = ANY($1::text[])`, [
      [entryId, otherEntryId],
    ]);
  }
});

test("opens a scene from its entry and persists its edits after navigating and reloading", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryName = `E2E scene detail entry ${Date.now()}`;
  const entryId = await createEntryFixture(entryName);
  const sceneName = `${entryName} scene`;
  const editedSceneName = `${sceneName} edited`;
  const sceneId = await createSceneFixture(entryId, sceneName);

  try {
    await page.goto(`/entries/${entryId}`);

    const scenes = page.getByRole("region", { name: "Scenes" });
    const sceneListItem = scenes
      .getByRole("listitem")
      .filter({ hasText: sceneName });
    await expect(sceneListItem).toBeVisible();
    await sceneListItem.getByRole("link").click();

    await expect(page).toHaveURL(
      new RegExp(`/entries/${entryId}/scenes/${sceneId}$`),
    );

    const nameInput = page.getByRole("textbox", { name: "Scene name" });
    await expect(nameInput).toHaveValue(sceneName);

    const fragmentTitle = page.getByRole("textbox", {
      name: "Fragment title",
    });
    await expect(fragmentTitle).toHaveCount(1);
    await expect(fragmentTitle).toHaveValue("Initial fragment");
    await expect(page.locator(".bn-editor")).toContainText(
      "Original fragment text",
    );

    await nameInput.fill(editedSceneName);
    await fragmentTitle.fill("Detail fragment edited");

    const fragmentEditor = page.locator(".bn-editor").first();
    await fragmentEditor.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("Updated fragment text");

    // Back guarda lo pendiente antes de volver a la entry.
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`));

    const editedSceneListItem = scenes
      .getByRole("listitem")
      .filter({ hasText: editedSceneName });
    await expect(editedSceneListItem).toBeVisible();

    // Reabrimos y recargamos para confirmar que nombre, título y contenido
    // quedaron guardados en la base de datos.
    await editedSceneListItem.getByRole("link").click();
    await expect(page).toHaveURL(
      new RegExp(`/entries/${entryId}/scenes/${sceneId}$`),
    );
    await expect(page.getByRole("textbox", { name: "Scene name" })).toHaveValue(
      editedSceneName,
    );
    await expect(
      page.getByRole("textbox", { name: "Fragment title" }),
    ).toHaveValue("Detail fragment edited");

    await page.reload();
    await expect(page.getByRole("textbox", { name: "Scene name" })).toHaveValue(
      editedSceneName,
    );
    await expect(
      page.getByRole("textbox", { name: "Fragment title" }),
    ).toHaveValue("Detail fragment edited");
    await expect(page.locator(".bn-editor")).toContainText(
      "Updated fragment text",
    );

    const fragmentsResult = await database?.query(
      `SELECT "title", "textFragment" FROM "fragments" WHERE "sceneId" = $1`,
      [sceneId],
    );

    expect(fragmentsResult?.rowCount).toBe(1);
    expect(fragmentsResult?.rows[0].title).toBe("Detail fragment edited");
    expect(fragmentsResult?.rows[0].textFragment).toContain(
      "Updated fragment text",
    );
  } finally {
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("new fragments appear immediately and persist after editing", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryName = `E2E scene optimistic entry ${Date.now()}`;
  const entryId = await createEntryFixture(entryName);
  const sceneName = `${entryName} scene`;
  const sceneId = await createSceneFixture(entryId, sceneName);

  try {
    await page.goto(`/entries/${entryId}/scenes/${sceneId}`);

    const fragmentTitles = page.getByRole("textbox", {
      name: "Fragment title",
    });
    await expect(fragmentTitles).toHaveCount(1);

    const newFragmentButton = page.getByRole("button", {
      name: "New fragment",
    });

    // Dos clics seguidos: cada tarjeta aparece sin esperar a que el servidor
    // termine de crear la anterior.
    await newFragmentButton.click();
    await expect(fragmentTitles).toHaveCount(2);
    await newFragmentButton.click();
    await expect(fragmentTitles).toHaveCount(3);

    // La más reciente queda arriba.
    await fragmentTitles.nth(0).fill("Second new fragment");
    await fragmentTitles.nth(1).fill("First new fragment");

    const editors = page.locator(".bn-editor");
    await editors.nth(0).click();
    await page.keyboard.type("Second new fragment text");
    await editors.nth(1).click();
    await page.keyboard.type("First new fragment text");

    const status = page.getByRole("status");
    await expect(status).toHaveAttribute("data-save-status", "saved", {
      timeout: 10_000,
    });

    await page.getByRole("button", { name: "Back" }).click();
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`));

    const sceneListItem = page
      .getByRole("region", { name: "Scenes" })
      .getByRole("listitem")
      .filter({ hasText: sceneName });
    await expect(sceneListItem.getByText("3 fragments")).toBeVisible();
    await sceneListItem.getByRole("link").click();
    await expect(page).toHaveURL(
      new RegExp(`/entries/${entryId}/scenes/${sceneId}$`),
    );

    await expect(fragmentTitles).toHaveCount(3);
    await page.reload();
    await expect(fragmentTitles).toHaveCount(3);

    // El orden entre los dos fragments nuevos depende de createdAt, así que
    // comprobamos que ambos están arriba sin fijar cuál va primero.
    const titleValues = await Promise.all(
      (await fragmentTitles.all()).map((title) => title.inputValue()),
    );
    expect(titleValues.slice(0, 2).sort()).toEqual([
      "First new fragment",
      "Second new fragment",
    ]);
    expect(titleValues[2]).toBe("Initial fragment");

    const editorTexts = await Promise.all(
      (await page.locator(".bn-editor").all()).map((editor) =>
        editor.innerText(),
      ),
    );
    expect(editorTexts[0] + editorTexts[1]).toContain(
      "First new fragment text",
    );
    expect(editorTexts[0] + editorTexts[1]).toContain(
      "Second new fragment text",
    );

    const fragmentsResult = await database?.query(
      `SELECT "title", "textFragment" FROM "fragments" WHERE "sceneId" = $1`,
      [sceneId],
    );
    expect(fragmentsResult?.rowCount).toBe(3);
    const fragmentsByTitle = Object.fromEntries(
      (fragmentsResult?.rows ?? []).map((row) => [row.title, row.textFragment]),
    );
    expect(fragmentsByTitle["First new fragment"]).toContain(
      "First new fragment text",
    );
    expect(fragmentsByTitle["Second new fragment"]).toContain(
      "Second new fragment text",
    );
  } finally {
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("waits for a pending fragment creation before navigating back", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryId = await createEntryFixture(
    `E2E pending fragment ${Date.now()}`,
  );
  const sceneId = await createSceneFixture(entryId, "Pending fragment scene");
  const scenePath = `/entries/${entryId}/scenes/${sceneId}`;

  let markCreationStarted = () => {};
  const creationStarted = new Promise<void>((resolve) => {
    markCreationStarted = resolve;
  });
  let releaseCreation = () => {};
  const creationCanFinish = new Promise<void>((resolve) => {
    releaseCreation = resolve;
  });
  let holdsNextPost = true;

  const sceneRouteMatcher = (url: URL) => url.pathname === scenePath;
  await page.route(sceneRouteMatcher, async (route) => {
    const request = route.request();
    if (!holdsNextPost || request.method() !== "POST") {
      await route.continue();
      return;
    }
    holdsNextPost = false;
    markCreationStarted();
    await creationCanFinish;
    await route.continue();
  });

  try {
    await page.goto(scenePath);
    const fragmentTitles = page.getByRole("textbox", {
      name: "Fragment title",
    });
    await expect(fragmentTitles).toHaveCount(1);

    await page.getByRole("button", { name: "New fragment" }).click();
    await expect(fragmentTitles).toHaveCount(2);
    await creationStarted;

    // Back debe esperar a que termine la creación antes de navegar.
    await page.getByRole("button", { name: "Back" }).click();
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(new RegExp(`${scenePath}$`));

    releaseCreation();
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`), {
      timeout: 15_000,
    });

    const fragmentsResult = await database?.query(
      `SELECT COUNT(*)::int AS count FROM "fragments" WHERE "sceneId" = $1`,
      [sceneId],
    );
    expect(fragmentsResult?.rows[0].count).toBe(2);
  } finally {
    releaseCreation();
    await page.unroute(sceneRouteMatcher);
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("reconciles fragment order when a failed creation is retried", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryId = await createEntryFixture(`E2E retry fragment ${Date.now()}`);
  const sceneId = await createSceneFixture(entryId, "Retry fragment scene");
  const scenePath = `/entries/${entryId}/scenes/${sceneId}`;

  let postAttempts = 0;
  const sceneRouteMatcher = (url: URL) => url.pathname === scenePath;
  await page.route(sceneRouteMatcher, async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    postAttempts += 1;
    if (postAttempts === 1) {
      await route.abort();
      return;
    }
    await route.continue();
  });

  try {
    await page.goto(scenePath);
    const fragmentTitles = page.getByRole("textbox", {
      name: "Fragment title",
    });
    const newFragmentButton = page.getByRole("button", {
      name: "New fragment",
    });
    await expect(fragmentTitles).toHaveCount(1);

    // Primer clic: la creación falla y la tarjeta local permanece.
    await newFragmentButton.click();
    await expect(fragmentTitles).toHaveCount(2);
    await expect(
      page.getByRole("alert").filter({
        hasText: "Could not create the fragment. Try again.",
      }),
    ).toBeVisible();

    // Segundo clic: esta creación sí se persiste y queda arriba.
    const secondCreationResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === scenePath,
    );
    await newFragmentButton.click();
    await expect(fragmentTitles).toHaveCount(3);
    const secondResponse = await secondCreationResponse;
    await secondResponse.finished();

    await expect
      .poll(async () => {
        const result = await database?.query(
          `SELECT COUNT(*)::int AS count FROM "fragments" WHERE "sceneId" = $1`,
          [sceneId],
        );
        return result?.rows[0].count;
      })
      .toBe(2);

    // Editar el primer fragment reintenta su creación; al recibir un
    // createdAt posterior al del segundo, la lista local se reconcilia con el
    // orden que devuelve el servidor.
    await fragmentTitles.nth(1).fill("Retried fragment");
    await expect(page.getByRole("status")).toHaveAttribute(
      "data-save-status",
      "saved",
      { timeout: 10_000 },
    );

    await expect(fragmentTitles.nth(0)).toHaveValue("Retried fragment");
    await expect(fragmentTitles.nth(1)).toHaveValue("");
    await expect(fragmentTitles.nth(2)).toHaveValue("Initial fragment");

    const fragmentsResult = await database?.query(
      `SELECT "title" FROM "fragments" WHERE "sceneId" = $1 ORDER BY "createdAt" DESC`,
      [sceneId],
    );
    expect(fragmentsResult?.rows.map((row) => row.title)).toEqual([
      "Retried fragment",
      "",
      "Initial fragment",
    ]);
  } finally {
    await page.unroute(sceneRouteMatcher);
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("retries a failed fragment creation before navigating back", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryId = await createEntryFixture(`E2E retry back ${Date.now()}`);
  const sceneId = await createSceneFixture(entryId, "Retry back scene");
  const scenePath = `/entries/${entryId}/scenes/${sceneId}`;

  let postAttempts = 0;
  const sceneRouteMatcher = (url: URL) => url.pathname === scenePath;
  await page.route(sceneRouteMatcher, async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    postAttempts += 1;
    if (postAttempts === 1) {
      await route.abort();
      return;
    }
    await route.continue();
  });

  try {
    await page.goto(scenePath);
    const fragmentTitles = page.getByRole("textbox", {
      name: "Fragment title",
    });
    await expect(fragmentTitles).toHaveCount(1);

    await page.getByRole("button", { name: "New fragment" }).click();
    await expect(fragmentTitles).toHaveCount(2);
    await expect(
      page.getByRole("alert").filter({
        hasText: "Could not create the fragment. Try again.",
      }),
    ).toBeVisible();

    // Back reintenta la creación pendiente en vez de abandonar la tarjeta.
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`), {
      timeout: 15_000,
    });

    const fragmentsResult = await database?.query(
      `SELECT COUNT(*)::int AS count FROM "fragments" WHERE "sceneId" = $1`,
      [sceneId],
    );
    expect(fragmentsResult?.rows[0].count).toBe(2);
  } finally {
    await page.unroute(sceneRouteMatcher);
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("old global scene routes are gone", async ({ page }) => {
  const scenesResponse = await page.goto("/scenes");
  expect(scenesResponse?.status()).toBe(404);

  const sceneResponse = await page.goto(`/scenes/${randomUUID()}`);
  expect(sceneResponse?.status()).toBe(404);
});
