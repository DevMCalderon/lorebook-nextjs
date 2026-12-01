import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import {
  TEST_USER_A_ID,
  TEST_USER_B_ID,
  TEST_USER_B_STORAGE_STATE,
} from "./test-users";

const userAEntryId = randomUUID();
const userAEntryName = `E2E ownership A ${Date.now()}`;
const userBEntryId = randomUUID();
const userBEntryName = `E2E ownership B ${Date.now()}`;
const userBSceneId = randomUUID();
const userBSceneName = `E2E ownership B scene ${Date.now()}`;

let database: Client | undefined;

test.beforeAll(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  database = client;

  await client.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt")
     VALUES ($1, $2, $3, 'character', '[]'::jsonb, '', NOW())`,
    [userAEntryId, TEST_USER_A_ID, userAEntryName],
  );

  await client.query(
    `INSERT INTO "Entry" ("id", "userId", "name", "type", "content", "plainText", "updatedAt")
     VALUES ($1, $2, $3, 'character', '[]'::jsonb, '', NOW())`,
    [userBEntryId, TEST_USER_B_ID, userBEntryName],
  );

  await client.query(
    `INSERT INTO "scenes" ("id", "entryId", "name", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, NOW(), NOW())`,
    [userBSceneId, userBEntryId, userBSceneName],
  );
});

test.afterAll(async () => {
  if (!database) return;

  try {
    await database.query(`DELETE FROM "scenes" WHERE "id" = $1`, [userBSceneId]);
    await database.query(`DELETE FROM "Entry" WHERE "id" = ANY($1::text[])`, [
      [userAEntryId, userBEntryId],
    ]);
  } finally {
    await database.end();
  }
});

test("a user cannot see or open another user's entries and scenes", async ({
  page,
  browser,
}) => {
  await page.goto("/");

  await expect(page.getByText(userAEntryName).first()).toBeVisible();
  await expect(page.getByText(userBEntryName)).toHaveCount(0);

  const entryResponse = await page.goto(`/entries/${userBEntryId}`);
  expect(entryResponse?.status()).toBe(404);

  const historyResponse = await page.goto(
    `/entries/${userBEntryId}/history`,
  );
  expect(historyResponse?.status()).toBe(404);

  const sceneResponse = await page.goto(
    `/entries/${userBEntryId}/scenes/${userBSceneId}`,
  );
  expect(sceneResponse?.status()).toBe(404);

  // Aunque conozca el id de la scene, tampoco puede abrirla desde una entry
  // propia: la scene debe pertenecer exactamente a esa entry.
  const mismatchedSceneResponse = await page.goto(
    `/entries/${userAEntryId}/scenes/${userBSceneId}`,
  );
  expect(mismatchedSceneResponse?.status()).toBe(404);

  const userBContext = await browser.newContext({
    storageState: TEST_USER_B_STORAGE_STATE,
  });

  try {
    const userBPage = await userBContext.newPage();
    await userBPage.goto("/");
    await expect(userBPage.getByText(userBEntryName).first()).toBeVisible();
    await expect(userBPage.getByText(userAEntryName)).toHaveCount(0);
  } finally {
    await userBContext.close();
  }
});
