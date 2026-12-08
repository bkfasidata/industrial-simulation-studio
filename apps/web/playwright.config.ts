import { defineConfig } from '@playwright/test';
// E2E runs against the PRODUCTION build: it is what gets deployed, and the dev server reloads the page when it first
// meets a lazily imported dependency (STEP kernel, workers), which made tests fail on a clean machine.
export default defineConfig({
  forbidOnly: !!process.env.CI, retries: 0,
  testDir: './e2e', timeout: process.env.CI ? 300_000 : 90_000, expect: { timeout: process.env.CI ? 30_000 : 5_000 }, // CI runners render in software fullyParallel: false, workers: 1,
  use: { baseURL: 'http://localhost:5199', channel: process.env.PW_CHANNEL ?? 'msedge', viewport: { width: 1600, height: 900 }, launchOptions: { args: ['--use-gl=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] } },
  webServer: { command: 'npx vite build && npx vite preview --port 5199 --strictPort', url: 'http://localhost:5199', reuseExistingServer: false, timeout: 240_000 },
});
