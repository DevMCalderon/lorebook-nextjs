// E2E de la inserción de una sección vacía al inicio de una entry: comprueba
// estructura, foco, undo, modo lectura en móvil y persistencia tras recargar.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import { TEST_USER_A_ID } from "./test-users";

const entryId = randomUUID();
const entryName = `E2E new section ${Date.now()}`;
const paragraphBlockId = randomUUID();

let database: Client | undefined;

const initialContent = [
  {
    id: paragraphBlockId,
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text: "Existing content", styles: {} }],
    children: [],
  },
];

test.beforeAll(async () => {
  database = await connectTestDatabase();

  await database.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      entryId,
      TEST_USER_A_ID,
      entryName,
      "character",
      JSON.stringify(initialContent),
      "Existing content",
      null,
    ],
  );
});

test.afterAll(async () => {
  if (!database) {
    return;
  }

  try {
    await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
  } finally {
    await database.end();
  }
});

test("inserts an empty level 4 section above the entry content and saves it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/entries/${entryId}`);
  await page.locator(".bn-editor").waitFor({ state: "visible" });

  const insertButton = page.getByRole("button", {
    name: "Insert section at top",
    exact: true,
  });

  // En móvil una entry existente abre en lectura: el botón no se puede pulsar.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(insertButton).toBeDisabled();
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(insertButton).toBeEnabled();

  await insertButton.click();

  const blocks = page.locator(".bn-editor [data-content-type]");
  await expect(blocks).toHaveCount(3);

  const newHeading = blocks.nth(0);
  const newParagraph = blocks.nth(1);
  const existingParagraph = blocks.nth(2);

  await expect(newHeading).toHaveAttribute("data-content-type", "heading");
  await expect(newHeading).toHaveAttribute("data-level", "4");
  await expect(newHeading).toHaveText("#### ");
  await expect(newParagraph).toHaveAttribute("data-content-type", "paragraph");
  await expect(newParagraph).toHaveText("");
  await expect(existingParagraph).toHaveText("Existing content");

  // Un solo undo revierte la inserción completa (heading + párrafo).
  await page.keyboard.press("Control+z");
  await expect(blocks).toHaveCount(1);
  await expect(blocks.nth(0)).toHaveText("Existing content");

  // El foco queda al final del heading nuevo, listo para escribir el título.
  await insertButton.click();
  await page.keyboard.type("Persisted section");
  await expect(blocks.nth(0)).toHaveText("#### Persisted section");

  await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
    timeout: 15000,
  });

  await page.reload();
  await page.locator(".bn-editor").waitFor({ state: "visible" });

  const reloadedBlocks = page.locator(".bn-editor [data-content-type]");
  await expect(reloadedBlocks).toHaveCount(3);
  await expect(reloadedBlocks.nth(0)).toHaveText("#### Persisted section");
  await expect(reloadedBlocks.nth(0)).toHaveAttribute("data-level", "4");
  await expect(reloadedBlocks.nth(1)).toHaveText("");
  await expect(reloadedBlocks.nth(2)).toHaveText("Existing content");
});
