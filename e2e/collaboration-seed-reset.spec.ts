// Comprueba con IndexedDB real que dos pestañas de la misma entrada sobreviven
// al reset de siembra duplicado sin que una borre la caché compartida de la otra.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import {
  TEST_USER_A_ID,
  TEST_USER_A_STORAGE_STATE,
} from "./test-users";

const entryId = randomUUID();
const initialName = `E2E seed reset ${Date.now()}`;
const staleResetEntryId = randomUUID();
const staleResetEntryName = `E2E stale reset ${Date.now()}`;
const legacyEditEntryId = randomUUID();
const legacyEditEntryName = `E2E legacy edit ${Date.now()}`;
const replacementEditEntryId = randomUUID();
const replacementEditEntryName = `E2E replacement edit ${Date.now()}`;
const initialText = "Base semilla";

const initialContent = [
  {
    id: randomUUID(),
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text: initialText, styles: {} }],
    children: [],
  },
];

let database: Client | undefined;

function createSyncGate() {
  let release!: () => void;
  let notifyRequested!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested = new Promise<void>((resolve) => {
    notifyRequested = resolve;
  });
  return { released, release, requested, notifyRequested };
}

type MetaDbGateWindow = Window & {
  __lorebookHoldMetaDbOpen?: boolean;
  __lorebookMetaDbOpenPending?: boolean;
  __lorebookReleaseMetaDbOpen?: (() => void) | null;
};

// Retiene la apertura del puntero durable para pausar el reemplazo después de
// entregar el documento nuevo a React y antes de conectar su persistencia.
async function installMetaDbOpenGate(page: Page) {
  await page.addInitScript(() => {
    const originalOpen = IDBFactory.prototype.open;
    const testWindow = window as unknown as MetaDbGateWindow;
    testWindow.__lorebookHoldMetaDbOpen = false;
    testWindow.__lorebookMetaDbOpenPending = false;
    testWindow.__lorebookReleaseMetaDbOpen = null;
    IDBFactory.prototype.open = function open(name: string, version?: number) {
      if (
        name === "lorebook-collab-persistence-meta" &&
        testWindow.__lorebookHoldMetaDbOpen
      ) {
        testWindow.__lorebookHoldMetaDbOpen = false;
        testWindow.__lorebookMetaDbOpenPending = true;
        const fakeRequest = {
          result: null as IDBDatabase | null,
          error: null as DOMException | null,
          onupgradeneeded: null as
            | ((event: IDBVersionChangeEvent) => void)
            | null,
          onsuccess: null as ((event: Event) => void) | null,
          onerror: null as ((event: Event) => void) | null,
          onblocked: null as ((event: Event) => void) | null,
        };
        testWindow.__lorebookReleaseMetaDbOpen = () => {
          const realRequest =
            version === undefined
              ? originalOpen.call(this, name)
              : originalOpen.call(this, name, version);
          realRequest.onupgradeneeded = (event) => {
            fakeRequest.result = realRequest.result;
            fakeRequest.onupgradeneeded?.(event);
          };
          realRequest.onsuccess = (event) => {
            fakeRequest.result = realRequest.result;
            fakeRequest.onsuccess?.(event);
          };
          realRequest.onerror = (event) => {
            fakeRequest.error = realRequest.error;
            fakeRequest.onerror?.(event);
          };
        };
        return fakeRequest as unknown as IDBOpenDBRequest;
      }
      return version === undefined
        ? originalOpen.call(this, name)
        : originalOpen.call(this, name, version);
    };
  });
}

async function armMetaDbOpenGate(page: Page) {
  await page.evaluate(() => {
    (window as unknown as MetaDbGateWindow).__lorebookHoldMetaDbOpen = true;
  });
}

async function waitForMetaDbOpenGate(page: Page) {
  await page.waitForFunction(
    () =>
      (window as unknown as MetaDbGateWindow).__lorebookMetaDbOpenPending ===
      true,
  );
}

async function releaseMetaDbOpenGate(page: Page) {
  await page.evaluate(() => {
    const testWindow = window as unknown as MetaDbGateWindow;
    testWindow.__lorebookMetaDbOpenPending = false;
    testWindow.__lorebookReleaseMetaDbOpen?.();
  });
}

async function blockPersistenceLocalStorage(page: Page) {
  await page.addInitScript(() => {
    const originalGetItem = Storage.prototype.getItem;
    const originalSetItem = Storage.prototype.setItem;
    const isPersistenceKey = (key: string) =>
      key.startsWith("lorebook-collab-persistence:");
    Storage.prototype.getItem = function getItem(key: string) {
      if (isPersistenceKey(key)) {
        throw new DOMException("Blocked", "SecurityError");
      }
      return originalGetItem.call(this, key);
    };
    Storage.prototype.setItem = function setItem(key: string, value: string) {
      if (isPersistenceKey(key)) {
        throw new DOMException("Blocked", "SecurityError");
      }
      originalSetItem.call(this, key, value);
    };
  });
}

async function countIndexedDbUpdates(
  page: Page,
  databaseName: string,
): Promise<number> {
  return page.evaluate(async (name) => {
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === name)) {
      return -1;
    }
    return new Promise<number>((resolve) => {
      const request = indexedDB.open(name);
      request.onerror = () => resolve(-1);
      request.onsuccess = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("updates")) {
          database.close();
          resolve(0);
          return;
        }
        const transaction = database.transaction("updates", "readonly");
        const countRequest = transaction.objectStore("updates").count();
        countRequest.onsuccess = () => resolve(countRequest.result);
        countRequest.onerror = () => resolve(-1);
        transaction.oncomplete = () => database.close();
      };
    });
  }, databaseName);
}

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
      initialText,
      null,
    ],
  );
  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      staleResetEntryId,
      TEST_USER_A_ID,
      staleResetEntryName,
      "character",
      JSON.stringify(initialContent),
      initialText,
      null,
    ],
  );
  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      legacyEditEntryId,
      TEST_USER_A_ID,
      legacyEditEntryName,
      "character",
      JSON.stringify(initialContent),
      initialText,
      null,
    ],
  );
  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      replacementEditEntryId,
      TEST_USER_A_ID,
      replacementEditEntryName,
      "character",
      JSON.stringify(initialContent),
      initialText,
      null,
    ],
  );
});

test.afterAll(async () => {
  if (!database) return;

  try {
    await database.query(
      `DELETE FROM "Entry" WHERE "id" IN ($1, $2, $3, $4)`,
      [entryId, staleResetEntryId, legacyEditEntryId, replacementEditEntryId],
    );
  } finally {
    await database.end();
  }
});

test("dos pestañas sobreviven al reset de siembra duplicado", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const secondPage = await page.context().newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  secondPage.on("pageerror", (error) => pageErrors.push(error.message));
  await blockPersistenceLocalStorage(page);
  await blockPersistenceLocalStorage(secondPage);

  const firstGate = createSyncGate();
  const secondGate = createSyncGate();
  const syncPattern = `**/api/entries/${entryId}/sync`;
  let firstHeld = false;
  let secondHeld = false;

  await page.route(syncPattern, async (route) => {
    if (!firstHeld) {
      firstHeld = true;
      firstGate.notifyRequested();
      await firstGate.released;
    }
    await route.continue();
  });
  await secondPage.route(syncPattern, async (route) => {
    if (!secondHeld) {
      secondHeld = true;
      secondGate.notifyRequested();
      await secondGate.released;
    }
    await route.continue();
  });

  try {
    // Ambas pestañas cargan la entrada legacy antes de que ninguna siembre.
    await page.goto(`/entries/${entryId}`);
    await firstGate.requested;
    await secondPage.goto(`/entries/${entryId}`);
    await secondGate.requested;

    firstGate.release();
    await expect
      .poll(
        async () => {
          const result = await database?.query(
            `SELECT "ydoc" IS NOT NULL AS "seeded" FROM "Entry" WHERE "id" = $1`,
            [entryId],
          );
          return result?.rows[0]?.seeded ?? false;
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    const seededRow = await database?.query(
      `SELECT "docGeneration" FROM "Entry" WHERE "id" = $1`,
      [entryId],
    );
    expect(seededRow?.rows[0]?.docGeneration).toBe(0);

    const editorA = page.locator(".bn-editor");
    await expect(editorA).toBeVisible({ timeout: 15_000 });
    await expect(editorA).toContainText(initialText);
    await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
      timeout: 15_000,
    });

    // La segunda pestaña manda su semilla obsoleta y recibe el reset de la
    // siembra ya consolidada con la misma generación 0; ambas deben abrir una
    // identidad de caché nueva sin borrar la base compartida de la otra.
    secondGate.release();
    const editorB = secondPage.locator(".bn-editor");
    await expect(editorB).toBeVisible({ timeout: 15_000 });
    await expect(editorB).toContainText(initialText);
    await expect(
      secondPage.locator('[data-save-status="saved"]'),
    ).toBeVisible({ timeout: 15_000 });

    const paragraphA = editorA
      .locator('[data-content-type="paragraph"]')
      .first();
    await paragraphA.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" desde A");
    await expect(editorB).toContainText("desde A", { timeout: 15_000 });

    const paragraphB = editorB
      .locator('[data-content-type="paragraph"]')
      .first();
    await paragraphB.click();
    await secondPage.keyboard.press("End");
    await secondPage.keyboard.type(" desde B");
    await expect(editorA).toContainText("desde B", { timeout: 15_000 });

    await expect
      .poll(
        async () => {
          const result = await database?.query(
            `SELECT "plainText" FROM "Entry" WHERE "id" = $1`,
            [entryId],
          );
          const plainText = String(result?.rows[0]?.plainText ?? "");
          return (
            plainText.includes("desde A") &&
            plainText.includes("desde B") &&
            plainText.split(initialText).length === 2
          );
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    // Con localStorage bloqueado, el puntero durable de IndexedDB debe evitar
    // que la recarga vuelva a cargar la caché histórica con la semilla vieja.
    await secondPage.reload();
    const reloadedEditor = secondPage.locator(".bn-editor");
    await expect(reloadedEditor).toBeVisible({ timeout: 15_000 });
    await expect(reloadedEditor).toContainText("desde A", {
      timeout: 15_000,
    });
    await expect(reloadedEditor).toContainText("desde B", {
      timeout: 15_000,
    });
    const reloadedText = await reloadedEditor.innerText();
    expect(reloadedText.split(initialText).length).toBe(2);

    expect(pageErrors).toEqual([]);
  } finally {
    firstGate.release();
    secondGate.release();
    await secondPage.close();
  }
});

test("un reset obsoleto conserva la edición local al recargar sin sincronizar", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.addInitScript(
    ({ entryId: targetEntryId, record }) => {
      localStorage.setItem(
        `lorebook-collab-persistence:${targetEntryId}`,
        JSON.stringify(record),
      );
    },
    {
      entryId: staleResetEntryId,
      record: { generation: 0, version: 5 },
    },
  );

  const syncPattern = `**/api/entries/${staleResetEntryId}/sync`;
  let blockSync = false;
  await page.route(syncPattern, async (route) => {
    if (blockSync) {
      await route.abort();
      return;
    }
    await route.continue();
  });

  await page.goto(`/entries/${staleResetEntryId}`);
  const editor = page.locator(".bn-editor");
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await expect(editor).toContainText(initialText);
  await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
    timeout: 15_000,
  });

  blockSync = true;
  const paragraph = editor.locator('[data-content-type="paragraph"]').first();
  await paragraph.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" local");
  await expect(editor).toContainText("local");

  await expect
    .poll(
      () =>
        countIndexedDbUpdates(
          page,
          `lorebook-entry:${staleResetEntryId}:g0:c5`,
        ),
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(2);

  await page.unroute(syncPattern);
  await page.reload();
  const reloadedEditor = page.locator(".bn-editor");
  await expect(reloadedEditor).toBeVisible({ timeout: 15_000 });
  await expect(reloadedEditor).toContainText("local", { timeout: 15_000 });
  await expect
    .poll(
      async () => {
        const result = await database?.query(
          `SELECT "plainText" FROM "Entry" WHERE "id" = $1`,
          [staleResetEntryId],
        );
        return String(result?.rows[0]?.plainText ?? "");
      },
      { timeout: 15_000 },
    )
    .toContain("local");

  expect(pageErrors).toEqual([]);
});

test("conserva las ediciones de la caché histórica cuando otra pestaña publica un reset", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  // Otra pestaña en un contexto aislado siembra la entrada en el servidor sin
  // dejar puntero ni caché en este navegador.
  const seederContext = await browser.newContext({
    storageState: TEST_USER_A_STORAGE_STATE,
  });
  try {
    const seederPage = await seederContext.newPage();
    await seederPage.goto(`/entries/${legacyEditEntryId}`);
    await expect(seederPage.locator(".bn-editor")).toContainText(initialText, {
      timeout: 15_000,
    });
    await expect(
      seederPage.locator('[data-save-status="saved"]'),
    ).toBeVisible({ timeout: 15_000 });
  } finally {
    await seederContext.close();
  }

  const syncPattern = `**/api/entries/${legacyEditEntryId}/sync`;
  let blockSync = false;
  await page.route(syncPattern, async (route) => {
    if (blockSync) {
      await route.abort();
      return;
    }
    await route.continue();
  });

  await page.goto(`/entries/${legacyEditEntryId}`);
  const editor = page.locator(".bn-editor");
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await expect(editor).toContainText(initialText);
  await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
    timeout: 15_000,
  });

  blockSync = true;
  const paragraph = editor.locator('[data-content-type="paragraph"]').first();
  await paragraph.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" local A");
  await expect(editor).toContainText("local A");
  await expect
    .poll(
      () =>
        countIndexedDbUpdates(
          page,
          `lorebook-entry:${legacyEditEntryId}:g0`,
        ),
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(2);

  const secondPage = await page.context().newPage();
  secondPage.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    let secondRequests = 0;
    await secondPage.route(syncPattern, async (route) => {
      secondRequests += 1;
      if (secondRequests > 1) {
        await route.continue();
        return;
      }
      const body = route.request().postDataJSON() as {
        documents: Array<{
          documentId: string;
          version: number;
          generation: number;
          stateVector: string;
        }>;
      };
      const [document] = body.documents;
      const headers: Record<string, string> = {
        ...route.request().headers(),
        "content-type": "application/json",
      };
      delete headers["content-length"];
      await route.continue({
        postData: JSON.stringify({
          ...body,
          documents: [
            {
              documentId: document.documentId,
              version: document.version,
              generation: document.generation,
              stateVector: document.stateVector,
              seed: initialContent,
            },
          ],
        }),
        headers,
      });
    });

    await secondPage.goto(`/entries/${legacyEditEntryId}`);
    await expect(secondPage.locator(".bn-editor")).toContainText(initialText, {
      timeout: 15_000,
    });
    await expect(secondPage.locator('[data-save-status="saved"]')).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(
        () =>
          secondPage.evaluate(
            (entryId) =>
              localStorage.getItem(`lorebook-collab-persistence:${entryId}`),
            legacyEditEntryId,
          ),
        { timeout: 15_000 },
      )
      .toBe(JSON.stringify({ generation: 0, version: 1 }));

    await page.unroute(syncPattern);
    await page.reload();
    const reloadedEditor = page.locator(".bn-editor");
    await expect(reloadedEditor).toBeVisible({ timeout: 15_000 });
    await expect(reloadedEditor).toContainText("local A", {
      timeout: 15_000,
    });
    await expect
      .poll(
        async () => {
          const result = await database?.query(
            `SELECT "plainText" FROM "Entry" WHERE "id" = $1`,
            [legacyEditEntryId],
          );
          return String(result?.rows[0]?.plainText ?? "");
        },
        { timeout: 15_000 },
      )
      .toContain("local A");

    expect(pageErrors).toEqual([]);
  } finally {
    await secondPage.close();
  }
});

test("conserva desde el editor una edición hecha durante el reemplazo y descarta la anterior", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await installMetaDbOpenGate(page);

  const syncPattern = `**/api/entries/${replacementEditEntryId}/sync`;
  let blockSync = false;

  await page.route(syncPattern, async (route) => {
    if (blockSync) {
      await route.abort();
      return;
    }
    await route.continue();
  });

  try {
    await page.goto(`/entries/${replacementEditEntryId}`);
    const editor = page.locator(".bn-editor");
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await expect(editor).toContainText(initialText);
    await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
      timeout: 15_000,
    });

    // Edición local que el reset del servidor descartará.
    blockSync = true;
    const paragraph = editor
      .locator('[data-content-type="paragraph"]')
      .first();
    await paragraph.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" descartada");
    await expect(editor).toContainText("descartada");
    const retryButton = page.getByRole("button", { name: "Retry sync" });
    await expect(retryButton).toBeVisible({ timeout: 15_000 });

    // Simula un cambio de generación (como una restauración) para que el
    // servidor responda con reset y el estado canónico sin la edición local.
    await database?.query(
      `UPDATE "Entry" SET "docGeneration" = "docGeneration" + 1 WHERE "id" = $1`,
      [replacementEditEntryId],
    );

    await armMetaDbOpenGate(page);
    blockSync = false;
    await retryButton.click();
    await waitForMetaDbOpenGate(page);

    // El editor ya usa el documento restaurado mientras el reemplazo sigue
    // esperando la persistencia.
    await expect(editor).toContainText(initialText, { timeout: 15_000 });
    await expect(editor).not.toContainText("descartada");

    const restoredParagraph = editor
      .locator('[data-content-type="paragraph"]')
      .first();
    await restoredParagraph.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" restaurada");
    const restoredText = `${initialText} restaurada`;
    await expect(editor).toContainText(restoredText);
    await expect(page.locator('[data-save-status="unsaved"]')).toBeVisible();
    await expect(page.locator('[data-save-status="saved"]')).toHaveCount(0);
    const beforeSync = await database?.query(
      `SELECT "plainText" FROM "Entry" WHERE "id" = $1`,
      [replacementEditEntryId],
    );
    expect(String(beforeSync?.rows[0]?.plainText ?? "")).not.toContain(
      "restaurada",
    );

    await releaseMetaDbOpenGate(page);

    await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(
        async () => {
          const result = await database?.query(
            `SELECT "plainText" FROM "Entry" WHERE "id" = $1`,
            [replacementEditEntryId],
          );
          return String(result?.rows[0]?.plainText ?? "");
        },
        { timeout: 15_000 },
      )
      .toBe(restoredText);

    await page.unroute(syncPattern);
    await page.reload();
    const reloadedEditor = page.locator(".bn-editor");
    await expect(reloadedEditor).toBeVisible({ timeout: 15_000 });
    await expect(reloadedEditor).toContainText(restoredText, {
      timeout: 15_000,
    });
    await expect(reloadedEditor).not.toContainText("descartada");

    expect(pageErrors).toEqual([]);
  } finally {
    await page.unroute(syncPattern).catch(() => {});
  }
});
