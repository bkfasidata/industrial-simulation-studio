import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  base: process.env.BASE_PATH ?? '/', // GitHub Pages serves the app under /<repo>/
  plugins: [react()],
  publicDir: '../../assets',
  server: { port: 5173, strictPort: false },
  build: { chunkSizeWarningLimit: 3000 },
});
