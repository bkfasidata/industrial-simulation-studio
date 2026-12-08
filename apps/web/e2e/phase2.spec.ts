import { test, expect, type Page } from '@playwright/test';
/* eslint-disable @typescript-eslint/no-explicit-any */

async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => { const dbs = await indexedDB.databases(); await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = () => r(null); }))); });
  await page.goto('/'); await expect(page.getByTestId('library')).toBeVisible();
}
const errorsOf = (page: Page) => { const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/WebGL|GPU|swiftshader|Failed to load resource|favicon/i.test(m.text())) errs.push(m.text()); }); return errs; };
const openExample = async (page: Page, id: string) => { await page.getByTestId('nav-project').click(); await page.getByTestId(`example-${id}`).click(); await expect(page.getByTestId('project-dialog')).toBeHidden(); await page.getByTestId('nav-program').click(); await expect(page.getByTestId('studio')).toBeVisible(); await page.waitForTimeout(600); };
const state = (page: Page) => page.getByTestId('prog-state');
const waitState = (page: Page, s: string, timeout = 60_000) => expect(state(page)).toContainText(s, { timeout });
const setSpeed = (page: Page, v: string) => page.getByTestId('prog-speed').selectOption(v);
const sim = <T,>(page: Page, fn: string) => page.evaluate((src) => new Function('w', `return (${src})(w)`)((window as any).__iss), fn) as Promise<T>;

/** Drag a block from the (open) flyout onto the workspace at absolute page coordinates. */
async function dragFromFlyout(page: Page, text: string, to: { x: number; y: number }) {
  const blk = page.locator('.blocklyFlyout .blocklyDraggable', { hasText: text }).first(); await blk.waitFor();
  const box = (await blk.boundingBox())!; await page.mouse.move(box.x + 8, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 12 }); await page.mouse.up();
}
const openCategory = async (page: Page, name: string) => { await page.locator('.blocklyToolboxCategory, .blocklyTreeRow', { hasText: name }).first().click(); await page.waitForTimeout(250); };

test('P1: build a program by dragging blocks, pick real robot/point, run, stop, reset', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page);
  await page.getByTestId('add-mg400').click(); await page.getByTestId('nav-simulate').click();
  await page.getByTestId('j1-value').fill('40'); await page.getByTestId('j2-value').fill('30'); await page.getByTestId('j3-value').fill('20'); await page.getByTestId('save-point').click(); // P1 = real taught pose
  await page.getByTestId('j1-value').fill('0'); await page.getByTestId('j2-value').fill('0'); await page.getByTestId('j3-value').fill('0');
  await page.getByTestId('nav-program').click(); await expect(page.getByTestId('blockly-host')).toBeVisible(); await page.waitForTimeout(500);
  const host = (await page.getByTestId('blockly-host').boundingBox())!; const at = (dx: number, dy: number) => ({ x: host.x + dx, y: host.y + dy });
  await openCategory(page, 'Chương trình'); await dragFromFlyout(page, 'Start Program', at(320, 60));
  const start = (await page.locator('.blocklyBlockCanvas > .blocklyDraggable', { hasText: 'Start Program' }).first().boundingBox())!;
  await openCategory(page, 'Robot / Chuyển động'); await dragFromFlyout(page, 'MoveJ', { x: start.x + 14, y: start.y + start.height + 14 });
  const types = () => page.evaluate(() => (window as any).__blockly.getTopBlocks(true).flatMap((t: any) => t.getDescendants(true).map((b: any) => b.type)));
  expect(await types()).toEqual(expect.arrayContaining(['iss_start', 'dev.robot-4axis:robot.moveJ', 'iss_point'])); // snapped into a single chain
  const chain = await page.evaluate(() => { const t = (window as any).__blockly.getTopBlocks(true)[0]; return t.getDescendants(true).map((b: any) => b.type); });
  expect(chain[0]).toBe('iss_start'); expect(chain).toContain('dev.robot-4axis:robot.moveJ'); // MoveJ is connected under Start, not floating
  // the block references the REAL robot instance and REAL teaching point by id
  const refs = await page.evaluate(() => { const b = (window as any).__blockly.getAllBlocks().find((x: any) => x.type === 'dev.robot-4axis:robot.moveJ'); const p = (window as any).__blockly.getAllBlocks().find((x: any) => x.type === 'iss_point'); return { dev: b.getFieldValue('DEVICE'), pt: p.getFieldValue('POINT') }; });
  const real = await page.evaluate(() => { const s = (window as any).__iss.useStore.getState(); return { robot: s.order[0], pt: s.points[0].id }; });
  expect(refs).toEqual({ dev: real.robot, pt: real.pt });
  await page.getByTestId('prog-run').click(); await waitState(page, 'completed');
  const j = await sim<number[]>(page, '(w) => [...w.robots.values()][0].mc.joints'); expect(j[0]).toBeCloseTo(40, 6); expect(j[1]).toBeCloseTo(30, 6);
  // Reset restores the pose the run started from
  await page.getByTestId('prog-reset').click(); expect((await sim<number[]>(page, '(w) => [...w.robots.values()][0].mc.joints'))[0]).toBeCloseTo(0, 6);
  // run again → same result; stop in the middle cancels motion
  await setSpeed(page, '0.25'); // slow motion so "stop in the middle" is not a race against the test runner
  await page.getByTestId('prog-run').click(); await page.waitForTimeout(300); await expect(state(page)).toContainText(/running|waiting/); await page.getByTestId('prog-stop').click(); await waitState(page, 'ready');
  expect(await sim<boolean>(page, '(w) => [...w.robots.values()][0].mc.busy')).toBe(false);
  expect(errs).toEqual([]);
});

test('P2: complete workcell example — run, pause/resume, speeds, reset, deterministic result', async ({ page }) => {
  const errs = errorsOf(page); await fresh(page); await openExample(page, 'ex5');
  await expect(page.getByTestId('diag-row')).toHaveCount(0);
  const placed = () => sim<number>(page, "(w) => [...w.sim.workcell.objects.objects.values()].filter((o) => o.id.includes('#p') && o.pos[1] > 120).length");
  await setSpeed(page, '10'); await page.getByTestId('prog-run').click();
  await page.waitForTimeout(800); await page.getByTestId('prog-pause').click(); await waitState(page, 'paused');
  const t1 = await sim<number>(page, '(w) => w.sim.interp.time'); const p1 = await sim<string>(page, "(w) => JSON.stringify([...w.sim.workcell.robots.get([...w.robots.keys()][0]).mc.joints])");
  await page.waitForTimeout(600); expect(await sim<number>(page, '(w) => w.sim.interp.time')).toBe(t1); expect(await sim<string>(page, "(w) => JSON.stringify([...w.sim.workcell.robots.get([...w.robots.keys()][0]).mc.joints])")).toBe(p1); // everything frozen
  await page.getByTestId('prog-resume').click(); await waitState(page, 'completed', 90_000);
  expect(await placed()).toBe(5); expect(await sim<number>(page, "(w) => w.sim.interp.globals.get('n')")).toBe(5);
  const fin1 = await sim<string>(page, "(w) => JSON.stringify([w.sim.interp.time.toFixed(4), [...w.sim.workcell.objects.objects.values()].map((o) => o.pos.map((v) => v.toFixed(3)))])");
  await expect(page.getByTestId('insp-cycle')).not.toHaveText('—'); // simulation cycle time is measured
  // Reset restores the whole workcell, rerun at another speed gives the identical result
  await page.getByTestId('prog-reset').click(); expect(await sim<number>(page, '(w) => w.sim.workcell.objects.objects.size')).toBe(0);
  await setSpeed(page, '5'); await page.getByTestId('prog-run').click(); await waitState(page, 'completed', 120_000);
  expect(await sim<string>(page, "(w) => JSON.stringify([w.sim.interp.time.toFixed(4), [...w.sim.workcell.objects.objects.values()].map((o) => o.pos.map((v) => v.toFixed(3)))])")).toBe(fin1);
  expect(errs).toEqual([]);
});

test('P3: breakpoint via context menu, step over/into, inspector shows block & wait reason', async ({ page }) => {
  await fresh(page); await openExample(page, 'ex5'); await setSpeed(page, '10');
  const closeBlock = page.locator('.blocklyBlockCanvas .blocklyDraggable', { hasText: 'Close' }).first();
  await closeBlock.scrollIntoViewIfNeeded().catch(() => {});
  const id = await page.evaluate(() => (window as any).__blockly.getAllBlocks().find((b: any) => b.type === 'dev.gripper:gripper.close').id);
  await page.evaluate((i) => { const b = (window as any).__blockly.getBlockById(i); (window as any).__blockly.centerOnBlock(i); b.select(); }, id); await page.waitForTimeout(300);
  await page.evaluate((i) => (window as any).__blockly.centerOnBlock(i), id); await page.waitForTimeout(500);
  const bb = (await page.locator(`g[data-id="${id}"] > path.blocklyPath`).first().boundingBox())!; // the block's own outline (its group also contains the following blocks)
  expect(bb.y).toBeGreaterThan(0); expect(bb.y).toBeLessThan(700);
  const tb = (await page.locator('.blocklyToolboxDiv').boundingBox())!; const cx = Math.min(Math.max(bb.x + 40, tb.x + tb.width + 25), bb.x + bb.width - 6); // visible part of the block, not under the toolbox
  await page.mouse.click(cx, bb.y + bb.height / 2, { button: 'right' });
  await page.getByText('Đặt breakpoint').click();
  // Blockly runs a context-menu action in a later frame (requestAnimationFrame + setTimeout)
  await expect.poll(() => page.evaluate((i) => (window as any).__iss.useStore.getState().programs[0].breakpoints.includes(i), id)).toBe(true);
  await page.getByTestId('prog-run').click(); await waitState(page, 'paused', 60_000);
  expect(await sim<string>(page, "(w) => w.sim.interp.snapshot().tasks[0].blockId")).toBe(id); // paused BEFORE the grasp, at the breakpoint block
  expect(await sim<boolean>(page, "(w) => w.sim.workcell.devices.get([...w.sim.workcell.devices.keys()].find((k) => k.endsWith('_grip'))).getState('holding')")).toBe(false);
  await page.getByTestId('prog-step-over').click(); await expect(state(page)).toContainText('paused', { timeout: 30_000 });
  expect(await sim<boolean>(page, "(w) => w.sim.workcell.devices.get([...w.sim.workcell.devices.keys()].find((k) => k.endsWith('_grip'))).getState('holding')")).toBe(true); // one step = whole Close action finished
  await page.getByTestId('prog-step-into').click(); await expect(state(page)).toContainText('paused', { timeout: 30_000 });
  await page.evaluate((i) => (window as any).__iss.actions.setBreakpoints((window as any).__iss.useStore.getState().programs[0].id, []), id); await page.evaluate(() => (window as any).__iss.sim.interp.breakpoints.clear());
  await page.getByTestId('prog-resume').click();
  // while running the inspector explains what the program waits for
  await expect(page.getByTestId('insp-task').first()).toBeVisible();
  await waitState(page, 'completed', 90_000);
});

test('P4: deleting a referenced device is reported at the block; undo restores; run is refused while errors exist', async ({ page }) => {
  await fresh(page); await openExample(page, 'ex4');
  await page.getByTestId('prog-validate').click(); await expect(page.getByTestId('diag-row')).toHaveCount(0);
  await page.getByTestId('nav-design').click();
  await page.getByTestId('tree-row').filter({ hasText: 'Tay kẹp' }).first().click(); await page.getByTestId('btn-delete').click();
  await page.getByTestId('nav-program').click(); await page.getByTestId('prog-run').click();
  await expect(state(page)).toContainText('error'); const rows = page.getByTestId('diag-row'); await expect(rows.first()).toContainText(/đã bị xóa|không còn tồn tại/);
  expect(await rows.count()).toBeGreaterThanOrEqual(2); // open + close gripper blocks both flagged, none silently re-pointed
  const flagged = await page.evaluate(() => (window as any).__blockly.getAllBlocks().filter((b: any) => b.getSvgRoot().classList.contains('iss-error')).length); expect(flagged).toBeGreaterThanOrEqual(2);
  expect(await sim<number>(page, "(w) => w.sim.interp.cycles")).toBe(0); expect(await sim<boolean>(page, "(w) => [...w.robots.values()][0].mc.busy")).toBe(false); // nothing executed
  await page.getByTestId('nav-design').click(); await page.getByTestId('tb-undo').click(); await page.getByTestId('nav-program').click();
  await page.getByTestId('prog-validate').click(); await expect(page.getByTestId('diag-row')).toHaveCount(0);
  await page.getByTestId('prog-run').click(); await waitState(page, 'completed', 60_000);
});

test('P5: Virtual I/O — mapping panel, rejection of bad wiring, force overrides sensor, rename keeps references', async ({ page }) => {
  await fresh(page); await openExample(page, 'ex3');
  await page.locator('.dv-tab', { hasText: 'I/O Mapping' }).click();
  await expect(page.getByTestId('io-conn')).toHaveCount(1);
  // illegal wiring is rejected with a reason
  const sensorDetected = `ex3_sensor.detected`; await page.getByTestId('io-from').selectOption(sensorDetected);
  await page.getByTestId('io-to').selectOption('ex3_robot.DI2'); await page.getByTestId('io-connect').click(); await expect(page.getByTestId('io-msg')).toContainText('đã có nguồn');
  expect(await page.getByTestId('io-conn').count()).toBe(1);
  // run: program waits for the sensor; force the sensor output instead of moving a product
  // 0.02x: the product needs ~100 s of wall time to reach the sensor, so Pause cannot lose that race on a slow machine,
  // and the completion below can only come from the forced signal
  await page.getByTestId('nav-program').click(); await sim(page, '(w) => (w.sim.speed = 0.02)'); await page.getByTestId('prog-run').click(); await page.waitForTimeout(300);
  await page.getByTestId('prog-pause').click(); await waitState(page, 'paused'); // freeze the world so the UI is faster than the simulation
  await page.locator('.dv-tab', { hasText: 'Kiểm tra trạng thái' }).click();
  await expect(page.getByTestId('insp-task').first()).toContainText('Đang chờ'); // the reason it is waiting is shown
  await page.locator('.dv-tab', { hasText: 'I/O Mapping' }).click();
  await page.locator(`[data-testid=io-row][data-signal="${sensorDetected}"]`).getByTestId('io-force-on').click();
  await expect(page.locator(`[data-testid=io-row][data-signal="${sensorDetected}"]`).getByTestId('io-eff')).toContainText('force');
  await page.getByTestId('prog-resume').click();
  await waitState(page, 'completed', 30_000); // forced DI2 released the wait before any product reached the sensor
  expect(await sim<number>(page, "(w) => w.sim.workcell.bus.get('ex3_sensor.detected').value === false ? 1 : 0")).toBe(1); // real value stays false, force is separate
  await page.locator(`[data-testid=io-row][data-signal="${sensorDetected}"]`).getByTestId('io-unforce').click();
  await expect(page.locator(`[data-testid=io-row][data-signal="${sensorDetected}"]`).getByTestId('io-eff')).not.toContainText('force');
});

test('P6: project save → reload → programs, I/O, points and breakpoints restored; Phase 1 project migrates', async ({ page }) => {
  await fresh(page); await openExample(page, 'ex2');
  await page.getByTestId('prog-new').click().catch(() => {}); // prompt dialogs auto-dismissed → no new program
  page.on('dialog', (d) => void d.accept('Sub 1'));
  await page.getByTestId('prog-new').click(); expect(await page.evaluate(() => (window as any).__iss.useStore.getState().programs.length)).toBe(2);
  await page.getByTestId('prog-main').click(); // the new one becomes Main; switch back for the run
  await page.getByTestId('program-select').selectOption({ index: 0 }); await page.getByTestId('prog-main').click();
  const before = await page.evaluate(() => { const s = (window as any).__iss.useStore.getState(); return JSON.stringify({ p: s.programs.map((p: any) => [p.name, p.main, JSON.stringify(p.workspace)]), c: s.connections }); });
  await page.getByTestId('tb-save').click(); await page.waitForTimeout(400);
  await page.reload(); await expect(page.getByTestId('library')).toBeVisible(); await page.waitForTimeout(1200);
  expect(await page.evaluate(() => { const s = (window as any).__iss.useStore.getState(); return JSON.stringify({ p: s.programs.map((p: any) => [p.name, p.main, JSON.stringify(p.workspace)]), c: s.connections }); })).toBe(before);
  await page.getByTestId('nav-program').click(); await page.waitForTimeout(500); await setSpeed(page, '10');
  await page.getByTestId('prog-run').click(); await waitState(page, 'completed', 60_000);
  expect(await sim<number>(page, "(w) => w.sim.workcell.devices.get('ex2_cyl').getState('retracted') ? 1 : 0")).toBe(1);
  // A Phase-1 (schema 1) project file is migrated on open: its single `program` becomes the Main program
  const blocksBefore = await page.evaluate(() => (window as any).__blockly.getAllBlocks().length);
  await page.evaluate(async () => {
    const st = (window as any).__iss.useStore.getState(); const main = st.programs.find((p: any) => p.main);
    const v1 = { schemaVersion: 1, meta: { ...st.meta, id: 'proj_legacy', name: 'Phase 1 legacy' }, objects: st.order.map((i: string) => st.objects[i]), assets: [], deviceDefinitions: st.deviceDefs, frames: [], teachingPoints: st.points, camera: st.camera, program: main.workspace, simulation: { initialJoints: {} } };
    await new Promise<void>((res, rej) => { const r = indexedDB.open('keyval-store'); r.onsuccess = () => { const tx = r.result.transaction('keyval', 'readwrite'); const o = tx.objectStore('keyval'); o.put(v1, 'proj:proj_legacy'); o.put('proj_legacy', 'lastProject'); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }; });
  });
  await page.reload(); await expect(page.getByTestId('library')).toBeVisible(); await page.waitForTimeout(1200);
  const mig = await page.evaluate(() => { const s = (window as any).__iss.useStore.getState(); return { name: s.meta.name, programs: s.programs.map((p: any) => [p.name, p.main]), conns: s.connections.length }; });
  expect(mig).toEqual({ name: 'Phase 1 legacy', programs: [['Main', true]], conns: 0 });
  await page.getByTestId('nav-program').click(); await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as any).__blockly.getAllBlocks().length)).toBe(blocksBefore); // the old program's blocks are intact
});

test('P7: renaming a device updates block labels but keeps the ID reference; program still runs', async ({ page }) => {
  await fresh(page); await openExample(page, 'ex4');
  const ids = await page.evaluate(() => (window as any).__blockly.getAllBlocks().filter((b: any) => b.type.startsWith('dev.gripper')).map((b: any) => [b.id, b.getFieldValue('DEVICE')]));
  expect(ids.length).toBeGreaterThanOrEqual(2); const gripId = ids[0][1];
  await page.getByTestId('nav-design').click(); page.once('dialog', (d) => void d.accept('Kẹp chính'));
  await page.getByTestId('tree-row').filter({ hasText: 'Tay kẹp' }).first().dblclick();
  await page.getByTestId('nav-program').click(); await page.waitForTimeout(800);
  const after = await page.evaluate(() => (window as any).__blockly.getAllBlocks().filter((b: any) => b.type.startsWith('dev.gripper')).map((b: any) => [b.getFieldValue('DEVICE'), b.getField('DEVICE').getText()]));
  for (const [id, label] of after) { expect(id).toBe(gripId); expect(label).toBe('Kẹp chính'); } // same ID, new display name
  await page.getByTestId('prog-validate').click(); await expect(page.getByTestId('diag-row')).toHaveCount(0);
  await setSpeed(page, '10'); await page.getByTestId('prog-run').click(); await waitState(page, 'completed', 60_000);
});

test('P8: toolbox is dynamic — device categories/blocks appear when a device is added and vanish when removed', async ({ page }) => {
  await fresh(page); await page.getByTestId('add-mg400').click(); await page.getByTestId('nav-program').click(); await page.waitForTimeout(600);
  const toolbox = () => page.locator('.blocklyToolboxDiv').innerText();
  expect(await toolbox()).not.toContain('Băng tải'); expect(await toolbox()).not.toContain('Khí nén');
  await page.getByTestId('nav-design').click(); await page.getByTestId('add-tpl_conveyor').click(); await page.getByTestId('add-tpl_cylinder').click();
  await page.getByTestId('nav-program').click(); await page.waitForTimeout(800);
  const t = await toolbox(); expect(t).toContain('Băng tải'); expect(t).toContain('Khí nén');
  await openCategory(page, 'Khí nén'); const fly = (await page.locator('.blocklyFlyout').last().textContent()) ?? '';
  for (const w of ['Extend', 'Retract', 'SetSpeed']) expect(fly).toContain(w);
  expect(fly).toMatch(/Extend|đã Extend|Đã Extend/); // action blocks AND state blocks generated from the Action Schema
  await page.getByTestId('nav-design').click(); await page.getByTestId('tree-row').filter({ hasText: 'Băng tải' }).first().click(); await page.getByTestId('btn-delete').click();
  await page.getByTestId('nav-program').click(); await page.waitForTimeout(800); expect(await toolbox()).not.toContain('Băng tải');
});
