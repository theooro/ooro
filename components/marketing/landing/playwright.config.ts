import { defineConfig } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3138";
export default defineConfig({
  testDir: ".",
  testMatch: "homepage.spec.ts",
  workers: 1,
  timeout: 45_000,
  outputDir: "/tmp/ooro-review/results",
  reporter: [["list"]],
  use: { baseURL, browserName: "chromium", headless: true, viewport: { width: 1440, height: 900 } },
  webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : {
    command: "pnpm exec next dev -p 3138 --hostname 127.0.0.1",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
