import { test, expect } from '@playwright/test';
import path from 'node:path';
/* eslint-disable @typescript-eslint/no-explicit-any */
const SITE = process.env.SITE ?? 'https://bkfasidata.github.io/industrial-simulation-studio/';

test('deployed build: static assets, robot model, both Web Workers and WASM load and work', async ({ page }) => {
  const bad: string[] = []; const urls: string[] = [];
  page.on('pageerror', (e) => bad.push(e.message));
  page.on('response', (r) => { urls.push(r.url()); if (r.status() >= 400 && !/favicon/.test(r.url())) bad.push(`${r.status()} ${r.url()}`); });
  await page.goto(SITE); await expect(page.getByTestId('library')).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => (window as any).__iss?.useSim?.getState().engineReady, null, { timeout: 60_000 });
  const open = async (id: string, nav: string) => { await page.getByTestId('nav-project').click(); await page.getByTestId(`example-${id}`).click(); await expect(page.getByTestId('project-dialog')).toBeHidden(); await page.getByTestId(`nav-${nav}`).click(); };

  // robot URDF + meshes, physics (Rapier WASM), a program run
  await open('ex8', 'program');
  await expect.poll(() => urls.filter((u) => /robots\/mg400\/meshes\/.*STL/i.test(u)).length, { timeout: 60_000 }).toBeGreaterThan(5);
  await page.getByTestId('sb-speed').selectOption('10'); await page.getByTestId('sb-run').click();
  await expect.poll(() => page.evaluate(() => (window as any).__iss.useSim.getState().runtime), { timeout: 200_000 }).toBe('completed');

  // scenario Web Worker
  await open('ex6', 'analyze'); await page.locator('.dv-default-tab', { hasText: 'Quỹ đạo' }).first().click();
  await page.getByTestId('traj-dry').click(); await expect(page.getByTestId('dry-result')).toContainText('completed', { timeout: 120_000 });

  // CAD Web Worker + occt WASM
  await page.getByTestId('nav-design').click(); await page.getByTestId('open-step').click();
  await page.getByTestId('step-file').setInputFiles(path.resolve(process.cwd(), '../../tests/data/step/cube-in.step'));
  await page.getByTestId('step-read').click(); await expect(page.getByTestId('step-size')).toContainText('1000.0 × 1000.0 × 1000.0', { timeout: 120_000 });

  const base = new URL(SITE).pathname;
  expect(urls.filter((u) => u.startsWith(new URL(SITE).origin) && !new URL(u).pathname.startsWith(base))).toEqual([]);
  expect(urls.some((u) => /scenario\.worker.*\.js/.test(u))).toBe(true);
  expect(urls.some((u) => /occt-import-js.*\.wasm/.test(u))).toBe(true);
  expect(bad).toEqual([]);
});
