import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group, Quaternion, Vector3 } from 'three';
import type { DeviceDefinition } from '@iss/device-engine';
import { devices } from '../state/sim';
import { AssetModel } from './SceneObjects';

type Part = DeviceDefinition['parts'][number];
const jointType = (def: DeviceDefinition, id: string): string => { const j = def.joints.find((x) => x.id === id)!; return j.type === 'mimic' && j.mimic ? jointType(def, j.mimic.jointId) : j.type; };

/** Generic renderer for data-driven devices (cylinders, grippers, axes, user-built devices). */
export function DeviceView({ id, def }: { id: string; def: DeviceDefinition }) {
  const refs = useRef(new Map<string, Group>());
  useFrame(() => {
    const b = devices.get(id); if (!b) return; const vals = b.resolvedJoints();
    for (const j of def.joints) {
      const g = refs.current.get(j.childPartId); if (!g) continue;
      const v = vals[j.id] ?? 0; const ax = new Vector3(...j.axis).normalize();
      const q0 = new Quaternion(...j.origin.rotation), p0 = new Vector3(...j.origin.position);
      const t = jointType(def, j.id);
      if (t === 'prismatic') p0.addScaledVector(ax.clone().applyQuaternion(q0), v);
      else if (t === 'revolute' || t === 'continuous') q0.multiply(new Quaternion().setFromAxisAngle(ax, (v * Math.PI) / 180));
      g.position.copy(p0); g.quaternion.copy(q0);
    }
  });
  const node = (p: Part): JSX.Element => (
    <group key={p.id} ref={(g) => { if (g) refs.current.set(p.id, g); }}>
      <group position={p.local.position} quaternion={p.local.rotation}>
        {p.model.kind === 'primitive' && <mesh><boxGeometry args={p.model.size} /><meshStandardMaterial color={p.color ?? (p.id.includes('rod') ? '#d9dee5' : '#5b8bd6')} metalness={0.3} roughness={0.5} /></mesh>}
        {p.model.kind === 'asset' && <AssetModel assetId={p.model.assetId} />}
      </group>
      {def.parts.filter((c) => c.parentId === p.id).map(node)}
    </group>
  );
  return <>{def.parts.filter((p) => !p.parentId).map(node)}</>;
}
