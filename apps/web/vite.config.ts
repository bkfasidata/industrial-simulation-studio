import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const git = (c: string): string => { try { return execSync(c, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };
const commit = process.env.GITHUB_SHA ?? git('git rev-parse HEAD') ?? '';
const info = { version: JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version as string, commit: commit || 'unknown', commitShort: (commit || 'unknown').slice(0, 7), dirty: !process.env.GITHUB_SHA && git('git status --porcelain') !== '', builtAt: new Date().toISOString() };
export default defineConfig({
  base: process.env.BASE_PATH ?? '/', // GitHub Pages serves the app under /<repo>/
  define: { __BUILD_INFO__: JSON.stringify(info) },
  plugins: [react(), { name: 'build-info-json', generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(info, null, 2) }); } }],
  publicDir: '../../assets',
  // used only after a lazy import / inside a worker: pre-bundle them so `pnpm dev` does not reload the page mid-task
  optimizeDeps: { include: ['occt-import-js', 'three/examples/jsm/geometries/ConvexGeometry.js', 'three/examples/jsm/math/ConvexHull.js', 'three/examples/jsm/exporters/GLTFExporter.js'] },
  server: { port: 5173, strictPort: false },
  build: { chunkSizeWarningLimit: 3000 },
});
