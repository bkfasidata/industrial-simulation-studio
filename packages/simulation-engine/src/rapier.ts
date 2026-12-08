import RAPIER from '@dimforge/rapier3d-compat';

let ready: Promise<void> | null = null; let ok = false;
/** Load the Rapier WASM once (used for both collision queries and the hybrid physics world). */
export function initRapier(): Promise<void> { if (!ready) ready = RAPIER.init().then(() => { ok = true; }); return ready; }
export function getRapier(): typeof RAPIER { if (!ok) throw new Error('Rapier chưa được khởi tạo — gọi await initRapier() trước'); return RAPIER; }
export const rapierReady = (): boolean => ok;
export type { RAPIER };
