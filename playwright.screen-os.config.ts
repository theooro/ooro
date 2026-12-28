import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/screen-os', workers: 1, retries: 0, use: { baseURL: 'http://127.0.0.1:3151', headless: true }, outputDir: 'test-results/screen-os', webServer: { command: 'node scripts/screen-os-test-server.mjs', url: 'http://127.0.0.1:3151', reuseExistingServer: false } });
