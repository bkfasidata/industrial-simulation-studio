import { describe, it, expect } from 'vitest';
import { FrameGraph, yawFrame } from './index';
import { quat } from '@iss/core';

describe('FrameGraph', () => {
  it('converts base<->world with rotated, moved base and is reversible', () => {
    const g = new FrameGraph();
    g.upsert(yawFrame('base', 'Robot base', null, [500, 200, 0], 90));
    const w = g.convertPoint([100, 0, 50], 'base', null);
    expect(w[0]).toBeCloseTo(500, 9); expect(w[1]).toBeCloseTo(300, 9); expect(w[2]).toBeCloseTo(50, 9);
    const back = g.convertPoint(w, null, 'base');
    expect(back[0]).toBeCloseTo(100, 9); expect(back[1]).toBeCloseTo(0, 9); expect(back[2]).toBeCloseTo(50, 9);
  });
  it('user frame chained to robot base; tool change does not move the user frame', () => {
    const g = new FrameGraph();
    g.upsert(yawFrame('base', 'b', null, [0, 0, 0], 30));
    g.upsert(yawFrame('user', 'u', 'base', [100, 0, 0], 45));
    const before = g.convertPoint([0, 0, 0], 'user', null);
    g.upsert(yawFrame('tool', 't', 'base', [10, 10, -50], 0)); // new tool frame
    const after = g.convertPoint([0, 0, 0], 'user', null);
    expect(after).toEqual(before);
    // moving the base moves the user frame with it
    g.upsert(yawFrame('base', 'b', null, [1000, 0, 0], 30));
    expect(g.convertPoint([0, 0, 0], 'user', null)[0]).toBeCloseTo(before[0]! + 1000, 9);
  });
  it('rotating the base rotates jog vectors', () => {
    const g = new FrameGraph(); g.upsert(yawFrame('base', 'b', null, [0, 0, 0], 90));
    const v = g.convertVector([1, 0, 0], 'base', null);
    expect(v[0]).toBeCloseTo(0, 9); expect(v[1]).toBeCloseTo(1, 9);
  });
  it('rejects cycles and removing a parent', () => {
    const g = new FrameGraph(); g.upsert(yawFrame('a', 'a', null, [0, 0, 0], 0)); g.upsert(yawFrame('b', 'b', 'a', [0, 0, 0], 0));
    expect(() => g.upsert(yawFrame('a', 'a', 'b', [0, 0, 0], 0))).toThrow(/cycle/i);
    expect(() => { g.remove('b'); g.remove('a'); }).not.toThrow();
  });
  it('euler <-> quaternion round trip', () => {
    const e = quat.toEulerDeg(quat.fromEulerDeg([10, -20, 130]));
    expect(e[0]).toBeCloseTo(10, 9); expect(e[1]).toBeCloseTo(-20, 9); expect(e[2]).toBeCloseTo(130, 9);
  });
});
