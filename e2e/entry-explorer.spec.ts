import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { Client } from "pg";
import { connectTestDatabase } from "../test-support/testDatabase";
import { TEST_USER_A_ID } from "./test-users";

// El indicador de desarrollo de Next.js se dibuja en la esquina inferior
// izquierda y tapa los botones flotantes del explorador.
async function hideNextDevTools(page: Page) {
  await page.addStyleTag({
    content: "nextjs-portal { display: none !important; }",
  });
}

test.describe("entry editor explorer", function () {
  const entryId = randomUUID();
  const entryName = `E2E explorer entry ${Date.now()}`;
  let database: Client | undefined;

  test.beforeAll(async function () {
    database = await connectTestDatabase();

    await database.query(
      `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt")
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())`,
      [
        entryId,
        TEST_USER_A_ID,
        entryName,
        "character",
        JSON.stringify([
          {
            id: randomUUID(),
            type: "paragraph",
            props: {
              backgroundColor: "default",
              textColor: "default",
              textAlignment: "left",
            },
            content: [{ type: "text", text: "Explorer fixture", styles: {} }],
            children: [],
          },
        ]),
        "Explorer fixture",
      ],
    );
  });

  test.afterAll(async function () {
    if (!database) {
      return;
    }

    try {
      await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
    } finally {
      await database.end();
    }
  });

  test("desktop shows the entry explorer open by default and can collapse it", async ({
    page,
  }) => {
    await page.goto(`/entries/${entryId}`);
    await hideNextDevTools(page);

    const panel = page.getByRole("complementary", { name: "Entry explorer" });
    await expect(panel).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByRole("button", { name: "Open entry explorer" }),
    ).toBeHidden();

    await page
      .getByRole("button", { name: "Collapse entry explorer" })
      .click();

    await expect(panel).toBeHidden();

    const reopenButton = page.getByRole("button", {
      name: "Open entry explorer",
    });
    await expect(reopenButton).toBeVisible();

    await reopenButton.click();
    await expect(panel).toBeVisible();
  });

  test("mobile keeps the floating button and the entry explorer Sheet", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/entries/${entryId}`);
    await hideNextDevTools(page);

    await expect(
      page.getByRole("complementary", { name: "Entry explorer" }),
    ).toBeHidden();

    const openButton = page.getByRole("button", {
      name: "Open entry explorer",
    });
    await expect(openButton).toBeVisible({ timeout: 15000 });

    await openButton.click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
});

test.describe("content search", function () {
  const uniqueToken = `content-search-${Date.now()}`;
  const entryName = `E2E content search ${uniqueToken}`;
  const entryId = randomUUID();
  const searchTerm = `warm cafe ${uniqueToken}`;
  const plainText = `The old sailor drank a warm café ${uniqueToken} every morning.`;

  let database: Client | undefined;

  test.beforeAll(async function () {
    database = await connectTestDatabase();

    await database.query(
      `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt")
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())`,
      [
        entryId,
        TEST_USER_A_ID,
        entryName,
        "character",
        JSON.stringify([]),
        plainText,
      ],
    );
  });

  test.afterAll(async function () {
    if (!database) {
      return;
    }

    try {
      await database.query(`DELETE FROM "Entry" WHERE "id" = $1`, [entryId]);
    } finally {
      await database.end();
    }
  });

  test("finds an entry by its content and highlights the snippet", async function ({
    page,
  }) {
    await page.goto("/");
    await hideNextDevTools(page);

    await page
      .getByRole("searchbox", {
        name: "Search entries by name, type or content",
      })
      .fill(searchTerm);

    const contentSection = page.getByRole("region", { name: "In content" });
    await expect(contentSection).toBeVisible({ timeout: 15000 });

    await expect(
      contentSection.getByText(entryName, { exact: true }),
    ).toBeVisible();

    await expect(
      contentSection.locator("strong", {
        hasText: `warm café ${uniqueToken}`,
      }),
    ).toBeVisible();

    await expect(contentSection).toContainText("old sailor");
  });
});
