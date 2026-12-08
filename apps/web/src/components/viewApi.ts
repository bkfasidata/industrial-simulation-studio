import { Box3, Vector3, type Camera, type Object3D } from 'three';
export const objRefs = new Map<string, Object3D>();
interface Api { camera: Camera | null; target: Vector3; controls: { target: Vector3; update(): void } | null; sceneRoot: Object3D | null }
export const view: Api = { camera: null, target: new Vector3(0, 0, 100), controls: null, sceneRoot: null };
export type ViewName = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso';
const DIRS: Record<ViewName, [number, number, number]> = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1], iso: [1, -1, 0.8] };
export function setView(name: ViewName): void {
  const { camera, controls } = view; if (!camera || !controls) return;
  const d = new Vector3(...DIRS[name]).normalize(); const dist = Math.max(camera.position.distanceTo(controls.target), 300);
  camera.up.set(0, 0, name === 'top' || name === 'bottom' ? 0 : 1); if (name === 'top') camera.up.set(0, 1, 0); if (name === 'bottom') camera.up.set(0, -1, 0);
  camera.position.copy(controls.target).addScaledVector(d, dist); camera.lookAt(controls.target); controls.update();
}
export function frameBox(box: Box3): void {
  const { camera, controls } = view; if (!camera || !controls || box.isEmpty()) return;
  const c = box.getCenter(new Vector3()), r = Math.max(box.getSize(new Vector3()).length() / 2, 50);
  const dir = camera.position.clone().sub(controls.target).normalize();
  controls.target.copy(c); camera.position.copy(c).addScaledVector(dir, r * 2.6);
  const o = camera as unknown as { isOrthographicCamera?: boolean; zoom: number; updateProjectionMatrix(): void };
  if (o.isOrthographicCamera) { o.zoom = 400 / r; o.updateProjectionMatrix(); }
  controls.update();
}
export function fitAll(): void { const b = new Box3(); objRefs.forEach((o) => b.expandByObject(o)); frameBox(b.isEmpty() ? new Box3(new Vector3(-400, -400, 0), new Vector3(400, 400, 400)) : b); }
export function focusObjects(ids: string[]): void { const b = new Box3(); ids.forEach((i) => { const o = objRefs.get(i); if (o) b.expandByObject(o); }); frameBox(b); }
export function worldBox(id: string): Box3 | null { const o = objRefs.get(id); if (!o) return null; return new Box3().setFromObject(o); }
