import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e', timeout: 90_000, fullyParallel: false, workers: 1,
  use: { baseURL: 'http://localhost:5199', channel: process.env.PW_CHANNEL ?? 'msedge', viewport: { width: 1600, height: 900 }, launchOptions: { args: ['--use-gl=swiftshader', '--ignore-gpu-blocklist'] } },
  webServer: { command: 'npx vite --port 5199 --strictPort', url: 'http://localhost:5199', reuseExistingServer: true, timeout: 60_000 },
});
