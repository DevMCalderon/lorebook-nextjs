// Comprueba con la dependencia real de IndexedDB que el editor colaborativo
// carga, edita y sincroniza en memoria cuando el navegador no puede abrir
// IndexedDB.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import { TEST_USER_A_ID } from "./test-users";

const entryId = randomUUID();
const initialName = `E2E memory fallback ${Date.now()}`;
const initialText = "Base sin IndexedDB";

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

test("edita y sincroniza en memoria cuando IndexedDB no abre", async ({
  page,
}) => {
  test.setTimeout(60_000);

  await page.addInitScript(() => {
    // Simula un navegador que niega IndexedDB, como el modo privado.
    IDBFactory.prototype.open = function open() {
      throw new DOMException("IndexedDB access denied", "SecurityError");
    };
  });

  await page.goto(`/entries/${entryId}`);
  const editor = page.locator(".bn-editor");
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await expect(editor).toContainText(initialText);
  await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
    timeout: 15_000,
  });

  expect(
    await page.evaluate(() => {
      try {
        indexedDB.open("probe");
        return "opened";
      } catch {
        return "blocked";
      }
    }),
  ).toBe("blocked");

  const paragraph = editor.locator('[data-content-type="paragraph"]').first();
  await paragraph.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" editado");
  await expect(editor).toContainText("editado");

  await expect
    .poll(
      async () => {
        const result = await database?.query(
          `SELECT "plainText" FROM "Entry" WHERE "id" = $1`,
          [entryId],
        );
        return result?.rows[0]?.plainText ?? "";
      },
      { timeout: 15_000 },
    )
    .toContain("editado");

  await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
    timeout: 15_000,
  });

  await page.reload();
  await expect(page.locator(".bn-editor")).toContainText("editado", {
    timeout: 15_000,
  });
});
