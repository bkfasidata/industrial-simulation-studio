import { useEffect, useMemo } from 'react';
import { BoxGeometry, BufferGeometry, CylinderGeometry, SphereGeometry, Vector3 } from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import type { Collider, ColliderShapeSpec } from '@iss/simulation-engine';

/** Exactly the shape the collision engine tests (collider-local frame; cylinder axis = Z). */
function geometryOf(s: ColliderShapeSpec): BufferGeometry {
  switch (s.kind) {
    case 'box': return new BoxGeometry(...s.size);
    case 'sphere': return new SphereGeometry(s.r, 12, 8);
    case 'cylinder': return new CylinderGeometry(s.r, s.r, s.h, 16).rotateX(Math.PI / 2);
    case 'capsule': return new CylinderGeometry(s.r, s.r, s.length + 2 * s.r, 12).rotateZ(Math.PI / 2);
    case 'hull': return new ConvexGeometry(Array.from({ length: s.points.length / 3 }, (_, i) => new Vector3(s.points[3 * i], s.points[3 * i + 1], s.points[3 * i + 2])));
    default: return new BoxGeometry(10, 10, 10);
  }
}
export function ColliderMesh({ c }: { c: Collider }) {
  const geometry = useMemo(() => geometryOf(c.shape), [c.shape]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh name={c.id} geometry={geometry}><meshBasicMaterial wireframe color="#00d1ff" /></mesh>;
}
