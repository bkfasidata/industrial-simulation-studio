import { useEffect, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group, Matrix4, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { quat, mat4 } from '@iss/core';
import { KinematicTree } from '@iss/kinematics-engine';
import { ObjectDetectorDevice, PackageRobotDevice } from '@iss/simulation-engine';
import type { PackageSnapshot } from '@iss/device-package';
import { useStore } from '../state/store';
import { sim } from '../state/sim';
import { packageFile, toSnapshot } from '../state/packages';

/**
 * GLB (metres, Y-up, by glTF) → scene (millimetres, Z-up). This is the ONE place where that conversion happens for package models:
 * scale ×1000 and a +90° turn about X, i.e. (x, y, z) → (1000·x, −1000·z, 1000·y). Everything else (part poses, mesh localPose, frames) is already mm / Z-up.
 */
const toScene = (g: Object3D): Group => { const o = new Group(); o.scale.setScalar(1000); o.rotation.x = Math.PI / 2; o.add(g); o.updateMatrix(); return o; };
const templates = new Map<string, Promise<Object3D | null>>();
export function glbTemplate(key: string, path: string): Promise<Object3D | null> {
  const k = `${key}|${path}`; let p = templates.get(k);
  if (!p) {
    p = (async () => {
      const bytes = await packageFile(key, path); if (!bytes) return null;
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      return toScene((await new GLTFLoader().parseAsync(buf, '')).scene);
    })().catch(() => null);
    templates.set(k, p);
  }
  return p;
}
const poseMatrix = (p: { positionMm: number[]; rotationXYZW: number[] }): Matrix4 => new Matrix4().fromArray(mat4.compose(p.positionMm as [number, number, number], p.rotationXYZW as [number, number, number, number]));

/** A package model drawn from its part tree: one holder per part, moved every frame by the engine's own kinematics (no second copy of the maths in the view). */
function PartTree({ pkg, joints }: { pkg: PackageSnapshot; joints: () => number[] }) {
  const [root] = useState(() => new Group()); const [tree] = useState(() => new KinematicTree(pkg.device));
  const [holders] = useState(() => new Map<string, Group>());
  useEffect(() => {
    let dead = false; root.clear(); holders.clear();
    for (const part of pkg.device.parts) {
      const h = new Group(); h.matrixAutoUpdate = false; holders.set(part.id, h); root.add(h);
      if (!part.mesh) continue; const pose = new Group(); pose.matrixAutoUpdate = false; pose.matrix.copy(poseMatrix(part.mesh.localPose)); h.add(pose);
      void glbTemplate(pkg.key, part.mesh.path).then((t) => { if (!dead && t) { const c = t.clone(true); c.traverse((m) => { m.castShadow = true; }); pose.add(c); } });
    }
    return () => { dead = true; };
  }, [pkg, root, holders]);
  useFrame(() => { const m = tree.allParts(joints()); for (const [id, h] of holders) { const a = m.get(id); if (a) h.matrix.fromArray(a); } });
  return <primitive object={root} />;
}

export function PackageDeviceView({ id, pkgKey }: { id: string; pkgKey: string }) {
  const rec = useStore((s) => s.packages.find((p) => p.key === pkgKey)); if (!rec) return null;
  const pkg = toSnapshot(rec);
  return <PartTree pkg={pkg} joints={() => { const d = sim.workcell.devices.get(id); return d instanceof PackageRobotDevice ? d.mc.joints : []; }} />;
}

/** Controller of a robot whose package asks for an external one (model shipped with the package). Integrated controllers have no object. */
export function ControllerBoxView({ controllerId }: { controllerId: string }) {
  const c = useStore((s) => s.controllers.find((x) => x.id === controllerId));
  const robot = useStore((s) => (c ? s.objects[c.robotId] : undefined)); const rec = useStore((s) => s.packages.find((p) => p.key === robot?.device?.definitionId));
  const [obj, setObj] = useState<Object3D | null>(null);
  const ext = rec ? (rec.device as unknown as PackageSnapshot['device']).controller?.externalModel : undefined; const key = rec?.key;
  useEffect(() => {
    let dead = false; setObj(null); if (!ext || !key) return;
    void glbTemplate(key, ext.path).then((t) => { if (dead || !t) return; const h = new Group(); h.matrixAutoUpdate = false; h.matrix.copy(poseMatrix(ext.localPose)); h.add(t.clone(true)); setObj(h); });
    return () => { dead = true; };
  }, [ext, key]);
  return obj ? <primitive object={obj} /> : <mesh><boxGeometry args={[220, 450, 462]} /><meshStandardMaterial color="#b9c0c9" wireframe /></mesh>;
}

/** The detection zone of an object-detector package, in the detection frame (follows the sensor's transform because it is a child of it). */
export function DetectorZone({ id, pkgKey }: { id: string; pkgKey: string }) {
  const rec = useStore((s) => s.packages.find((p) => p.key === pkgKey)); const [ref] = useState(() => ({ m: null as import('three').Mesh | null }));
  const [frame] = useState(() => { const d = rec && (rec.device as unknown as PackageSnapshot['device']); const f = d?.frames.find((x) => x.id === d.behavior?.frameId); return f ? poseMatrix(f.pose) : new Matrix4(); });
  useFrame(() => {
    const d = sim.workcell.devices.get(id); const m = ref.m; if (!m || !(d instanceof ObjectDetectorDevice)) return;
    const z = d.zoneSize(); m.scale.set(Math.max(z[0], 0.001), z[1], z[2]); m.position.set(z[0] / 2, 0, 0);
    (m.material as unknown as { color: { set(c: string): void }; opacity: number }).color.set(d.detected ? '#2ecc71' : '#e5a000');
  });
  return <group matrixAutoUpdate={false} matrix={frame}><mesh ref={(r) => { ref.m = r; }}><boxGeometry args={[1, 1, 1]} /><meshBasicMaterial color="#e5a000" transparent opacity={0.25} depthWrite={false} /></mesh></group>;
}
void quat;
