// Comprueba que una respuesta de guardado retrasada no descarte un título
// remoto más reciente: al terminar el guardado se reconcilia con una lectura
// fresca aunque el sondeo ya lo hubiera recibido durante el guardado.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import { TEST_USER_A_ID, TEST_USER_A_STORAGE_STATE } from "./test-users";

const entryId = randomUUID();
const initialName = `E2E title race ${Date.now()}`;
const reconciliationEntryId = randomUUID();
const reconciliationInitialName = `E2E title reconcile ${Date.now()}`;
const stalePollEntryId = randomUUID();
const stalePollInitialName = `E2E title stale poll ${Date.now()}`;

const initialContent = [
  {
    id: randomUUID(),
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text: "Contenido base", styles: {} }],
    children: [],
  },
];

let database: Client | undefined;

test.beforeAll(async () => {
  database = await connectTestDatabase();

  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      entryId,
      TEST_USER_A_ID,
      initialName,
      "character",
      JSON.stringify(initialContent),
      "Contenido base",
      null,
    ],
  );
  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      reconciliationEntryId,
      TEST_USER_A_ID,
      reconciliationInitialName,
      "character",
      JSON.stringify(initialContent),
      "Contenido base",
      null,
    ],
  );
  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      stalePollEntryId,
      TEST_USER_A_ID,
      stalePollInitialName,
      "character",
      JSON.stringify(initialContent),
      "Contenido base",
      null,
    ],
  );
});

test.afterAll(async () => {
  if (!database) return;

  try {
    await database.query(
      `DELETE FROM "Entry" WHERE "id" = $1 OR "id" = $2 OR "id" = $3`,
      [entryId, reconciliationEntryId, stalePollEntryId],
    );
  } finally {
    await database.end();
  }
});

test("un título remoto recibido durante el guardado no se pierde al responder", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);

  await page.goto(`/entries/${entryId}`);
  const titleA = page.locator('input[title="Document title"]');
  await expect(page.locator(".bn-editor")).toBeVisible({ timeout: 15_000 });
  await expect(titleA).toHaveValue(initialName);

  const localName = `${initialName} local`;
  const remoteName = `${initialName} remoto`;

  let markLocalSaveApplied = () => {};
  const localSaveApplied = new Promise<void>((resolve) => {
    markLocalSaveApplied = resolve;
  });
  let releaseLocalSaveResponse = () => {};
  const localSaveResponseReleased = new Promise<void>((resolve) => {
    releaseLocalSaveResponse = resolve;
  });
  let holdsNextAction = true;

  const entryPath = `/entries/${entryId}`;
  const entryRouteMatcher = (url: URL) => url.pathname === entryPath;
  await page.route(entryRouteMatcher, async (route) => {
    if (!holdsNextAction || route.request().method() !== "POST") {
      await route.continue();
      return;
    }

    holdsNextAction = false;
    // El servidor ya aplicó el guardado local, pero la pestaña aún no recibe
    // la respuesta que marca el fin del guardado.
    const response = await route.fetch();
    markLocalSaveApplied();
    await localSaveResponseReleased;
    await route.fulfill({ response });
  });

  const secondContext = await browser.newContext({
    storageState: TEST_USER_A_STORAGE_STATE,
  });
  const secondPage = await secondContext.newPage();

  try {
    await titleA.fill(localName);
    await titleA.blur();
    await localSaveApplied;

    const storedLocal = await database?.query(
      `SELECT "name" FROM "Entry" WHERE "id" = $1`,
      [entryId],
    );
    expect(storedLocal?.rows[0].name).toBe(localName);

    await secondPage.goto(`/entries/${entryId}`);
    const titleSecond = secondPage.locator('input[title="Document title"]');
    await expect(secondPage.locator(".bn-editor")).toBeVisible({
      timeout: 15_000,
    });
    await expect(titleSecond).toHaveValue(localName);

    const remoteTitlePoll = page.waitForResponse(
      async (response) => {
        if (
          !response.url().endsWith(`/api/entries/${entryId}/sync`) ||
          !response.ok()
        ) {
          return false;
        }
        try {
          const payload = (await response.json()) as { entryName?: string };
          return payload.entryName === remoteName;
        } catch {
          return false;
        }
      },
      { timeout: 15_000 },
    );

    await titleSecond.fill(remoteName);
    await titleSecond.blur();
    await remoteTitlePoll;

    // A ya conoce el título remoto, pero sigue mostrando el local porque su
    // guardado continúa en vuelo.
    await expect(titleA).toHaveValue(localName);

    releaseLocalSaveResponse();
    await expect(titleA).toHaveValue(remoteName, { timeout: 15_000 });
  } finally {
    releaseLocalSaveResponse();
    await page.unroute(entryRouteMatcher);
    await secondContext.close();
  }
});

test("una lectura fresca intermedia no oculta un título remoto posterior", async ({
  page,
}) => {
  test.setTimeout(60_000);

  const entryPath = `/entries/${reconciliationEntryId}`;
  const syncPath = `/api/entries/${reconciliationEntryId}/sync`;
  const entryRouteMatcher = (url: URL) => url.pathname === entryPath;
  const syncRouteMatcher = (url: URL) => url.pathname === syncPath;

  let holdSync = false;
  let releaseHeldSync = () => {};
  let markSyncHeld = () => {};
  const syncHeld = new Promise<void>((resolve) => {
    markSyncHeld = resolve;
  });

  await page.route(syncRouteMatcher, async (route) => {
    if (holdSync) {
      markSyncHeld();
      await new Promise<void>((resolve) => {
        releaseHeldSync = resolve;
      });
    }
    await route.continue();
  });

  await page.goto(entryPath);
  const title = page.locator('input[title="Document title"]');
  await expect(page.locator(".bn-editor")).toBeVisible({ timeout: 15_000 });
  await expect(title).toHaveValue(reconciliationInitialName);

  const localName = `${reconciliationInitialName} local`;
  const remoteName = `${reconciliationInitialName} remoto`;
  const interimName = `${reconciliationInitialName} intermedio`;

  let markLocalSaveApplied = () => {};
  const localSaveApplied = new Promise<void>((resolve) => {
    markLocalSaveApplied = resolve;
  });
  let releaseLocalSaveResponse = () => {};
  const localSaveResponseReleased = new Promise<void>((resolve) => {
    releaseLocalSaveResponse = resolve;
  });
  let holdsNextAction = true;

  await page.route(entryRouteMatcher, async (route) => {
    if (!holdsNextAction || route.request().method() !== "POST") {
      await route.continue();
      return;
    }

    holdsNextAction = false;
    const response = await route.fetch();
    markLocalSaveApplied();
    await localSaveResponseReleased;
    await route.fulfill({ response });
  });

  try {
    await title.fill(localName);
    await title.blur();
    await localSaveApplied;

    const remoteTitlePoll = page.waitForResponse(
      async (response) => {
        if (!response.url().endsWith(syncPath) || !response.ok()) {
          return false;
        }
        try {
          const payload = (await response.json()) as { entryName?: string };
          return payload.entryName === remoteName;
        } catch {
          return false;
        }
      },
      { timeout: 15_000 },
    );

    await database?.query(
      `UPDATE "Entry" SET "name" = $2 WHERE "id" = $1`,
      [reconciliationEntryId, remoteName],
    );
    await remoteTitlePoll;

    // Congelamos el siguiente sondeo para que la lectura fresca vea C antes
    // que la interfaz reciba un sondeo con C.
    holdSync = true;
    await syncHeld;

    await database?.query(
      `UPDATE "Entry" SET "name" = $2 WHERE "id" = $1`,
      [reconciliationEntryId, interimName],
    );
    releaseLocalSaveResponse();
    await expect(title).toHaveValue(interimName, { timeout: 15_000 });

    await database?.query(
      `UPDATE "Entry" SET "name" = $2 WHERE "id" = $1`,
      [reconciliationEntryId, remoteName],
    );
    holdSync = false;
    releaseHeldSync();
    await expect(title).toHaveValue(remoteName, { timeout: 15_000 });
  } finally {
    holdSync = false;
    releaseHeldSync();
    releaseLocalSaveResponse();
    await page.unroute(syncRouteMatcher);
    await page.unroute(entryRouteMatcher);
  }
});

test("un sondeo antiguo entregado tras confirmar el título no lo revierte", async ({
  page,
}) => {
  test.setTimeout(60_000);

  const entryPath = `/entries/${stalePollEntryId}`;
  const syncPath = `/api/entries/${stalePollEntryId}/sync`;
  const syncRouteMatcher = (url: URL) => url.pathname === syncPath;
  const staleName = `${stalePollInitialName} antiguo`;
  const localName = `${stalePollInitialName} local`;

  let mode: "capture" | "hold" = "capture";
  let markStaleCaptured = () => {};
  const staleCaptured = new Promise<void>((resolve) => {
    markStaleCaptured = resolve;
  });
  let releaseStaleResponse = () => {};
  const staleResponseReleased = new Promise<void>((resolve) => {
    releaseStaleResponse = resolve;
  });
  let releaseHeldPolls = () => {};
  const heldPollsReleased = new Promise<void>((resolve) => {
    releaseHeldPolls = resolve;
  });
  let stopRouting = false;
  let markFollowingPollHeld = () => {};
  const followingPollHeld = new Promise<void>((resolve) => {
    markFollowingPollHeld = resolve;
  });
  const activeRouteHandlers = new Set<Promise<void>>();

  await page.route(syncRouteMatcher, (route) => {
    const handler = (async () => {
      if (stopRouting) {
        await route.continue();
        return;
      }
      if (mode === "capture") {
        const response = await route.fetch();
        const body = await response.text();
        let entryName: string | undefined;
        try {
          entryName = (JSON.parse(body) as { entryName?: string }).entryName;
        } catch {
          entryName = undefined;
        }
        if (entryName === staleName) {
          mode = "hold";
          markStaleCaptured();
          await staleResponseReleased;
        }
        await route.fulfill({ response, body });
        return;
      }

      markFollowingPollHeld();
      await heldPollsReleased;
      await route.continue();
    })();
    activeRouteHandlers.add(handler);
    void handler.then(
      () => activeRouteHandlers.delete(handler),
      () => activeRouteHandlers.delete(handler),
    );
  });

  await page.goto(entryPath);
  const title = page.locator('input[title="Document title"]');
  await expect(page.locator(".bn-editor")).toBeVisible({ timeout: 15_000 });
  await expect(title).toHaveValue(stalePollInitialName);

  try {
    await database?.query(
      `UPDATE "Entry" SET "name" = $2 WHERE "id" = $1`,
      [stalePollEntryId, staleName],
    );
    await staleCaptured;

    await title.fill(localName);
    await expect(
      page.locator('[role="status"][data-save-status="unsaved"]'),
    ).toBeVisible();
    await title.blur();
    await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
      timeout: 15_000,
    });

    releaseStaleResponse();
    await followingPollHeld;
    await expect(title).toHaveValue(localName);
  } finally {
    stopRouting = true;
    releaseStaleResponse();
    releaseHeldPolls();
    while (activeRouteHandlers.size > 0) {
      await Promise.allSettled([...activeRouteHandlers]);
    }
    await page.unroute(syncRouteMatcher);
  }
});
