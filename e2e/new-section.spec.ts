// E2E de la inserción de una sección vacía al inicio de una entry: comprueba
// estructura, foco, undo, cambio y persistencia del nivel de heading entre
// recargas, y el modo lectura en móvil.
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

  // Cada ejecución parte del nivel por defecto para este usuario.
  await database.query(`DELETE FROM "user_preferences" WHERE "userId" = $1`, [
    TEST_USER_A_ID,
  ]);
});

test.afterAll(async () => {
  if (!database) {
    return;
  }

  try {
    await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
    await database.query(`DELETE FROM "user_preferences" WHERE "userId" = $1`, [
      TEST_USER_A_ID,
    ]);
  } finally {
    await database.end();
  }
});

test("inserts a section, remembers the chosen heading level and saves it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/entries/${entryId}`);
  await page.locator(".bn-editor").waitFor({ state: "visible" });

  const defaultInsertButton = page.getByRole("button", {
    name: "Insert section at top (Heading 4)",
    exact: true,
  });
  const levelButton = page.getByRole("button", {
    name: "Choose section heading level",
    exact: true,
  });

  // En móvil una entry existente abre en lectura: ningún botón se puede pulsar.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(defaultInsertButton).toBeDisabled();
  await expect(levelButton).toBeDisabled();
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(defaultInsertButton).toBeEnabled();
  await expect(levelButton).toBeEnabled();

  await defaultInsertButton.click();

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

  // Cambiar el nivel en el menú lo guarda sin insertar nada.
  await levelButton.click();
  await page.getByRole("menuitemradio", { name: "Heading 2" }).click();
  await expect(
    page.getByRole("button", {
      name: "Insert section at top (Heading 2)",
      exact: true,
    }),
  ).toBeVisible();
  await expect(blocks).toHaveCount(1);

  await expect
    .poll(async () => {
      const result = await database?.query(
        `SELECT "sectionHeadingLevel" FROM "user_preferences" WHERE "userId" = $1`,
        [TEST_USER_A_ID],
      );
      return result?.rows[0]?.sectionHeadingLevel ?? null;
    })
    .toBe(2);

  const level2InsertButton = page.getByRole("button", {
    name: "Insert section at top (Heading 2)",
    exact: true,
  });
  await level2InsertButton.click();
  await expect(blocks).toHaveCount(3);
  await expect(blocks.nth(0)).toHaveAttribute("data-level", "2");
  await expect(blocks.nth(0)).toHaveText("## ");

  // El foco queda al final del heading nuevo, listo para escribir el título.
  await page.keyboard.type("Persisted section");
  await expect(blocks.nth(0)).toHaveText("## Persisted section");

  await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
    timeout: 15000,
  });

  // Tras recargar, la preferencia sigue en Heading 2 y se usa al insertar.
  await page.reload();
  await page.locator(".bn-editor").waitFor({ state: "visible" });

  const reloadedInsertButton = page.getByRole("button", {
    name: "Insert section at top (Heading 2)",
    exact: true,
  });
  await expect(reloadedInsertButton).toBeVisible();

  const reloadedBlocks = page.locator(".bn-editor [data-content-type]");
  await expect(reloadedBlocks).toHaveCount(3);
  await expect(reloadedBlocks.nth(0)).toHaveText("## Persisted section");
  await expect(reloadedBlocks.nth(0)).toHaveAttribute("data-level", "2");
  await expect(reloadedBlocks.nth(1)).toHaveText("");
  await expect(reloadedBlocks.nth(2)).toHaveText("Existing content");

  await reloadedInsertButton.click();
  await expect(reloadedBlocks).toHaveCount(5);
  await expect(reloadedBlocks.nth(0)).toHaveText("## ");
  await expect(reloadedBlocks.nth(0)).toHaveAttribute("data-level", "2");
  await expect(reloadedBlocks.nth(1)).toHaveText("");
  await expect(reloadedBlocks.nth(2)).toHaveText("## Persisted section");
  await expect(reloadedBlocks.nth(4)).toHaveText("Existing content");
});
