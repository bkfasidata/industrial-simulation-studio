import { Object3D } from 'three';
// World is Z-up (see packages/core/src/units.ts). Must run before any three.js object is created.
Object3D.DEFAULT_UP.set(0, 0, 1);
import React from 'react';
import { createRoot } from 'react-dom/client';
import 'dockview/dist/styles/dockview.css';
import './index.css';
import { App } from './App';
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
import { useStore, history, actions } from './state/store';
import { useSim, robots, devices, sim, registry, runAllControllers, runController } from './state/sim';
import { usePackageLib } from './state/packages';
import { view } from './components/viewApi';
// Test hook (read-mostly) used by Playwright to assert on real application state.
(window as unknown as { __iss: unknown }).__iss = { view, useStore, useSim, robots, devices, history, actions, sim, registry, usePackageLib, runAllControllers, runController };
