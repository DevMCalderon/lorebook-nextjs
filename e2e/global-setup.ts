import { mkdir } from "node:fs/promises";
import { request, type FullConfig } from "@playwright/test";
import {
  TEST_USER_A_ID,
  TEST_USER_A_STORAGE_STATE,
  TEST_USER_B_ID,
  TEST_USER_B_STORAGE_STATE,
} from "./test-users";

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL;

  if (!baseURL) {
    throw new Error("Playwright needs a baseURL to create the test sessions.");
  }

  await mkdir("test-results", { recursive: true });

  const users = [
    { userId: TEST_USER_A_ID, storageState: TEST_USER_A_STORAGE_STATE },
    { userId: TEST_USER_B_ID, storageState: TEST_USER_B_STORAGE_STATE },
  ];

  for (const user of users) {
    const context = await request.newContext({ baseURL });

    try {
      const response = await context.post("/api/test-session", {
        data: { userId: user.userId },
      });

      if (!response.ok()) {
        throw new Error(
          `Could not create the test session for ${user.userId}: ${response.status()} ${await response.text()}`,
        );
      }

      await context.storageState({ path: user.storageState });
    } finally {
      await context.dispose();
    }
  }
}
