import { logger } from '@iss/core';
import { emptyProject } from '@iss/project-manager';
import type { PackageSnapshot } from '@iss/device-package';
import { buildDemo, DEMO } from '@iss/simulation-engine';
import { newId } from '@iss/core';
import { applyProject } from './persist';
import { toRecord } from './packages';
import { sim } from './sim';
import { fitAll } from '../components/viewApi';

const pick = (items: PackageSnapshot[]) => ({
  mg400: items.find((p) => p.manifest.kind === 'robot' && p.device.kinematics?.solverId === 'coupled-tree-v1'),
  cr3: items.find((p) => p.manifest.kind === 'robot' && p.device.kinematics?.solverId === 'serial-chain-v1' && p.device.kinematics.jointOrder.length === 6),
  sensor: items.find((p) => p.manifest.kind === 'sensor' && p.device.behavior?.id === 'object-detector-v1'),
});
export const demoReady = (items: PackageSnapshot[]): boolean => { const p = pick(items); return !!(p.mg400 && p.cr3 && p.sensor); };
/** Build the two-robot acceptance workcell from the packages that were imported (geometry, joints and ports all come from them). */
export function openDemo(items: PackageSnapshot[]): string | null {
  const p = pick(items); if (!p.mg400 || !p.cr3 || !p.sensor) return 'Thiếu gói thiết bị cho demo';
  let d: ReturnType<typeof buildDemo>; try { d = buildDemo({ mg400: p.mg400, cr3: p.cr3, sensor: p.sensor }); } catch (e) { return String((e as Error).message); }
  const pr = emptyProject(newId('proj'), 'Demo 2 robot + cảm biến');
  pr.objects = d.objects; pr.deviceDefinitions = d.deviceDefs; pr.teachingPoints = d.points; pr.packages = Object.values(d.packages).map(toRecord); pr.controllers = d.controllers;
  pr.programs = d.programs.map((x) => ({ id: x.id, name: x.name, main: x.main, workspace: x.workspace, breakpoints: x.breakpoints, controllerId: x.controllerId })); pr.ioConfig = { connections: d.connections, signalNames: d.signalNames };
  pr.settings = { ...pr.settings, collisionMode: 'warn' };
  void applyProject(pr).then(() => setTimeout(() => fitAll(), 1200)); logger.info('project', 'Đã tạo demo 2 robot + cảm biến từ các gói đã nhập'); return null;
}
/** Put the work-piece into the sensor's detection zone (what the demo does at the start of the run). */
export const feedPart = (): boolean => sim.workcell.setObjectPose(DEMO.part, [...DEMO.partInZone]);
export const DEMO_IDS = DEMO;
