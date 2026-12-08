// Product validation requested by the audit: the UI flows that had no end-to-end coverage.
import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
/* eslint-disable @typescript-eslint/no-explicit-any */

const STEP = path.resolve(process.cwd(), '../../tests/data/step');
async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => { const dbs = await indexedDB.databases(); await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = () => r(null); }))); });
  await page.goto('/'); await expect(page.getByTestId('library')).toBeVisible();
  await page.waitForFunction(() => (window as any).__iss?.useSim?.getState().engineReady, null, { timeout: 30_000 });
}
const errorsOf = (page: Page) => { const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/WebGL|GPU|swiftshader|Failed to load resource|favicon/i.test(m.text())) errs.push(m.text()); }); return errs; };
const openExample = async (page: Page, id: string, nav = 'program') => { await page.getByTestId('nav-project').click(); await page.getByTestId(`example-${id}`).click(); await expect(page.getByTestId('project-dialog')).toBeHidden(); await page.getByTestId(`nav-${nav}`).click(); await page.waitForTimeout(700); };
const tab = async (page: Page, title: string) => { await page.locator('.dv-default-tab', { hasText: title }).first().click(); await page.waitForTimeout(250); };
const store = <T>(page: Page, fn: string) => page.evaluate((src) => new Function('s', 'sim', `return (${src})`)((window as any).__iss.useStore.getState(), (window as any).__iss.sim), fn) as Promise<T>;
const runtime = (page: Page) => page.evaluate(() => (window as any).__iss.useSim.getState().runtime as string);
const runToEnd = async (page: Page) => { await page.getByTestId('sb-speed').selectOption('10'); await page.getByTestId('sb-run').click(); await expect.poll(() => runtime(page), { timeout: 120_000 }).toMatch(/completed|error/); await page.waitForTimeout(400); };

/** ASCII STL of an axis-aligned box from the origin. */
function stlBox(x: number, y: number, z: number): Buffer {
  const v = (i: number) => [i & 1 ? x : 0, i & 2 ? y : 0, i & 4 ? z : 0].join(' ');
  const faces = [[0, 2, 3], [0, 3, 1], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4], [2, 6, 7], [2, 7, 3], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]];
  return Buffer.from('solid b\n' + faces.map((f) => `facet normal 0 0 0\nouter loop\n${f.map((i) => `vertex ${v(i)}`).join('\n')}\nendloop\nendfacet\n`).join('') + 'endsolid b\n');
}

test('H1: MoveL trajectory preview draws a path and its charts', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex8', 'analyze'); await tab(page, 'Quỹ đạo');
  await page.getByTestId('traj-point').selectOption({ label: 'A_trên' });
  await page.getByTestId('traj-movel').click();
  await expect(page.getByTestId('traj-result')).toContainText('MoveL → A_trên');
  await expect(page.getByTestId('traj-result')).toContainText(/hợp lệ|LỖI/);
  await expect(page.getByTestId('chart-tcpspeed')).toBeVisible();
  expect(errs).toEqual([]);
});

test('H2: dry-run finds the collisions without touching the live scene', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex6', 'analyze'); await tab(page, 'Quỹ đạo');
  const before = await store<string>(page, 'JSON.stringify([...sim.workcell.robots.values()].map((r) => r.mc.joints))');
  await page.getByTestId('traj-dry').click();
  await expect(page.getByTestId('dry-result')).toContainText('completed', { timeout: 60_000 });
  expect(Number((await page.getByTestId('dry-collisions').innerText()).split(' ')[0])).toBeGreaterThan(0);
  expect(await store<string>(page, 'JSON.stringify([...sim.workcell.robots.values()].map((r) => r.mc.joints))')).toBe(before);
  expect(errs).toEqual([]);
});

test('H3: scenario comparison runs in a worker: progress, responsive UI, cancel, then a real result', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex5', 'analyze'); await tab(page, 'Phân tích');
  const cycles = (n: number) => page.evaluate((count) => { const st = (window as any).__iss.useStore; const s = st.getState(); st.setState({ programs: s.programs.map((p: any) => ({ ...p, workspace: JSON.parse(JSON.stringify(p.workspace).replace('"NUM":5}', `"NUM":${count}}`)) })) }); }, n);
  await cycles(100000);
  await page.getByTestId('scenario-compare').locator('input[type=number]').last().fill('100000');
  await page.getByTestId('sc-run-A').click();
  await expect(page.getByTestId('sc-progress')).toContainText('mô phỏng', { timeout: 30_000 });
  const frames = await page.evaluate(() => new Promise<number>((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else res(n); }; requestAnimationFrame(f); }));
  expect(frames).toBeGreaterThan(10); // the page keeps rendering while the scenario runs
  await page.getByTestId('sc-cancel').click();
  await expect(page.getByTestId('sc-progress')).toBeHidden(); await expect(page.getByTestId('sc-res-A')).toHaveCount(0);
  await page.getByTestId('scenario-compare').locator('input[type=number]').last().fill('3');
  await page.getByTestId('sc-run-A').click(); await page.waitForTimeout(100);
  await expect(page.getByTestId('sc-res-A')).toContainText('chu kỳ TB', { timeout: 60_000 });
  await page.getByTestId('sc-run-B').click();
  await expect(page.getByTestId('compare-table')).toBeVisible({ timeout: 60_000 });
  expect(errs).toEqual([]);
});

test('H4: URDF import with its mesh files shows the mesh and gives it a collider', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page);
  const urdf = `<robot name="meshbot"><link name="base"/><link name="arm"><visual><geometry><mesh filename="package://meshbot/arm.stl"/></geometry></visual></link><joint name="j1" type="revolute"><parent link="base"/><child link="arm"/><origin xyz="0 0 0.1"/><axis xyz="0 0 1"/><limit lower="-1" upper="1" effort="1" velocity="1"/></joint></robot>`;
  await page.getByTestId('open-urdf').click();
  await page.getByTestId('urdf-file').setInputFiles({ name: 'meshbot.urdf', mimeType: 'text/xml', buffer: Buffer.from(urdf) });
  await expect(page.getByTestId('urdf-missing')).toContainText('arm.stl');
  await page.getByTestId('urdf-meshes').setInputFiles({ name: 'arm.stl', mimeType: 'model/stl', buffer: stlBox(0.2, 0.05, 0.03) }); // URDF meshes are in metres
  await expect(page.getByTestId('urdf-missing')).toBeHidden();
  await page.getByTestId('urdf-import').click(); await expect(page.getByTestId('urdf-done')).toContainText('1 mesh');
  const size = await store<number[]>(page, 's.assets[0].bbox.max.map((v, i) => v - s.assets[0].bbox.min[i])');
  expect(size.map((v) => Math.round(v))).toEqual([200, 50, 30]);
  await expect.poll(() => store<string[]>(page, 'sim.workcell.collision.list().map((c) => c.link)')).toContain('arm');
  expect(errs).toEqual([]);
});

test('H5: STEP assembly — only the selected components are imported', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page);
  const open = async (name: string) => {
    await page.getByTestId('open-step').click(); await page.getByTestId('step-file').setInputFiles(path.join(STEP, 'assembly-as1.stp'));
    await page.getByTestId('step-read').click(); await expect(page.getByTestId('step-result')).toBeVisible({ timeout: 90_000 });
    await page.getByTestId('step-dialog').locator('input[placeholder="assembly-as1"]').fill(name);
  };
  const add = async () => { await page.getByTestId('step-import').click(); await expect(page.getByTestId('step-done')).toBeVisible({ timeout: 60_000 }); await page.getByTestId('step-dialog-close').click(); };
  await open('all'); const nodes = page.getByTestId('cad-node'); const count = await nodes.count(); expect(count).toBeGreaterThan(3); await add();
  await open('part'); await nodes.nth(count - 1).locator('input').uncheck(); await add();
  const sizes = await store<Record<string, number>>(page, 'Object.fromEntries(s.assets.map((a) => [a.name, a.sizeBytes]))');
  expect(sizes.part).toBeLessThan(sizes.all!);
  expect(errs).toEqual([]);
});

test('H6: report downloads carry the same numbers as the screen', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex6', 'analyze'); await runToEnd(page); await tab(page, 'Phân tích');
  const shown = Number((await page.getByTestId('card-collisions').innerText()).split('\n')[1]);
  expect(shown).toBeGreaterThan(0);
  await expect(page.getByTestId('collision-count')).toContainText(`${shown} va chạm trong lần chạy`);
  const get = async (id: string) => { const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(id).click()]); return { name: d.suggestedFilename(), text: await readFile((await d.path())!, 'utf8') }; };
  const json = await get('report-json'); expect(json.name).toMatch(/\.json$/);
  const data = JSON.parse(json.text); expect(JSON.stringify(data)).toContain(`"collisions":${shown}`);
  const html = await get('report-html'); expect(html.name).toMatch(/\.html$/); expect(html.text).toContain('<html'); expect(html.text).toContain('Controller Validation Pending');
  const csv = await get('report-csv'); expect(csv.name).toMatch(/\.csv$/); expect(csv.text.split('\n').length).toBeGreaterThan(3);
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('report-print').click()]);
  await expect(popup.locator('body')).toContainText('Controller Validation Pending'); await popup.close();
  expect(errs).toEqual([]);
});

test('H7: export and import a project with many devices and an imported model', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex9', 'design');
  await page.getByTestId('asset-file').setInputFiles({ name: 'cube.stl', mimeType: 'model/stl', buffer: stlBox(60, 60, 60) });
  await page.getByRole('button', { name: '+ Instance' }).click();
  await store(page, 's.objects'); await page.waitForTimeout(300);
  const snapshot = () => store<string>(page, 'JSON.stringify({ objects: Object.values(s.objects).map((o) => [o.id, o.name, o.kind, o.position, o.assetId ?? null]).sort(), defs: s.deviceDefs.map((d) => d.id).sort(), points: s.points, connections: s.connections, programs: s.programs.map((p) => p.workspace), assets: s.assets.map((a) => [a.id, a.bbox]) })');
  const before = await snapshot();
  await page.getByTestId('tb-open').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Export gói/ }).click()]);
  const file = (await dl.path())!;
  await fresh(page);
  await page.getByTestId('tb-open').click(); await page.getByTestId('import-proj').setInputFiles(file);
  await expect(page.getByTestId('asset-row')).toHaveCount(1);
  expect(await snapshot()).toBe(before);
  await page.getByTestId('nav-program').click(); await page.waitForTimeout(700); await runToEnd(page);
  expect(await runtime(page)).toBe('completed');
  expect(errs).toEqual([]);
});

test('H8: two robots colliding are reported with both names', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await page.getByTestId('add-mg400').click();
  await page.evaluate(() => (window as any).__iss.actions.addObject({ name: 'MG400 B', kind: 'device', position: [556.8, 0, 0], rotation: [0, 0, 1, 0], device: { definitionId: 'builtin:mg400', jointValues: {}, robotJoints: [0, 0, 0, 0] } }));
  await page.getByTestId('nav-analyze').click(); await page.getByTestId('sb-collision').selectOption('warn'); await tab(page, 'Collision');
  await expect(page.getByTestId('collision-row').first()).toBeVisible({ timeout: 15_000 });
  const text = await page.getByTestId('collision-row').allInnerTexts();
  expect(text.some((t) => t.includes('MG400 B') && /MG400(?! B)/.test(t))).toBe(true);
  expect(errs).toEqual([]);
});

test('H9: an imported CAD model is an obstacle; its collider can be configured and shown', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await page.getByTestId('add-mg400').click();
  await page.getByTestId('asset-file').setInputFiles({ name: 'guard.stl', mimeType: 'model/stl', buffer: stlBox(100, 100, 50) });
  await page.getByRole('button', { name: '+ Instance' }).click();
  for (const [axis, v] of [['x', '228'], ['y', '-50'], ['z', '375']]) { await page.getByTestId(`pos-${axis}`).fill(v!); await page.getByTestId(`pos-${axis}`).blur(); }
  const hits = () => store<number>(page, "sim.workcell.lastHits.filter((h) => h.b.name === 'guard' || h.a.name === 'guard').length");
  await page.getByTestId('nav-analyze').click(); await page.getByTestId('sb-collision').selectOption('warn');
  await expect.poll(hits).toBeGreaterThan(0);
  await page.getByTestId('nav-design').click();
  await page.getByTestId('prop-collider').selectOption('none'); await expect.poll(hits).toBe(0);
  await page.getByTestId('prop-collider').selectOption('hull'); await expect.poll(hits).toBeGreaterThan(0);
  expect(await store<number>(page, 's.assets[0].hull.length / 3')).toBe(8);
  await page.getByTestId('prop-show-colliders').check();
  expect(await store<boolean>(page, 's.layers.colliders')).toBe(true);
  await page.waitForTimeout(500);
  expect(errs).toEqual([]);
});

test('H10: Light Mode keeps every dock tab readable', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await page.getByTestId('tb-theme').click();
  for (const nav of ['design', 'program', 'simulate', 'analyze']) {
    await page.getByTestId(`nav-${nav}`).click(); await page.waitForTimeout(300);
    const worst = await page.evaluate(() => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
      const lum = (c: number[]) => { const [r, g, b] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
      const background = (el: Element | null): number[] => { for (; el; el = el.parentElement) { const c = rgb(getComputedStyle(el).backgroundColor); if (c.length === 3 || c[3]! > 0.5) return c; } return [255, 255, 255]; };
      return Math.min(...[...document.querySelectorAll('.dv-default-tab')].filter((t) => (t as HTMLElement).offsetParent).map((t) => { const content = t.querySelector('.dv-default-tab-content') ?? t; const a = lum(rgb(getComputedStyle(content).color)), b = lum(background(content)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }));
    });
    expect(worst, `contrast in ${nav}`).toBeGreaterThan(3);
  }
  expect(errs).toEqual([]);
});

test('H11: contacts present before Run stop the program, and the robot panel separates J4, flange and TCP', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex6', 'analyze');
  await page.evaluate(() => (window as any).__iss.actions.addObject({ name: 'Vật chắn sẵn', kind: 'primitive', primitive: { shape: 'box', size: [80, 80, 80] }, position: [226, -158, 330] }));
  const at = await store<number[]>(page, '[...sim.workcell.robots.values()][0].tcpWorld(sim.workcell.cx).pos');
  await store(page, 's.order'); await page.evaluate((p) => { const iss = (window as any).__iss; const s = iss.useStore.getState(); const id = s.order[s.order.length - 1]; iss.actions.setTransform(id, { position: p }); }, at);
  await page.getByTestId('sb-collision').selectOption('stop'); await page.waitForTimeout(400);
  const joints = () => store<number[]>(page, '[...sim.workcell.robots.values()][0].mc.joints');
  const start = await joints();
  await page.getByTestId('sb-run').click();
  await expect.poll(() => runtime(page)).toBe('error');
  expect(await joints()).toEqual(start);
  await page.getByTestId('nav-simulate').click(); await tab(page, 'Điều khiển robot');
  const [j4, flange] = await Promise.all(['pt-j4', 'pt-flange'].map(async (id) => (await page.getByTestId(id).innerText()).split(',').map(Number)));
  expect(j4![2]! - flange![2]!).toBeCloseTo(80, 0);
  expect(errs).toEqual([]);
});
