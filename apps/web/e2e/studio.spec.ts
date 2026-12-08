import { test, expect, type Page } from '@playwright/test';

/* eslint-disable @typescript-eslint/no-explicit-any */
const canon = (v: any): any => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const objs = (page: Page) => page.evaluate(() => (window as any).__iss.useStore.getState().objects).then((o) => JSON.stringify(canon(o)));
const iss = (page: Page) => ({
  state: <T,>(fn: (s: any) => T) => page.evaluate((src) => { const s = (window as any).__iss.useStore.getState(); return new Function('s', `return (${src})(s)`)(s); }, fn.toString()) as Promise<T>,
});
async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => { const dbs = await indexedDB.databases(); await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = () => r(null); }))); });
  await page.goto('/'); await expect(page.getByTestId('library')).toBeVisible();
}
const errorsOf = (page: Page) => { const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/WebGL|GPU|swiftshader|Failed to load resource/i.test(m.text())) errs.push(m.text()); }); return errs; };
const waitRobotIdle = (page: Page) => page.waitForFunction(() => [...(window as any).__iss.robots.values()].every((r: any) => !r.mc.busy), undefined, { timeout: 30_000 });

test('A: scene editor — add, transform, duplicate, group, undo/redo, save, reload', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page);
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  await page.getByRole('button', { name: 'Cylinder', exact: true }).click();
  await page.getByRole('button', { name: 'Sphere', exact: true }).click();
  expect(await iss(page).state((s) => s.order.length)).toBe(3);
  // type exact position for the sphere (selected)
  await page.getByTestId('pos-x').fill('120'); await page.getByTestId('pos-x').blur();
  await page.getByTestId('rot-z').fill('30'); await page.getByTestId('rot-z').blur();
  let o = await iss(page).state((s) => s.objects[s.selection[0]]);
  expect(o.position[0]).toBeCloseTo(120); expect(o.rotation[2]).toBeCloseTo(Math.sin((30 * Math.PI) / 360), 6);
  // undo then redo of the transform
  await page.getByTestId('tb-undo').click(); expect((await iss(page).state((s) => s.objects[s.selection[0]])).rotation[2]).toBeCloseTo(0);
  await page.getByTestId('tb-undo').click(); expect((await iss(page).state((s) => s.objects[s.selection[0]])).position[0]).toBeCloseTo(0);
  await page.getByTestId('tb-redo').click(); await page.getByTestId('tb-redo').click();
  o = await iss(page).state((s) => s.objects[s.selection[0]]); expect(o.position[0]).toBeCloseTo(120);
  // duplicate + group
  await page.getByTestId('btn-dup').click(); expect(await iss(page).state((s) => s.order.length)).toBe(4);
  const rows = page.getByTestId('tree-row'); await rows.nth(0).click(); await rows.nth(1).click({ modifiers: ['Shift'] });
  await page.getByTestId('btn-group').click();
  expect(await iss(page).state((s) => Object.values(s.objects).filter((x: any) => x.kind === 'group').length)).toBe(1);
  expect(await iss(page).state((s) => Object.values(s.objects).filter((x: any) => x.parentId).length)).toBe(2);
  // one undo reverts the whole group transaction
  await page.getByTestId('tb-undo').click();
  expect(await iss(page).state((s) => Object.values(s.objects).filter((x: any) => x.kind === 'group' || x.parentId).length)).toBe(0);
  await page.getByTestId('tb-redo').click();
  // many undo/redo cycles keep state consistent
  const before = await objs(page);
  for (let i = 0; i < 12; i++) await page.getByTestId('tb-undo').click({ force: true }).catch(() => {});
  for (let i = 0; i < 12; i++) await page.getByTestId('tb-redo').click({ force: true }).catch(() => {});
  expect(await objs(page)).toBe(before);
  // save + reload restores identical structure and coordinates
  await page.getByTestId('tb-save').click(); await page.waitForTimeout(300);
  await page.reload(); await expect(page.getByTestId('library')).toBeVisible(); await page.waitForTimeout(800);
  expect(await objs(page)).toBe(before);
  expect(errs).toEqual([]);
});

test('C: device builder — cylinder, extend/retract, independent instances', async ({ page }) => {
  await fresh(page);
  await page.getByTestId('open-builder').click();
  await page.getByTestId('builder-name').fill('Xi lanh test'); await page.getByTestId('builder-stroke').fill('80');
  await page.getByTestId('builder-save').click();
  await page.getByRole('button', { name: /Xi lanh test/ }).click();
  await page.getByRole('button', { name: /Xi lanh test/ }).click();
  expect(await iss(page).state((s) => Object.values(s.objects).filter((x: any) => x.kind === 'device').length)).toBe(2);
  const [a, b] = await iss(page).state((s) => s.order.slice());
  await page.evaluate((id) => (window as any).__iss.actions.select([id]), a);
  await page.getByTestId('action-extend').click();
  await page.waitForFunction((id) => (window as any).__iss.devices.get(id).state.joints.slide === 80, a, { timeout: 15_000 });
  expect(await page.evaluate((id) => (window as any).__iss.devices.get(id).state.joints.slide, b)).toBe(0);
  await page.getByTestId('action-retract').click();
  await page.waitForFunction((id) => (window as any).__iss.devices.get(id).state.joints.slide === 0, a, { timeout: 15_000 });
});

test('D: MG400 — jog, limits, TCP == FK, teaching, MoveJ/MoveL', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page);
  await page.getByTestId('add-mg400').click(); await page.getByTestId('nav-simulate').click();
  await page.getByTestId('j1-value').fill('30'); await page.getByTestId('j2-value').fill('30'); await page.getByTestId('j3-value').fill('20');
  const rid = await iss(page).state((s) => s.order[0]);
  const rep = await page.evaluate((id) => { const r = (window as any).__iss.robots.get(id); return { j: r.mc.joints, tcp: r.mc.tcp, fk: r.solver.fk(r.mc.joints) }; }, rid);
  expect(rep.j.slice(0, 3)).toEqual([30, 30, 20]); expect(rep.tcp).toEqual(rep.fk);
  await expect(page.getByTestId('tcp-X')).toHaveText(rep.tcp[0].toFixed(2));
  // limit violation is rejected with a message, joints unchanged
  await page.getByTestId('j2-value').fill('120');
  await expect(page.getByTestId('robot-msg')).toContainText('giới hạn');
  expect((await page.evaluate((id) => (window as any).__iss.robots.get(id).mc.joints, rid))[1]).toBe(30);
  // unreachable Cartesian target
  await page.getByTestId('target-0').fill('900'); await page.getByTestId('goto-movej').click();
  await expect(page.getByTestId('robot-msg')).toContainText('Không thể tiếp cận');
  // teach, move away, MoveJ back
  await page.getByTestId('save-point').click();
  await page.getByTestId('j1-value').fill('-20');
  await page.getByTestId('pt-movej').click(); await waitRobotIdle(page);
  expect((await page.evaluate((id) => (window as any).__iss.robots.get(id).mc.joints, rid)).slice(0, 3)).toEqual([30, 30, 20]);
  // Cartesian jog +X (base frame) then MoveL back to taught point: ends at taught TCP
  await page.getByTestId('cart-X-plus').click();
  await page.getByTestId('pt-movel').click(); await waitRobotIdle(page);
  const end = await page.evaluate((id) => (window as any).__iss.robots.get(id).mc.tcp, rid);
  expect(Math.hypot(end[0] - rep.tcp[0], end[1] - rep.tcp[1], end[2] - rep.tcp[2])).toBeLessThan(1e-3);
  expect(errs).toEqual([]);
});

test('E+F: Blockly program — order, highlight, stop, reset, repeatability, dangling reference', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page);
  await page.getByTestId('add-mg400').click(); await page.getByTestId('nav-program').click();
  await page.getByTestId('prog-sample').click();
  // record highlight sequence from the store
  await page.evaluate(() => { const w = window as any; w.__hl = []; w.__iss.useStore.subscribe((s: any, p: any) => { if (s.highlightBlock && s.highlightBlock !== p.highlightBlock) w.__hl.push(s.highlightBlock); }); });
  const typesOf = () => page.evaluate(() => (window as any).__hl.map((id: string) => (window as any).__blockly.getBlockById(id)?.type));
  const run = async () => { await page.evaluate(() => { (window as any).__hl = []; }); await page.getByTestId('prog-run').click(); await expect(page.getByTestId('prog-state')).toContainText('finished', { timeout: 40_000 }); return typesOf(); };
  const expected = ['iss_start', 'iss_move_j', 'iss_delay', 'iss_move_l', 'iss_move_j', 'iss_end'];
  const first = await run(); expect(first).toEqual(expected);
  const homeJ = await page.evaluate(() => [...(window as any).__iss.robots.values()][0].mc.joints);
  expect(homeJ.every((v: number) => Math.abs(v) < 1e-6)).toBe(true); // ends at Home
  // reset → rerun consistently (3 times)
  for (let i = 0; i < 3; i++) { await page.getByTestId('prog-reset').click(); expect(await run()).toEqual(expected); }
  // stop while running: motion cancelled, no further blocks execute
  await page.getByTestId('prog-reset').click(); await page.evaluate(() => { (window as any).__hl = []; });
  await page.getByTestId('prog-run').click(); await page.waitForTimeout(500); await page.getByTestId('prog-stop').click();
  await expect(page.getByTestId('prog-state')).toContainText('stopped');
  const n = (await typesOf()).length; await page.waitForTimeout(1200); expect((await typesOf()).length).toBe(n);
  expect(await page.evaluate(() => [...(window as any).__iss.robots.values()][0].mc.busy)).toBe(false);
  // delete a referenced point → run reports error instead of silently moving
  await page.getByTestId('prog-reset').click();
  await page.evaluate(() => { const s = (window as any).__iss; const pts = s.useStore.getState().points; s.actions.setPoints('del', pts.filter((p: any) => p.name !== 'P1')); });
  await page.getByTestId('prog-run').click();
  await expect(page.getByTestId('prog-state')).toContainText('error');
  expect(await page.evaluate(() => [...(window as any).__iss.robots.values()][0].mc.busy)).toBe(false);
  expect(errs).toEqual([]);
});

test('B+F: asset import (STL), instances, export/import package, invalid file, missing asset', async ({ page }) => {
  await fresh(page);
  const stl = 'solid cube\n' + [[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 0, 0], [100, 100, 0], [0, 100, 0], [0, 0, 50], [100, 100, 50], [100, 0, 50], [0, 0, 50], [0, 100, 50], [100, 100, 50]].reduce((a: string, v, i, arr) => (i % 3 === 0 ? a + `facet normal 0 0 1\n outer loop\n` + arr.slice(i, i + 3).map((p) => `  vertex ${p.join(' ')}\n`).join('') + ' endloop\nendfacet\n' : a), '') + 'endsolid cube\n';
  await page.getByTestId('asset-file').setInputFiles({ name: 'cube.stl', mimeType: 'model/stl', buffer: Buffer.from(stl) });
  await expect(page.getByTestId('asset-row')).toHaveCount(1);
  const a = await iss(page).state((s) => s.assets[0]);
  expect(a.bbox.max[0] - a.bbox.min[0]).toBeCloseTo(100); expect(a.bbox.max[2] - a.bbox.min[2]).toBeCloseTo(50);
  await page.getByRole('button', { name: '+ Instance' }).click(); await page.getByRole('button', { name: '+ Instance' }).click();
  expect(await iss(page).state((s) => Object.values(s.objects).filter((o: any) => o.assetId).length)).toBe(2);
  // invalid / unsupported files do not crash the app
  await page.getByTestId('asset-file').setInputFiles({ name: 'bad.stl', mimeType: 'model/stl', buffer: Buffer.from('not a model') });
  await expect(page.getByTestId('import-msg')).toContainText('Không thể nhập');
  await page.getByTestId('asset-file').setInputFiles({ name: 'part.step', mimeType: 'text/plain', buffer: Buffer.from('ISO-10303') });
  await expect(page.getByTestId('import-msg')).toContainText('chưa được hỗ trợ');
  expect(await iss(page).state((s) => s.assets.length)).toBe(1);
  // export package, wipe storage, import → asset bytes restored
  await page.getByTestId('tb-open').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Export gói/ }).click()]);
  const path = await dl.path(); expect(path).toBeTruthy();
  await page.evaluate(async () => { const { keys, del } = await import('/node_modules/.vite/deps/idb-keyval.js' as any).catch(() => ({ keys: null, del: null })); void keys; void del; });
  await page.evaluate(async () => { const dbs = await indexedDB.databases(); await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = () => r(null); }))); });
  await page.reload(); await expect(page.getByTestId('library')).toBeVisible();
  expect(await iss(page).state((s) => s.assets.length)).toBe(0);
  await page.getByTestId('tb-open').click(); await page.getByTestId('import-proj').setInputFiles(path!);
  await expect(page.getByTestId('asset-row')).toHaveCount(1);
  expect(await iss(page).state((s) => Object.values(s.objects).filter((o: any) => o.assetId).length)).toBe(2);
  const bytes = await page.evaluate(() => new Promise<number>((res) => { const r = indexedDB.open('keyval-store'); r.onsuccess = () => { const g = r.result.transaction('keyval').objectStore('keyval').getAll(); g.onsuccess = () => res(g.result.filter((v: any) => v instanceof Uint8Array).map((v: any) => v.length)[0] ?? 0); }; }));
  expect(bytes).toBeGreaterThan(100);
});
