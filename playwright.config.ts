import { defineConfig, devices } from "@playwright/test";

import { E2E_DATABASE_URL, E2E_DOCS_ORIGIN, E2E_ORIGIN, E2E_PLUGIN_KEY, E2E_PORT } from "./e2e/env";

/**
 * E2E suite: a real Chromium against the production build, backed by the disposable PostgreSQL of
 * compose.ci.yml (`pnpm test:db:up`). Synthetic data only; the global setup refuses any database
 * that is not a local `*_test` one. Run with `pnpm test:e2e`.
 */
export default defineConfig({
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: false,
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { height: 900, width: 1440 } } }],
  reporter: [["list"]],
  retries: 0,
  testDir: "./e2e",
  timeout: 60_000,
  use: {
    baseURL: E2E_ORIGIN,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "pnpm build && pnpm start",
    env: {
      API_DRY_RUN: "false",
      APP_URL: E2E_ORIGIN,
      DATABASE_URL: E2E_DATABASE_URL,
      DOCS_APP_BASE_URL: E2E_DOCS_ORIGIN,
      DOCS_WEBHOOK_BASE_URL: E2E_ORIGIN,
      PLUGIN_SECRET_ENCRYPTION_KEY: E2E_PLUGIN_KEY,
      PORT: String(E2E_PORT),
    },
    reuseExistingServer: Boolean(process.env.E2E_REUSE_SERVER), // for iterating: start `pnpm start` by hand with the same env
    timeout: 300_000,
    url: `${E2E_ORIGIN}/login`,
  },
  workers: 1,
});
