/**
 * Moving about a tour scene: what blocks a visitor, and the way from one room
 * to another. Pure geometry in the scene's own plan, so the tests can walk
 * every home without a browser.
 */

import type { PlanPoint, Rect, TourRoom, TourScene } from './digital-twin';

/** Half a visitor's width, metres. */
const BODY = 0.22;

export const inRect = (x: number, z: number, [x0, z0, x1, z1]: Rect) => x >= x0 && x <= x1 && z >= z0 && z <= z1;

/** Every rectangle of a room: its main one, and the rest of an L. */
export const roomRects = (r: TourRoom): readonly Rect[] => (r.also ? [r.rect, ...r.also] : [r.rect]);

const colliderCache = new WeakMap<TourScene, Rect[]>();
/** Partitions, the solid parts of the facade, balcony rails and the furniture, as plan rectangles. */
export function colliders(scene: TourScene): Rect[] {
  let list = colliderCache.get(scene);
  if (list) return list;
  const t = 0.08;
  const runs = scene.facade
    .filter((f) => f.kind !== 'door')
    .map(({ from: [ax, az], to: [bx, bz] }): Rect => [Math.min(ax, bx) - t, Math.min(az, bz) - t, Math.max(ax, bx) + t, Math.max(az, bz) + t]);
  list = [...scene.partitions, ...runs, ...(scene.rails ?? []), ...scene.furniture];
  colliderCache.set(scene, list);
  return list;
}

/** Can a visitor of radius 0.22 m stand here? */
export function canWalk(scene: TourScene, x: number, z: number, r = BODY): boolean {
  const [x0, z0, x1, z1] = scene.bounds;
  if (x < x0 + 0.3 || x > x1 - 0.3 || z < z0 + 0.3 || z > z1 - 0.3) return false;
  return !colliders(scene).some(([a, b, c, d]) => x > a - r && x < c + r && z > b - r && z < d + r);
}

// ─── Finding the way ─────────────────────────────────────────────────────

const CELL = 0.1;

interface Grid {
  w: number;
  h: number;
  x0: number;
  z0: number;
  /** 0 blocked; otherwise the cost of a step: dearer close to walls and furniture. */
  cost: Uint8Array;
}
const gridCache = new WeakMap<TourScene, Grid>();

function gridOf(scene: TourScene): Grid {
  const hit = gridCache.get(scene);
  if (hit) return hit;
  const [x0, z0, x1, z1] = scene.bounds;
  const w = Math.ceil((x1 - x0) / CELL) + 1;
  const h = Math.ceil((z1 - z0) / CELL) + 1;
  const cost = new Uint8Array(w * h).fill(1);
  const stamp = (r: number, value: number) => {
    for (const [a, b, c, d] of colliders(scene)) {
      const i0 = Math.max(0, Math.ceil((a - r - x0) / CELL));
      const i1 = Math.min(w - 1, Math.floor((c + r - x0) / CELL));
      const j0 = Math.max(0, Math.ceil((b - r - z0) / CELL));
      const j1 = Math.min(h - 1, Math.floor((d + r - z0) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cost[j * w + i] = value;
    }
  };
  stamp(0.5, 3);
  stamp(0.34, 7);
  stamp(BODY + 0.01, 0);
  const g = { w, h, x0, z0, cost };
  gridCache.set(scene, g);
  return g;
}

/** The nearest cell a visitor can stand on. */
function nearest(g: Grid, x: number, z: number): number {
  const ci = Math.round((x - g.x0) / CELL);
  const cj = Math.round((z - g.z0) / CELL);
  for (let r = 0; r < 14; r++) {
    let best = -1;
    let bestD = Infinity;
    for (let j = cj - r; j <= cj + r; j++)
      for (let i = ci - r; i <= ci + r; i++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
        if (i < 0 || j < 0 || i >= g.w || j >= g.h || !g.cost[j * g.w + i]) continue;
        const d = (i - ci) ** 2 + (j - cj) ** 2;
        if (d < bestD) [best, bestD] = [j * g.w + i, d];
      }
    if (best >= 0) return best;
  }
  return -1;
}

const reachCache = new WeakMap<TourScene, Uint8Array>();
/** Can this spot be walked to from the rest of the home? Behind a sofa there may be room to stand and no way in. */
export function reachable(scene: TourScene, x: number, z: number): boolean {
  const g = gridOf(scene);
  let seen = reachCache.get(scene);
  if (!seen) {
    seen = new Uint8Array(g.w * g.h);
    const start = scene.rooms.find((r) => r.id === scene.startRoom)!.position;
    const open = [nearest(g, start[0], start[2])];
    seen[open[0]!] = 1;
    while (open.length) {
      const k = open.pop()!;
      const i = k % g.w;
      for (const m of [i > 0 ? k - 1 : -1, i < g.w - 1 ? k + 1 : -1, k - g.w, k + g.w]) {
        if (m < 0 || m >= seen.length || seen[m] || !g.cost[m]) continue;
        seen[m] = 1;
        open.push(m);
      }
    }
    reachCache.set(scene, seen);
  }
  const k = Math.round((z - g.z0) / CELL) * g.w + Math.round((x - g.x0) / CELL);
  return seen[k] === 1;
}

/** Waypoints from one point to another through the doors, or null when there is no way. */
export function findPath(scene: TourScene, from: PlanPoint, to: PlanPoint): PlanPoint[] | null {
  const g = gridOf(scene);
  const start = nearest(g, from[0], from[1]);
  const goal = nearest(g, to[0], to[1]);
  if (start < 0 || goal < 0) return null;
  const n = g.w * g.h;
  const FAR = 0x7fffffff;
  const dist = new Int32Array(n).fill(FAR);
  const prev = new Int32Array(n).fill(-1);
  // Dijkstra over a ring of buckets: step costs are small whole numbers.
  const RING = 128;
  const buckets: number[][] = Array.from({ length: RING }, () => []);
  dist[start] = 0;
  buckets[0]!.push(start);
  let open = 1;
  for (let d = 0; open > 0; d++) {
    const b = buckets[d % RING]!;
    while (b.length) {
      const k = b.pop()!;
      open--;
      if (dist[k]! < d) continue;
      if (k === goal) {
        open = 0;
        break;
      }
      const i = k % g.w;
      const j = (k - i) / g.w;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const a = i + di;
          const c = j + dj;
          if (a < 0 || c < 0 || a >= g.w || c >= g.h) continue;
          const m = c * g.w + a;
          if (!g.cost[m]) continue;
          if (di && dj && (!g.cost[j * g.w + a] || !g.cost[c * g.w + i])) continue;
          const nd = dist[k]! + g.cost[m]! * (di && dj ? 14 : 10);
          if (nd < dist[m]!) {
            dist[m] = nd;
            prev[m] = k;
            buckets[nd % RING]!.push(m);
            open++;
          }
        }
    }
    if (dist[goal]! < d) break;
  }
  if (dist[goal] === FAR) return null;
  const cells: PlanPoint[] = [];
  for (let k = goal; k >= 0; k = prev[k]!) cells.push([g.x0 + (k % g.w) * CELL, g.z0 + Math.floor(k / g.w) * CELL]);
  cells.reverse();
  // Every 0.4 m, then averaged with the neighbours: a walk, not a staircase.
  const pts = cells.filter((_, i) => i % 4 === 0 || i === cells.length - 1);
  const out = pts.map((p) => p);
  for (let pass = 0; pass < 3; pass++)
    for (let i = 1; i < out.length - 1; i++) {
      const p: PlanPoint = [(out[i - 1]![0] + 2 * out[i]![0] + out[i + 1]![0]) / 4, (out[i - 1]![1] + 2 * out[i]![1] + out[i + 1]![1]) / 4];
      if (canWalk(scene, p[0], p[1])) out[i] = p;
    }
  return out;
}
