// Browser benchmark: production build, headed Edge on the real GPU. Measurement only, not part of the e2e suite.
//   pnpm exec vite build; pnpm exec playwright test -c bench/playwright.config.ts
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.', timeout: 600_000, workers: 1,
  use: {
    baseURL: 'http://localhost:5200', channel: process.env.PW_CHANNEL ?? 'msedge', headless: false, viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1,
    launchOptions: { args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] },
  },
  webServer: { command: 'npx vite preview --port 5200 --strictPort', cwd: '..', url: 'http://localhost:5200', reuseExistingServer: false, timeout: 60_000 },
});
