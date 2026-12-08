/** Stable, prefixed, collision-resistant IDs. Format: `<prefix>_<base36 time><base36 random>`. */
export type IdPrefix =
  | 'obj' | 'dev' | 'def' | 'asset' | 'joint' | 'pt' | 'frame' | 'prog' | 'blk' | 'proj' | 'cmd';

let counter = 0;
export function newId(prefix: IdPrefix): string {
  counter = (counter + 1) % 1_679_616;
  const rnd =
    typeof crypto !== 'undefined' && 'getRandomValues' in crypto
      ? Array.from(crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(36)).join('')
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36).padStart(4, '0')}${rnd}`;
}
export function hasPrefix(id: string, prefix: IdPrefix): boolean {
  return id.startsWith(prefix + '_');
}
