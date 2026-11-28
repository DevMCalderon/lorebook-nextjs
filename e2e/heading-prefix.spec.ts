import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { TEST_USER_A_ID } from "./test-users";

const entryId = randomUUID();
const entryName = `E2E heading prefix ${Date.now()}`;
const headingBlockId = randomUUID();

let database: Client | undefined;

const initialContent = [
  {
    id: headingBlockId,
    type: "heading",
    props: {
      backgroundColor: "default",
      textColor: "default",
      textAlignment: "left",
      level: 1,
    },
    content: [{ type: "text", text: "Title", styles: {} }],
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
      "Title",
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

test("headings keep a real # prefix on load, while typing, and from the slash menu", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/entries/${entryId}`);
  await page.locator(".bn-editor").waitFor({ state: "visible" });

  const firstHeading = page.locator('[data-content-type="heading"]').first();
  await expect(firstHeading).toHaveText("# Title");

  const outline = page.getByRole("navigation", { name: "Entry index" });
  await expect(outline).toBeVisible();
  await expect(outline.getByTitle("# Title")).toBeVisible();

  await firstHeading.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("## Subtitle");

  await expect(page.locator('[data-content-type="heading"]').nth(1)).toHaveText(
    "## Subtitle",
  );

  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await page.keyboard.type("Heading 1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Slash");

  await expect(page.locator('[data-content-type="heading"]').nth(2)).toHaveText(
    "# Slash",
  );

  // Escribir un prefijo al inicio de un párrafo con texto no debe borrar
  // ese texto, y el cursor debe quedar justo después del prefijo.
  await page.keyboard.press("Enter");
  await page.keyboard.type("Keep this text");
  await page.keyboard.press("Home");
  await page.keyboard.type("#### ");
  await page.keyboard.type("New ");

  const fourthHeading = page.locator('[data-content-type="heading"]').nth(3);
  await expect(fourthHeading).toHaveText("#### New Keep this text");
  await expect(fourthHeading).toHaveAttribute("data-level", "4");
});
