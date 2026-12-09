import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Universal Device Engine — acceptance in the real browser, on the PRODUCTION build, with the real packages.
 * The packages are internal-acceptance inputs (CAD of unverified redistribution rights): they are git-ignored, so this suite skips where they are absent
 * (e.g. public CI). Evidence (screenshots, trace) is written to docs/evidence-private/, also git-ignored.
 */
const ROOT = path.resolve(process.cwd(), '../..');
const FILES = { mg: path.join(ROOT, 'contracts/DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_MG400.issrobot'), cr: path.join(ROOT, 'contracts/DOBOT_Robot_Kit/DOBOT_Robot_Kit/DOBOT_CR3.issrobot'), se: path.join(ROOT, 'contracts/OMRON_E3Z_LS61_2M.isssensor'), scara: path.join(ROOT, 'contracts/ISS_Contract_v1/ISS_Contract_v1/packages/Fixture_SCARA_Integrated.issrobot') };
const have = Object.values(FILES).every((f) => fs.existsSync(f));
const EV = path.join(ROOT, 'docs/evidence-private'); fs.mkdirSync(EV, { recursive: true });

async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => { const dbs = await indexedDB.databases(); await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = () => r(null); }))); localStorage.clear(); });
  await page.goto('/'); await expect(page.getByTestId('library')).toBeVisible();
  await page.waitForFunction(() => (window as any).__iss?.useSim?.getState().engineReady, null, { timeout: 30_000 });
}
const errorsOf = (page: Page) => { const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/WebGL|GPU|swiftshader|Failed to load resource|GroupMarkerNotSet/i.test(m.text())) errs.push(m.text()); }); return errs; };
const importFiles = async (page: Page, files: string[]) => { await page.getByTestId('pkg-file').setInputFiles(files); };
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(EV, name + '.png') });
const st = (page: Page, id: string) => page.evaluate((i) => (window as any).__iss.useSim.getState().controllers[i]?.state as string, id);
const sig = (page: Page, id: string) => page.evaluate((i) => { const s = (window as any).__iss.sim.workcell.bus.get(i); return s ? !!(s.forced ?? s.value) : null; }, id);

test.describe('Universal Device Engine (real packages)', () => {
  test.skip(!have, 'gói thiết bị nội bộ không có trên máy này');

  test('import: 3 packages accepted; unsupported / tampered packages refused with a reason, nothing stored', async ({ page }) => {
    const errs = errorsOf(page); await fresh(page);
    await importFiles(page, [FILES.mg, FILES.cr, FILES.se]);
    await expect(page.getByTestId('pkg-item')).toHaveCount(3, { timeout: 30_000 });
    await expect(page.getByTestId('pkg-report-ok')).toHaveCount(3);
    // unsupported capability → refused with a clear reason and not added
    await importFiles(page, [FILES.scara]);
    await expect(page.getByTestId('pkg-report-fail').first()).toContainText(/scara|SCARA|không hỗ trợ|unsupported|Unsupported/i, { timeout: 20_000 });
    await expect(page.getByTestId('pkg-item')).toHaveCount(3);
    // tampered file: flip one byte inside a model → SHA-256 mismatch
    const bad = await page.evaluate(async () => { const r = (window as any).__iss.usePackageLib.getState().items.length; return r; }); expect(bad).toBe(3);
    const buf = fs.readFileSync(FILES.mg); const { unzipSync, zipSync } = await import('fflate'); const z = unzipSync(new Uint8Array(buf)); const glb = Object.keys(z).find((k) => k.endsWith('.glb'))!; z[glb] = z[glb]!.slice(); z[glb]![z[glb]!.length - 3]! ^= 0xff;
    const tampered = path.join(EV, 'tampered.issrobot'); fs.writeFileSync(tampered, zipSync(z)); await importFiles(page, [tampered]);
    await expect(page.getByTestId('pkg-report-fail').first()).toContainText(/SHA/i, { timeout: 20_000 }); await expect(page.getByTestId('pkg-item')).toHaveCount(3);
    await shot(page, '01-import-report'); expect(errs).toEqual([]);
  });

  test('demo: sensor → MG400 → CR3 → MG400, two controllers, real engine in the browser; save and reopen', async ({ page }) => {
    test.setTimeout(240_000); const errs = errorsOf(page); await fresh(page);
    await importFiles(page, [FILES.mg, FILES.cr, FILES.se]); await expect(page.getByTestId('pkg-item')).toHaveCount(3, { timeout: 30_000 });
    await page.getByTestId('open-demo').click();
    await expect.poll(() => page.evaluate(() => (window as any).__iss.useStore.getState().controllers.length)).toBe(2);
    expect(await page.evaluate(() => Object.keys((window as any).__iss.sim.workcell.devices).length || (window as any).__iss.sim.workcell.devices.size)).toBeGreaterThanOrEqual(3);
    await page.waitForTimeout(2500); await shot(page, '02-demo-space');
    // controllers: integrated MG400 has no object, external CR3 has its own box; each has its own programs
    const info = await page.evaluate(() => { const s = (window as any).__iss.useStore.getState(); return { objects: Object.values(s.objects).map((o: any) => `${o.kind}:${o.name}`), programs: s.programs.map((p: any) => `${p.controllerId}:${p.name}`) }; });
    expect(info.objects.filter((o: string) => o.startsWith('controller:'))).toHaveLength(1); expect(info.programs).toHaveLength(2);
    await page.getByTestId('nav-simulate').click(); await page.locator('.dv-default-tab', { hasText: 'Controller' }).first().click();
    await page.getByTestId('ctl-feed').click(); // work-piece inside the sensor zone
    await page.getByTestId('ctl-run-all').click();
    const t0 = Date.now();
    await expect.poll(async () => (await st(page, 'ctl_mg400')) + '/' + (await st(page, 'ctl_cr3')), { timeout: 120_000 }).toBe('completed/completed');
    const wall = Date.now() - t0;
    const trace = await page.evaluate(() => (window as any).__iss.sim.ctrlTrace as any[]); fs.writeFileSync(path.join(EV, 'trace.json'), JSON.stringify(trace, null, 1));
    const txt = trace.map((r) => `${r.t.toFixed(2)} ${r.controller} ${r.kind} ${r.text}`);
    fs.writeFileSync(path.join(EV, 'trace.txt'), txt.join('\n'));
    // signal chain in the right order
    const idx = (re: RegExp) => txt.findIndex((l) => re.test(l)); const a = idx(/E3Z-LS61.Ngõ ra ↑ ON/), b = idx(/Controller MG400 › controller.DO1 ↑ ON/), c = idx(/Controller CR3 › controller.DO1 ↑ ON/);
    expect(a).toBeGreaterThanOrEqual(0); expect(b).toBeGreaterThan(a); expect(c).toBeGreaterThan(b);
    expect(await page.evaluate(() => (window as any).__iss.sim.collisionLog.filter((x: any) => x.inRun).length)).toBe(0);
    await shot(page, '03-demo-completed'); console.log(`demo wall time ${wall} ms, trace rows ${trace.length}`);
    // save → reload → the project comes back with packages, controllers, programs; and it runs again
    await page.getByTestId('tb-save').click(); await page.waitForTimeout(500); await page.reload();
    await page.waitForFunction(() => (window as any).__iss?.useStore?.getState().controllers.length === 2, null, { timeout: 30_000 });
    const back = await page.evaluate(() => { const s = (window as any).__iss.useStore.getState(); return { packages: s.packages.length, controllers: s.controllers.length, programs: s.programs.filter((p: any) => p.workspace).length, conns: s.connections.length, points: s.points.length }; });
    expect(back).toEqual({ packages: 3, controllers: 2, programs: 2, conns: 3, points: 6 });
    await page.waitForTimeout(2000); await page.getByTestId('nav-simulate').click(); await page.locator('.dv-default-tab', { hasText: 'Controller' }).first().click();
    await page.getByTestId('ctl-feed').click(); await page.getByTestId('ctl-run-all').click();
    await expect.poll(async () => (await st(page, 'ctl_mg400')) + '/' + (await st(page, 'ctl_cr3')), { timeout: 120_000 }).toBe('completed/completed');
    await shot(page, '04-reopened-completed'); expect(errs).toEqual([]);
  });
  const openDemo = async (page: Page) => {
    await fresh(page); await importFiles(page, [FILES.mg, FILES.cr, FILES.se]); await expect(page.getByTestId('pkg-item')).toHaveCount(3, { timeout: 30_000 });
    await page.getByTestId('open-demo').click(); await expect.poll(() => page.evaluate(() => (window as any).__iss.useStore.getState().controllers.length)).toBe(2); await page.waitForTimeout(1500);
  };
  const select = (page: Page, id: string) => page.evaluate((i) => (window as any).__iss.actions.select([i]), id);
  const tab = async (page: Page, title: string) => { await page.locator('.dv-default-tab', { hasText: title }).first().click(); await page.waitForTimeout(200); };
  const tcp = (page: Page, id: string) => page.evaluate((i) => [...(window as any).__iss.robots.get(i).mc.tcp] as number[], id);
  const idle = (page: Page, id: string) => expect.poll(() => page.evaluate((i) => (window as any).__iss.robots.get(i).mc.busy as boolean, id), { timeout: 60_000 }).toBe(false);

  test('robots: joint jog, cartesian jog, MoveJ / MoveL, unreachable error, MoveL is a straight TCP line (MG400 and CR3)', async ({ page }) => {
    test.setTimeout(240_000); const errs = errorsOf(page); await openDemo(page);
    for (const [id, joints, axes] of [['demo_mg400', 4, 4], ['demo_cr3', 6, 6]] as const) {
      await select(page, id); await page.getByTestId('nav-simulate').click(); await tab(page, 'Điều khiển robot');
      await expect(page.getByTestId('pkg-robot-panel')).toBeVisible();
      // the CR3 home pose has joint 5 = 0 (wrist singularity): start the Cartesian tests from a regular posture (the demo's own P1)
      if (id === 'demo_cr3') await page.evaluate((i) => (window as any).__iss.robots.get(i).mc.setJoints([0, 20, 110, 0, 50, 0]), id); await expect(page.locator('[data-testid^="pjog-"]')).toHaveCount(joints);
      const before = await page.evaluate((i) => [...(window as any).__iss.robots.get(i).mc.joints] as number[], id);
      await page.getByTestId('pj1-plus').click(); await page.getByTestId('pj1-plus').click(); await page.waitForTimeout(200);
      const after = await page.evaluate((i) => [...(window as any).__iss.robots.get(i).mc.joints] as number[], id); expect(after[0]! - before[0]!).toBeCloseTo(10, 6); // 2 clicks × step 5°
      const t0 = await tcp(page, id); await page.getByTestId('pcart-Z-minus').click(); const t1 = await tcp(page, id); expect(t1[2]! - t0[2]!).toBeCloseTo(-5, 2); expect(Math.hypot(t1[0]! - t0[0]!, t1[1]! - t0[1]!)).toBeLessThan(0.01);
      // MoveL to a point 40 mm away: straight line, arrives within 0.5 mm
      const start = await tcp(page, id); const goal = start.map((v, i) => (i === 0 ? v + 40 : i === 1 ? v - 30 : i === 2 ? v - 20 : v));
      for (let i = 0; i < axes; i++) await page.getByTestId('ptarget-' + i).fill(String(goal[i]));
      await page.evaluate(() => { const S = (window as any).__iss.sim; S.recordPaths = true; S.recordEvery = 2; S.pathLog.clear(); });
      await page.getByTestId('pgoto-movel').click();
      await page.waitForTimeout(1500); await idle(page, id); await expect(page.getByTestId('probot-motion-error')).toHaveCount(0);
      const dev = await page.evaluate(([a, b, rid]) => { const iss = (window as any).__iss; const o = iss.sim.workcell.worldMatrix(rid); const S = (iss.sim.pathLog.get(rid) as any[]).map((q: any) => { const p = q.pos ?? q.p ?? q; return [p[0]! - o[12], p[1]! - o[13], p[2]! - o[14]]; }); const d = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!]; const L = Math.hypot(d[0]!, d[1]!, d[2]!); let m = 0;
        for (const p of S) { const v = [p[0]! - a[0]!, p[1]! - a[1]!, p[2]! - a[2]!]; const u = (v[0]! * d[0]! + v[1]! * d[1]! + v[2]! * d[2]!) / L; m = Math.max(m, Math.hypot(v[0]! - (u * d[0]!) / L, v[1]! - (u * d[1]!) / L, v[2]! - (u * d[2]!) / L)); } return { m, n: S.length }; }, [start, goal, id] as [number[], number[], string]);
      console.log(id, 'MoveL max deviation from the straight line (mm):', dev.m.toFixed(4), 'samples', dev.n); expect(dev.n).toBeGreaterThan(20); expect(dev.m).toBeLessThan(0.5);
      const end = await tcp(page, id); expect(Math.hypot(end[0]! - goal[0]!, end[1]! - goal[1]!, end[2]! - goal[2]!)).toBeLessThan(0.5);
      // MoveJ to a joint-space point, Home
      await page.getByTestId('pgoto-home').click(); await idle(page, id);
      const home = await page.evaluate((i) => (window as any).__iss.robots.get(i).homeJoints as number[], id); const now = await page.evaluate((i) => [...(window as any).__iss.robots.get(i).mc.joints] as number[], id);
      expect(Math.max(...now.map((v, i) => Math.abs(v - home[i]!)))).toBeLessThan(1e-3);
      // unreachable target: clear error, robot does not move
      const keep = await tcp(page, id); await page.getByTestId('ptarget-0').fill('5000'); await page.getByTestId('pgoto-movej').click();
      await expect(page.getByTestId('probot-msg')).toContainText(/⚠/); const unreachable = await page.getByTestId('probot-msg').innerText(); console.log(id, 'unreachable →', unreachable);
      expect(await tcp(page, id)).toEqual(keep);
      await shot(page, '05-robot-panel-' + id);
    }
    expect(errs).toEqual([]);
  });

  test('sensor: setup dialog (controller, DI, range, Light-ON / Dark-ON, zone), Test Sensor, outside the zone gives no DI', async ({ page }) => {
    test.setTimeout(120_000); const errs = errorsOf(page); await openDemo(page);
    const open = async () => { await page.evaluate(() => (window as any).__iss.useStore.setState({ dialogReq: 'sensor:demo_sensor' })); await expect(page.getByTestId('sensor-setup')).toBeVisible(); };
    await open(); await expect(page.getByTestId('ss-controller')).toHaveValue('ctl_mg400'); await expect(page.getByTestId('ss-port')).toHaveValue('controller.DI1');
    await expect(page.getByTestId('ss-detected')).toHaveText('KHÔNG'); await expect(page.getByTestId('ss-di')).toHaveText('OFF'); // work-piece outside the zone: no DI
    await page.evaluate(() => (window as any).__iss.sim.workcell.setObjectPose('demo_part', [-440, 230, 775])); await page.waitForTimeout(300);
    await expect(page.getByTestId('ss-detected')).toHaveText('CÓ'); await expect(page.getByTestId('ss-di')).toHaveText('ON');
    await shot(page, '06-sensor-setup-detected');
    // range out of the supported limit is refused
    await page.getByTestId('ss-range').fill('999'); await page.getByTestId('ss-apply').click(); await expect(page.getByTestId('ss-error')).toContainText(/200/);
    // Dark-ON, range 150: the same part now gives DI OFF
    await page.getByTestId('ss-range').fill('150'); await page.getByTestId('ss-darkon').check(); await page.getByTestId('ss-apply').click(); await expect(page.getByTestId('sensor-setup')).toBeHidden();
    const p = await page.evaluate(() => (window as any).__iss.useStore.getState().objects.demo_sensor.device.params); expect(p).toMatchObject({ rangeMm: 150, activeOn: false });
    await page.evaluate(() => (window as any).__iss.sim.workcell.setObjectPose('demo_part', [-440, 230, 775])); await page.waitForTimeout(300); await open();
    await expect(page.getByTestId('ss-detected')).toHaveText('CÓ'); await expect(page.getByTestId('ss-di')).toHaveText('OFF');
    // Test Sensor: simulate "no object" then follow the scene again
    await page.getByTestId('ss-test-off').click(); await page.waitForTimeout(250); await expect(page.getByTestId('ss-detected')).toHaveText('KHÔNG'); await expect(page.getByTestId('ss-di')).toHaveText('ON');
    await page.getByTestId('ss-test-real').click(); await page.waitForTimeout(250); await expect(page.getByTestId('ss-detected')).toHaveText('CÓ');
    // the detection zone follows the sensor: move it 300 mm in Y → part is no longer detected
    await page.getByTestId('ss-apply').click(); await page.evaluate(() => { const a = (window as any).__iss.actions; a.setTransform('demo_sensor', { position: [-560, 530, 750] }); }); await page.waitForTimeout(300); await open();
    await page.evaluate(() => (window as any).__iss.sim.workcell.setObjectPose('demo_part', [-440, 230, 775])); await page.waitForTimeout(300); await expect(page.getByTestId('ss-detected')).toHaveText('KHÔNG');
    expect(errs).toEqual([]);
  });

  test('controllers: second MG400 has its own controller / ports / Blockly workspace; Pause / Resume / Stop touch only one controller', async ({ page }) => {
    test.setTimeout(240_000); const errs = errorsOf(page); await openDemo(page);
    // add a second MG400 from the library: new controller, new ports, empty program
    await page.getByTestId('pkg-item').filter({ hasText: 'MG400' }).getByTestId('pkg-add').click();
    await expect.poll(() => page.evaluate(() => (window as any).__iss.useStore.getState().controllers.length)).toBe(3);
    const c3 = await page.evaluate(() => (window as any).__iss.useStore.getState().controllers[2]); await page.evaluate(() => { const s = (window as any).__iss.useStore.getState(); (window as any).__iss.actions.setTransform(s.controllers[2].robotId, { position: [-400, -250, 750] }); });
    await page.waitForTimeout(400); expect(c3.id).not.toBe('ctl_mg400');
    const ports = await page.evaluate((id) => [...(window as any).__iss.sim.workcell.bus.signals.keys()].filter((k: string) => k.startsWith(id + '.')), c3.id); expect(ports.length).toBeGreaterThanOrEqual(4); expect(ports.some((k: string) => k.startsWith('ctl_mg400.'))).toBe(false);
    // Blockly: each controller keeps its own workspace; switching restores it
    await page.getByTestId('nav-program').click(); await expect(page.getByTestId('controller-select')).toBeVisible();
    const blocks = () => page.evaluate(() => (window as any).__blockly.getAllBlocks(false).length as number);
    await page.getByTestId('controller-select').selectOption('ctl_mg400'); await expect.poll(blocks).toBeGreaterThan(5); const nMg = await blocks();
    await page.getByTestId('controller-select').selectOption('ctl_cr3'); await expect.poll(blocks).toBeGreaterThan(5);
    await page.getByTestId('controller-select').selectOption(c3.id); await expect.poll(blocks).toBe(0); // the new controller starts empty
    // program the new controller with real blocks (same block types the toolbox offers): Start → Home → MoveJ P → Set DO1
    const made = await page.evaluate(({ id, robotId }) => {
      const iss = (window as any).__iss; const st = iss.useStore.getState(); const key = (iss.sim.workcell.devices.get(robotId).def.behavior.adapter) + ':robot'; void key;
      const spec = (a: string) => iss.registry.allDevice().find((s: any) => s.kind === 'action' && s.action === a && iss.sim.workcell.devices.get(robotId) && s.key.includes('coupled-tree'));
      const home = spec('home'), moveJ = spec('moveJ'); const pid = 'pt_b1'; const q = [...iss.robots.get(robotId).mc.joints]; q[0] += 25; q[1] += 10;
      iss.actions.setPoints('Điểm B', [...st.points, { id: pid, name: 'PB1', deviceId: robotId, joints: q, cartesian: [...iss.robots.get(robotId).packageSolver.fk(q)], frameId: null }]);
      const ws = { blocks: { languageVersion: 0, blocks: [{ type: 'iss_start', x: 20, y: 20, next: { block: { type: home.type, fields: { DEVICE: robotId, WAIT: true }, next: { block: { type: moveJ.type, fields: { DEVICE: robotId, WAIT: true }, inputs: { P_target: { block: { type: 'iss_point', fields: { POINT: pid } } } }, next: { block: { type: 'iss_do_set', fields: { SIGNAL: id + '.controller.DO1', VALUE: 'ON' } } } } } } } }] } };
      const prog = st.programs.find((p: any) => p.controllerId === id); iss.actions.setWorkspace(prog.id, ws); return { home: home.type, moveJ: moveJ.type };
    }, { id: c3.id, robotId: c3.robotId });
    console.log('new controller program built from', made); await expect.poll(blocks).toBe(5);
    await page.getByTestId('controller-select').selectOption('ctl_mg400'); await expect.poll(blocks).toBe(nMg); // restored
    await page.getByTestId('controller-select').selectOption(c3.id); await expect.poll(blocks).toBe(5);
    await shot(page, '07-second-mg400-blockly');
    // run ONLY the new controller from its own panel
    await page.getByTestId('nav-simulate').click(); await tab(page, 'Controller');
    await page.locator('[data-controller="' + c3.id + '"]').getByTestId('ctl-run').click();
    await expect.poll(() => st(page, c3.id), { timeout: 60_000 }).toBe('completed');
    expect(await sig(page, c3.id + '.controller.DO1')).toBe(true); expect(await sig(page, 'ctl_mg400.controller.DO1')).toBe(false); expect(await st(page, 'ctl_mg400')).not.toBe('completed');
    const moved = await page.evaluate((rid) => { const iss = (window as any).__iss; const r = iss.robots.get(rid), o = iss.robots.get('demo_mg400'); return { newMoved: r.mc.joints.some((v: number, i: number) => Math.abs(v - r.homeJoints[i]) > 1), otherAtHome: o.mc.joints.every((v: number, i: number) => Math.abs(v - o.homeJoints[i]) < 1e-6) }; }, c3.robotId);
    expect(moved).toEqual({ newMoved: true, otherAtHome: true });
    // reset, then the demo: Pause / Resume / Stop one controller at a time
    await page.getByTestId('ctl-reset').click(); await page.getByTestId('ctl-feed').click(); await page.getByTestId('ctl-run-all').click();
    await expect.poll(() => page.evaluate(() => (window as any).__iss.robots.get('demo_mg400').mc.busy as boolean), { timeout: 30_000 }).toBe(true);
    await page.locator('[data-controller="ctl_mg400"]').getByTestId('ctl-pause').click(); await expect.poll(() => st(page, 'ctl_mg400')).toBe('paused');
    const j1 = await page.evaluate(() => [...(window as any).__iss.robots.get('demo_mg400').mc.joints]); await page.waitForTimeout(600);
    expect(await page.evaluate(() => [...(window as any).__iss.robots.get('demo_mg400').mc.joints])).toEqual(j1); // frozen
    await page.locator('[data-controller="ctl_mg400"]').getByTestId('ctl-resume').click(); await expect.poll(() => st(page, 'ctl_mg400')).not.toBe('paused');
    await page.locator('[data-controller="ctl_mg400"]').getByTestId('ctl-stop').click(); await page.waitForTimeout(400);
    expect(['ready', 'idle', 'completed']).toContain(await st(page, 'ctl_mg400')); const j2 = await page.evaluate(() => [...(window as any).__iss.robots.get('demo_mg400').mc.joints]); await page.waitForTimeout(500);
    expect(await page.evaluate(() => [...(window as any).__iss.robots.get('demo_mg400').mc.joints])).toEqual(j2); // stopped where it was
    await page.getByTestId('ctl-stop-all').click(); await page.waitForTimeout(300);
    expect(['ready', 'idle', 'completed']).toContain(await st(page, 'ctl_cr3')); await shot(page, '08-pause-stop'); expect(errs).toEqual([]);
  });

  test('attachment + smart snap: a sensor attached to the CR3 flange follows the robot; snap puts a device on the table top', async ({ page }) => {
    test.setTimeout(120_000); const errs = errorsOf(page); await openDemo(page);
    await select(page, 'demo_sensor'); await page.getByTestId('nav-design').click(); await tab(page, 'Thuộc tính');
    await page.evaluate(() => (window as any).__iss.actions.setTransform('demo_sensor', { position: [-560, 230, 100] })); await page.waitForTimeout(200);
    await page.getByTestId('snap-surface').click(); await expect(page.getByTestId('att-msg')).toContainText(/z = 750/); expect(await page.evaluate(() => (window as any).__iss.useStore.getState().objects.demo_sensor.position[2])).toBe(750);
    await page.getByTestId('att-parent').selectOption('demo_cr3'); const flange = await page.evaluate(() => { const s = (window as any).__iss.useStore.getState(); return s.packages.find((p: any) => p.key === s.objects.demo_cr3.device.definitionId).device.kinematics.flangeFrameId as string; }); await page.getByTestId('att-pframe').selectOption(flange); await page.getByTestId('att-apply').click(); await expect(page.getByTestId('att-state')).toBeVisible();
    const m0 = await page.evaluate(() => [...(window as any).__iss.sim.workcell.worldMatrix('demo_sensor')]); await page.evaluate(() => { const r = (window as any).__iss.robots.get('demo_cr3'); r.mc.setJoints([30, 30, 100, 0, 40, 0]); });
    const m1 = await page.evaluate(() => [...(window as any).__iss.sim.workcell.worldMatrix('demo_sensor')]); expect(Math.hypot(m1[12]! - m0[12]!, m1[13]! - m0[13]!, m1[14]! - m0[14]!)).toBeGreaterThan(20); // followed the flange
    await page.getByTestId('att-detach').click(); await expect.poll(() => page.evaluate(() => !(window as any).__iss.useStore.getState().objects.demo_sensor.attachment)).toBe(true); expect(errs).toEqual([]);
  });

});
