import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: false,
    globals: true,
    environment: "node",
    include: ["apps/runner/src/__tests__/**/*.integration.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 30_000,
  },
});
