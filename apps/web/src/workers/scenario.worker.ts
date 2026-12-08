/// <reference lib="webworker" />
// Dry-run and scenario comparison off the UI thread. Cancelling = the page terminates this worker.
import { initRapier, runScenario, type ScenarioSpec } from '@iss/simulation-engine';

self.onmessage = async (e: MessageEvent<ScenarioSpec>) => {
  try {
    await initRapier();
    let last = 0;
    const result = runScenario({ ...e.data, onProgress: (p) => { const now = performance.now(); if (now - last > 100) { last = now; self.postMessage({ type: 'progress', ...p }); } } });
    self.postMessage({ type: 'done', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: (err as Error).message });
  }
};
