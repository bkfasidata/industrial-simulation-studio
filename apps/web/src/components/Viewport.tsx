import { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, TransformControls, Grid, GizmoHelper, GizmoViewport, PerspectiveCamera, OrthographicCamera, Line, Html } from '@react-three/drei';
import { Vector3, type Object3D } from 'three';
import { logger } from '@iss/core';
import { useStore, actions } from '../state/store';
import { frame, startSceneSync, syncSimWithScene } from '../state/sim';
import { SceneRoot } from './SceneObjects';
import { AnalysisLayers } from './AnalysisLayers';
import { objRefs, view } from './viewApi';
import { useMeasure } from './measure';

/** Low-spec switch: localStorage 'iss.renderScale' (e.g. "0.5") draws the 3D view at a lower resolution and at ~15 FPS.
 * The simulation uses a fixed time step, so results do not change. Used by CI (no GPU). */
const RENDER_SCALE = ((): number | null => { try { const v = Number(localStorage.getItem('iss.renderScale')); return v >= 0.1 && v <= 2 ? v : null; } catch { return null; } })();
function SimDriver() { useFrame((_, dt) => frame(dt)); return null; }
function LowRateTicker() { const invalidate = useThree((s) => s.invalidate); useEffect(() => { const i = setInterval(() => invalidate(), 66); return () => clearInterval(i); }, [invalidate]); return null; }

function ViewBinder() {
  const { camera, controls, scene } = useThree();
  useEffect(() => { view.camera = camera; view.controls = controls as unknown as typeof view.controls; view.sceneRoot = scene; }, [camera, controls, scene]);
  return null;
}

function Gizmo() {
  const sel = useStore((s) => s.selection); const tool = useStore((s) => s.tool);
  const space = useStore((s) => s.space); const snapOn = useStore((s) => s.snapOn); const grid = useStore((s) => s.gridSnap); const rot = useStore((s) => s.rotSnap);
  const locked = useStore((s) => (s.selection[0] ? s.objects[s.selection[0]]?.locked : false));
  const [target, setTarget] = useState<Object3D | null>(null);
  const id = sel.length === 1 ? sel[0]! : null;
  useEffect(() => {
    let raf = 0; let n = 0;
    const find = () => { const o = id ? objRefs.get(id) : null; if (o) setTarget(o); else if (id && n++ < 30) raf = requestAnimationFrame(find); else setTarget(null); };
    find(); return () => cancelAnimationFrame(raf);
  }, [id]);
  if (!target || !id || locked || tool === 'select' || tool === 'measure') return null;
  const commit = () => {
    const o = useStore.getState().objects[id]; if (!o) return;
    const q = target.quaternion, s = target.scale;
    const scaled = Math.abs(s.x - o.scale[0]) + Math.abs(s.y - o.scale[1]) + Math.abs(s.z - o.scale[2]) > 1e-9;
    if (scaled && o.kind === 'device' && !window.confirm('Robot/thiết bị có kích thước kỹ thuật xác định. Scale sẽ làm sai lệch mô hình so với thực tế. Vẫn tiếp tục?')) { target.scale.set(...o.scale); return; }
    actions.setTransform(id, { position: target.position.toArray() as [number, number, number], rotation: [q.x, q.y, q.z, q.w], scale: s.toArray() as [number, number, number] }, true);
  };
  return <TransformControls object={target} mode={tool === 'move' ? 'translate' : tool === 'rotate' ? 'rotate' : 'scale'} space={space} translationSnap={snapOn ? grid : null} rotationSnap={snapOn ? (rot * Math.PI) / 180 : null} scaleSnap={snapOn ? 0.1 : null} onMouseUp={commit} />;
}

function MeasureOverlay() {
  const { pts } = useMeasure(); const tool = useStore((s) => s.tool);
  if (tool !== 'measure') return null;
  return <>
    {pts.map((p, i) => <mesh key={i} position={p}><sphereGeometry args={[4, 12, 12]} /><meshBasicMaterial color="#ff5ab1" depthTest={false} /></mesh>)}
    {pts.length >= 2 && <Line points={pts as [number, number, number][]} color="#ff5ab1" lineWidth={2} depthTest={false} />}
    {pts.length >= 2 && <Html position={new Vector3(...pts[0]!).lerp(new Vector3(...pts[1]!), 0.5)}><div className="px-1 bg-black/70 text-white rounded text-[11px] whitespace-nowrap">{new Vector3(...pts[0]!).distanceTo(new Vector3(...pts[1]!)).toFixed(2)} mm</div></Html>}
  </>;
}

export function Viewport() {
  const ortho = useStore((s) => s.camera.orthographic); const dark = useStore((s) => s.dark);
  const [ctxKey, setCtxKey] = useState(0); const [lost, setLost] = useState(false);
  const cam = useStore((s) => s.camera); const startPos = useRef(cam.position);
  useEffect(() => { syncSimWithScene(true); startSceneSync(); }, []);
  return (
    <div className="relative w-full h-full" data-testid="viewport" onDragOver={(e) => e.preventDefault()}>
      <Canvas key={ctxKey} frameloop={RENDER_SCALE ? 'demand' : 'always'} dpr={RENDER_SCALE ?? [1, 2]} gl={{ antialias: !RENDER_SCALE, preserveDrawingBuffer: true }} onPointerMissed={() => { if (useStore.getState().tool !== 'measure') actions.select([]); }}
        onCreated={({ gl }) => {
          gl.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); setLost(true); logger.error('render', 'Mất WebGL context — đang chờ khôi phục'); });
          gl.domElement.addEventListener('webglcontextrestored', () => { setLost(false); setCtxKey((k) => k + 1); logger.info('render', 'Đã khôi phục WebGL context'); });
          (window as unknown as { __gl: unknown }).__gl = gl;
        }}>
        <color attach="background" args={[dark ? '#12161c' : '#e8ecf1']} />
        {ortho ? <OrthographicCamera makeDefault position={startPos.current} zoom={1.2} near={-50000} far={50000} up={[0, 0, 1]} /> : <PerspectiveCamera makeDefault position={startPos.current} fov={45} near={5} far={100000} up={[0, 0, 1]} />}
        <OrbitControls makeDefault target={cam.target} enableDamping={false} maxDistance={20000} />
        <ambientLight intensity={0.7} /><directionalLight position={[800, -600, 1200]} intensity={1.4} /><directionalLight position={[-800, 600, 400]} intensity={0.5} />
        <Grid rotation={[Math.PI / 2, 0, 0]} args={[10, 10]} cellSize={50} sectionSize={250} cellColor={dark ? '#2b3340' : '#c3cad4'} sectionColor={dark ? '#46546a' : '#8d99ab'} fadeDistance={5000} infiniteGrid />
        <axesHelper args={[200]} />
        <SceneRoot /><AnalysisLayers /><Gizmo /><MeasureOverlay /><SimDriver />{RENDER_SCALE && <LowRateTicker />}<ViewBinder />
        <GizmoHelper alignment="bottom-right" margin={[70, 70]}><GizmoViewport axisColors={['#e5484d', '#30a46c', '#3e63dd']} labelColor="white" /></GizmoHelper>
      </Canvas>
      {lost && <div className="absolute inset-0 grid place-items-center bg-black/60 text-white">Mất WebGL context — đang khôi phục…</div>}
    </div>
  );
}
