import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BufferAttribute, BufferGeometry, Color, Group, InstancedMesh, Line as TLine, Matrix4, Object3D, type LineBasicMaterial } from 'three';
import { Line } from '@react-three/drei';
import { sliceWorkspace } from '@iss/simulation-engine';
import { useStore } from '../state/store';
import { sim, useSim } from '../state/sim';
import { useAnalysis } from '../state/analysis';
import { REACH_COLORS } from './ReachPanel';

/** Workspace / reachability point cloud (instanced; coloured by status; optional slice). Drawn in the ROBOT BASE frame. */
function WorkspaceLayer() {
  const reach = useAnalysis((s) => s.reach); const filter = useAnalysis((s) => s.reachFilter); const slice = useAnalysis((s) => s.sliceView); const ref = useRef<InstancedMesh>(null);
  const pts = useMemo(() => { if (!reach) return []; let p = slice ? sliceWorkspace(reach.result, slice.plane, slice.offset, reach.params.step) : reach.result.points; p = p.filter((x) => filter[x.status]); return p.length > 70000 ? p.filter((_, i) => i % Math.ceil(p.length / 70000) === 0) : p; }, [reach, filter, slice]);
  useEffect(() => { const m = ref.current; if (!m) return; const o = new Object3D(); const c = new Color(); pts.forEach((p, i) => { o.position.set(p.x, p.y, p.z); o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, c.set(REACH_COLORS[p.status])); }); m.count = pts.length; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }, [pts]);
  if (!reach) return null; const base = new Matrix4().fromArray(reach.base);
  return <group matrixAutoUpdate={false} matrix={base}><instancedMesh key={pts.length} ref={ref} args={[undefined, undefined, Math.max(1, pts.length)]} frustumCulled={false}><sphereGeometry args={[Math.max(2, reach.params.step / 7), 6, 4]} /><meshBasicMaterial transparent opacity={0.65} /></instancedMesh></group>;
}

/** Previewed command path, dry-run path and the path actually executed in this run. */
function TrajectoryLayer() {
  const traj = useAnalysis((s) => s.traj); const dry = useAnalysis((s) => s.dry); const showExec = useAnalysis((s) => s.showExecuted);
  const geo = useMemo(() => { const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(3 * 30000), 3)); g.setDrawRange(0, 0); return g; }, []); const line = useRef<TLine>(null); let last = 0;
  useFrame(() => { if (!showExec) { geo.setDrawRange(0, 0); return; } if (++last % 4) return; const arr = [...sim.pathLog.values()][0]; if (!arr?.length) { geo.setDrawRange(0, 0); return; } const a = geo.getAttribute('position') as BufferAttribute; const step = Math.max(1, Math.ceil(arr.length / 30000)); let n = 0; for (let i = 0; i < arr.length && n < 30000; i += step) { a.setXYZ(n++, arr[i]!.pos[0], arr[i]!.pos[1], arr[i]!.pos[2]); } a.needsUpdate = true; geo.setDrawRange(0, n); });
  const color = traj?.kind === 'MOVE_L' ? '#f59e0b' : '#3b82f6';
  return (<>
    {traj && traj.world.length > 1 && <group><Line points={traj.world} color={color} lineWidth={2.5} />
      <mesh position={traj.world[0]!}><sphereGeometry args={[7, 12, 12]} /><meshBasicMaterial color="#22c55e" /></mesh><mesh position={traj.world[traj.world.length - 1]!}><sphereGeometry args={[7, 12, 12]} /><meshBasicMaterial color="#ef4444" /></mesh>
      {traj.hits.map((h) => <mesh key={h.sampleIndex} position={traj.world[h.sampleIndex]!}><sphereGeometry args={[5, 8, 8]} /><meshBasicMaterial color="#ff0000" depthTest={false} /></mesh>)}</group>}
    {dry && Object.values(dry.paths).map((p, i) => p.length > 1 && <Line key={i} points={p.filter((_, k) => k % 2 === 0).map((s) => s.pos)} color="#a855f7" lineWidth={1.5} transparent opacity={0.8} />)}
    <primitive object={useMemo(() => new TLine(geo, undefined), [geo])} ref={line}>{null}</primitive>
  </>);
}
function ExecMaterial() { return null; }

/** Collider visualisation + live contact markers. */
function ColliderLayer({ on }: { on: boolean }) {
  const group = useRef<Group>(null); const sel = useAnalysis((s) => s.focusCollision); const hits = useRef<Group>(null); const live = useSim((s) => s.colliding);
  useFrame(() => {
    const g = group.current; if (g) { g.visible = on; if (on) { const poses = sim.workcell.collisionPoses(); const hot = new Set(sim.workcell.lastHits.flatMap((h) => [h.a.id, h.b.id])); for (const c of g.children) { const m = poses.get(c.name); if (!m) { c.visible = false; continue; } c.visible = true; c.matrixAutoUpdate = false; c.matrix.fromArray(m); (c as unknown as { material: LineBasicMaterial }).material.color.set(hot.has(c.name) ? '#ff2020' : '#00d1ff'); } } }
    const h = hits.current; if (h) { const pts = sim.workcell.lastHits; h.children.forEach((c, i) => { const p = pts[i]; c.visible = !!p; if (p) c.position.set(p.point[0], p.point[1], p.point[2]); }); }
  });
  const cols = on ? sim.workcell.collision.list() : [];
  return (<>
    <group ref={group}>{cols.map((c) => <mesh key={c.id} name={c.id}>{c.shape.kind === 'box' ? <boxGeometry args={c.shape.size} /> : c.shape.kind === 'sphere' ? <sphereGeometry args={[c.shape.r, 12, 8]} /> : c.shape.kind === 'cylinder' ? <cylinderGeometry args={[c.shape.r, c.shape.r, c.shape.h, 16]} /> : <boxGeometry args={[10, 10, 10]} />}<meshBasicMaterial wireframe color="#00d1ff" /></mesh>)}</group>
    <group ref={hits}>{Array.from({ length: 8 }).map((_, i) => <mesh key={i} visible={false}><sphereGeometry args={[6, 10, 10]} /><meshBasicMaterial color="#ff2020" depthTest={false} /></mesh>)}</group>
    {sel && <mesh position={sel.point} key={sel.id}><sphereGeometry args={[9, 12, 12]} /><meshBasicMaterial color="#ff2020" depthTest={false} transparent opacity={0.85} /></mesh>}
    <group visible={live.length > 0} />
  </>);
}
function FramesLayer() {
  const g = useRef<Group>(null);
  useFrame(() => { const gr = g.current; if (!gr) return; const rs = [...sim.workcell.robots.values()]; gr.children.forEach((c, i) => { const r = rs[i]; c.visible = !!r; if (r) { const w = r.tcpWorld(sim.workcell.cx); c.position.set(w.pos[0], w.pos[1], w.pos[2]); c.rotation.set(0, 0, w.yaw); } }); });
  return <group ref={g}>{[0, 1, 2, 3].map((i) => <axesHelper key={i} args={[60]} />)}</group>;
}
export function AnalysisLayers() {
  const l = useStore((s) => s.layers);
  return <>{l.workspace && <WorkspaceLayer />}{l.trajectory && <TrajectoryLayer />}<ColliderLayer on={l.colliders} />{l.frames && <FramesLayer />}</>;
}
void ExecMaterial;
