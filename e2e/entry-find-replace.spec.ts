import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { TEST_USER_A_ID } from "./test-users";

const entryId = randomUUID();
const entryName = `E2E find replace ${Date.now()}`;
const paragraphBlockId = randomUUID();
const listBlockId = randomUUID();
const nestedBlockId = randomUUID();
const tableBlockId = randomUUID();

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
    content: [{ type: "text", text: "Alpha beta alpha.", styles: {} }],
    children: [],
  },
  {
    id: listBlockId,
    type: "bulletListItem",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text: "ALPHA in a list", styles: {} }],
    children: [
      {
        id: nestedBlockId,
        type: "paragraph",
        props: {
          backgroundColor: "default",
          textColor: "default",
          textAlignment: "left",
        },
        content: [{ type: "text", text: "nested alpha", styles: {} }],
        children: [],
      },
    ],
  },
  {
    id: tableBlockId,
    type: "table",
    props: { textColor: "default" },
    content: {
      type: "tableContent",
      columnWidths: [200, 200],
      rows: [
        { cells: ["Table alpha", "Static"] },
        { cells: ["Other", "alpha cell"] },
      ],
    },
    children: [],
  },
];

async function hideNextDevTools(page: Page) {
  await page.addStyleTag({
    content: "nextjs-portal { display: none !important; }",
  });
}

async function highlightedMatchCount(page: Page): Promise<number> {
  return page.evaluate(
    () => CSS.highlights.get("entry-find-match")?.size ?? 0,
  );
}

test.beforeAll(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  database = client;

  await client.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt", "parentId")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), $7)`,
    [
      entryId,
      TEST_USER_A_ID,
      entryName,
      "character",
      JSON.stringify(initialContent),
      "Alpha beta alpha. ALPHA in a list nested alpha Table alpha Static Other alpha cell",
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

test("finds, navigates and replaces text without breaking the document", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/entries/${entryId}`);
  await hideNextDevTools(page);
  await page.locator(".bn-editor").waitFor({ state: "visible" });

  const findBar = page.getByRole("search", {
    name: "Find and replace in entry",
  });
  const searchInput = findBar.getByRole("searchbox", { name: "Find text" });
  const replacementInput = findBar.getByRole("textbox", {
    name: "Replacement text",
  });
  const count = findBar.getByRole("status");

  // Ctrl/Cmd+F abre la barra y enfoca el buscador; Escape la cierra.
  await page.keyboard.press("Control+f");
  await expect(findBar).toBeVisible();
  await expect(searchInput).toBeFocused();

  // Si la barra ya está abierta, el atajo vuelve a enfocar el buscador.
  await page.locator(".bn-editor").click();
  await page.keyboard.press("Control+f");
  await expect(searchInput).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(findBar).toBeHidden();

  await page.getByRole("button", { name: "Find in entry", exact: true }).click();
  await expect(findBar).toBeVisible();

  await searchInput.fill("alpha");
  await expect(count).toHaveText("1 of 6", { timeout: 5000 });
  await expect.poll(() => highlightedMatchCount(page)).toBe(6);

  await findBar
    .getByRole("button", { name: "Next match", exact: true })
    .click();
  await expect(count).toHaveText("2 of 6");

  await findBar
    .getByRole("button", { name: "Next match", exact: true })
    .click();
  await expect(count).toHaveText("3 of 6");

  await findBar
    .getByRole("button", { name: "Previous match", exact: true })
    .click();
  await expect(count).toHaveText("2 of 6");

  const editor = page.locator(".bn-editor");

  await replacementInput.fill("omega");
  await findBar
    .getByRole("button", { name: "Replace", exact: true })
    .click();

  await expect(count).toHaveText("2 of 5", { timeout: 5000 });
  await expect(editor).toContainText("Alpha beta omega.");

  // Undo de un solo reemplazo: vuelve el texto y la coincidencia.
  await page.locator('[data-content-type="paragraph"]').first().click();
  await page.keyboard.press("Control+z");
  await expect(editor).toContainText("Alpha beta alpha.");
  await expect(count).toHaveText("2 of 6", { timeout: 5000 });

  await findBar
    .getByRole("button", { name: "Replace all", exact: true })
    .click();

  await expect(count).toHaveText("No matches", { timeout: 5000 });
  await expect.poll(() => highlightedMatchCount(page)).toBe(0);

  await expect(editor).toContainText("omega beta omega.");
  await expect(editor).toContainText("omega in a list");
  await expect(editor).toContainText("nested omega");
  await expect(editor).toContainText("Table omega");
  await expect(editor).toContainText("omega cell");

  await expect(
    page.locator('[data-content-type="bulletListItem"]'),
  ).toHaveCount(1);
  await expect(page.locator('[data-content-type="table"]')).toHaveCount(1);

  // Undo debe deshacer todo el reemplazo en un solo paso.
  await page.locator('[data-content-type="paragraph"]').first().click();
  await page.keyboard.press("Control+z");
  await expect(editor).toContainText("Alpha beta alpha.");
  await expect(editor).toContainText("ALPHA in a list");
  await expect(editor).toContainText("Table alpha");

  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(editor).toContainText("omega beta omega.");

  await expect(page.locator('[data-save-status="saved"]')).toBeVisible({
    timeout: 15000,
  });

  await page.reload();
  await page.locator(".bn-editor").waitFor({ state: "visible" });

  await expect(page.locator(".bn-editor")).toContainText("omega beta omega.");
  await expect(page.locator(".bn-editor")).toContainText("omega cell");
  await expect(
    page.locator('[data-content-type="bulletListItem"]'),
  ).toHaveCount(1);
  await expect(page.locator('[data-content-type="table"]')).toHaveCount(1);
});
