import { create } from 'zustand';
export const useMeasure = create<{ pts: [number, number, number][]; mode: 'distance' | 'angle'; add(p: [number, number, number]): void; clear(): void; setMode(m: 'distance' | 'angle'): void }>((set, get) => ({
  pts: [], mode: 'distance',
  add: (p) => set({ pts: get().pts.length >= (get().mode === 'angle' ? 3 : 2) ? [p] : [...get().pts, p] }),
  clear: () => set({ pts: [] }), setMode: (mode) => set({ mode, pts: [] }),
}));
export function measureResult(pts: [number, number, number][], mode: 'distance' | 'angle') {
  const last = pts[pts.length - 1];
  const out: { point?: number[]; distance?: number; d?: number[]; angle?: number } = { point: last };
  if (mode === 'distance' && pts.length === 2) { const [a, b] = pts as unknown as [number[], number[]]; const d = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!]; out.d = d; out.distance = Math.hypot(...(d as [number, number, number])); }
  if (mode === 'angle' && pts.length === 3) {
    const [a, b, c] = pts as unknown as [number[], number[], number[]]; const u = a.map((v, i) => v - b[i]!), w = c.map((v, i) => v - b[i]!);
    const dot = u.reduce((s, v, i) => s + v * w[i]!, 0); out.angle = (Math.acos(Math.max(-1, Math.min(1, dot / (Math.hypot(...u as [number, number, number]) * Math.hypot(...w as [number, number, number]) || 1)))) * 180) / Math.PI;
  }
  return out;
}
