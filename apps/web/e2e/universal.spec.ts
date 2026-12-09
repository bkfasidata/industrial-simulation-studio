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
});
