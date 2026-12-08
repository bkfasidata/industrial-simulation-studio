// Checks a DEPLOYED site (default: GitHub Pages):  $env:SITE='https://…/'; pnpm exec playwright test -c deploy-check/playwright.config.ts
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.', timeout: 300_000, workers: 1, retries: 0, expect: { timeout: 30_000 },
  use: { channel: process.env.PW_CHANNEL ?? 'msedge', viewport: { width: 1600, height: 900 }, launchOptions: { args: ['--use-gl=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] } },
});
