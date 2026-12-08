import { describe, expect, it } from 'vitest';
import { buildReport } from './report';
import { runScenario } from './scenario';
import { example5, exampleInput } from './examples';

describe('simulation report', () => {
  const ex = example5(3); const run = runScenario({ name: 'r', input: exampleInput(ex), workspace: ex.workspace, maxSimSeconds: 300 });
  const rep = buildReport({ projectName: 'Demo <&>', projectVersion: '2', generatedAt: '2026-12-08', appVersion: '0.3', mode: 'kinematic', collisionMode: 'warn', devices: [{ id: 'a', name: 'MG400', type: 'robot', adapter: 'robot-4axis' }], robot: { name: 'MG400', limitProfile: 'URDF', limitsVerified: false, controllerValidation: 'Controller Validation Pending', tool: [0, 0, 0], tcpNote: 'TCP mặc định = trục J4' }, teachingPoints: 3, collisions: [], validation: { errors: 0, warnings: 1, messages: ['x'] }, metrics: run.metrics, runWallMs: run.wallMs });
  it('labels every evidence class, escapes content and states the limitations', () => {
    expect(rep.html).toContain('Kết quả mô phỏng'); expect(rep.html).toContain('Ước lượng'); expect(rep.html).toContain('Chưa xác minh'); expect(rep.html).toContain('Controller Validation Pending'); expect(rep.html).toContain('Demo &lt;&amp;&gt;'); expect(rep.html).toContain('chưa được kiểm chứng trên máy thật'); expect(rep.html).not.toMatch(/<hd>[^<]*(OEE|năng suất thực tế)/); // the terms may only appear in the disclaimer, never as a result heading
  });
  it('JSON and CSV carry the same numbers as the metrics', () => {
    const j = JSON.parse(rep.json); expect(j.metrics.cycles.count).toBe(3); expect(j.evidence.controllerKinematics).toBe('PENDING'); expect(rep.csv.split('\n').find((l) => l.startsWith('cycle,count'))).toBe('cycle,count,3,'); expect(rep.csv).toContain('production,placed,3');
  });
});
