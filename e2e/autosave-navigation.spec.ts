import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import { TEST_USER_A_ID } from "./test-users";

const sceneContent = [
  {
    id: randomUUID(),
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text: "Initial fragment text", styles: {} }],
    children: [],
  },
];

const entryContent = [
  {
    id: randomUUID(),
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text: "Initial entry text", styles: {} }],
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
      JSON.stringify(sceneContent),
      "Initial fragment text",
      sceneId,
    ],
  );

  return sceneId;
}

async function createEntryFixture(name: string): Promise<string> {
  if (!database) throw new Error("Database is not connected.");

  const entryId = randomUUID();

  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      entryId,
      TEST_USER_A_ID,
      name,
      "character",
      JSON.stringify(entryContent),
      "Initial entry text",
      null,
    ],
  );

  return entryId;
}

async function holdCreateAndFailNextTitleSave(
  page: Page,
  entryId: string,
  { holdFirstTitleSave = false }: { holdFirstTitleSave?: boolean } = {},
) {
  let markCreateStarted = () => {};
  const createStarted = new Promise<void>((resolve) => {
    markCreateStarted = resolve;
  });
  let releaseCreate = () => {};
  const createCanFinish = new Promise<void>((resolve) => {
    releaseCreate = resolve;
  });
  let markFirstTitleSaveStarted = () => {};
  const firstTitleSaveStarted = new Promise<void>((resolve) => {
    markFirstTitleSaveStarted = resolve;
  });
  let releaseFirstTitleSave = () => {};
  const firstTitleSaveCanFinish = new Promise<void>((resolve) => {
    releaseFirstTitleSave = resolve;
  });
  let postCount = 0;
  let abortNextTitlePost = false;
  let shouldHoldFirstTitleSave = holdFirstTitleSave;
  let heldTitleActionId: string | null = null;
  let abortTitleActionId: string | null = null;

  const getActionId = (headers: Record<string, string>) =>
    headers["next-action"] ?? headers["Next-Action"] ?? null;

  const entryRouteMatcher = (url: URL) =>
    url.pathname === `/entries/${entryId}`;
  await page.route(entryRouteMatcher, async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }

    const actionId = getActionId(route.request().headers());
    postCount += 1;
    if (postCount === 1) {
      markCreateStarted();
      await createCanFinish;
      if (!holdFirstTitleSave) abortNextTitlePost = true;
      await route.continue();
      return;
    }

    if (shouldHoldFirstTitleSave) {
      shouldHoldFirstTitleSave = false;
      heldTitleActionId = actionId;
      markFirstTitleSaveStarted();
      await firstTitleSaveCanFinish;
      abortTitleActionId = heldTitleActionId;
      await route.continue();
      return;
    }

    if (abortTitleActionId && actionId === abortTitleActionId) {
      abortTitleActionId = null;
      await route.abort("failed");
      return;
    }

    if (abortNextTitlePost) {
      abortNextTitlePost = false;
      await route.abort("failed");
      return;
    }

    await route.continue();
  });

  return {
    createStarted,
    releaseCreate,
    firstTitleSaveStarted,
    releaseFirstTitleSave,
    unroute: () => page.unroute(entryRouteMatcher),
  };
}

async function openScene(
  page: import("@playwright/test").Page,
  entryId: string,
  name: string,
) {
  await page.goto(`/entries/${entryId}`);
  await page
    .getByRole("region", { name: "Scenes" })
    .getByRole("listitem")
    .filter({ hasText: name })
    .getByRole("link")
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/entries/${entryId}/scenes/[^/]+$`),
    { timeout: 15_000 },
  );
}

test("scene saves before navigating from the navbar and shows save status", async ({
  page,
}) => {
  const sceneName = `E2E guard navbar ${Date.now()}`;
  const entryId = await createEntryFixture(`${sceneName} entry`);
  const sceneId = await createSceneFixture(entryId, sceneName);
  const savedName = `${sceneName} saved`;
  const finalName = `${sceneName} navbar`;

  try {
    await openScene(page, entryId, sceneName);

    const nameInput = page.getByRole("textbox", { name: "Scene name" });
    const status = page.getByRole("status");

    await nameInput.fill(savedName);
    await expect(status).toHaveAttribute("data-save-status", "unsaved");
    await expect(status).toHaveAttribute("data-save-status", "saved", {
      timeout: 10_000,
    });

    // Editamos y navegamos de inmediato, sin esperar al debounce.
    await nameInput.fill(finalName);
    await page.getByRole("link", { name: "Go to homepage" }).click();

    await expect(page).toHaveURL(/\/$/);

    await page.goto(`/entries/${entryId}`);
    await expect(
      page.getByRole("listitem").filter({ hasText: finalName }),
    ).toBeVisible();

    const sceneResult = await database?.query(
      `SELECT "name" FROM "scenes" WHERE "id" = $1`,
      [sceneId],
    );
    expect(sceneResult?.rows[0].name).toBe(finalName);
  } finally {
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("scene saves before going back in browser history", async ({ page }) => {
  const sceneName = `E2E guard history ${Date.now()}`;
  const entryId = await createEntryFixture(`${sceneName} entry`);
  const sceneId = await createSceneFixture(entryId, sceneName);
  const finalName = `${sceneName} history`;

  try {
    await openScene(page, entryId, sceneName);

    const nameInput = page.getByRole("textbox", { name: "Scene name" });
    await nameInput.fill(finalName);

    await page.goBack();

    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`));

    // El guardado pendiente se vació antes de volver, pero el historial
    // restaura la entry desde la caché del cliente: el listado puede mostrar
    // el nombre anterior hasta que se recargue. Lo comprobamos en la base.
    const sceneResult = await database?.query(
      `SELECT "name" FROM "scenes" WHERE "id" = $1`,
      [sceneId],
    );
    expect(sceneResult?.rows[0].name).toBe(finalName);

    await page.reload();
    await expect(
      page.getByRole("listitem").filter({ hasText: finalName }),
    ).toBeVisible();
  } finally {
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("reload warns before discarding pending scene changes", async ({
  page,
}) => {
  const sceneName = `E2E guard reload ${Date.now()}`;
  const entryId = await createEntryFixture(`${sceneName} entry`);
  const sceneId = await createSceneFixture(entryId, sceneName);
  const finalName = `${sceneName} reloaded`;

  try {
    await openScene(page, entryId, sceneName);

    const nameInput = page.getByRole("textbox", { name: "Scene name" });
    const status = page.getByRole("status");
    await nameInput.fill(finalName);

    // El navegador no permite esperar un guardado asíncrono durante unload.
    // Lo que sí garantizamos es el aviso nativo antes de descartar cambios.
    const dialogPromise = page.waitForEvent("dialog");
    const reloadPromise = page.reload({ timeout: 5_000 }).catch(() => null);
    const dialog = await dialogPromise;

    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    await reloadPromise;

    await expect(page).toHaveURL(
      new RegExp(`/entries/${entryId}/scenes/[^/]+$`),
    );
    await expect(nameInput).toHaveValue(finalName);

    // Si se cancela la recarga, el autosave normal termina y la recarga
    // posterior ya encuentra los datos guardados.
    await expect(status).toHaveAttribute("data-save-status", "saved", {
      timeout: 10_000,
    });
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Scene name" })).toHaveValue(
      finalName,
    );

    const sceneResult = await database?.query(
      `SELECT "name" FROM "scenes" WHERE "id" = $1`,
      [sceneId],
    );
    expect(sceneResult?.rows[0].name).toBe(finalName);
  } finally {
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("entry saves before navigating from the navbar", async ({ page }) => {
  const entryName = `E2E guard entry ${Date.now()}`;
  const entryId = await createEntryFixture(entryName);
  const finalName = `${entryName} saved`;

  try {
    await page.goto(`/entries/${entryId}`);

    const nameInput = page.locator('input[title="Document title"]');
    await expect(nameInput).toHaveValue(entryName);

    await nameInput.fill(finalName);
    await page.getByRole("link", { name: "Go to homepage" }).click();

    await expect(page).toHaveURL(/\/$/);

    const entryResult = await database?.query(
      `SELECT "name" FROM "Entry" WHERE "id" = $1`,
      [entryId],
    );
    expect(entryResult?.rows[0].name).toBe(finalName);
  } finally {
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("reports a deleted entry instead of creating another one", async ({
  page,
}) => {
  const entryName = `E2E deleted title ${Date.now()}`;
  const attemptedName = `${entryName} edited`;
  const entryId = await createEntryFixture(entryName);

  try {
    await page.goto(`/entries/${entryId}`);

    const nameInput = page.locator('input[title="Document title"]');
    await expect(nameInput).toHaveValue(entryName);

    // Otra pestaña manda la ficha a la papelera mientras el editor sigue abierto.
    await database?.query(
      `UPDATE "Entry" SET "deletedAt" = NOW(), "deletedBatchId" = "id" WHERE "id" = $1`,
      [entryId],
    );

    await nameInput.fill(attemptedName);
    await page.getByRole("button", { name: "Add new" }).click();

    await expect(
      page.getByRole("alert").filter({ hasText: "Entry not found." }),
    ).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`));

    const entryResult = await database?.query(
      `SELECT "name" FROM "Entry" WHERE "id" = $1`,
      [entryId],
    );
    expect(entryResult?.rows[0].name).toBe(entryName);
  } finally {
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("entry title enforces the 100 character limit and flags legacy long titles", async ({
  page,
}) => {
  const legacyTitle = "a".repeat(101);
  const entryId = await createEntryFixture(legacyTitle);
  const nearLimitTitle = "c".repeat(99);
  const astralTooLongTitle = "𠀀".repeat(101);
  const finalTitle = "𠀀".repeat(100);

  try {
    await page.goto(`/entries/${entryId}`);

    const nameInput = page.locator('input[title="Document title"]');
    const titleAlert = page
      .getByRole("alert")
      .filter({ hasText: "Title must be 100 characters or fewer." });
    await expect(nameInput).toHaveValue(legacyTitle);
    await expect(nameInput).not.toHaveAttribute("maxlength");
    await expect(titleAlert).toBeVisible();

    await nameInput.fill(nearLimitTitle);
    await nameInput.press("End");
    await page.keyboard.type("xy");
    await expect(nameInput).toHaveValue(`${nearLimitTitle}xy`);
    await expect(titleAlert).toBeVisible();

    await nameInput.fill(astralTooLongTitle);
    await expect(titleAlert).toBeVisible();

    await nameInput.fill(finalTitle);
    await expect(titleAlert).toHaveCount(0);
    await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
      timeout: 10_000,
    });

    await expect
      .poll(
        async () => {
          const entryResult = await database?.query(
            `SELECT "name" FROM "Entry" WHERE "id" = $1`,
            [entryId],
          );
          return entryResult?.rows[0]?.name ?? null;
        },
        { timeout: 10_000 },
      )
      .toBe(finalTitle);
  } finally {
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("a new entry is created before navigating away", async ({ page }) => {
  const entryName = `E2E guard new entry ${Date.now()}`;
  let entryId: string | null = null;

  try {
    await page.goto("/");
    await page.getByRole("button", { name: "Add new" }).click();

    await page.waitForURL(
      (url) => /^\/entries\/[^/]+$/.test(url.pathname),
      { timeout: 15_000 },
    );
    entryId = new URL(page.url()).pathname.split("/").pop() ?? null;
    expect(entryId).not.toBeNull();

    const nameInput = page.locator('input[title="Document title"]');
    await expect(nameInput).toHaveValue("Untitled");
    await nameInput.fill(entryName);

    const editor = page.locator(".bn-editor");
    await editor.click();
    await page.keyboard.type("Draft text");

    await page.getByRole("link", { name: "Go to homepage" }).click();

    await expect(page).toHaveURL(/\/$/);

    await expect
      .poll(
        async () => {
          const entryResult = await database?.query(
            `SELECT "name", "plainText" FROM "Entry" WHERE "id" = $1`,
            [entryId],
          );
          const row = entryResult?.rows[0];
          return row
            ? row.name === entryName &&
                String(row.plainText).includes("Draft text")
            : false;
        },
        { timeout: 15_000 },
      )
      .toBe(true);
  } finally {
    if (!entryId) {
      const match = /^\/entries\/([^/]+)$/.exec(
        new URL(page.url()).pathname,
      );
      entryId = match?.[1] ?? null;
    }
    if (entryId) {
      await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
    } else {
      await database?.query(`DELETE FROM "Entry" WHERE "name" = $1`, [
        entryName,
      ]);
    }
  }
});

test("waits for creation and keeps edits typed right after opening", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryName = `E2E pending create ${Date.now()}`;

  let markCreateStarted = () => {};
  const createStarted = new Promise<void>((resolve) => {
    markCreateStarted = resolve;
  });
  let releaseCreate = () => {};
  const createCanFinish = new Promise<void>((resolve) => {
    releaseCreate = resolve;
  });
  let holdsNextCreate = true;

  // Retenemos la Server Action que crea la ficha para comprobar el estado
  // pendiente del botón y que abrir el editor ocurre solo cuando ya hay id.
  const createRouteMatcher = (url: URL) => url.pathname === "/";
  await page.route(createRouteMatcher, async (route) => {
    if (!holdsNextCreate || route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    holdsNextCreate = false;
    markCreateStarted();
    await createCanFinish;
    await route.continue();
  });

  let entryId: string | null = null;
  try {
    await page.goto("/");

    const addButton = page.getByRole("button", { name: "Add new" });
    await addButton.click();
    await createStarted;

    await expect(addButton).toBeDisabled();
    await expect(addButton).toHaveAttribute("aria-busy", "true");

    releaseCreate();
    await page.waitForURL((url) => /^\/entries\/[^/]+$/.test(url.pathname), {
      timeout: 15_000,
    });
    entryId = new URL(page.url()).pathname.split("/").pop() ?? null;
    expect(entryId).not.toBeNull();

    const nameInput = page.locator('input[title="Document title"]');
    await nameInput.fill(entryName);

    const editor = page.locator(".bn-editor");
    await editor.click();
    await page.keyboard.type("Draft text");

    await expect
      .poll(
        async () => {
          const entryResult = await database?.query(
            `SELECT "plainText" FROM "Entry" WHERE "id" = $1`,
            [entryId],
          );
          return entryResult?.rows[0]?.plainText ?? null;
        },
        { timeout: 15_000 },
      )
      .toContain("Draft text");

    await expect
      .poll(
        async () => {
          const entryResult = await database?.query(
            `SELECT "name" FROM "Entry" WHERE "id" = $1`,
            [entryId],
          );
          return entryResult?.rows[0]?.name ?? null;
        },
        { timeout: 15_000 },
      )
      .toBe(entryName);
  } finally {
    releaseCreate();
    await page.unroute(createRouteMatcher);
    if (!entryId) {
      const match = /^\/entries\/([^/]+)$/.exec(
        new URL(page.url()).pathname,
      );
      entryId = match?.[1] ?? null;
    }
    if (entryId) {
      await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
    } else {
      await database?.query(`DELETE FROM "Entry" WHERE "name" = $1`, [
        entryName,
      ]);
    }
  }
});

test("keeps the editor when changes made during creation cannot be saved", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryName = `E2E creation race ${Date.now()}`;
  const attemptedName = `${entryName} edited`;
  const entryId = await createEntryFixture(entryName);
  const { createStarted, releaseCreate, unroute } =
    await holdCreateAndFailNextTitleSave(page, entryId);

  try {
    await page.goto(`/entries/${entryId}`);

    const nameInput = page.locator('input[title="Document title"]');
    await expect(nameInput).toHaveValue(entryName);

    const addChildButton = page.getByRole("button", {
      name: `Add child of ${entryName}`,
    });
    await addChildButton.click();
    await createStarted;

    // El editor actual sigue admitiendo cambios mientras se crea la hija.
    await nameInput.fill(attemptedName);
    releaseCreate();

    await expect(
      page.getByRole("alert").filter({
        hasText: "Could not save your changes. Please try again.",
      }),
    ).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`));

    const childrenAfterFailure = await database?.query(
      `SELECT COUNT(*)::int AS count FROM "Entry" WHERE "parentId" = $1`,
      [entryId],
    );
    expect(childrenAfterFailure?.rows[0].count).toBe(1);

    // El reintento reutiliza el id creado en vez de crear otra ficha hija.
    await addChildButton.click();

    await page.waitForURL(
      (url) =>
        /^\/entries\/[^/]+$/.test(url.pathname) &&
        url.pathname !== `/entries/${entryId}`,
      { timeout: 15_000 },
    );

    const childrenAfterRetry = await database?.query(
      `SELECT "id" FROM "Entry" WHERE "parentId" = $1 AND "deletedAt" IS NULL`,
      [entryId],
    );
    expect(childrenAfterRetry?.rows).toHaveLength(1);
    expect(new URL(page.url()).pathname).toBe(
      `/entries/${childrenAfterRetry?.rows[0].id}`,
    );

    const parentResult = await database?.query(
      `SELECT "name" FROM "Entry" WHERE "id" = $1`,
      [entryId],
    );
    expect(parentResult?.rows[0].name).toBe(attemptedName);
  } finally {
    releaseCreate();
    await unroute();
    await database?.query(`DELETE FROM "Entry" WHERE "parentId" = $1`, [
      entryId,
    ]);
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("creates another child when the pending entry was deleted before retry", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryName = `E2E deleted pending child ${Date.now()}`;
  const attemptedName = `${entryName} edited`;
  const entryId = await createEntryFixture(entryName);
  const { createStarted, releaseCreate, unroute } =
    await holdCreateAndFailNextTitleSave(page, entryId);

  try {
    await page.goto(`/entries/${entryId}`);

    const nameInput = page.locator('input[title="Document title"]');
    await expect(nameInput).toHaveValue(entryName);

    const addChildButton = page.getByRole("button", {
      name: `Add child of ${entryName}`,
    });
    await addChildButton.click();
    await createStarted;

    await nameInput.fill(attemptedName);
    releaseCreate();

    await expect(
      page.getByRole("alert").filter({
        hasText: "Could not save your changes. Please try again.",
      }),
    ).toBeVisible();

    const createdChildResult = await database?.query(
      `SELECT "id" FROM "Entry" WHERE "parentId" = $1`,
      [entryId],
    );
    const deletedChildId = createdChildResult?.rows[0]?.id as string | undefined;
    expect(deletedChildId).toBeTruthy();

    await database?.query(
      `UPDATE "Entry" SET "deletedAt" = NOW(), "deletedBatchId" = "id" WHERE "id" = $1`,
      [deletedChildId],
    );

    await addChildButton.click();
    await page.waitForURL(
      (url) =>
        /^\/entries\/[^/]+$/.test(url.pathname) &&
        url.pathname !== `/entries/${entryId}`,
      { timeout: 15_000 },
    );

    const activeChildrenResult = await database?.query(
      `SELECT "id" FROM "Entry" WHERE "parentId" = $1 AND "deletedAt" IS NULL`,
      [entryId],
    );
    expect(activeChildrenResult?.rows).toHaveLength(1);
    const activeChildId = activeChildrenResult?.rows[0]?.id;
    expect(new URL(page.url()).pathname).toBe(`/entries/${activeChildId}`);
    expect(activeChildId).not.toBe(deletedChildId);
  } finally {
    releaseCreate();
    await unroute();
    await database?.query(`DELETE FROM "Entry" WHERE "parentId" = $1`, [
      entryId,
    ]);
    await database?.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  }
});

test("keeps the editor when changes typed during the final save cannot be saved", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const entryName = `E2E final save race ${Date.now()}`;
  const firstEditedName = `${entryName} edited`;
  const finalEditedName = `${entryName} final`;
  const entryId = await createEntryFixture(entryName);
  const {
    createStarted,
    releaseCreate,
    firstTitleSaveStarted,
    releaseFirstTitleSave,
    unroute,
  } = await holdCreateAndFailNextTitleSave(page, entryId, {
    holdFirstTitleSave: true,
  });

  try {
    await page.goto(`/entries/${entryId}`);

    const nameInput = page.locator('input[title="Document title"]');
    await expect(nameInput).toHaveValue(entryName);

    const addChildButton = page.getByRole("button", {
      name: `Add child of ${entryName}`,
    });
    await addChildButton.click();
    await createStarted;

    // Edit during creation so the creation flow has to flush this title.
    await nameInput.fill(firstEditedName);
    releaseCreate();
    await firstTitleSaveStarted;

    // Edit again while that title save is still in flight.
    await nameInput.fill(finalEditedName);
    releaseFirstTitleSave();

    await expect(
      page.getByRole("alert").filter({
        hasText: "Could not save your changes. Please try again.",
      }),
    ).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`));

    const childrenAfterFailure = await database?.query(
      `SELECT COUNT(*)::int AS count FROM "Entry" WHERE "parentId" = $1`,
      [entryId],
    );
    expect(childrenAfterFailure?.rows[0].count).toBe(1);

    // Retry reuses the created child and saves the latest title before leaving.
    await addChildButton.click();
    await page.waitForURL(
      (url) =>
        /^\/entries\/[^/]+$/.test(url.pathname) &&
        url.pathname !== `/entries/${entryId}`,
      { timeout: 15_000 },
    );

    const childrenAfterRetry = await database?.query(
      `SELECT "id" FROM "Entry" WHERE "parentId" = $1 AND "deletedAt" IS NULL`,
      [entryId],
    );
    expect(childrenAfterRetry?.rows).toHaveLength(1);
    expect(new URL(page.url()).pathname).toBe(
      `/entries/${childrenAfterRetry?.rows[0].id}`,
    );

    const parentResult = await database?.query(
      `SELECT "name" FROM "Entry" WHERE "id" = $1`,
      [entryId],
    );
    expect(parentResult?.rows[0].name).toBe(finalEditedName);
  } finally {
    releaseCreate();
    releaseFirstTitleSave();
    await unroute();
    await database?.query(
      `UPDATE "Entry" SET "deletedAt" = NOW(), "deletedBatchId" = "id" WHERE "parentId" = $1`,
      [entryId],
    );
    await database?.query(
      `UPDATE "Entry" SET "deletedAt" = NOW(), "deletedBatchId" = "id" WHERE "id" = $1`,
      [entryId],
    );
  }
});
