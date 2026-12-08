/// <reference lib="webworker" />
import occt from 'occt-import-js';
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url';
import { importStep, CadImportError, type MeshQuality } from '@iss/cad-import';

// STEP tessellation runs in a Worker so the UI never freezes; the user can cancel by terminating the worker.
self.onmessage = async (e: MessageEvent<{ bytes: Uint8Array; quality: MeshQuality }>) => {
  try {
    const model = await importStep(e.data.bytes, (o) => (occt as unknown as (o?: Record<string, unknown>) => Promise<never>)({ locateFile: () => wasmUrl, ...o }), { quality: e.data.quality, onPhase: (phase) => (self as unknown as Worker).postMessage({ type: 'phase', phase }) });
    const transfer: Transferable[] = []; for (const m of model.meshes) { transfer.push(m.positions.buffer, m.indices.buffer); if (m.normals) transfer.push(m.normals.buffer); }
    (self as unknown as Worker).postMessage({ type: 'done', model }, transfer);
  } catch (err) { (self as unknown as Worker).postMessage({ type: 'error', code: err instanceof CadImportError ? err.code : 'parse-failed', message: String((err as Error).message ?? err) }); }
};
