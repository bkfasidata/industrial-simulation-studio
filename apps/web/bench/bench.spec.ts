import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
/* eslint-disable @typescript-eslint/no-explicit-any */

const out = (k: string, v: unknown) => process.stdout.write(`BENCH ${k} ${JSON.stringify(v)}\n`);
const STEP = path.resolve(process.cwd(), '../../tests/data/step');
const ready = (page: Page) => page.waitForFunction(() => (window as any).__iss?.useSim?.getState().engineReady, null, { timeout: 60_000 });
async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => { const dbs = await indexedDB.databases(); await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = () => r(null); }))); });
  await page.goto('/'); await expect(page.getByTestId('library')).toBeVisible(); await ready(page);
}
const openExample = async (page: Page, id: string) => { await page.getByTestId('nav-project').click(); await page.getByTestId(`example-${id}`).click(); await expect(page.getByTestId('project-dialog')).toBeHidden(); await page.getByTestId('nav-program').click(); await page.waitForTimeout(1500); };
const state = (page: Page) => page.evaluate(() => (window as any).__iss.useSim.getState().runtime as string);

/** 8 s window: frame intervals (rAF), time spent in Simulation.advance() per frame, draw calls per frame, JS heap. */
async function measure(page: Page, name: string) {
  const r = await page.evaluate(async () => {
    const w = window as any; const sim = w.__iss.sim; const gl = w.__gl;
    const adv: number[] = []; let steps = 0; let advMs = 0;
    const orig = sim.advance; sim.advance = function (dt: number) { const t = performance.now(); const n = orig.call(this, dt); const ms = performance.now() - t; adv.push(ms); advMs += ms; steps += n; return n; };
    gl.info.autoReset = false; gl.info.reset();
    const frames: number[] = []; const t0 = performance.now(); let last = t0;
    await new Promise<void>((res) => { const f = () => { const now = performance.now(); frames.push(now - last); last = now; if (now - t0 < 8000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    sim.advance = orig; const calls = gl.info.render.calls, tris = gl.info.render.triangles; gl.info.autoReset = true;
    frames.shift();
    const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] ?? 0;
    const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
    return {
      fps: +(1000 / avg(frames)).toFixed(1), frameMs: { avg: +avg(frames).toFixed(2), p95: +pct(frames, 0.95).toFixed(2), p99: +pct(frames, 0.99).toFixed(2), max: +pct(frames, 1).toFixed(1) },
      advancePerFrameMs: { avg: +avg(adv).toFixed(3), p95: +pct(adv, 0.95).toFixed(3), max: +pct(adv, 1).toFixed(2) }, tickMs: steps ? +(advMs / steps).toFixed(4) : null,
      simSecondsPerWallSecond: +((steps * 0.004) / ((last - t0) / 1000)).toFixed(2),
      drawCallsPerFrame: Math.round(calls / frames.length), trianglesPerFrame: Math.round(tris / frames.length), heapMB: +((performance as any).memory.usedJSHeapSize / 1048576).toFixed(1),
    };
  });
  out(name, r);
}

test('environment and load time', async ({ page, browser }) => {
  const loads: number[] = [];
  for (let i = 0; i < 5; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } }); const p = await ctx.newPage();
    await p.goto('http://localhost:5200/'); await expect(p.getByTestId('library')).toBeVisible(); await ready(p);
    loads.push(Math.round(await p.evaluate(() => performance.now()))); await ctx.close();
  }
  out('load_to_engine_ready_ms', loads);
  await fresh(page); await page.waitForFunction(() => (window as any).__gl);
  out('environment', await page.evaluate(() => { const c = (window as any).__gl.getContext(); const e = c.getExtension('WEBGL_debug_renderer_info'); return { renderer: c.getParameter(e.UNMASKED_RENDERER_WEBGL), userAgent: navigator.userAgent, cores: navigator.hardwareConcurrency, viewport: [innerWidth, innerHeight], dpr: devicePixelRatio, screen: [screen.width, screen.height] }; }));
});

test('scenes: robot, large scene, collision', async ({ page }) => {
  await fresh(page); await page.getByTestId('add-mg400').click(); await page.waitForTimeout(4000);
  await measure(page, 'idle_robot');
  await page.evaluate(() => { const a = (window as any).__iss.actions; for (let i = 0; i < 300; i++) a.addObject({ name: 'B' + i, kind: 'primitive', primitive: { shape: 'box', size: [50, 50, 50] }, position: [-1500 + (i % 20) * 120, 600 + Math.floor(i / 20) * 120, 25] }); });
  await page.getByTestId('nav-analyze').click(); await page.waitForTimeout(3000);
  await page.getByTestId('sb-collision').selectOption('disabled'); await page.waitForTimeout(1000);
  await measure(page, 'robot_plus_300_boxes_collision_off');
  await page.getByTestId('sb-collision').selectOption('warn'); await page.waitForTimeout(1000);
  await measure(page, 'robot_plus_300_boxes_collision_warn');
});

for (const [name, id, col] of [['running_ex9_kinematic_collision_off', 'ex9', 'disabled'], ['running_ex9_kinematic_collision_warn', 'ex9', 'warn'], ['running_ex8_physics_collision_warn', 'ex8', 'warn']] as const) {
  test(name, async ({ page }) => {
    await fresh(page); await openExample(page, id); await page.getByTestId('sb-collision').selectOption(col);
    await page.getByTestId('prog-run').click(); await expect.poll(() => state(page)).toMatch(/running|waiting/);
    await measure(page, name);
  });
}

/** Example 9 running (robot, tool, products moving) surrounded by n fixed boxes. Added in one store update. */
for (const n of [30, 100, 300, 1000]) {
  test(`collider scaling: ${n} boxes`, async ({ page }) => {
    await fresh(page); await openExample(page, 'ex9');
    await page.evaluate((count) => {
      const st = (window as any).__iss.useStore; const s = st.getState(); const objects = { ...s.objects }; const order = [...s.order];
      for (let i = 0; i < count; i++) { const id = 'bench' + i; order.push(id); objects[id] = { id, name: 'B' + i, kind: 'primitive', parentId: null, primitive: { shape: 'box', size: [50, 50, 50] }, position: [-2000 + (i % 40) * 120, 700 + Math.floor(i / 40) * 120, 25], rotation: [0, 0, 0, 1], scale: [1, 1, 1], visible: true, locked: false }; }
      st.setState({ objects, order });
    }, n);
    await page.waitForTimeout(3000);
    for (const mode of ['disabled', 'warn'] as const) {
      await page.getByTestId('sb-collision').selectOption(mode);
      await page.getByTestId('prog-reset').click(); await page.getByTestId('prog-run').click(); await expect.poll(() => state(page)).toMatch(/running|waiting/);
      await measure(page, `ex9_plus_${n}_boxes_collision_${mode}`);
    }
  });
}

test('CAD: STEP assembly import and render', async ({ page }) => {
  await fresh(page); await page.getByTestId('open-step').click();
  await page.getByTestId('step-file').setInputFiles(path.join(STEP, 'assembly-as1.stp'));
  let t = Date.now(); await page.getByRole('button', { name: 'Đọc file' }).click(); await expect(page.getByTestId('step-result')).toBeVisible({ timeout: 120_000 });
  const readMs = Date.now() - t; const info = await page.getByTestId('step-result').locator('> div').first().innerText();
  t = Date.now(); await page.getByTestId('step-import').click(); await expect(page.getByTestId('step-done')).toBeVisible({ timeout: 60_000 });
  out('step_assembly_as1', { readMs, importMs: Date.now() - t, info });
  await page.getByTestId('step-dialog-close').click(); await page.waitForTimeout(2000);
  await measure(page, 'idle_step_assembly');
});

test('memory growth over 60 run/reset cycles (ex8, physics, collision warn)', async ({ page }) => {
  await fresh(page); await openExample(page, 'ex8');
  const cdp = await page.context().newCDPSession(page);
  const sample = async (iteration: number) => {
    await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage');
    const heap = await cdp.send('Runtime.getHeapUsage'); const dom = await cdp.send('Memory.getDOMCounters');
    const gl = await page.evaluate(() => { const m = (window as any).__gl.info.memory; return { geometries: m.geometries as number, textures: m.textures as number }; });
    return { iteration, heapMB: +(heap.usedSize / 1048576).toFixed(1), domNodes: dom.nodes, listeners: dom.jsEventListeners, ...gl };
  };
  const samples = [await sample(0)];
  await page.getByTestId('prog-speed').selectOption('10');
  for (let i = 1; i <= 60; i++) {
    await page.getByTestId('prog-run').click(); await expect.poll(() => state(page), { timeout: 120_000 }).toBe('completed');
    await page.getByTestId('prog-reset').click(); await page.waitForTimeout(300);
    if (i === 1 || i % 5 === 0) samples.push(await sample(i));
  }
  out('memory_browser_run_reset', samples);
});
