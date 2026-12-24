/**
 * Works out the best view of every room in every home and writes it to
 * lib/residence-views.json. Run from apps/web after changing
 * lib/residence-plans.ts:
 *
 *   npx tsx scripts/bake-tour-views.ts
 */
import { writeFileSync } from 'node:fs';
import { modelSlotsForLevel } from '@avida/types';
import type { PlanItem, Point, Rect, TourRoom, TourScene } from '../lib/digital-twin';
import { planScene } from '../lib/residence-plans';
import { canWalk, inRect, roomRects } from '../lib/tour-nav';

// ─── Where to stand ──────────────────────────────────────────────────────

/** Does the segment cross the rectangle? */
function crosses(ax: number, az: number, bx: number, bz: number, [x0, z0, x1, z1]: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dz, az - z0], [dz, z1 - az]] as const) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

interface ViewSubject {
  x: number;
  z: number;
  weight: number;
}

/**
 * The view of a room that takes in the most of it: stand anywhere a visitor
 * can, turn any way, and keep the pose that sees the most floor, furniture and
 * glass at a comfortable distance.
 */
/** Everywhere a visitor can reach from the hub of the home, on a 0.1 m grid: a view from behind the sofa is no use. */
function reachable(scene: TourScene): (x: number, z: number) => boolean {
  const [x0, z0, x1, z1] = scene.bounds;
  const w = Math.ceil((x1 - x0) * 10);
  const h = Math.ceil((z1 - z0) * 10);
  const free = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) free[j * w + i] = canWalk(scene, x0 + i / 10, z0 + j / 10, 0.23) ? 1 : 0;
  let best: Set<number> = new Set();
  const done = new Set<number>();
  for (let s = 0; s < free.length; s++) {
    if (!free[s] || done.has(s)) continue;
    const part = new Set([s]);
    const queue = [s];
    while (queue.length) {
      const k = queue.pop()!;
      for (const m of [k - 1, k + 1, k - w, k + w]) if (free[m] && !part.has(m)) { part.add(m); queue.push(m); }
    }
    part.forEach((k) => done.add(k));
    if (part.size > best.size) best = part;
  }
  return (x, z) => best.has(Math.round((z - z0) * 10) * w + Math.round((x - x0) * 10));
}

function bestView(scene: TourScene, rects: readonly Rect[], tall: readonly Rect[], subjects: readonly ViewSubject[], reach: (x: number, z: number) => boolean, uprights: readonly PlanItem[]): { position: Point; target: Point } | null {
  const blockers = [...scene.partitions, ...tall];
  const area = rects.reduce((s, [a, b, c, d]) => s + (c - a) * (d - b), 0);
  const step = area > 14 ? 0.4 : 0.2;
  const seen: ViewSubject[] = [...subjects];
  for (const [a, b, c, d] of rects)
    for (let x = a + 0.2; x < c; x += area > 14 ? 0.7 : 0.4) for (let z = b + 0.2; z < d; z += area > 14 ? 0.7 : 0.4) seen.push({ x, z, weight: 0.35 });
  const half = Math.cos(0.66);
  let best: { score: number; x: number; z: number; a: number } | null = null;
  for (const [a, b, c, d] of rects)
    for (let x = a + 0.24; x <= c - 0.2; x += step)
      for (let z = b + 0.24; z <= d - 0.2; z += step) {
        if (!canWalk(scene, x, z, 0.235) || !reach(x, z)) continue;
        const vis = seen
          .map((s) => ({ s, dx: s.x - x, dz: s.z - z, l: Math.hypot(s.x - x, s.z - z) }))
          .filter(({ s, l }) => l > (area < 6 ? 0.5 : 0.75) && !blockers.some((r) => !inRect(s.x, s.z, r) && crosses(x, z, s.x, s.z, r)));
        for (let k = 0; k < 24; k++) {
          const t = (k / 24) * Math.PI * 2;
          const ux = Math.sin(t);
          const uz = Math.cos(t);
          let score = 0;
          for (const { s, dx, dz, l } of vis) {
            const f = (dx * ux + dz * uz) / l;
            if (f < half) continue;
            // Things read best from two to five metres, near the middle of the frame.
            score += s.weight * Math.min(1, l / 2.2) * (0.6 + 0.4 * ((f - half) / (1 - half)));
          }
          // A lamp or a plant at arm's length hides the room behind it.
          for (const i of uprights) {
            const l = Math.hypot(i.x - x, i.z - z);
            if (l < 2.4 && ((i.x - x) * ux + (i.z - z) * uz) / l > 0.45) score *= Math.max(0.2, l / 2.4);
          }
          if (!best || score > best.score) best = { score, x, z, a: t };
        }
      }
  if (!best) return null;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const { x, z, a } = best;
  const ahead = Math.max(1.6, Math.min(4, Math.sqrt(area)));
  return { position: [r2(x), 1.55, r2(z)], target: [r2(x + Math.sin(a) * ahead), area > 9 ? 1.12 : 1.05, r2(z + Math.cos(a) * ahead)] };
}

/** What is worth looking at, beside the room itself. */
const WEIGHT: Partial<Record<PlanItem['kind'], number>> = {
  bed: 9, sofa: 8, dining: 7, island: 6, counter: 5, bar: 6, tv: 4, vanity: 4, shower: 3, bistro: 3, closet: 3, shelves: 5, frontdoor: 5, washer: 3, olive: 1.5, plant: 0.5, art: 1,
};

function viewOf(scene: TourScene, room: TourRoom, reach: (x: number, z: number) => boolean) {
  const rects = roomRects(room);
  const items = scene.items ?? [];
  const within = (x: number, z: number, m = 0.15) => rects.some(([a, b, c, d]) => x > a - m && x < c + m && z > b - m && z < d + m);
  const subjects: ViewSubject[] = items.filter((i) => within(i.x, i.z)).map((i) => ({ x: i.x, z: i.z, weight: WEIGHT[i.kind] ?? 1.5 }));
  for (const f of scene.facade) {
    const x = (f.from[0] + f.to[0]) / 2;
    const z = (f.from[1] + f.to[1]) / 2;
    if (f.kind !== 'high' && within(x, z, 0.25)) subjects.push({ x, z, weight: room.outdoor ? 0.5 : 4 });
  }
  // A balcony is for its outlook.
  if (room.outdoor)
    for (const [a, b, c, d] of scene.rails ?? []) {
      const x = (a + c) / 2;
      const z = (b + d) / 2;
      for (const [x0, z0, x1, z1] of rects) {
        const nx = Math.min(x1, Math.max(x0, x));
        const nz = Math.min(z1, Math.max(z0, z));
        if (Math.hypot(nx - Math.min(c, Math.max(a, nx)), nz - Math.min(d, Math.max(b, nz))) < 0.3) subjects.push({ x: Math.min(c, Math.max(a, nx)), z: Math.min(d, Math.max(b, nz)), weight: 4 });
      }
    }
  return bestView(scene, rects, items.filter((i) => i.tall).flatMap((i) => i.solid ?? []), subjects, reach, items.filter((i) => i.kind === 'lamp' || i.kind === 'plant'));
}

const homes = new Map<string, TourScene>();
for (const level of [0, 1, 2, 3, 4])
  for (const slot of modelSlotsForLevel(level)) {
    const s = planScene(slot.key, level);
    if (s) homes.set(s.id, s);
  }
const lines = [...homes.values()].map((s) => {
  const reach = reachable(s);
  const rooms = s.rooms.map((r) => {
    const v = viewOf(s, r, reach);
    if (!v) console.warn(`${s.id}: nowhere to stand in ${r.id}`);
    return `    ${JSON.stringify(r.id)}: ${JSON.stringify(v ? [...v.position, ...v.target] : null)}`;
  });
  return `  ${JSON.stringify(s.id)}: {\n${rooms.join(',\n')}\n  }`;
});
writeFileSync('lib/residence-views.json', `{\n${lines.join(',\n')}\n}\n`);
console.log(`${homes.size} homes`);
