import { defineConfig } from "@playwright/test";
const baseURL = process.env.OORO_PLATFORM_TEST_URL;
if (!baseURL || !process.env.OORO_PLATFORM_TEST_DATABASE) throw new Error("Platform tests require an explicit loopback URL and disposable test database.");
export default defineConfig({
  testDir: "./tests", testMatch: ["platform/**/*.spec.ts", "e2e/customer-entry.spec.ts", "e2e/internal-command-center.spec.ts", "e2e/verification-review*.spec.ts"], workers: 1, timeout: 60000, expect: { timeout: 15000 },
  reporter: [["list"]], outputDir: "/home/varneeth/Documents/ooro-platform-evidence-20261224/playwright",
  use: { baseURL, browserName: "chromium", headless: true, trace: "retain-on-failure", screenshot: "only-on-failure" },
});
