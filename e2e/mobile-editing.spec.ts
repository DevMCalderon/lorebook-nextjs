import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { TEST_USER_A_ID } from "./test-users";

// Flujo móvil: doble tap para editar y botón de volver para salir de la edición.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const entryId = randomUUID();
const entryName = `E2E mobile editing ${Date.now()}`;
const blockId = randomUUID();

let database: Client | undefined;

const initialContent = [
  {
    id: blockId,
    type: "paragraph",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
    },
    content: [{ type: "text", text: "Mobile content", styles: {} }],
    children: [],
  },
];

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
      "Mobile content",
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

test("double tap edits and back returns to read mode before navigating", async ({
  page,
}) => {
  await page.goto(`/entries/${entryId}`);

  const editor = page.locator(".bn-editor");
  await editor.waitFor({ state: "visible" });
  await expect(editor).toHaveAttribute("contenteditable", "false");

  await editor.dblclick();
  await expect(editor).toHaveAttribute("contenteditable", "true");

  const backButton = page.getByLabel("Back");

  // Primer tap: sale del modo edición sin navegar.
  await backButton.click();
  await expect(page).toHaveURL(`/entries/${entryId}`);
  await expect(editor).toHaveAttribute("contenteditable", "false");

  // Segundo tap: ya navega fuera de la entry.
  await backButton.click();
  await expect(page).toHaveURL("/");
});
