// CPU profile of CollisionEngine.check. Opt in with BENCH=1:  $env:BENCH='1'; pnpm vitest run tests/bench/profile
import { describe, it } from 'vitest';
import inspector from 'node:inspector';
import { mat4 } from '../../packages/core/src/index';
import { CollisionEngine, G, initRapier, mg400ColliderSpecs, mg400ColliderPoses, allowMg400Adjacency } from '../../packages/simulation-engine/src/index';

const out = (k: string, v: unknown) => process.stdout.write(`PROFILE ${k} ${JSON.stringify(v)}\n`);
/** One robot plus n fixed 50 mm boxes on a 120 mm grid. */
export function scene(n: number) {
  const e = new CollisionEngine(); const poses = mg400ColliderPoses('R', { j1: 0, j2: 30, j3: 30, j4: 0 }, mat4.identity());
  mg400ColliderSpecs('R').forEach((c) => e.add(c)); allowMg400Adjacency(e, 'R');
  for (let i = 0; i < n; i++) { const id = `b${i}`; e.add({ id, owner: id, link: 'body', name: id, shape: { kind: 'box', size: [50, 50, 50] }, group: G.STATIC, mask: 0xffff, static: true }); poses.set(id, mat4.fromTranslation([-1500 + (i % 30) * 120, 600 + Math.floor(i / 30) * 120, 25])); }
  return { e, poses };
}

describe.skipIf(!process.env.BENCH)('collision profile', () => {
  it('check() time and hot spots', async () => {
    await initRapier();
    for (const n of [30, 100, 300, 1000]) {
      const { e, poses } = scene(n); e.check(poses);
      const reps = n >= 1000 ? 20 : 100; const t = performance.now(); for (let i = 0; i < reps; i++) e.check(poses); out(`check_ms_${n}`, +((performance.now() - t) / reps).toFixed(4));
    }
    const { e, poses } = scene(300); const s = new inspector.Session(); s.connect();
    const post = <T>(m: string, p?: object) => new Promise<T>((res, rej) => s.post(m, p as never, (err, r) => (err ? rej(err) : res(r as T))));
    await post('Profiler.enable'); await post('Profiler.start'); for (let i = 0; i < 100; i++) e.check(poses);
    const { profile } = await post<{ profile: inspector.Profiler.Profile }>('Profiler.stop'); s.disconnect();
    const self = new Map<string, number>(); const byId = new Map(profile.nodes.map((x) => [x.id, x])); let total = 0;
    profile.samples!.forEach((id, i) => { const f = byId.get(id)!.callFrame; const k = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`; const d = profile.timeDeltas![i]!; total += d; self.set(k, (self.get(k) ?? 0) + d); });
    out('hot_300', [...self].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${((v / total) * 100).toFixed(1)}% ${k}`));
  }, 300_000);
});
