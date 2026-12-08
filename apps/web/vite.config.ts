import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  base: process.env.BASE_PATH ?? '/', // GitHub Pages serves the app under /<repo>/
  plugins: [react()],
  publicDir: '../../assets',
  // used only after a lazy import / inside a worker: pre-bundle them so `pnpm dev` does not reload the page mid-task
  optimizeDeps: { include: ['occt-import-js', 'three/examples/jsm/geometries/ConvexGeometry.js', 'three/examples/jsm/math/ConvexHull.js', 'three/examples/jsm/exporters/GLTFExporter.js'] },
  server: { port: 5173, strictPort: false },
  build: { chunkSizeWarningLimit: 3000 },
});
