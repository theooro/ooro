import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/workspaces",
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  outputDir: "test-results/workspaces",
  use: { baseURL: "http://127.0.0.1:3140", browserName: "chromium", headless: true, trace: "retain-on-failure", launchOptions: process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : undefined },
  webServer: { command: "node scripts/workspace-preview.mjs", url: "http://127.0.0.1:3140/fleet", reuseExistingServer: !process.env.CI, timeout: 120_000 },
});
