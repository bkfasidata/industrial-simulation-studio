import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group, LoadingManager, Mesh, MeshStandardMaterial, type BufferGeometry, Object3D, Color } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import URDFLoader, { type URDFRobot } from 'urdf-loader';
import { logger } from '@iss/core';
import { urdfJointValuesRad } from '@iss/kinematics-engine';
import { robots, useSim } from '../state/sim';
import { useStore } from '../state/store';
import { useShallow } from 'zustand/react/shallow';

const geoCache = new Map<string, Promise<BufferGeometry>>();
const mat = new MeshStandardMaterial({ color: '#c9d1da', metalness: 0.25, roughness: 0.55 });
const stl = new STLLoader();
function loadGeo(url: string): Promise<BufferGeometry> {
  let p = geoCache.get(url);
  if (!p) { p = stl.loadAsync(url).then((g) => { g.computeVertexNormals(); return g; }); geoCache.set(url, p); }
  return p;
}
/** Official DOBOT MG400 URDF + STL (MIT). Meshes are in metres; the robot group is scaled to mm. */
export function RobotView({ id }: { id: string }) {
  const [robot, setRobot] = useState<URDFRobot | null>(null);
  const root = useRef<Group>(null); const tcp = useRef<Group>(null); const last = useRef('');
  useEffect(() => {
    let dead = false;
    const mgr = new LoadingManager(); const loader = new URDFLoader(mgr);
    loader.packages = { mg400_description: `${import.meta.env.BASE_URL}robots/mg400` };
    loader.loadMeshCb = (path, _m, done) => { loadGeo(path).then((g) => done(new Mesh(g, mat)), (e) => { logger.error('robot', `Không tải được mesh ${path}: ${e}`); done(new Object3D()); }); };
    loader.load(`${import.meta.env.BASE_URL}robots/mg400/mg400_description.urdf`, (r) => { if (!dead) { r.scale.setScalar(1000); setRobot(r); } }, undefined, (e) => logger.error('robot', `Không tải được URDF MG400: ${e}`));
    return () => { dead = true; };
  }, []);
  useFrame(() => {
    const r = robots.get(id); if (!r || !robot) return;
    const j = r.mc.joints; const key = j.join(',');
    if (key !== last.current) {
      last.current = key;
      const v = urdfJointValuesRad({ j1: j[0]!, j2: j[1]!, j3: j[2]!, j4: j[3]! });
      robot.setJointValues(v);
      const p = r.mc.tcp; tcp.current?.position.set(p[0]!, p[1]!, p[2]!); tcp.current?.rotation.set(0, 0, (p[3]! * Math.PI) / 180);
    }
  });
  const points = useStore(useShallow((s) => s.points.filter((p) => p.deviceId === id)));
  const sel = useStore((s) => s.selection.includes(id)); const hot = useSim((s) => s.colliding.includes(id)); const own = useMemo(() => mat.clone(), []);
  useEffect(() => { own.color.set(hot ? '#ff4040' : sel ? '#9ec5ff' : '#c9d1da'); own.emissive.set(hot ? '#550000' : '#000000'); }, [own, hot, sel]);
  useEffect(() => { robot?.traverse((c) => { if ((c as Mesh).isMesh) (c as Mesh).material = own; }); }, [robot, own]);
  const wire = useStore((s) => s.wireframe);
  useEffect(() => { own.wireframe = wire; }, [wire, own]);
  const tcpMarker = useMemo(() => <axesHelper args={[40]} />, []);
  return (
    <group ref={root}>
      {robot && <primitive object={robot} />}
      <group ref={tcp}>{tcpMarker}</group>
      {points.map((p) => (<group key={p.id} position={[p.cartesian[0]!, p.cartesian[1]!, p.cartesian[2]!]}><mesh><sphereGeometry args={[6, 12, 12]} /><meshBasicMaterial color="#ffb020" /></mesh></group>))}
    </group>
  );
}
