import { describe, it, expect } from 'vitest';
import { MotionController, SimulationClock, createMg400Solver, trapezoid } from './index';
import { forwardKinematics } from '@iss/kinematics-engine';

const home = [0, 0, 0, 0];
const mk = () => new MotionController(createMg400Solver(), home);

describe('trapezoid profile', () => {
  it('reaches distance, respects vmax, is monotonic', () => {
    const p = trapezoid(100, 50, 100);
    expect(p.at(p.duration)).toBeCloseTo(100, 9);
    let prev = 0, vmax = 0;
    for (let t = 0; t <= p.duration; t += 0.001) { const s = p.at(t); expect(s).toBeGreaterThanOrEqual(prev); vmax = Math.max(vmax, (s - prev) / 0.001); prev = s; }
    expect(vmax).toBeLessThanOrEqual(50.5);
  });
  it('triangular when short', () => { const p = trapezoid(1, 1000, 10); expect(p.duration).toBeCloseTo(2 * Math.sqrt(1 / 10), 9); });
});

describe('MoveJ', () => {
  it('interpolates in joint space and ends exactly at the target', () => {
    const m = mk(); m.enqueue({ id: 'a', type: 'MOVE_J', target: [40, 30, 20, -10], speedPercent: 50 });
    m.step(0.1);
    expect(m.status('a')!.status).toBe('running');
    // all joints scale by the same fraction (joint-space linear)
    const f = m.joints[0]! / 40; expect(m.joints[1]! / 30).toBeCloseTo(f, 9); expect(m.joints[3]! / -10).toBeCloseTo(f, 9);
    for (let i = 0; i < 2000 && m.busy; i++) m.step(0.004);
    expect(m.status('a')!.status).toBe('done'); expect(m.joints).toEqual([40, 30, 20, -10]);
  });
  it('rejects targets outside joint limits without moving', () => {
    const m = mk(); m.enqueue({ id: 'x', type: 'MOVE_J', target: [0, 120, 0, 0], speedPercent: 50 });
    m.step(0.1); expect(m.status('x')!.status).toBe('error'); expect(m.joints).toEqual(home);
  });
});

describe('MoveL', () => {
  const start = [0, 20, 20, 0];
  const s = createMg400Solver();
  const p0 = s.fk(start);
  it('TCP stays on the straight line (< 0.01 mm) at every step', () => {
    const m = new MotionController(s, start);
    const p1 = [p0[0]! + 60, p0[1]! + 40, p0[2]! - 10, 15];
    m.enqueue({ id: 'l', type: 'MOVE_L', target: p1, speedPercent: 40 });
    const d = [p1[0]! - p0[0]!, p1[1]! - p0[1]!, p1[2]! - p0[2]!], L2 = d.reduce((a, b) => a + b * b, 0);
    let steps = 0;
    while (m.busy && steps++ < 5000) {
      m.step(0.004);
      const t = m.tcp;
      const w = [t[0]! - p0[0]!, t[1]! - p0[1]!, t[2]! - p0[2]!];
      const u = (w[0]! * d[0]! + w[1]! * d[1]! + w[2]! * d[2]!) / L2;
      const off = Math.hypot(w[0]! - u * d[0]!, w[1]! - u * d[1]!, w[2]! - u * d[2]!);
      expect(off).toBeLessThan(0.01);
    }
    expect(m.status('l')!.status).toBe('done');
    expect(Math.hypot(...m.tcp.slice(0, 3).map((v, i) => v - p1[i]!))).toBeLessThan(1e-6);
  });
  it('fails loudly (does not skip) when mid-path leaves the workspace even if end is reachable', () => {
    const m = new MotionController(s, start);
    // both ends reachable, straight line passes through the J1 axis => singular/unreachable middle region
    const a = s.fk([90, 20, 20, 0]), b = s.fk([-90, 20, 20, 0]);
    m.setJoints([90, 20, 20, 0]);
    m.enqueue({ id: 'bad', type: 'MOVE_L', target: b, speedPercent: 50 });
    m.step(0.5);
    expect(a).toBeDefined();
    expect(m.status('bad')!.status).toBe('error');
    expect(m.status('bad')!.error).toMatch(/MoveL/);
  });
  it('flushes the queue after an error', () => {
    const m = mk(); m.enqueue({ id: 'e', type: 'MOVE_J', target: [0, 200, 0, 0], speedPercent: 50 }); m.enqueue({ id: 'n', type: 'MOVE_J', target: [10, 0, 0, 0], speedPercent: 50 });
    m.step(0.1); expect(m.status('n')!.status).toBe('cancelled');
  });
});

describe('determinism & clock', () => {
  it('same result for 60 FPS, 144 FPS and jittery frames', () => {
    const run = (frames: number[]) => {
      const m = mk(), c = new SimulationClock(); m.enqueue({ id: 'q', type: 'MOVE_J', target: [30, 40, 30, 20], speedPercent: 70 });
      let i = 0, n = 0; while (n < 125) c.advance(frames[i++ % frames.length]!, (dt) => { if (n < 125) { m.step(dt); n++; } });
      return { j: m.joints, t: n * c.stepSec };
    };
    const a = run([1 / 60]), b = run([1 / 144]), c = run([0.003, 0.03, 0.011]);
    expect(a.t).toBeCloseTo(b.t, 9);
    a.j.forEach((v, k) => { expect(v).toBeCloseTo(b.j[k]!, 9); expect(v).toBeCloseTo(c.j[k]!, 9); });
  });
  it('cancel stops motion immediately and keeps pose', () => {
    const m = mk(); m.enqueue({ id: 'c', type: 'MOVE_J', target: [90, 0, 0, 0], speedPercent: 50 });
    m.step(0.2); const j = [...m.joints]; m.cancel(); m.step(1);
    expect(m.status('c')!.status).toBe('cancelled'); expect(m.joints).toEqual(j); expect(m.busy).toBe(false);
  });
  it('fk used by solver equals kinematics engine', () => {
    const t = createMg400Solver().fk([10, 20, 30, 40]); const p = forwardKinematics({ j1: 10, j2: 20, j3: 30, j4: 40 });
    expect(t).toEqual([p.x, p.y, p.z, p.r]);
  });
});
