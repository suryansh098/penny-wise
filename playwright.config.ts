import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3479";

export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  timeout: 60_000,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL },
  webServer: {
    command: "node tests/browser/serve.mjs",
    url: `${baseURL}/transactions`,
    timeout: 120_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
