import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: false,
    globals: true,
    coverage: {
      provider: "v8",
      reportsDirectory: "coverage/unit",
      reporter: ["text", "json-summary", "lcov"],
      include: [
        "apps/server/src/**/*.ts",
        "apps/runner/src/**/*.ts",
        "packages/shared/src/**/*.ts",
      ],
      exclude: [
        "**/__tests__/**",
        "**/*.test.ts",
        "**/*.spec.ts",
        "**/dist/**",
        "**/node_modules/**",
      ],
    },
    projects: [
      {
        test: {
          name: "server",
          environment: "node",
          include: [
            "apps/server/**/*.test.ts",
            "apps/runner/**/*.test.ts",
            "packages/shared/**/*.test.ts",
          ],
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/.git/**",
            "test/e2e/**",
            "**/*.spec.ts",
            "**/*.integration.test.ts",
          ],
          env: {
            NODE_ENV: "test",
            SESSION_SECRET: "test_session_secret_at_least_32_characters_long",
            MONGODB_URI: "mongodb://127.0.0.1:27017/pairprep_test",
            AUTH_RATE_LIMIT_WINDOW_MS: "60000",
            AUTH_RATE_LIMIT_MAX: "1000",
            GOOGLE_CLIENT_ID: "mock_test_google_client_id",
            GOOGLE_CLIENT_SECRET: "mock_test_google_client_secret",
            GITHUB_CLIENT_ID: "mock_test_github_client_id",
            GITHUB_CLIENT_SECRET: "mock_test_github_client_secret",
          },
        },
        extends: true,
      },
      {
        test: {
          name: "web",
          environment: "jsdom",
          setupFiles: ["apps/web/src/test/setup.ts"],
          include: ["apps/web/**/*.test.ts", "apps/web/**/*.test.tsx"],
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/.git/**",
            "test/e2e/**",
            "**/*.spec.ts",
          ],
          server: {
            deps: {
              inline: ["monaco-editor", "y-monaco", "monaco-vim"],
            },
          },
        },
        extends: true,
      },
      {
        test: {
          name: "e2e-support",
          environment: "node",
          setupFiles: ["apps/web/src/test/setup.ts"],
          include: ["test/e2e/support/**/*.test.ts"],
          exclude: ["**/node_modules/**", "**/*.spec.ts"],
          server: {
            deps: {
              inline: ["monaco-editor", "y-monaco", "monaco-vim"],
            },
          },
        },
        extends: true,
      },
    ],
  },
});
