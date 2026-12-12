import { defineConfig } from '@playwright/test';
/** Acceptance against a DEPLOYED site (no local web server). Usage: SITE=https://sim.bkfasi.online pnpm exec playwright test -c playwright.prod.config.ts */
export default defineConfig({
  testDir: './e2e', testMatch: process.env.PROD_SPEC ?? 'universal.spec.ts', timeout: 180_000, fullyParallel: false, workers: 1, outputDir: '../../docs/evidence-private/prod-run',
  use: { baseURL: process.env.SITE ?? 'https://sim.bkfasi.online', channel: process.env.PW_CHANNEL ?? 'msedge', viewport: { width: 1600, height: 900 }, trace: 'on', screenshot: 'on' },
});
