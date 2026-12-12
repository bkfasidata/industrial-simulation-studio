import { describe, expect, it } from 'vitest';
import { actions, useStore } from '../apps/web/src/state/store';

/** Regression: after the first robot is added, Blockly must edit THAT controller's program (not the legacy Main), otherwise Run says "Start Program missing". */
describe('controller ↔ program selection', () => {
  it('the first controller becomes active together with its own program', () => {
    actions.newProject('t');
    const legacy = useStore.getState().activeProgramId;
    actions.addController({ id: 'ctl_a', name: 'A', robotId: 'r1', placement: 'integrated' }, { id: 'prog_a', name: 'A — Main', main: true, workspace: undefined, breakpoints: [], controllerId: 'ctl_a' });
    const s = useStore.getState();
    expect(legacy).toBe('prog_main'); expect(s.activeControllerId).toBe('ctl_a'); expect(s.activeProgramId).toBe('prog_a');
  });
  it('a second controller does not steal the active program', () => {
    actions.addController({ id: 'ctl_b', name: 'B', robotId: 'r2', placement: 'external' }, { id: 'prog_b', name: 'B — Main', main: true, workspace: undefined, breakpoints: [], controllerId: 'ctl_b' });
    const s = useStore.getState(); expect(s.activeControllerId).toBe('ctl_a'); expect(s.activeProgramId).toBe('prog_a');
  });
});
