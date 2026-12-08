import { defineConfig } from '@playwright/test';
// E2E runs against the PRODUCTION build: it is what gets deployed, and the dev server reloads the page when it first
// meets a lazily imported dependency (STEP kernel, workers), which made tests fail on a clean machine.
// CI runners have no GPU: use WARP (several times faster than SwiftShader) and the app's low-resolution / low-rate view,
// otherwise rendering takes every core and unrelated steps time out.
const ci = !!process.env.CI;
const gl = ci && process.platform === 'win32' ? ['--use-angle=d3d11-warp', '--ignore-gpu-blocklist'] : ['--use-gl=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'];
export default defineConfig({
  forbidOnly: !!process.env.CI, retries: 0,
  testDir: './e2e', timeout: process.env.CI ? 300_000 : 90_000, expect: { timeout: process.env.CI ? 30_000 : 5_000 }, // CI runners render in software
  fullyParallel: false, workers: 1, // tests measure timing and share one preview server: never in parallel
  use: { baseURL: 'http://localhost:5199', channel: process.env.PW_CHANNEL ?? 'msedge', viewport: { width: 1600, height: 900 }, launchOptions: { args: gl },
    storageState: ci ? { cookies: [], origins: [{ origin: 'http://localhost:5199', localStorage: [{ name: 'iss.renderScale', value: '0.25' }] }] } : undefined },
  webServer: { command: 'npx vite build && npx vite preview --port 5199 --strictPort', url: 'http://localhost:5199', reuseExistingServer: false, timeout: 240_000 },
});
