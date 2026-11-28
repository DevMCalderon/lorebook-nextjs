import { defineConfig, devices } from "@playwright/test";
import {
  TEST_USER_A_ID,
  TEST_USER_A_STORAGE_STATE,
  TEST_USER_B_ID,
} from "./e2e/test-users";
import { loadTestEnvironment } from "./test-support/loadTestEnvironment";

loadTestEnvironment();

const testServerPort = 3100;
const testServerUrl = `http://localhost:${testServerPort}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: "list",
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: testServerUrl,
    trace: "on-first-retry",
    storageState: TEST_USER_A_STORAGE_STATE,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `npm run dev -- --port ${testServerPort}`,
    // /signin no requiere sesión; así evitamos que el proxy redirija mientras
    // Playwright espera a que el servidor esté listo.
    url: `${testServerUrl}/signin`,
    reuseExistingServer: false,
    env: {
      E2E_TEST_MODE: "1",
      E2E_TEST_USER_IDS: `${TEST_USER_A_ID},${TEST_USER_B_ID}`,
    },
  },
});
