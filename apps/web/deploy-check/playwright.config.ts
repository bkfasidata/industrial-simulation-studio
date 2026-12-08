// Checks a DEPLOYED site (default: https://sim.bkfasi.online/):  $env:SITE='https://…/'; pnpm exec playwright test -c deploy-check/playwright.config.ts
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.', timeout: 300_000, workers: 1, retries: 0, expect: { timeout: 30_000 },
  use: {
    channel: process.env.PW_CHANNEL ?? 'msedge', viewport: { width: 1600, height: 900 },
    launchOptions: { args: process.platform === 'win32' ? ['--use-angle=d3d11-warp', '--ignore-gpu-blocklist'] : ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] },
    storageState: { cookies: [], origins: [{ origin: new URL(process.env.SITE ?? 'https://sim.bkfasi.online/').origin, localStorage: [{ name: 'iss.renderScale', value: '0.25' }] }] },
  },
});
