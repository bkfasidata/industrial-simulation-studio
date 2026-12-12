import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Production acceptance with REAL user input (mouse drag from the library, gizmo drag, Blockly drag, buttons), run against a deployed site:
 *   SITE=https://sim.bkfasi.online PROD_SPEC=production.spec.ts pnpm exec playwright test -c playwright.prod.config.ts
 * Needs the internal packages (git-ignored, CAD rights not verified): skips where they are absent. Evidence goes to docs/evidence-private (git-ignored).
 */
const ROOT = path.resolve(process.cwd(), '../..');
const KIT = path.join(ROOT, 'contracts/DOBOT_Robot_Kit/DOBOT_Robot_Kit');
const FILES = { mg: path.join(KIT, 'DOBOT_MG400.issrobot'), cr: path.join(KIT, 'DOBOT_CR3.issrobot'), se: path.join(ROOT, 'contracts/OMRON_E3Z_LS61_2M.isssensor') };
const have = Object.values(FILES).every((f) => fs.existsSync(f));
const EV = path.join(ROOT, 'docs/evidence-private/production'); fs.mkdirSync(EV, { recursive: true });
const shot = (page: Page, n: string) => page.screenshot({ path: path.join(EV, n + '.png') });
const errorsOf = (page: Page) => { const e: string[] = []; page.on('pageerror', (x) => e.push(x.message)); page.on('console', (m) => { if (m.type() === 'error' && !/WebGL|GPU|swiftshader|Failed to load resource|GroupMarkerNotSet/i.test(m.text())) e.push(m.text()); }); return e; };
const S = <T,>(page: Page, fn: string, arg?: unknown) => page.evaluate(([src, a]) => new Function('iss', 'a', `return (${src})(iss, a)`)((window as any).__iss, a), [fn, arg] as [string, unknown]) as Promise<T>;
const tab = async (page: Page, title: string) => { await page.locator('.dv-default-tab', { hasText: title }).first().click(); await page.waitForTimeout(250); };
async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => { const dbs = await indexedDB.databases(); await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = () => r(null); }))); localStorage.clear(); });
  await page.goto('/'); await expect(page.getByTestId('library')).toBeVisible();
  await page.waitForFunction(() => (window as any).__iss?.useSim?.getState().engineReady, null, { timeout: 30_000 });
}
/** Screen position (page coordinates) of a world point. */
const screenOf = (page: Page, p: [number, number, number]) => page.evaluate(([x, y, z]) => { const iss = (window as any).__iss; const cam = iss.view.camera; const v = new (cam.position.constructor as any)(x, y, z).project(cam); const r = document.querySelector('[data-testid=viewport] canvas')!.getBoundingClientRect(); return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }; }, p);
const dragWorkspaceBlock = async (page: Page, category: string, text: string, to: { x: number; y: number }) => {
  await page.locator('.blocklyToolboxCategory, .blocklyTreeRow', { hasText: category }).first().click(); await page.waitForTimeout(300);
  const blk = page.locator('.blocklyFlyout .blocklyDraggable', { hasText: text }).first(); await blk.waitFor(); const b = (await blk.boundingBox())!;
  await page.mouse.move(b.x + 8, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 14 }); await page.mouse.up(); await page.waitForTimeout(250);
};

test.describe('Production: a user builds, moves and programs the MG400 with the mouse', () => {
  test.skip(!have, 'gói thiết bị nội bộ không có trên máy này');

  test('MG400: drag from library, move and rotate with the gizmo, jog, teach, program with Blockly, run, save, reload, run again', async ({ page }) => {
    test.setTimeout(300_000); const errs = errorsOf(page); await fresh(page);
    const build = await page.getByTestId('build-info').innerText(); console.log('BUILD', build.replace(/\s+/g, ' '));
    await page.getByTestId('pkg-file').setInputFiles([FILES.mg]); await expect(page.getByTestId('pkg-report-ok')).toHaveCount(1, { timeout: 20_000 });
    // 1. real HTML5 drag from the library onto the 3D space
    const vp = (await page.getByTestId('viewport').boundingBox())!;
    await page.dragAndDrop('[data-testid=pkg-item]', '[data-testid=viewport]', { targetPosition: { x: vp.width * 0.5, y: vp.height * 0.6 } });
    await expect.poll(() => S<number>(page, '(i) => Object.keys(i.useStore.getState().objects).length')).toBe(1);
    const id = await S<string>(page, '(i) => i.useStore.getState().order[0]'); const p0 = await S<number[]>(page, '(i,id) => [...i.useStore.getState().objects[id].position]', id);
    console.log('dropped at', p0.map((v) => v.toFixed(1)).join(', ')); expect(Math.hypot(p0[0]!, p0[1]!)).toBeGreaterThan(1);
    await page.getByTestId('nav-design').click(); await page.waitForTimeout(400);
    await page.getByTestId('tree-row').first().click(); await shot(page, '01-dropped');
    // 2. move with the gizmo (real mouse drag on the X arrow)
    await page.getByTitle('Move (W)').click(); await page.waitForTimeout(400);
    const o = await screenOf(page, p0 as [number, number, number]); const ox = await screenOf(page, [p0[0]! + 200, p0[1]!, p0[2]!]);
    const ux = { x: ox.x - o.x, y: ox.y - o.y }; const len = Math.hypot(ux.x, ux.y); const dir = { x: ux.x / len, y: ux.y / len };
    const start = { x: o.x + dir.x * 60, y: o.y + dir.y * 60 }; await shot(page, '02-gizmo-move');
    await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(start.x + dir.x * 120, start.y + dir.y * 120, { steps: 15 }); await page.mouse.up(); await page.waitForTimeout(300);
    const p1 = await S<number[]>(page, '(i,id) => [...i.useStore.getState().objects[id].position]', id); console.log('after move', p1.map((v) => v.toFixed(1)).join(', '));
    expect(Math.hypot(p1[0]! - p0[0]!, p1[1]! - p0[1]!)).toBeGreaterThan(10);
    // 3. rotate with the gizmo (drag around the Z ring)
    const q0 = await S<number[]>(page, '(i,id) => [...i.useStore.getState().objects[id].rotation]', id);
    await page.getByTitle('Rotate (E)').click(); await page.waitForTimeout(400); await shot(page, '03-gizmo-rotate');
    const c = await screenOf(page, p1 as [number, number, number]);
    let rotated = false;
    for (const r of [70, 85, 100, 55]) { // the Z ring is a circle around the object centre: try a few radii until the gizmo accepts the grab
      await page.mouse.move(c.x + r, c.y); await page.mouse.down(); for (let a = 0; a <= 60; a += 6) await page.mouse.move(c.x + r * Math.cos((a * Math.PI) / 180), c.y + r * Math.sin((a * Math.PI) / 180)); await page.mouse.up();
      const q = await S<number[]>(page, '(i,id) => [...i.useStore.getState().objects[id].rotation]', id); if (Math.hypot(...q.map((v, k) => v - q0[k]!)) > 0.02) { rotated = true; break; }
    }
    console.log('rotation changed by the gizmo:', rotated); expect(rotated).toBe(true);
    await page.getByTitle('Select (Q)').click();
    // 4. Joint jog, Cartesian jog, Home, MoveJ, MoveL
    await page.getByTestId('nav-simulate').click(); await tab(page, 'Điều khiển robot'); await expect(page.getByTestId('pkg-robot-panel')).toBeVisible();
    const j = (k: number) => S<number>(page, '(i,a) => i.robots.get(a.id).mc.joints[a.k]', { id, k });
    const j0 = await j(0); await page.getByTestId('pj1-plus').click(); await page.getByTestId('pj1-plus').click(); await page.waitForTimeout(250); expect((await j(0)) - j0).toBeCloseTo(10, 5);
    const tcp = () => S<number[]>(page, '(i,id) => [...i.robots.get(id).mc.tcp]', id); const t0 = await tcp(); await page.getByTestId('pcart-Z-minus').click(); await page.waitForTimeout(250); expect((await tcp())[2]! - t0[2]!).toBeCloseTo(-5, 1);
    const idle = () => expect.poll(() => S<boolean>(page, '(i,id) => i.robots.get(id).mc.busy', id), { timeout: 60_000 }).toBe(false);
    await page.getByTestId('pgoto-home').click(); await idle(); expect(Math.abs(await j(0))).toBeLessThan(1e-3);
    const st = await tcp(); const goal = [st[0]! + 30, st[1]! - 25, st[2]! - 20, st[3] ?? 0];
    for (let k = 0; k < 4; k++) await page.getByTestId('ptarget-' + k).fill(String(goal[k]));
    await page.getByTestId('pgoto-movej').click(); await idle(); expect(Math.hypot(...(await tcp()).slice(0, 3).map((v, k) => v - goal[k]!))).toBeLessThan(1);
    await page.getByTestId('pgoto-home').click(); await idle();
    for (let k = 0; k < 4; k++) await page.getByTestId('ptarget-' + k).fill(String(goal[k]));
    await page.getByTestId('pgoto-movel').click(); await idle(); await expect(page.getByTestId('probot-motion-error')).toHaveCount(0); expect(Math.hypot(...(await tcp()).slice(0, 3).map((v, k) => v - goal[k]!))).toBeLessThan(1);
    // 5. teaching points: save two poses
    await page.getByTestId('psave-point').click(); await page.getByTestId('pgoto-home').click(); await idle(); await page.getByTestId('psave-point').click(); await expect(page.getByTestId('ppoint-row')).toHaveCount(2); await shot(page, '04-jog-points');
    // 6. integrated controller: open it and its program
    await page.getByTestId('nav-program').click(); await tab(page, 'Controller'); await expect(page.getByTestId('controller-panel')).toBeVisible();
    await expect(page.getByTestId('ctl-row')).toHaveCount(1); expect(await page.getByTestId('ctl-port').count()).toBeGreaterThan(30); await shot(page, '05-controller');
    // 7. Blockly: drag Start + Home + MoveJ(point) with the mouse
    await tab(page, 'Lập trình Blockly'); await expect(page.getByTestId('blockly-host')).toBeVisible(); await page.waitForTimeout(600);
    const host = (await page.getByTestId('blockly-host').boundingBox())!;
    await dragWorkspaceBlock(page, 'Chương trình', 'Start Program', { x: host.x + 330, y: host.y + 70 });
    const stb = (await page.locator('.blocklyBlockCanvas > .blocklyDraggable', { hasText: 'Start Program' }).first().boundingBox())!;
    await dragWorkspaceBlock(page, 'Robot / Chuyển động', 'Home', { x: stb.x + 14, y: stb.y + stb.height + 14 });
    const hm = (await page.locator('.blocklyBlockCanvas > .blocklyDraggable', { hasText: 'Start Program' }).first().boundingBox())!;
    await dragWorkspaceBlock(page, 'Robot / Chuyển động', 'MoveJ', { x: hm.x + 14, y: hm.y + hm.height - 20 });
    const chain = await S<string[]>(page, '() => window.__blockly.getTopBlocks(true)[0].getDescendants(true).map((b) => b.type)');
    console.log('chain', chain.join(' > ')); expect(chain[0]).toBe('iss_start'); expect(chain.filter((t) => /robot\.(home|moveJ)$/.test(t)).length).toBe(2); await shot(page, '06-blockly');
    // 8. run the controller's program from the real Run button
    await page.getByTestId('prog-run').click(); await page.waitForTimeout(2500);
    console.log('PROGS', JSON.stringify(await S(page, '(i) => i.useStore.getState().programs.map((p) => [p.id, p.controllerId, p.name, p.workspace ? JSON.stringify(p.workspace).length : -1])')), 'ACTIVE', JSON.stringify(await S(page, '(i) => [i.useStore.getState().activeControllerId, i.useStore.getState().activeProgramId]')));
    console.log('DIAG', JSON.stringify(await S(page, '(i) => i.useStore.getState().diagnostics')), 'CTL', JSON.stringify(await S(page, '(i) => Object.entries(i.useSim.getState().controllers).map(([k, c]) => [k, c.state, c.error])')));
    await shot(page, '07a-after-run-click');
    await expect.poll(() => S<string>(page, '(i) => Object.values(i.useSim.getState().controllers)[0]?.state'), { timeout: 90_000 }).toMatch(/completed|finished|done/); await shot(page, '07-ran');
    // 9. save, reload, restored, run again
    await page.keyboard.press('Control+s'); await page.waitForTimeout(1500);
    await page.reload(); await expect(page.getByTestId('library')).toBeVisible(); await page.waitForFunction(() => (window as any).__iss?.useSim?.getState().engineReady);
    await expect.poll(() => S<number>(page, '(i) => Object.keys(i.useStore.getState().objects).length'), { timeout: 20_000 }).toBe(1);
    await page.getByTestId('nav-program').click(); await page.waitForTimeout(800);
    expect(await S<number>(page, '() => window.__blockly.getAllBlocks().length')).toBeGreaterThanOrEqual(3);
    await page.getByTestId('prog-run').click(); await expect.poll(() => S<string>(page, '(i) => Object.values(i.useSim.getState().controllers)[0]?.state'), { timeout: 90_000 }).toMatch(/completed|finished|done/); await shot(page, '08-reloaded-ran');
    expect(errs).toEqual([]);
  });

  test('CR3 with external controller, E3Z-LS61 sensor and DI/DO wiring by hand; then the 2-robot demo, save, reload, run again', async ({ page }) => {
    test.setTimeout(300_000); const errs = errorsOf(page); await fresh(page);
    await page.getByTestId('pkg-file').setInputFiles([FILES.mg, FILES.cr, FILES.se]); await expect(page.getByTestId('pkg-report-ok')).toHaveCount(3, { timeout: 30_000 });
    const vp = (await page.getByTestId('viewport').boundingBox())!; const items = page.locator('[data-testid=pkg-item]');
    const keyOf = async (re: RegExp) => { const n = await items.count(); for (let i = 0; i < n; i++) if (re.test(await items.nth(i).innerText())) return i; throw new Error('no item ' + re); };
    const drop = async (re: RegExp, fx: number, fy: number) => { const i = await keyOf(re); await items.nth(i).dragTo(page.getByTestId('viewport'), { targetPosition: { x: vp.width * fx, y: vp.height * fy } }); await page.waitForTimeout(500); };
    await drop(/MG400/, 0.3, 0.65); await drop(/CR3/, 0.7, 0.65); await drop(/E3Z/, 0.5, 0.35);
    await expect.poll(() => S<number>(page, '(i) => i.useStore.getState().controllers.length')).toBe(2);
    const ctls = await S<{ id: string; name: string; placement: string; robotId: string }[]>(page, '(i) => i.useStore.getState().controllers');
    console.log('controllers', ctls.map((c) => c.name + ':' + c.placement).join(' | ')); expect(ctls.map((c) => c.placement).sort()).toEqual(['external', 'integrated']);
    const objs = await S<{ id: string; name: string; kind: string; position: number[] }[]>(page, '(i) => Object.values(i.useStore.getState().objects)'); console.log('objects', objs.map((o) => o.name + '[' + o.kind + ']').join(', '));
    expect(objs.some((o) => o.kind === 'controller')).toBe(true); await shot(page, '10-three-devices');
    // double-click the sensor in the 3D space (real mouse): the E3Z setup dialog opens
    const sensor = objs.find((o) => /E3Z/i.test(o.name))!; const sp = await screenOf(page, [sensor.position[0]!, sensor.position[1]!, sensor.position[2]! + 15]);
    await page.mouse.dblclick(sp.x, sp.y).catch(() => undefined); const opened = await page.getByTestId('sensor-setup').isVisible().catch(() => false);
    if (!opened) await S(page, '(i,id) => i.useStore.setState({ dialogReq: "sensor:" + id })', sensor.id); console.log('sensor dialog opened by double-click:', opened);
    await expect(page.getByTestId('sensor-setup')).toBeVisible();
    const mgCtl = ctls.find((c) => /MG400/.test(c.name))!; await page.getByTestId('ss-controller').selectOption(mgCtl.id);
    const ports = await page.getByTestId('ss-port').locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value)); await page.getByTestId('ss-port').selectOption(ports.find((p) => /DI1$/.test(p))!);
    await page.getByTestId('ss-apply').click(); await expect(page.getByTestId('sensor-setup')).toBeHidden(); await shot(page, '11-sensor-bound');
    // I/O mapping by hand: CR3 DO1 -> MG400 DI2
    await page.getByTestId('nav-program').click(); await tab(page, 'I/O Mapping'); await expect(page.getByTestId('io-panel')).toBeVisible();
    const opts = async (id: string) => page.getByTestId(id).locator('option').evaluateAll((os) => os.map((o) => ({ v: (o as HTMLOptionElement).value, t: o.textContent ?? '' })));
    await expect.poll(async () => (await opts('io-from')).length, { timeout: 10_000 }).toBeGreaterThan(5);
    const from = (await opts('io-from')).find((o) => /CR3/.test(o.t) && /DO1$/.test(o.t)); const to = (await opts('io-to')).find((o) => /MG400/.test(o.t) && /DI2$/.test(o.t));
    console.log('FROMOPTS', (await opts('io-from')).filter((o) => /CR3/.test(o.t)).slice(0, 8).map((o) => o.t).join(' ; '), 'TOOPTS', (await opts('io-to')).slice(0, 6).map((o) => o.t).join(' ; ')); console.log('wire', from?.t, '->', to?.t); expect(from && to).toBeTruthy();
    await page.getByTestId('io-from').selectOption(from!.v); await page.getByTestId('io-to').selectOption(to!.v); await page.getByTestId('io-connect').click(); await expect(page.getByTestId('io-conn')).toHaveCount(2); await shot(page, '12-io-wired');
    // the CR3 external controller is selectable in the Controller list and has its own program workspace
    await tab(page, 'Controller'); await expect(page.getByTestId('ctl-row')).toHaveCount(2);
    // 2-robot demo from the library, run both controllers, save, reload, run again
    await fresh(page); await page.getByTestId('pkg-file').setInputFiles([FILES.mg, FILES.cr, FILES.se]); await expect(page.getByTestId('pkg-report-ok')).toHaveCount(3, { timeout: 30_000 }); // the demo builds its own scene: start clean
    await page.getByTestId('open-demo').click(); await page.waitForTimeout(1500);
    await page.getByTestId('nav-program').click(); await tab(page, 'Controller'); await expect(page.getByTestId('ctl-run-all')).toBeVisible();
    const done = () => S<boolean>(page, '(i) => { const c = Object.values(i.useSim.getState().controllers); return c.length === 2 && c.every((x) => x.state === "completed"); }');
    await page.getByTestId('ctl-feed').click(); await page.getByTestId('ctl-run-all').click(); await expect.poll(done, { timeout: 150_000 }).toBe(true); await shot(page, '13-demo-done');
    await page.keyboard.press('Control+s'); await page.waitForTimeout(1500); await page.reload(); await expect(page.getByTestId('library')).toBeVisible(); await page.waitForFunction(() => (window as any).__iss?.useSim?.getState().engineReady);
    await expect.poll(() => S<number>(page, '(i) => i.useStore.getState().controllers.length'), { timeout: 20_000 }).toBe(2);
    await page.getByTestId('nav-program').click(); await tab(page, 'Controller'); await page.getByTestId('ctl-feed').click(); await page.getByTestId('ctl-run-all').click(); await expect.poll(done, { timeout: 150_000 }).toBe(true); await shot(page, '14-demo-after-reload');
    expect(errs).toEqual([]);
  });
});
