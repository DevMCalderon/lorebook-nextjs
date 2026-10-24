import { defineConfig, devices } from "@playwright/test";
import { loadTestEnvironment } from "./test-support/loadTestEnvironment";

loadTestEnvironment();

const testServerPort = 3100;
const testServerUrl = `http://localhost:${testServerPort}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: "list",
  use: {
    baseURL: testServerUrl,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `npm run dev -- --port ${testServerPort}`,
    url: testServerUrl,
    reuseExistingServer: false,
  },
});
