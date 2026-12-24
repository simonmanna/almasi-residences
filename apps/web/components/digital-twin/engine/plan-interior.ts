import * as THREE from 'three';
import type { Palette, PlanItem, Rect, TourRoom, TourScene } from '../../../lib/digital-twin';
import { roomRects } from '../../../lib/tour-nav';
import { Bucket, pottedPlant, rand } from './geometry';
import { armchair, art, at, basin, bed, books, curtain, diningChair, floorLamp, flowers, globe, nightstand, olive, sofa, stool, wc, type Furnish, type Kit } from './penthouse';

// Furnishes a home from its plan (lib/residence-plans.ts): each piece the
// sheet draws, modelled facing +z in its own frame, then set where it stands.

const DEFAULT: Palette = { sofa: 'boucle', accent: 'olive', soft: 'taupe', bed: 'linen', chair: 'olive', rug: 'rug' };
/** Cabinet and wardrobe doors stop under the ceiling's dropped band. */
const TOP = (H: number) => H - 0.17;

interface Ctx {
  b: Bucket;
  c: Bucket;
  p: Palette;
  H: number;
  seed: number;
}

/** Doors on a run of joinery: shadow gaps between leaves, slim brass pulls. */
function leaves(k: Kit, w: number, z: number, y0: number, y1: number, pull: number | null) {
  const n = Math.max(1, Math.round(w / 0.55));
  const s = w / n;
  for (let i = 0; i <= n; i++) k.box('black', -w / 2 + i * s - 0.003, y0, z - 0.004, -w / 2 + i * s + 0.003, y1, z + 0.002);
  if (pull === null) return;
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + i * s + (i % 2 ? 0.05 : s - 0.05);
    k.box('brass', x - 0.007, pull, z, x + 0.007, pull + 0.42, z + 0.026);
  }
}

function counter(k: Kit, it: PlanItem, { H }: Ctx) {
  const w = it.w / 2;
  const zb = -it.d / 2;
  const zf = it.d / 2;
  k.box('black', -w, 0, zb, w, 0.1, zf - 0.07);
  k.box('veneer', -w, 0.1, zb, w, 0.86, zf - 0.02);
  leaves(k, it.w, zf - 0.02, 0.1, 0.86, null);
  k.box('black', -w, 0.815, zf - 0.024, w, 0.83, zf - 0.014);
  k.box('marble', -w, 0.86, zb, w, 0.9, zf);
  k.box('marble', -w, 0.9, zb, w, 1.48, zb + 0.02);
  if (!it.low) {
    k.box('veneer', -w, 1.5, zb, w, TOP(H), zb + 0.36);
    leaves(k, it.w, zb + 0.36, 1.5, TOP(H), null);
    k.box('led', -w + 0.03, 1.488, zb + 0.28, w - 0.03, 1.5, zb + 0.31);
  }
  if (it.sink !== undefined) {
    const x = it.sink;
    k.box('steel', x - 0.3, 0.898, zb + 0.13, x + 0.3, 0.904, zf - 0.09);
    k.box('black', x - 0.27, 0.9, zb + 0.16, x + 0.27, 0.9055, zf - 0.12);
    k.cyl('brass', [x, 1.07, zb + 0.09], 0.012, 0.014, 0.34, 10);
    k.box('brass', x - 0.01, 1.22, zb + 0.09, x + 0.01, 1.24, zb + 0.27);
  }
  if (it.hob !== undefined) {
    const x = it.hob;
    k.box('black', x - 0.3, 0.9, zb + 0.09, x + 0.3, 0.907, zf - 0.07);
    for (const dx of [-0.14, 0.14])
      for (const dz of [-0.11, 0.11]) {
        const r = new THREE.TorusGeometry(0.075, 0.004, 6, 28);
        r.rotateX(Math.PI / 2);
        r.translate(x + dx, 0.909, dz);
        k.add('steel', r);
      }
    // The oven below, and a slim hood in the wall units.
    k.box('screen', x - 0.29, 0.2, zf - 0.022, x + 0.29, 0.78, zf - 0.008);
    k.box('steel', x - 0.22, 0.7, zf - 0.008, x + 0.22, 0.715, zf + 0.015);
    if (!it.low) k.box('steel', x - 0.3, 1.47, zb, x + 0.3, 1.5, zb + 0.42);
  }
  // Something on the worktop, clear of the sink and the hob.
  const clear = [-w + 0.25, w - 0.25, 0].find((x) => [it.sink, it.hob].every((s) => s === undefined || Math.abs(s - x) > 0.5));
  if (clear !== undefined && it.w > 0.9) {
    k.cyl('ceramic', [clear, 0.99, zb + 0.16], 0.055, 0.065, 0.18, 20);
    for (let i = 0; i < 4; i++) k.cyl('oak', [clear + Math.cos(i * 1.7) * 0.02, 1.13, zb + 0.16 + Math.sin(i * 1.7) * 0.02], 0.007, 0.007, 0.2, 6);
    k.box('oak', clear + 0.1, 0.92, zb + 0.03, clear + 0.34, 1.24, zb + 0.05);
  }
}

function fridge(k: Kit, it: PlanItem, { H }: Ctx) {
  const w = it.w / 2;
  const d = it.d / 2;
  const n = it.w > 1 ? 2 : 1;
  k.box('veneer', -w, 0, -d, w, TOP(H), d - 0.05);
  k.box('steel', -w + 0.015, 0.06, d - 0.05, w - 0.015, 2.06, d - 0.01);
  k.box('black', -w + 0.015, 0.8, d - 0.012, w - 0.015, 0.808, d - 0.006);
  for (let i = 0; i < n; i++) {
    const x = n === 1 ? w - 0.09 : i ? 0.05 : -0.05;
    k.box('steel', x - 0.01, 0.95, d - 0.01, x + 0.01, 1.7, d + 0.03);
  }
  if (n === 2) k.box('black', -0.003, 0.06, d - 0.012, 0.003, 2.06, d - 0.006);
}

/** A closed wardrobe: full-height veneered doors with brass pulls. */
function wardrobe(k: Kit, it: PlanItem, { H }: Ctx) {
  const w = it.w / 2;
  const d = it.d / 2;
  k.box('black', -w + 0.01, 0, -d, w - 0.01, 0.07, d - 0.05);
  k.box('veneer', -w, 0.07, -d, w, TOP(H), d - 0.03);
  leaves(k, it.w, d - 0.03, 0.07, TOP(H), 0.95);
}

const CLOTHES = ['linen', 'taupe', 'olive', 'terracotta', 'duvet', 'sage', 'ink', 'leather'];

/** Open wardrobe joinery: clothes on a rail, folded things above, a strip of light. */
function closet(k: Kit, it: PlanItem, { H, seed }: Ctx) {
  const w = it.w / 2;
  const d = it.d / 2;
  rand(seed);
  k.box('veneer', -w, 0, -d, w, 0.09, d);
  k.box('veneer', -w, 0.09, -d, w, TOP(H), -d + 0.02);
  k.box('veneer', -w, 2.42, -d, w, TOP(H), d);
  const n = Math.max(1, Math.round(it.w / 0.95));
  const bay = it.w / n;
  for (let i = 0; i <= n; i++) {
    const x = Math.min(w - 0.02, Math.max(-w, -w + i * bay - 0.01));
    k.box('veneer', x, 0.09, -d, x + 0.02, 2.42, d);
  }
  for (let i = 0; i < n; i++) {
    const x0 = -w + i * bay + 0.03;
    const x1 = -w + (i + 1) * bay - 0.03;
    k.box('veneer', x0, 2.08, -d, x1, 2.1, d);
    k.box('led', x0, 2.068, d - 0.05, x1, 2.078, d - 0.035);
    k.box('brass', x0, 1.94, -0.01, x1, 1.96, 0.01);
    for (let x = x0 + 0.03; x < x1 - 0.05; x += 0.062) {
      const len = 0.75 + rand() * 0.42;
      k.rounded(CLOTHES[Math.floor(rand() * 7)]!, [x + 0.02, 1.92 - len / 2, 0], [0.042, len, it.d * 0.68], 0.018);
    }
    for (let s = 0; s < 2; s++) {
      const x = x0 + (x1 - x0) * (0.28 + s * 0.44);
      k.rounded('leather', [x, 0.15, 0.03], [0.24, 0.1, 0.27], 0.03);
      let y = 2.1;
      for (let f = 0; f < 3; f++) k.rounded(CLOTHES[(i * 3 + s * 2 + f) % 6]!, [x, (y += 0.055), 0], [0.3, 0.05, 0.32], 0.02);
    }
  }
}

/** Low drawers under a window or along a wall, with a few things on top. */
function dresser(k: Kit, it: PlanItem, { seed }: Ctx) {
  const w = it.w / 2;
  const d = it.d / 2;
  k.box('black', -w + 0.03, 0, -d, w - 0.03, 0.08, d - 0.05);
  k.box('veneer', -w, 0.08, -d, w, 0.78, d - 0.02);
  leaves(k, it.w, d - 0.02, 0.08, 0.78, null);
  for (const y of [0.31, 0.54]) k.box('black', -w, y - 0.003, d - 0.024, w, y + 0.003, d - 0.016);
  k.box('marbleDark', -w, 0.78, -d, w, 0.81, d);
  flowers(k, w * 0.5, 0.81, 0, seed);
  books(k, -w * 0.4, 0.81, 0);
}

/** Pantry shelving with jars and boxes. */
function shelves(k: Kit, it: PlanItem, { seed, H }: Ctx) {
  const w = it.w / 2;
  const d = it.d / 2;
  rand(seed);
  for (const x of [-w, w - 0.02]) k.box('oak', x, 0, -d, x + 0.02, TOP(H), d);
  k.box('oak', -w, 0, -d, w, TOP(H), -d + 0.015);
  for (const y of [0.1, 0.55, 0.95, 1.35, 1.75, 2.15]) {
    k.box('oak', -w, y, -d, w, y + 0.025, d);
    k.box('led', -w + 0.03, y - 0.008, d - 0.04, w - 0.03, y - 0.002, d - 0.03);
    for (let x = -w + 0.14; x < w - 0.1; x += 0.17 + rand() * 0.1) {
      const h = 0.12 + rand() * 0.14;
      const r = rand();
      if (r < 0.4) k.cyl('ceramic', [x, y + 0.025 + h / 2, 0], 0.055, 0.055, h, 16);
      else if (r < 0.7) k.cyl('terracotta', [x, y + 0.025 + h / 2, 0], 0.05, 0.05, h, 16);
      else k.rounded('rug', [x, y + 0.025 + h / 2, 0], [0.13, h, 0.18], 0.015);
    }
  }
}

/** The home bar: lit bottle shelves over a marble counter. */
function bar(k: Kit, it: PlanItem, { seed, H }: Ctx) {
  const w = it.w / 2;
  const d = it.d / 2;
  rand(seed);
  k.box('black', -w, 0, -d, w, 0.1, d - 0.06);
  k.box('veneer', -w, 0.1, -d, w, 0.96, d - 0.02);
  leaves(k, it.w, d - 0.02, 0.1, 0.96, null);
  k.box('marbleDark', -w, 0.96, -d, w, 1.0, d);
  k.box('veneer', -w, 1.0, -d, w, TOP(H), -d + 0.03);
  k.box('mirror', -w + 0.1, 1.1, -d + 0.03, w - 0.1, 2.4, -d + 0.036);
  for (const y of [1.42, 1.86, 2.28]) {
    k.box('veneer', -w, y, -d, w, y + 0.03, -d + 0.3);
    k.box('led', -w + 0.04, y - 0.01, -d + 0.05, w - 0.04, y - 0.002, -d + 0.065);
    if (y > 2.2) continue;
    for (let x = -w + 0.14; x < w - 0.1; x += 0.13 + rand() * 0.07) {
      const h = 0.2 + rand() * 0.06;
      const key = rand() > 0.35 ? 'bottle' : 'brass';
      k.cyl(key, [x, y + 0.03 + h / 2, -d + 0.17], 0.036, 0.038, h, 14);
      k.cyl(key, [x, y + 0.03 + h + 0.035, -d + 0.17], 0.012, 0.018, 0.08, 10);
    }
  }
  for (let i = 0; i < 6; i++) k.cyl('clearGlass', [-0.5 + i * 0.12, 1.07, 0.06], 0.036, 0.03, 0.13, 14);
}

function island(k: Kit, it: PlanItem, ctx: Ctx) {
  const w = it.w / 2;
  const d = it.d / 2;
  k.box('black', -w + 0.08, 0, -d + 0.05, w - 0.08, 0.09, d - 0.05);
  k.box('marble', -w, 0, -d, -w + 0.05, 0.9, d);
  k.box('marble', w - 0.05, 0, -d, w, 0.9, d);
  k.box('veneer', -w + 0.05, 0.09, -d + 0.03, w - 0.05, 0.9, d - 0.06);
  k.box('marble', -w, 0.9, -d, w, 0.945, d);
  k.cyl('ceramic', [-w * 0.45, 0.985, 0], 0.17, 0.11, 0.075, 32);
  for (let i = 0; i < 5; i++) k.sphere('terracotta', [-w * 0.45 + Math.cos(i * 1.3) * 0.075, 1.03, Math.sin(i * 1.3) * 0.075], 0.04, [1, 1, 1], 14);
  flowers(k, w * 0.5, 0.945, -d * 0.25, ctx.seed);
}

/** Fluted media wall, a floating console and the screen. */
function tv(k: Kit, it: PlanItem, { H }: Ctx) {
  const w = it.w / 2;
  const zb = -it.d / 2;
  const pw = w + 0.18;
  k.box('veneer', -pw, 0.07, zb, pw, TOP(H), zb + 0.02);
  for (let x = -pw; x < pw - 0.03; x += 0.062) k.box('veneer', x, 0.07, zb + 0.02, x + 0.036, TOP(H), zb + 0.042);
  k.box('led', -pw - 0.012, 0.07, zb, -pw, TOP(H), zb + 0.012);
  k.box('led', pw, 0.07, zb, pw + 0.012, TOP(H), zb + 0.012);
  k.box('veneer', -w, 0.26, zb + 0.04, w, 0.54, it.d / 2);
  k.box('marbleDark', -w, 0.54, zb + 0.04, w, 0.56, it.d / 2 + 0.01);
  k.box('led', -w + 0.05, 0.25, zb + 0.06, w - 0.05, 0.26, it.d / 2 - 0.06);
  const s = Math.min(0.74, w * 0.88);
  k.box('frame', -s, 0.98, zb + 0.045, s, 0.98 + s * 1.13, zb + 0.075);
  k.box('screen', -s + 0.012, 0.992, zb + 0.075, s - 0.012, 0.968 + s * 1.13, zb + 0.079);
  k.cyl('ceramic', [w - 0.2, 0.68, 0], 0.06, 0.08, 0.24, 24);
  k.sphere('bronze', [w - 0.42, 0.63, 0.02], 0.07, [1, 1, 1], 20);
  books(k, -w + 0.3, 0.56, 0);
}

function shower(k: Kit, it: PlanItem, ctx: Ctx, open: { left: boolean; right: boolean }) {
  const w = it.w / 2;
  const d = it.d / 2;
  k.box('marbleDark', -w, 0.004, -d, w, 0.02, d);
  k.box('steel', -0.3, 0.02, -d + 0.08, 0.3, 0.024, -d + 0.13);
  // A fixed screen over most of the open side; step in past its end.
  const x1 = it.w > 1.2 ? w - 0.62 : w - it.w * 0.42;
  k.box('clearGlass', -w, 0.02, d - 0.012, x1, 2.1, d);
  k.box('brass', -w, 2.1, d - 0.016, w, 2.12, d + 0.004);
  k.box('brass', x1 - 0.008, 0.02, d - 0.014, x1 + 0.008, 2.1, d + 0.002);
  if (open.left) k.box('clearGlass', -w, 0.02, -d, -w + 0.012, 2.1, d);
  if (open.right) k.box('clearGlass', w - 0.012, 0.02, -d, w, 2.1, d);
  const top = ctx.H - 0.16;
  k.cyl('brass', [0, 2.2, -d + 0.36], 0.13, 0.13, 0.012, 36);
  k.cyl('brass', [0, (2.2 + top) / 2, -d + 0.36], 0.01, 0.01, top - 2.2, 8);
  k.box('brass', -0.05, 1.05, -d, 0.05, 1.15, -d + 0.03);
  k.box('black', w * 0.25, 1.25, -d, w * 0.25 + 0.28, 1.265, -d + 0.09);
  k.cyl('ceramic', [w * 0.25 + 0.08, 1.35, -d + 0.045], 0.026, 0.026, 0.17, 14);
  k.cyl('bottle', [w * 0.25 + 0.18, 1.34, -d + 0.045], 0.024, 0.024, 0.15, 14);
}

function vanity(k: Kit, it: PlanItem) {
  const w = it.w / 2;
  const d = it.d / 2;
  k.box('veneer', -w, 0.36, -d, w, 0.8, d - 0.02);
  k.box('black', -w, 0.575, d - 0.024, w, 0.581, d - 0.016);
  k.box('led', -w + 0.04, 0.348, -d + 0.05, w - 0.04, 0.358, d - 0.08);
  k.box('marble', -w, 0.8, -d, w, 0.84, d);
  basin(k, 0, 0.84, 0.03);
  k.cyl('brass', [0, 0.98, -d + 0.07], 0.011, 0.013, 0.28, 10);
  k.box('brass', -0.009, 1.105, -d + 0.07, 0.009, 1.12, -d + 0.2);
  const m = Math.max(0.3, w - 0.02);
  k.box('led', -m - 0.012, 1.13, -d + 0.02, m + 0.012, 2.11, -d + 0.026);
  k.box('mirror', -m, 1.142, -d + 0.026, m, 2.098, -d + 0.034);
  if (it.w > 0.62) {
    k.cyl('ceramic', [w - 0.09, 0.9, -d + 0.1], 0.03, 0.03, 0.12, 14);
    k.rounded('duvet', [-w + 0.12, 0.87, -d + 0.15], [0.17, 0.06, 0.22], 0.02);
  }
}

function washer(k: Kit, it: PlanItem, { H }: Ctx) {
  const w = it.w / 2;
  const d = it.d / 2;
  k.rounded('ceramic', [0, 0.44, 0], [it.w - 0.02, 0.86, it.d - 0.03], 0.015);
  const ring = new THREE.TorusGeometry(0.17, 0.022, 10, 36);
  ring.translate(0, 0.42, d - 0.012);
  k.add('steel', ring);
  const door = new THREE.CircleGeometry(0.16, 32);
  door.translate(0, 0.42, d - 0.006);
  k.add('screen', door);
  k.box('black', -w + 0.05, 0.76, d - 0.016, w - 0.05, 0.82, d - 0.01);
  k.box('marble', -w, 0.88, -d, w, 0.91, d);
  k.box('veneer', -w, 1.5, -d, w, TOP(H), -d + 0.34);
  k.rounded('duvet', [0, 0.95, -0.05], [0.34, 0.07, 0.3], 0.025);
  k.rounded('linen', [0, 1.02, -0.05], [0.32, 0.06, 0.28], 0.025);
}

function dining(k: Kit, it: PlanItem, { b, c, p, H, seed }: Ctx) {
  const r = it.w / 2;
  k.cyl('veneer', [0, 0.735, 0], r, r - 0.012, 0.035, 72);
  k.cyl('bronze', [0, 0.37, 0], 0.05 + r * 0.06, 0.08 + r * 0.16, 0.7, 40);
  k.cyl('bronze', [0, 0.012, 0], r * 0.52, r * 0.52, 0.024, 48);
  const n = it.n ?? 4;
  // Chairs stand clear of one another on a small table.
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (n === 4 ? 0 : Math.PI / n);
    const q = r + 0.17;
    diningChair(at(b, it.x + Math.sin(a) * q, it.z + Math.cos(a) * q, a + Math.PI), p.chair);
    k.cyl('ceramic', [Math.sin(a) * (r - 0.19), 0.758, Math.cos(a) * (r - 0.19)], 0.125, 0.115, 0.01, 32);
    k.cyl('duvet', [Math.sin(a) * (r - 0.19), 0.766, Math.cos(a) * (r - 0.19)], 0.085, 0.08, 0.008, 28);
    const e = a + 0.5;
    k.cyl('clearGlass', [Math.sin(e) * (r - 0.2), 0.81, Math.cos(e) * (r - 0.2)], 0.033, 0.027, 0.11, 14);
  }
  flowers(k, 0, 0.753, 0, seed);
  rand(seed);
  const globes = r > 0.9 ? 7 : r > 0.55 ? 4 : 1;
  for (let i = 0; i < globes; i++) {
    const a = i * 2.4;
    const q = globes === 1 ? 0 : 0.16 + (i / globes) * r * 0.45;
    globe(c, it.x + Math.cos(a) * q, 1.86 + (globes === 1 ? 0 : rand() * 0.3), it.z + Math.sin(a) * q, globes === 1 ? 0.19 : 0.1 + rand() * 0.035, H);
  }
}

function bistro(k: Kit, it: PlanItem, { b, p, seed }: Ctx) {
  k.cyl('teak', [0, 0.72, 0], 0.3, 0.3, 0.03, 40);
  k.cyl('bronze', [0, 0.36, 0], 0.025, 0.035, 0.7, 12);
  k.cyl('bronze', [0, 0.01, 0], 0.19, 0.19, 0.02, 32);
  const along = Math.abs(Math.sin(it.ry)) > 0.5;
  for (const s of [-1, 1]) {
    const x = it.x + (along ? 0 : s * 0.55);
    const z = it.z + (along ? s * 0.55 : 0);
    diningChair(at(b, x, z, Math.atan2(it.x - x, it.z - z)), p.soft);
  }
  flowers(k, 0, 0.735, 0, seed);
}

function planter(b: Bucket, it: PlanItem, seed: number) {
  const [x0, z0, x1, z1] = it.solid![0]!;
  b.box('stone', x0, 0, z0, x1, 0.46, z1);
  rand(seed);
  const along = x1 - x0 > z1 - z0;
  const len = along ? x1 - x0 : z1 - z0;
  for (let u = 0.12; u < len - 0.06; u += 0.17) {
    const g = new THREE.IcosahedronGeometry(0.13 + rand() * 0.07, 2);
    const p = g.attributes.position!;
    for (let i = 0; i < p.count; i++) {
      const j = 1 + 0.16 * Math.sin(p.getX(i) * 53 + p.getY(i) * 41 + p.getZ(i) * 47 + u * 9);
      p.setXYZ(i, p.getX(i) * j, p.getY(i) * j * (0.9 + rand() * 0.02), p.getZ(i) * j);
    }
    g.computeVertexNormals();
    const off = (rand() - 0.5) * 0.1;
    g.translate(along ? x0 + u : (x0 + x1) / 2 + off, 0.52 + rand() * 0.1, along ? (z0 + z1) / 2 + off : z0 + u);
    b.add(rand() > 0.86 ? 'flower' : 'hedge', g);
  }
}

function frontDoor(k: Kit, it: PlanItem) {
  const w = it.w / 2;
  k.box('black', -w - 0.03, 0, 0, w + 0.03, 2.33, 0.02);
  k.box('veneer', -w, 0.01, 0.01, w, 2.3, 0.045);
  // A main leaf and a slim side leaf, as the plans draw the pair.
  const split = w - it.w * 0.24;
  k.box('black', split - 0.004, 0.01, 0.04, split + 0.004, 2.3, 0.048);
  k.box('brass', split - 0.11, 0.78, 0.045, split - 0.085, 1.72, 0.09);
}

// ─── The whole home ──────────────────────────────────────────────────────

const touching = (a: Rect, b: Rect, m = 0.02) => a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;

/** Marble on the walls of a bathroom, up to the ceiling band and round its doors and windows. */
function cladBath(b: Bucket, scene: TourScene, room: TourRoom, H: number) {
  const t = 0.014;
  const [x0, z0, x1, z1] = room.rect;
  const edges = [
    { alongX: true, at: z0, s: 1, lo: x0, hi: x1 },
    { alongX: true, at: z1, s: -1, lo: x0, hi: x1 },
    { alongX: false, at: x0, s: 1, lo: z0, hi: z1 },
    { alongX: false, at: x1, s: -1, lo: z0, hi: z1 },
  ];
  for (const e of edges) {
    const strip: Rect = e.alongX ? [e.lo, e.at - 0.14, e.hi, e.at + 0.14] : [e.at - 0.14, e.lo, e.at + 0.14, e.hi];
    const put = (lo: number, hi: number, y0: number, y1: number) => {
      if (hi - lo < 0.01) return;
      const a = Math.min(e.at, e.at + e.s * t);
      if (e.alongX) b.box('marble', lo, y0, a, hi, y1, a + t);
      else b.box('marble', a, y0, lo, a + t, y1, hi);
    };
    const gaps: { lo: number; hi: number; y0: number; y1: number }[] = [];
    for (const d of scene.doors) if (touching(d, strip, 0)) gaps.push({ lo: (e.alongX ? d[0] : d[1]) - 0.02, hi: (e.alongX ? d[2] : d[3]) + 0.02, y0: 0, y1: 2.46 });
    for (const f of scene.facade) {
      const r: Rect = [Math.min(f.from[0], f.to[0]) - 0.02, Math.min(f.from[1], f.to[1]) - 0.02, Math.max(f.from[0], f.to[0]) + 0.02, Math.max(f.from[1], f.to[1]) + 0.02];
      if (touching(r, strip, 0)) gaps.push({ lo: e.alongX ? r[0] : r[1], hi: e.alongX ? r[2] : r[3], y0: 1.2, y1: 2.45 });
    }
    gaps.sort((p, q) => p.lo - q.lo);
    let cur = e.lo;
    for (const g of gaps) {
      put(cur, Math.max(cur, g.lo), 0.006, H - 0.16);
      put(Math.max(g.lo, e.lo), Math.min(g.hi, e.hi), g.y1, H - 0.16);
      if (g.y0 > 0) put(Math.max(g.lo, e.lo), Math.min(g.hi, e.hi), 0.006, g.y0);
      cur = Math.max(cur, g.hi);
    }
    put(cur, e.hi, 0.006, H - 0.16);
  }
}

export const furnishPlan: Furnish = ({ b, c, root, mats, scene, lights }) => {
  const H = scene.ceiling;
  const p = scene.palette ?? DEFAULT;
  const items = scene.items ?? [];
  items.forEach((it, i) => {
    const k = at(b, it.x, it.z, it.ry);
    const ctx: Ctx = { b, c, p, H, seed: 31 + i * 17 };
    switch (it.kind) {
      case 'bed': {
        // The kit's bed starts at its headboard; the plan's is centred.
        const hb = at(b, it.x - Math.sin(it.ry) * (it.d / 2), it.z - Math.cos(it.ry) * (it.d / 2), it.ry);
        hb.rounded(p.rug, [0, 0.014, it.d * 0.72], [it.w + 1.0, 0.014, it.d * 0.9], 0.006);
        bed(hb, it.w, 2.0, p.bed, false);
        hb.rounded(p.accent, [0, 0.655, 1.62], [it.w + 0.08, 0.03, 0.5], 0.014);
        for (const s of [-1, 1]) {
          const nx = s * (it.w / 2 + 0.31);
          const c0 = Math.cos(it.ry);
          const s0 = Math.sin(it.ry);
          const bx = it.x - s0 * (it.d / 2);
          const bz = it.z - c0 * (it.d / 2);
          nightstand(at(b, bx + nx * c0 + 0.23 * s0, bz - nx * s0 + 0.23 * c0, it.ry));
          const g = [bx + nx * c0 + 0.24 * s0, bz - nx * s0 + 0.24 * c0] as const;
          lights.push({ p: [g[0], 1.15, g[1]], intensity: 0.9, distance: 3 });
        }
        break;
      }
      case 'sofa': {
        sofa(k, it.w, p.sofa);
        if (it.chaise) {
          const x = it.chaise * (it.w / 2 - 0.45);
          k.rounded(p.sofa, [x, 0.24, 0.84], [0.9, 0.3, 0.78], 0.06);
          k.rounded(p.sofa, [x - it.chaise * 0.06, 0.46, 0.84], [0.74, 0.15, 0.78], 0.06);
          k.box('black', x - 0.38, 0, 0.45, x + 0.38, 0.08, 1.16);
          k.rounded(p.accent, [x - it.chaise * 0.05, 0.555, 0.95], [0.62, 0.03, 0.42], 0.014);
        }
        for (const [x, key, tilt] of [[-it.w / 2 + 0.42, p.accent, 0.1], [-it.w / 2 + 0.82, p.soft, -0.08], [it.w / 2 - 0.44, p.accent, -0.1]] as const) k.rounded(key, [x, 0.75, -0.08 + tilt * 0.3], [0.46, 0.44, 0.15], 0.075);
        const fx = Math.sin(it.ry);
        const fz = Math.cos(it.ry);
        const rug = at(b, it.x + fx * 1.35, it.z + fz * 1.35, it.ry);
        rug.rounded(p.rug, [0, 0.013, 0], [it.w + 0.5, 0.014, 2.5], 0.006);
        break;
      }
      case 'armchair': armchair(k, p.soft, p.accent); break;
      case 'coffee':
        k.cyl('marbleDark', [0, 0.36, 0], 0.42, 0.42, 0.04, 64);
        k.cyl('bronze', [0, 0.17, 0], 0.2, 0.26, 0.34, 40);
        books(k, -0.08, 0.38, -0.12);
        k.cyl('bronze', [0.18, 0.41, 0.12], 0.1, 0.06, 0.05, 28);
        flowers(k, -0.14, 0.38, 0.18, ctx.seed);
        break;
      case 'dining': dining(k, it, ctx); lights.push({ p: [it.x, 1.75, it.z], intensity: 3, distance: 6 }); break;
      case 'tv': tv(k, it, ctx); break;
      case 'counter': counter(k, it, ctx); break;
      case 'fridge': fridge(k, it, ctx); break;
      case 'island': {
        island(k, it, ctx);
        const n = it.n ?? 0;
        for (let s = 0; s < n; s++) {
          const x = (s - (n - 1) / 2) * Math.min(0.62, it.w / n);
          const c0 = Math.cos(it.ry);
          const s0 = Math.sin(it.ry);
          const z = it.d / 2 + 0.2;
          stool(at(b, it.x + x * c0 + z * s0, it.z - x * s0 + z * c0, it.ry + Math.PI));
        }
        for (const s of [-0.3, 0.3]) globe(c, it.x + s * it.w * Math.cos(it.ry), 1.9, it.z - s * it.w * Math.sin(it.ry), 0.13, H);
        break;
      }
      case 'wardrobe': wardrobe(k, it, ctx); break;
      case 'closet': closet(k, it, ctx); break;
      case 'dresser': dresser(k, it, ctx); break;
      case 'shelves': shelves(k, it, ctx); break;
      case 'bar': bar(k, it, ctx); break;
      case 'shower': {
        // Glass on a side only where no wall stands.
        const probe = (s: number): Rect => {
          const x = it.x + s * (it.w / 2 + 0.06) * Math.cos(it.ry);
          const z = it.z - s * (it.w / 2 + 0.06) * Math.sin(it.ry);
          return [x - 0.02, z - 0.02, x + 0.02, z + 0.02];
        };
        const walled = (s: number) => scene.partitions.some((q) => touching(q, probe(s))) || scene.facade.some((f) => touching([Math.min(f.from[0], f.to[0]) - 0.1, Math.min(f.from[1], f.to[1]) - 0.1, Math.max(f.from[0], f.to[0]) + 0.1, Math.max(f.from[1], f.to[1]) + 0.1], probe(s)));
        shower(k, it, ctx, { left: !walled(-1), right: !walled(1) });
        break;
      }
      case 'vanity': vanity(k, it); lights.push({ p: [it.x + Math.sin(it.ry) * 0.5, 1.9, it.z + Math.cos(it.ry) * 0.5], intensity: 1.8, distance: 4 }); break;
      case 'wc': wc(at(b, it.x - Math.sin(it.ry) * (it.d / 2), it.z - Math.cos(it.ry) * (it.d / 2), it.ry)); break;
      case 'washer': washer(k, it, ctx); break;
      case 'frontdoor': frontDoor(k, it); break;
      case 'plant': pottedPlant(b, i % 2 ? 'potWhite' : 'potDark', 'leaf', it.x, 0, it.z, it.h ?? 1.3, ctx.seed); break;
      case 'olive': olive(b, it.x, it.z, 0.72, ctx.seed); break;
      case 'lamp': floorLamp(at(b, 0, 0), it.x, it.z); lights.push({ p: [it.x, 1.6, it.z], intensity: 1.2, distance: 4 }); break;
      case 'bistro': bistro(k, it, ctx); break;
      case 'planter': planter(b, it, ctx.seed); break;
      case 'art': art(root, mats, [it.x + Math.sin(it.ry) * 0.03, 1.62, it.z + Math.cos(it.ry) * 0.03], it.w, it.w * 0.72, it.ry, i); break;
    }
  });

  // Curtains drawn back at either end of every tall window, on the room's side.
  const spans: { alongX: boolean; at: number; lo: number; hi: number }[] = [];
  for (const f of scene.facade) {
    if (f.kind === 'high') continue;
    const alongX = f.from[1] === f.to[1];
    const at0 = alongX ? f.from[1] : f.from[0];
    const lo = alongX ? Math.min(f.from[0], f.to[0]) : Math.min(f.from[1], f.to[1]);
    const hi = alongX ? Math.max(f.from[0], f.to[0]) : Math.max(f.from[1], f.to[1]);
    const joined = spans.find((s) => s.alongX === alongX && s.at === at0 && (Math.abs(s.hi - lo) < 0.03 || Math.abs(s.lo - hi) < 0.03));
    if (joined) {
      joined.lo = Math.min(joined.lo, lo);
      joined.hi = Math.max(joined.hi, hi);
    } else spans.push({ alongX, at: at0, lo, hi });
  }
  const indoors = (x: number, z: number) => scene.rooms.find((r) => !r.outdoor && roomRects(r).some(([a, q, d, e]) => x > a && x < d && z > q && z < e));
  for (const s of spans) {
    if (s.hi - s.lo < 1.2) continue;
    const mid = (s.lo + s.hi) / 2;
    for (const sign of [1, -1]) {
      const off = s.at + sign * 0.17;
      const room = s.alongX ? indoors(mid, off + sign * 0.2) : indoors(off + sign * 0.2, mid);
      if (!room || room.floor) continue;
      for (const u of [s.lo + 0.22, s.hi - 0.22]) {
        // Not behind a wardrobe or a worktop.
        const spot: Rect = s.alongX ? [u - 0.2, off - 0.05, u + 0.2, off + 0.05] : [off - 0.05, u - 0.2, off + 0.05, u + 0.2];
        if (items.some((it) => it.tall && it.solid?.some((q) => touching(q, spot)))) continue;
        curtain(b, mats, root, s.alongX ? u : off, s.alongX ? off : u, 0.46, s.alongX ? 0 : Math.PI / 2, H);
      }
    }
  }

  for (const r of scene.rooms) {
    const [x0, z0, x1, z1] = r.rect;
    const w = x1 - x0;
    const d = z1 - z0;
    if (r.outdoor) {
      for (const [a, q, e, f] of roomRects(r)) {
        // A timber soffit under the balcony above.
        c.box('walnut', a, H + 0.02, q, e, H + 0.08, f);
        const n = Math.max(1, Math.round(Math.max(e - a, f - q) / 1.8));
        for (let i = 0; i < n; i++) {
          const g = new THREE.CircleGeometry(0.045, 20);
          g.rotateX(Math.PI / 2);
          const t = (i + 0.5) / n;
          g.translate(e - a > f - q ? a + (e - a) * t : (a + e) / 2, H + 0.015, e - a > f - q ? (q + f) / 2 : q + (f - q) * t);
          c.add('downlight', g);
        }
      }
      lights.push({ p: [(x0 + x1) / 2, 2.4, (z0 + z1) / 2], intensity: 2, distance: 6 });
      continue;
    }
    if (r.floor === 'marble') cladBath(b, scene, r, H);
    const n = Math.max(w, d) > 5.2 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      lights.push({
        p: [w >= d ? x0 + w * t : (x0 + x1) / 2, 2.45, w >= d ? (z0 + z1) / 2 : z0 + d * t],
        intensity: Math.min(5, 1.6 + (w * d) / n / 4),
        distance: 7,
      });
    }
  }
};
