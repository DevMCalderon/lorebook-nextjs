import { configDefaults, defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.integration.test.ts"],
    exclude: [...configDefaults.exclude, "e2e/**"],
    hookTimeout: 60_000,
    testTimeout: 60_000,
  },
});
