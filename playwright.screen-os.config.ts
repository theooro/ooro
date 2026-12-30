import { defineConfig } from '@playwright/test';
const port = Number(process.env.SCREEN_OS_TEST_PORT ?? '3151');
export default defineConfig({ testDir: './tests/screen-os', workers: 1, retries: 0, use: { baseURL: `http://127.0.0.1:${port}`, headless: true }, outputDir: 'test-results/screen-os', webServer: { command: 'node scripts/screen-os-test-server.mjs', url: `http://127.0.0.1:${port}`, reuseExistingServer: false } });
