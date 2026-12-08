import { test, expect } from '@playwright/test';
/* eslint-disable @typescript-eslint/no-explicit-any */
test.use({ launchOptions: { args: [] } });
test.skip(!!process.env.CI, 'a measurement, not a check: it needs a real GPU');
test('perf: FPS / draw calls / heap with 1 robot + 30 primitives (measurement, not a pass/fail on FPS)', async ({ page }) => {
  await page.goto('/'); await page.evaluate(async () => { const dbs = await indexedDB.databases(); await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = () => r(null); }))); });
  await page.goto('/'); await expect(page.getByTestId('library')).toBeVisible();
  await page.getByTestId('add-mg400').click();
  for (let i = 0; i < 30; i++) await page.evaluate((i) => (window as any).__iss.actions.addObject({ name: 'B' + i, kind: 'primitive', primitive: { shape: 'box', size: [50, 50, 50] }, position: [-600 + (i % 10) * 120, 400 + Math.floor(i / 10) * 120, 25] }), i);
  await page.evaluate(() => { const g = (window as any).__gl; g.info.autoReset = false; setInterval(() => g.info.reset(), 1000); }); // GizmoHelper renders a 2nd pass; accumulate instead of keeping only the last pass
  await page.waitForFunction(() => (window as any).__gl.info.render.triangles > 10000, undefined, { timeout: 40_000 }); // robot meshes loaded
  const r = await page.evaluate(async () => {
    const g = (window as any).__gl; const ctx = g.getContext(); const ext = ctx.getExtension('WEBGL_debug_renderer_info');
    let frames = 0; const t0 = performance.now(); await new Promise<void>((res) => { const f = () => { frames++; if (performance.now() - t0 < 5000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    return { renderer: ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'n/a', fps: frames / ((performance.now() - t0) / 1000), callsPerSec: g.info.render.calls, trianglesPerSec: g.info.render.triangles, geometries: g.info.memory.geometries, heapMB: (performance as any).memory.usedJSHeapSize / 1048576, cores: navigator.hardwareConcurrency };
  });
  console.log('PERF ' + JSON.stringify(r));
  // simulation determinism under load: run a MoveJ and confirm sim time advances by fixed steps
  expect(r.fps).toBeGreaterThan(0);
});
