import { defineConfig } from "@playwright/test";
if (!process.env.OORO_PLATFORM_TEST_URL || !process.env.OORO_PLATFORM_TEST_DATABASE) throw new Error("Acceptance tests require an explicit loopback URL and disposable test database.");
// Runs against `next dev`, where creative storage is local; production refuses to store without R2.
export default defineConfig({
  testDir: "./tests/acceptance", workers: 1, timeout: 420_000, expect: { timeout: 60_000 },
  reporter: [["list"]], outputDir: "test-results/acceptance",
  use: { baseURL: process.env.OORO_PLATFORM_TEST_URL, browserName: "chromium", headless: true, navigationTimeout: 120_000, actionTimeout: 60_000, trace: "retain-on-failure" },
});
