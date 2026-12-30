import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: false,
    globals: true,
    environment: "node",
    include: ["apps/*/src/__tests__/**/*.integration.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 30_000,
    coverage: {
      provider: "v8",
      reportsDirectory: "coverage/runner",
      reporter: ["text", "json-summary", "lcov"],
      include: ["apps/runner/src/**/*.ts", "apps/server/src/services/**/*.ts"],
      exclude: ["**/__tests__/**", "**/*.test.ts", "**/*.spec.ts", "**/dist/**"],
    },
  },
});
