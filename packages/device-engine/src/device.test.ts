import { describe, it, expect } from 'vitest';
import { DeviceRegistry, createCylinderDefinition, createGripperDefinition, dataDrivenBehavior, validateDefinition, createLinearSlideDefinition, createRotaryDefinition } from './index';

const run = (b: ReturnType<typeof dataDrivenBehavior>, s = 5) => { for (let i = 0; i < s * 250 && b.busy(); i++) b.step(0.004); };

describe('cylinder (two parts, prismatic joint)', () => {
  const def = createCylinderDefinition({ id: 'def_cyl', strokeMm: 80 });
  it('extend / retract reach the stroke limits', () => {
    const b = dataDrivenBehavior(def, 'dev_1');
    const h = b.start('extend', {}); expect(h.status).toBe('running');
    b.step(0.05); expect(b.state.joints.slide).toBeGreaterThan(0); expect(b.state.joints.slide).toBeLessThan(80);
    run(b); expect(h.status).toBe('done'); expect(b.state.joints.slide).toBe(80);
    const r = b.start('retract', {}); run(b); expect(r.status).toBe('done'); expect(b.state.joints.slide).toBe(0);
  });
  it('instances are independent', () => {
    const a = dataDrivenBehavior(def, 'a'), c = dataDrivenBehavior(def, 'c');
    a.start('extend', {}); run(a);
    expect(a.state.joints.slide).toBe(80); expect(c.state.joints.slide).toBe(0);
  });
  it('cancellable mid-stroke and rejects concurrent action on same joint', () => {
    const b = dataDrivenBehavior(def, 'x'); const h = b.start('extend', {});
    expect(b.start('retract', {}).status).toBe('error');
    b.step(0.1); const pos = b.state.joints.slide; b.cancel(h.id); b.step(1);
    expect(h.status).toBe('cancelled'); expect(b.state.joints.slide).toBe(pos);
  });
  it('registry accepts it; schema rejects bad refs', () => {
    const reg = new DeviceRegistry(); reg.registerDefinition(def); expect(reg.getDefinition('def_cyl')).toBeDefined();
    const bad = JSON.parse(JSON.stringify(def)); bad.joints[0].childPartId = 'ghost';
    const v = validateDefinition(bad); expect(v.ok).toBe(false);
    expect(() => reg.registerDefinition(bad)).toThrow(/ghost|không tồn tại/);
  });
});
describe('other templates', () => {
  it('gripper mimic joint mirrors driver', () => {
    const b = dataDrivenBehavior(createGripperDefinition('g', 20), 'g'); b.start('open', {}); run(b);
    expect(b.resolvedJoints().jawR).toBe(-20);
  });
  it('rejects out-of-limit parameter instead of clamping', () => {
    const b = dataDrivenBehavior(createLinearSlideDefinition('s', 100), 's');
    expect(b.start('moveTo', { value: 500 }).status).toBe('error');
    expect(b.start('moveTo', { value: 50 }).status).toBe('running');
  });
  it('rotary works', () => { const b = dataDrivenBehavior(createRotaryDefinition('r'), 'r'); b.start('rotateTo', { value: 90 }); run(b); expect(b.state.joints.rot).toBe(90); });
  it('detects mimic cycle and missing limits', () => {
    const d = JSON.parse(JSON.stringify(createGripperDefinition('g2')));
    d.joints[0].type = 'mimic'; d.joints[0].mimic = { jointId: 'jawR', multiplier: 1, offset: 0 };
    expect(validateDefinition(d).ok).toBe(false);
    const e = JSON.parse(JSON.stringify(createCylinderDefinition({ id: 'e' }))); delete e.joints[0].limits;
    expect(validateDefinition(e).ok).toBe(false);
  });
});
