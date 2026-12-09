import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
/* eslint-disable @typescript-eslint/no-explicit-any */

async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => { const dbs = await indexedDB.databases(); await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = () => r(null); }))); });
  await page.goto('/'); await expect(page.getByTestId('library')).toBeVisible();
  await page.waitForFunction(() => (window as any).__iss?.useSim?.getState().engineReady, null, { timeout: 30_000 });
}
const errorsOf = (page: Page) => { const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/WebGL|GPU|swiftshader|Failed to load resource|favicon/i.test(m.text())) errs.push(m.text()); }); return errs; };
const openExample = async (page: Page, id: string, nav = 'program') => { await page.getByTestId('nav-project').click(); await page.getByTestId(`example-${id}`).click(); await expect(page.getByTestId('project-dialog')).toBeHidden(); await page.getByTestId(`nav-${nav}`).click(); await page.waitForTimeout(700); };
const tab = async (page: Page, title: string) => { await page.locator('.dv-default-tab', { hasText: title }).first().click(); await page.waitForTimeout(250); };
const rt = (page: Page) => page.evaluate(() => (window as any).__iss.useSim.getState().runtime as string);
const STEP = path.resolve(process.cwd(), '../../tests/data/step');

test('P3-1: collision mode Stop blocks a program with a block-mapped error; Disabled lets it run', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex6');
  await page.getByTestId('sb-collision').selectOption('stop'); await page.getByTestId('prog-speed').selectOption('5').catch(() => undefined);
  await page.getByTestId('prog-run').click();
  await expect.poll(() => rt(page), { timeout: 60_000 }).toBe('error');
  // the UI mirror of the log refreshes ~10 times a second, slightly after the runtime state
  await expect.poll(() => page.evaluate(() => (window as any).__iss.useSim.getState().collisions.length)).toBeGreaterThan(0);
  const log = await page.evaluate(() => (window as any).__iss.useSim.getState().collisions as any[]);
  expect(log.length).toBeGreaterThan(0); expect(log[0].blockId).toBeTruthy();
  expect(await page.evaluate(() => (window as any).__iss.sim.interp.error?.blockId)).toBe(log[0].blockId); // the program error points at the colliding block
  await page.getByTestId('prog-reset').click();
  await page.getByTestId('sb-collision').selectOption('disabled'); await page.getByTestId('prog-run').click();
  await expect.poll(() => rt(page), { timeout: 90_000 }).toBe('completed');
  expect(errs).toEqual([]);
});

test('P3-2: workspace analysis + teaching point classes + trajectory preview', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex7', 'analyze');
  await tab(page, 'Vùng làm việc'); await expect(page.getByTestId('reach-panel')).toBeVisible();
  await page.getByTestId('reach-step').fill('60').catch(() => undefined);
  await page.getByTestId('reach-run').click();
  await expect(page.getByTestId('reach-result')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId('reach-kin')).toBeVisible(); await expect(page.getByTestId('reach-lim')).toBeVisible(); // layers kept distinct
  await page.getByTestId('reach-check-points').click();
  const rows = page.getByTestId('reach-point-row'); await expect(rows).toHaveCount(5);
  await tab(page, 'Quỹ đạo'); await expect(page.getByTestId('traj-panel')).toBeVisible();
  await page.getByTestId('traj-movej').click(); await expect(page.getByTestId('traj-result')).toBeVisible({ timeout: 30_000 });
  expect(errs).toEqual([]);
});

test('P3-3: Hybrid Physics mode runs example 8 and Cycle Time view shows bottlenecks', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex8');
  await expect(page.getByTestId('sb-mode')).toHaveValue('physics');
  await page.getByTestId('prog-speed').selectOption('10').catch(() => undefined);
  await page.getByTestId('prog-run').click();
  await expect.poll(() => rt(page), { timeout: 150_000 }).toBe('completed');
  await page.getByTestId('nav-analyze').click(); await expect(page.getByTestId('analysis')).toBeVisible();
  await expect(page.getByTestId('cycle-bars')).toBeVisible(); await expect(page.getByTestId('bottlenecks')).toBeVisible();
  expect(await page.getByTestId('analysis').innerText()).not.toMatch(/OEE/);
  expect(errs).toEqual([]);
});

test('P3-4: STEP import produces an mm asset; save/reload keeps it', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page);
  await page.getByTestId('open-step').click(); await expect(page.getByTestId('step-dialog')).toBeVisible();
  await page.getByTestId('step-file').setInputFiles(path.join(STEP, 'cube-in.step'));
  await page.getByRole('button', { name: 'Đọc file' }).click();
  await expect(page.getByTestId('step-result')).toBeVisible({ timeout: 90_000 });
  const size = (await page.getByTestId('step-size').innerText()).replace(/[^\d.×]/g, '').split('×').map(Number);
  expect(size).toHaveLength(3); for (const v of size) expect(Math.abs(v - 1000)).toBeLessThan(0.5); // inch-unit fixture is the same 1000 mm cube as cube-mm.step
  await page.getByTestId('step-import').click(); await expect(page.getByTestId('step-done')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('step-dialog-close').click();
  await expect(page.getByTestId('asset-row').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__iss.useStore.getState().dirty), { timeout: 15_000 }).toBe(false); /* autosave (3 s tick) has written the project */ await page.reload(); await expect(page.getByTestId('library')).toBeVisible();
  await expect(page.getByTestId('asset-row').first()).toBeVisible({ timeout: 15_000 });
  expect(errs).toEqual([]);
});

test('P3-5: STEP import rejects a non-STEP file without crashing', async ({ page }) => {
  await fresh(page); await page.getByTestId('open-step').click();
  await page.getByTestId('step-file').setInputFiles({ name: 'bad.step', mimeType: 'text/plain', buffer: Buffer.from('this is not a step file') });
  await page.getByRole('button', { name: 'Đọc file' }).click();
  await expect(page.getByTestId('step-error')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('library')).toBeVisible();
});

test('P3-6: URDF import shows honest capabilities; DOBOT export is flagged unverified', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page);
  const urdf = `<robot name="tiny"><link name="base"/><link name="arm"/><joint name="j1" type="revolute"><parent link="base"/><child link="arm"/><origin xyz="0 0 0.1"/><axis xyz="0 0 1"/><limit lower="-1" upper="1" effort="1" velocity="1"/></joint></robot>`;
  await page.getByTestId('open-urdf').click();
  await page.getByTestId('urdf-file').setInputFiles({ name: 'tiny.urdf', mimeType: 'text/xml', buffer: Buffer.from(urdf) });
  await expect(page.getByTestId('urdf-caps')).toContainText('IK ✖'); await page.getByTestId('urdf-import').click(); await expect(page.getByTestId('urdf-done')).toBeVisible();
  await page.getByTestId('urdf-dialog-close').click();
  await openExample(page, 'ex1'); await page.getByTestId('prog-dobot').click();
  await expect(page.getByTestId('dobot-banner')).toContainText('CHƯA kiểm chứng');
  const code = await page.getByTestId('dobot-code').innerText(); expect(code).toContain('MovJ'); expect(code).not.toMatch(/^\s*dashboard\.EnableRobot|^\s*EnableRobot/m);
  expect(errs).toEqual([]);
});

test('P3-7: light mode and layout buttons keep the Analyze workspace usable', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await page.getByTestId('nav-analyze').click();
  await expect(page.getByTestId('simbar')).toBeVisible();
  await page.evaluate(() => (window as any).__iss.useStore.setState({ dark: false })); await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(false);
  await page.getByTestId('nav-program').click(); await expect(page.getByTestId('blockly-host')).toBeVisible();
  const width = async (id: string) => (await page.getByTestId(id).boundingBox())?.width ?? 0;
  expect(await width('blockly-host')).toBeGreaterThan(200);
  const split = await width('blockly-host');
  await page.getByTestId('layout-blockly').click(); await expect.poll(() => width('blockly-host')).toBeGreaterThan(split + 300);
  await page.getByTestId('layout-3d').click(); await expect.poll(() => page.locator('canvas').first().boundingBox().then((b) => b?.width ?? 0)).toBeGreaterThan(1500);
  await page.getByTestId('layout-split').click(); await expect.poll(() => width('blockly-host')).toBeGreaterThan(200); expect(await width('blockly-host')).toBeLessThan(900);
  expect(errs).toEqual([]);
});

test('P3-8: workspace analysis with collisions is recomputed when an obstacle is resized in place', async ({ page }) => {
  await fresh(page); await openExample(page, 'ex6', 'analyze'); await page.getByTestId('sb-collision').selectOption('warn');
  await tab(page, 'Vùng làm việc'); await page.getByTestId('reach-step').fill('80');
  await page.getByText('Xét va chạm với môi trường').click();
  const collisions = async () => { await page.getByTestId('reach-run').click(); await expect(page.getByTestId('reach-progress')).toBeHidden({ timeout: 60_000 }); await page.waitForTimeout(300); return Number((await page.getByTestId('reach-count-collision').locator('b').innerText())); };
  const before = await collisions(); expect(before).toBeGreaterThan(0);
  // same id and position, much larger box
  await page.evaluate(() => { const st = (window as any).__iss.useStore; const o = st.getState().objects; st.setState({ objects: { ...o, ex6_pillar: { ...o.ex6_pillar, primitive: { shape: 'box', size: [200, 400, 500] } } } }); });
  await page.waitForTimeout(500);
  expect(await collisions()).toBeGreaterThan(before);
});
