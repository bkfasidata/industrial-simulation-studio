import { useEffect, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Box3Helper, Box3, type Group, type Mesh, type Object3D } from 'three';
import { useShallow } from 'zustand/react/shallow';
import { Line } from '@react-three/drei';
import { useStore, actions } from '../state/store';
import { getAssetTemplate, missing } from '../state/assets';
import { MG400_DEF_ID, sim, useSim } from '../state/sim';
import { RobotView } from './RobotView';
import { ControllerBoxView, DetectorZone, PackageDeviceView } from './PackageViews';
import { ObjectDetectorDevice } from '@iss/simulation-engine';
import { DeviceView } from './DeviceView';
import { ErrorBoundary } from './ErrorBoundary';
import { objRefs } from './viewApi';
import { useMeasure } from './measure';
import { Matrix4, Quaternion as Quat3, Vector3 as Vec3 } from 'three';
const _mat = new Matrix4(), _scl = new Vec3(); void Quat3;

export function AssetModel({ assetId }: { assetId: string }) {
  const asset = useStore((s) => s.assets.find((a) => a.id === assetId));
  const wire = useStore((s) => s.wireframe);
  const [obj, setObj] = useState<Object3D | null>(null); const [failed, setFailed] = useState(false);
  useEffect(() => {
    let dead = false; setFailed(false);
    if (!asset) { setFailed(true); return; }
    getAssetTemplate(asset).then((t) => { if (dead) return; if (!t) setFailed(true); else setObj(t.clone(true)); });
    return () => { dead = true; };
  }, [asset]);
  useEffect(() => { obj?.traverse((c) => { const m = (c as Mesh).material as { wireframe?: boolean } | undefined; if (m && 'wireframe' in m) m.wireframe = wire; }); }, [obj, wire]);
  if (failed || missing.has(assetId)) return <mesh><boxGeometry args={[80, 80, 80]} /><meshBasicMaterial color="#ff3b3b" wireframe /></mesh>; // placeholder for missing asset
  return obj ? <primitive object={obj} /> : null;
}

function Primitive({ o }: { o: ReturnType<typeof useStore.getState>['objects'][string] }) {
  const p = o.primitive!; const s = p.size; const color = o.color ?? '#6d8fc7'; const wire = useStore((st) => st.wireframe);
  const m = <meshStandardMaterial color={color} metalness={0.2} roughness={0.6} wireframe={wire} side={p.shape === 'plane' ? 2 : 0} />;
  switch (p.shape) {
    case 'box': return <mesh castShadow receiveShadow><boxGeometry args={[s[0] ?? 100, s[1] ?? 100, s[2] ?? 100]} />{m}</mesh>;
    case 'cylinder': return <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[s[0] ?? 50, s[0] ?? 50, s[1] ?? 100, 32]} />{m}</mesh>;
    case 'cone': return <mesh rotation={[Math.PI / 2, 0, 0]}><coneGeometry args={[s[0] ?? 50, s[1] ?? 100, 32]} />{m}</mesh>;
    case 'sphere': return <mesh><sphereGeometry args={[s[0] ?? 50, 32, 16]} />{m}</mesh>;
    case 'plane': return <mesh><planeGeometry args={[s[0] ?? 200, s[1] ?? 200]} />{m}</mesh>;
    case 'line': return <Line points={[[0, 0, 0], [s[0] ?? 200, 0, 0]]} color={color} lineWidth={2} />;
  }
}

function SelectionBox({ target, color = '#4c9aff' }: { target: Group | null; color?: string }) {
  const [h] = useState(() => new Box3Helper(new Box3(), color)); useEffect(() => { (h.material as unknown as { color: { set(c: string): void } }).color.set(color); }, [h, color]);
  useFrame(() => { if (!target) return; h.box.setFromObject(target); });
  return target ? <primitive object={h} /> : null;
}

function SensorZone({ id, p }: { id: string; p: Record<string, number | string | boolean> }) {
  const m = useState(() => ({ ref: null as Mesh | null }))[0];
  useFrame(() => { const d = sim.workcell.devices.get(id); const mat = m.ref?.material as { color: { set(c: string): void } } | undefined; if (mat) mat.color.set(d?.getState('detected') ? '#2ecc71' : '#e5a000'); });
  return <mesh ref={(r) => { m.ref = r; }} position={[Number(p.offsetX ?? 0), Number(p.offsetY ?? 0), Number(p.offsetZ ?? 0)]}><boxGeometry args={[Number(p.zoneX ?? 40), Number(p.zoneY ?? 40), Number(p.zoneZ ?? 40)]} /><meshBasicMaterial color="#e5a000" wireframe /></mesh>;
}
export function ObjectNode({ id }: { id: string }) {
  const o = useStore((s) => s.objects[id]);
  const kids = useStore(useShallow((s) => s.order.filter((c) => s.objects[c]?.parentId === id)));
  const selected = useStore((s) => s.selection.includes(id)); const showBBox = useStore((s) => s.showBBox);
  const defs = useStore((s) => s.deviceDefs); const packageKeys = useStore(useShallow((s) => s.packages.map((p) => p.key))); const showLabels = useStore((s) => s.showLabels);
  const [grp, setGrp] = useState<Group | null>(null); const hot = useSim((s) => s.colliding.includes(id)); const zones = useStore((s) => s.layers.zones);
  useEffect(() => { if (grp) { objRefs.set(id, grp); grp.userData.id = id; } return () => { objRefs.delete(id); }; }, [grp, id]);
  // objects driven by the simulation (products, a gripper mounted on a robot) follow the engine, not the stored transform
  useFrame(() => {
    const so = useStore.getState().objects[id]; if (!grp || !so) return;
    if (so.attachment && so.parentId === null) { const m = sim.workcell.worldMatrix(id); _mat.fromArray(m).decompose(grp.position, grp.quaternion, _scl); return; } // follows its parent frame live
    const d = sim.workcell.driven(id); if (d) { grp.position.set(d.pos[0], d.pos[1], d.pos[2]); grp.rotation.set(0, 0, d.yaw); } });
  if (!o) return null;
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    const tool = useStore.getState().tool;
    if (tool === 'measure') { e.stopPropagation(); useMeasure.getState().add(e.point.toArray() as [number, number, number]); return; }
    e.stopPropagation();
    const sel = useStore.getState().selection;
    if (o.locked) { actions.select([id]); return; }
    actions.select(e.shiftKey ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : [id]);
  };
  const onDouble = (e: ThreeEvent<MouseEvent>) => {
    const ctl = o.kind === 'controller' ? o.controllerId : useStore.getState().controllers.find((c) => c.robotId === id)?.id;
    if (ctl) { e.stopPropagation(); actions.setActiveController(ctl); actions.setUi({ workspace: 'program' }); document.querySelector<HTMLButtonElement>('[data-testid="nav-program"]')?.click(); return; }
    if (o.kind === 'device' && packageKeys.includes(o.device?.definitionId ?? '') && sim.workcell.devices.get(id) instanceof ObjectDetectorDevice) { e.stopPropagation(); useStore.setState({ dialogReq: `sensor:${id}` }); }
  };
  const def = o.device ? defs.find((d) => d.id === o.device!.definitionId) : undefined;
  const isPkg = !!o.device && packageKeys.includes(o.device.definitionId);
  return (
    <group ref={setGrp} position={o.position} quaternion={o.rotation} scale={o.scale} visible={o.visible} onClick={onClick} onDoubleClick={onDouble}>
      <ErrorBoundary name={`obj:${o.name}`} fallback={<mesh><boxGeometry args={[60, 60, 60]} /><meshBasicMaterial color="red" wireframe /></mesh>}>
        {o.kind === 'primitive' && o.primitive && <Primitive o={o} />}
        {o.kind === 'asset' && o.assetId && <AssetModel assetId={o.assetId} />}
        {o.kind === 'device' && o.device?.definitionId === MG400_DEF_ID && <RobotView id={id} />}
        {o.kind === 'device' && isPkg && <PackageDeviceView id={id} pkgKey={o.device!.definitionId} />}
        {o.kind === 'device' && isPkg && zones && o.device?.params?.showZone !== false && def?.type === 'sensor' && <DetectorZone id={id} pkgKey={o.device!.definitionId} />}
        {o.kind === 'controller' && o.controllerId && <ControllerBoxView controllerId={o.controllerId} />}
        {o.kind === 'device' && def && !isPkg && <DeviceView id={id} def={def} />}
        {zones && o.kind === 'device' && !isPkg && def?.type === 'sensor' && <SensorZone id={id} p={{ ...def.parameters, ...(o.device?.params ?? {}) }} />}
        {o.kind === 'frame' && <axesHelper args={[o.primitive?.size[0] ?? 100]} />}
        {o.kind === 'reference-point' && <mesh><sphereGeometry args={[5, 12, 12]} /><meshBasicMaterial color="#ffb020" /></mesh>}
      </ErrorBoundary>
      {kids.map((k) => <ObjectNode key={k} id={k} />)}
      {(selected || showBBox || hot) && o.visible && <SelectionBox target={grp} color={hot ? '#ff2020' : '#4c9aff'} />}
    </group>
  );
}
export function SceneRoot() {
  const roots = useStore(useShallow((s) => s.order.filter((i) => s.objects[i]?.parentId === null)));
  return <>{roots.map((r) => <ObjectNode key={r} id={r} />)}</>;
}
