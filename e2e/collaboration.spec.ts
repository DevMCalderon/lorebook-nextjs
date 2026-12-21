import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import { TEST_USER_A_ID, TEST_USER_A_STORAGE_STATE } from "./test-users";

const entryId = randomUUID();
const initialName = `E2E collaboration ${Date.now()}`;

const initialContent = [
  {
    id: randomUUID(),
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text: "Base compartida", styles: {} }],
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
      "Base compartida",
      null,
    ],
  );
});

test.afterAll(async () => {
  if (!database) return;

  try {
    await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  } finally {
    await database.end();
  }
});

test("two devices merge edits, sync title and show presence", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);

  await page.goto(`/entries/${entryId}`);
  const editorA = page.locator(".bn-editor");
  await expect(editorA).toBeVisible({ timeout: 15_000 });

  const secondContext = await browser.newContext({
    storageState: TEST_USER_A_STORAGE_STATE,
  });
  const secondPage = await secondContext.newPage();

  try {
    await secondPage.goto(`/entries/${entryId}`);
    const editorB = secondPage.locator(".bn-editor");
    await expect(editorB).toBeVisible({ timeout: 15_000 });

    // Edición en A al final; B debe recibir el cursor remoto con el nombre de
    // la cuenta. Se hace clic dentro del párrafo para colocar bien el cursor.
    const paragraphA = editorA.locator('[data-content-type="paragraph"]').first();
    await paragraphA.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" desde A");
    await expect(
      secondPage
        .locator(".bn-collaboration-cursor__label")
        .filter({ hasText: TEST_USER_A_ID })
        .first(),
    ).toBeVisible({ timeout: 15_000 });

    // Edición en B al inicio y antes de que A termine de sincronizar la
    // primera: posiciones distintas evitan que Yjs intercale ambos textos.
    const paragraphB = editorB.locator('[data-content-type="paragraph"]').first();
    await paragraphB.click();
    await secondPage.keyboard.press("Home");
    await secondPage.keyboard.type("desde B ");

    // Ambas pestañas convergen al mismo documento fusionado.
    await expect(editorA).toContainText("desde A");
    await expect(editorA).toContainText("desde B", { timeout: 15_000 });
    await expect(editorB).toContainText("desde B");
    await expect(editorB).toContainText("desde A", { timeout: 15_000 });

    const titleA = page.locator('input[title="Document title"]');
    const titleB = secondPage.locator('input[title="Document title"]');
    const syncedName = `${initialName} sincronizado`;

    await titleA.fill(syncedName);
    await expect(titleB).toHaveValue(syncedName, { timeout: 15_000 });

    await secondPage.reload();
    await expect(secondPage.locator(".bn-editor")).toBeVisible({
      timeout: 15_000,
    });
    await expect(titleB).toHaveValue(syncedName);
    await expect(secondPage.locator(".bn-editor")).toContainText("desde A");
    await expect(secondPage.locator(".bn-editor")).toContainText("desde B");

    const stored = await database?.query(
      `SELECT "name", "plainText" FROM "Entry" WHERE "id" = $1`,
      [entryId],
    );
    expect(stored?.rows[0].name).toBe(syncedName);
    expect(stored?.rows[0].plainText).toContain("desde A");
    expect(stored?.rows[0].plainText).toContain("desde B");
  } finally {
    await secondContext.close();
  }
});
