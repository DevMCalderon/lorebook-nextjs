// Comprueba con cliente y cola reales que una edición pendiente sobrevive al
// desmontaje del editor, falla una vez por red y se guarda tras pulsar Retry.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import { TEST_USER_A_ID } from "./test-users";

const entryId = randomUUID();
const initialName = `E2E handoff retry ${Date.now()}`;
const initialText = "Base handoff";
const editedText = " editado antes del debounce";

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
});

test.afterAll(async () => {
  if (!database) return;

  try {
    await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  } finally {
    await database.end();
  }
});

test("guarda la edición pendiente al desmontar el editor y pulsar Retry", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  // Sin Navigation API, el guard usa el fallback de popstate: Atrás desmonta el
  // editor mientras el guardado sigue pendiente y activa el handoff a la cola.
  await page.addInitScript(() => {
    Object.defineProperty(window, "navigation", {
      configurable: true,
      value: undefined,
    });
  });

  const syncPattern = `**/api/entries/${entryId}/sync`;
  let failSync = false;
  let failedRequests = 0;
  await page.route(syncPattern, async (route) => {
    if (failSync) {
      failedRequests += 1;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Transient sync failure" }),
      });
      return;
    }
    await route.continue();
  });

  try {
    await page.goto("/");
    await page.getByRole("link", { name: initialName, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`));

    const editor = page.locator(".bn-editor");
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await expect(editor).toContainText(initialText);
    await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
      timeout: 15_000,
    });

    failSync = true;
    const paragraph = editor.locator('[data-content-type="paragraph"]').first();
    await paragraph.click();
    await page.keyboard.press("End");
    await page.keyboard.type(editedText);
    await expect(editor).toContainText(editedText.trim());

    // Desmontamos antes de que se cumpla el debounce de 1500 ms.
    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/", { timeout: 15_000 });

    const retryAlert = page.getByRole("alert").filter({
      hasText: "Could not save your changes. Please try again.",
    });
    await expect(retryAlert).toBeVisible({ timeout: 15_000 });
    expect(failedRequests).toBeGreaterThan(0);

    const beforeRetry = await database?.query(
      `SELECT "plainText" FROM "Entry" WHERE "id" = $1`,
      [entryId],
    );
    expect(String(beforeRetry?.rows[0]?.plainText ?? "")).not.toContain(
      editedText.trim(),
    );

    failSync = false;
    await retryAlert.getByRole("button", { name: "Retry" }).click();
    await expect(retryAlert).toHaveCount(0, { timeout: 15_000 });
    await expect
      .poll(
        async () => {
          const result = await database?.query(
            `SELECT "plainText" FROM "Entry" WHERE "id" = $1`,
            [entryId],
          );
          return String(result?.rows[0]?.plainText ?? "");
        },
        { timeout: 15_000 },
      )
      .toContain(editedText.trim());

    await page.goto(`/entries/${entryId}`);
    const reloadedEditor = page.locator(".bn-editor");
    await expect(reloadedEditor).toBeVisible({ timeout: 15_000 });
    await expect(reloadedEditor).toContainText(editedText.trim());
    expect(pageErrors).toEqual([]);
  } finally {
    failSync = false;
    await page.unroute(syncPattern).catch(() => {});
  }
});
