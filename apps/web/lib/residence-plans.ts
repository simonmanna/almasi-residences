/**
 * Every home in the building, traced from the architect's plans
 * (real-estate-design/ALMASI RESIDENCES update.pdf): its walls, doors, windows
 * and balconies, and the furniture as the sheets draw it. Each becomes a
 * TourScene, so every residence has a tour of its own rooms.
 *
 * Figures are the plans': u metres east of grid line A, v metres north of grid
 * line 1 (the street side). Walls are given by their centre line. Scenes are
 * compiled onto the model's grid (x east, z south), which is the building's
 * own, so a home stands exactly where the facade draws it.
 *
 * Where the camera stands in each room is worked out from the plan ahead of
 * time: after moving a wall or a piece of furniture, run
 *   npx tsx scripts/bake-tour-views.ts
 * from apps/web to refresh residence-views.json.
 */

import { MODEL_PLAN_ORIGIN, planRect, resolveModelSlot } from '@avida/types';
import type { FacadeRun, FinishId, Palette, PlanItem, PlanPoint, Rect, TourRoom, TourScene } from './digital-twin';
import VIEWS from './residence-views.json';

type Dir = 'n' | 's' | 'e' | 'w';
type UV = readonly [u0: number, v0: number, u1: number, v1: number];

/**
 * What breaks a wall, between two points along it: `d` an inner doorway, `e`
 * the front door, `g` fixed glass, `s` a glass wall with an open slider, `h` a
 * high bathroom window.
 */
type Opening = readonly ['d' | 'e' | 'g' | 's' | 'h', number, number];
/** `h`: along u at a given v. `v`: along v at a given u. */
type WallSpec = readonly ['h' | 'v', at: number, from: number, to: number, ...Opening[]];

interface RoomSpec {
  id: string;
  name: string;
  detail: string;
  at: UV;
  also?: readonly UV[];
  outdoor?: boolean;
  floor?: string;
}

interface HomeSpec {
  id: string;
  name: string;
  summary: string;
  finish: FinishId;
  palette: Palette;
  /** The enclosed floor, walls included. */
  shell: readonly UV[];
  rooms: readonly RoomSpec[];
  walls: readonly WallSpec[];
  /** Columns and short thick walls the plans fill in black. */
  columns?: readonly UV[];
  /** Glass balustrades, by their line. */
  rails: readonly (readonly ['h' | 'v', at: number, from: number, to: number])[];
  items: readonly PlanItem[];
  start: string;
  arrive: string;
}

const cm = (n: number) => Math.round(n * 100) / 100;
const X = (u: number) => cm(u - MODEL_PLAN_ORIGIN.u);
const Z = (v: number) => cm(MODEL_PLAN_ORIGIN.v - v);
const R = ([u0, v0, u1, v1]: UV): Rect => planRect(u0, v0, u1, v1);
const RY: Record<Dir, number> = { s: 0, e: Math.PI / 2, n: Math.PI, w: -Math.PI / 2 };

// ─── Furniture, as the plans place it ────────────────────────────────────

/** Which way along a piece's own x axis a compass direction lies, for a piece facing `f`. */
function side(f: Dir, d: Dir): 1 | -1 {
  const along: Record<Dir, Dir> = { s: 'e', n: 'w', e: 'n', w: 's' };
  return along[f] === d ? 1 : -1;
}

/** A piece `w` wide and `d` deep whose back edge is centred on (u, v), facing `f`. */
function backed(kind: PlanItem['kind'], u: number, v: number, f: Dir, w: number, d: number, extra: Partial<PlanItem> = {}): PlanItem {
  const du = f === 'e' ? d / 2 : f === 'w' ? -d / 2 : 0;
  const dv = f === 'n' ? d / 2 : f === 's' ? -d / 2 : 0;
  const hu = (f === 'n' || f === 's' ? w : d) / 2;
  const hv = (f === 'n' || f === 's' ? d : w) / 2;
  return { kind, x: X(u + du), z: Z(v + dv), ry: RY[f], w, d, solid: [R([u + du - hu, v + dv - hv, u + du + hu, v + dv + hv])], ...extra };
}

/** A piece that fills a rectangle of the plan, facing `f`. */
function fill(kind: PlanItem['kind'], at: UV, f: Dir, extra: Partial<PlanItem> = {}): PlanItem {
  const [u0, v0, u1, v1] = at;
  const alongU = f === 'n' || f === 's';
  return {
    kind,
    x: X((u0 + u1) / 2),
    z: Z((v0 + v1) / 2),
    ry: RY[f],
    w: cm(alongU ? u1 - u0 : v1 - v0),
    d: cm(alongU ? v1 - v0 : u1 - u0),
    solid: [R(at)],
    ...extra,
  };
}

const bed = (u: number, v: number, f: Dir, w = 1.7) =>
  ((b) => {
    // The mattress, and a nightstand each side of the headboard.
    const ns = backed('bed', u, v, f, w + 1.14, 0.46).solid![0]!;
    return { ...b, solid: [b.solid![0]!, ns] };
  })(backed('bed', u, v, f, w, 2.12));

/** Centred on the plan's sofa; `chaise` is the end that runs forward. */
const sofa = (u: number, v: number, f: Dir, L: number, chaise?: Dir): PlanItem => {
  const body: PlanItem = { kind: 'sofa', x: X(u), z: Z(v), ry: RY[f], w: L, d: 0.98 };
  const alongU = f === 'n' || f === 's';
  const solid: Rect[] = [R(alongU ? [u - L / 2, v - 0.49, u + L / 2, v + 0.49] : [u - 0.49, v - L / 2, u + 0.49, v + L / 2])];
  if (!chaise) return { ...body, solid };
  const s = chaise === 'e' || chaise === 'n' ? 1 : -1;
  const c = s * (L / 2 - 0.45);
  const fwd = f === 'e' || f === 'n' ? 1 : -1;
  const [a, b] = [0.49 * fwd, 1.25 * fwd].sort((p, q) => p - q) as [number, number];
  solid.push(R(alongU ? [u + c - 0.45, v + a, u + c + 0.45, v + b] : [u + a, v + c - 0.45, u + b, v + c + 0.45]));
  return { ...body, solid, chaise: side(f, chaise) };
};

const square = (kind: PlanItem['kind'], u: number, v: number, half: number, extra: Partial<PlanItem> = {}): PlanItem => ({
  kind, x: X(u), z: Z(v), ry: 0, w: half * 2, d: half * 2, solid: [R([u - half, v - half, u + half, v + half])], ...extra,
});
const armchair = (u: number, v: number, f: Dir) => square('armchair', u, v, 0.38, { ry: RY[f] });
const coffee = (u: number, v: number) => square('coffee', u, v, 0.42);
/** A round table of radius `r` with its chairs drawn up. */
const dining = (u: number, v: number, r: number, n: number) => square('dining', u, v, r + 0.2, { w: r * 2, d: r * 2, n });
const tv = (u: number, v: number, f: Dir, w = 1.6) => backed('tv', u, v, f, w, 0.36);
const wc = (u: number, v: number, f: Dir) => backed('wc', u, v, f, 0.4, 0.6);
const vanity = (at: UV, f: Dir) => fill('vanity', at, f);
const shower = (at: UV, f: Dir) => fill('shower', at, f);
const washer = (at: UV, f: Dir) => fill('washer', at, f);
const wardrobe = (at: UV, f: Dir) => fill('wardrobe', at, f, { tall: true });
const closet = (at: UV, f: Dir) => fill('closet', at, f, { tall: true });
const dresser = (at: UV, f: Dir) => fill('dresser', at, f);
const shelves = (at: UV, f: Dir) => fill('shelves', at, f, { tall: true });
const bar = (at: UV, f: Dir) => fill('bar', at, f, { tall: true });
const fridge = (at: UV, f: Dir) => fill('fridge', at, f, { tall: true });
/** Base units and a marble top. `sink` and `hob` sit at a plan coordinate along the run; `low` leaves out the wall units. */
const counter = (at: UV, f: Dir, o: { sink?: number; hob?: number; low?: boolean } = {}) => {
  const alongU = f === 'n' || f === 's';
  const mid = alongU ? (at[0] + at[2]) / 2 : (at[1] + at[3]) / 2;
  const sign = side(f, alongU ? 'e' : 'n');
  const pos = (p?: number) => (p === undefined ? undefined : cm((p - mid) * sign));
  return fill('counter', at, f, { sink: pos(o.sink), hob: pos(o.hob), low: o.low });
};
/** A marble island with `n` stools along its `f` side. */
const island = (at: UV, f: Dir, n: number) => {
  const it = fill('island', at, f, { n });
  const [u0, v0, u1, v1] = at;
  const s = n ? 0.42 : 0;
  return { ...it, solid: [R([u0 - (f === 'w' ? s : 0), v0 - (f === 's' ? s : 0), u1 + (f === 'e' ? s : 0), v1 + (f === 'n' ? s : 0)])] };
};
const plant = (u: number, v: number, h = 1.4) => square('plant', u, v, 0.2, { h });
const olive = (u: number, v: number) => square('olive', u, v, 0.26);
const lamp = (u: number, v: number) => square('lamp', u, v, 0.17);
const bistro = (u: number, v: number, along: 'u' | 'v') =>
  fill('bistro', along === 'u' ? [u - 0.85, v - 0.28, u + 0.85, v + 0.28] : [u - 0.28, v - 0.85, u + 0.28, v + 0.85], along === 'u' ? 's' : 'e');
const planter = (at: UV) => fill('planter', at, at[2] - at[0] > at[3] - at[1] ? 's' : 'e');
/** A framed picture at (u, v) on a wall, facing into the room. */
const art = (u: number, v: number, f: Dir, w = 1.1): PlanItem => ({ kind: 'art', x: X(u), z: Z(v), ry: RY[f], w, d: 0.04 });

// ─── Each home its own scheme ────────────────────────────────────────────
// The floors follow the sheets, which tint them home by home; the fabrics are the model's own.

const SAND: Palette = { sofa: 'boucle', accent: 'olive', soft: 'taupe', bed: 'linen', chair: 'olive', rug: 'rug' };
const SAGE: Palette = { sofa: 'linen', accent: 'sage', soft: 'olive', bed: 'sage', chair: 'sage', rug: 'rug' };
const CLAY: Palette = { sofa: 'linen', accent: 'terracotta', soft: 'taupe', bed: 'terracotta', chair: 'leather', rug: 'rug' };
const STONE: Palette = { sofa: 'taupe', accent: 'boucle', soft: 'olive', bed: 'taupe', chair: 'taupe', rug: 'rug' };
const INK: Palette = { sofa: 'boucle', accent: 'ink', soft: 'taupe', bed: 'ink', chair: 'ink', rug: 'rug' };

const BATH = 'marble';

const WEST: HomeSpec = {
  id: 'west',
  name: 'West one-bedroom',
  summary: 'An open living room and kitchen, a bedroom with its own bathroom, a guest WC and an inset west balcony.',
  finish: 'ash',
  palette: SAGE,
  start: 'living',
  arrive: 'balcony',
  shell: [[-2.63, 12.35, 6.8, 17.3], [-0.29, 9.65, 6.8, 12.4]],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'A corner sofa facing the media wall, open to the west balcony.', at: [-0.09, 9.85, 6.6, 12.4] },
    { id: 'kitchen', name: 'Kitchen and dining', detail: 'An L of walnut joinery and a round table for four.', at: [0.98, 12.4, 6.6, 15.38] },
    { id: 'bedroom', name: 'Bedroom', detail: 'A double bed and a full-height west window.', at: [-2.43, 12.65, 0.78, 17.1] },
    { id: 'bathroom', name: 'Bathroom', detail: 'Ensuite to the bedroom, with a walk-in shower.', at: [0.98, 15.58, 3.48, 17.1], floor: BATH },
    { id: 'wc', name: 'Guest WC', detail: 'With the laundry tucked beside the basin.', at: [3.68, 15.58, 5.8, 17.1], floor: BATH },
    { id: 'balcony', name: 'Balcony', detail: 'Set into the facade, facing the evening sun.', at: [-2.45, 9.85, -0.29, 12.3], outdoor: true },
  ],
  walls: [
    ['h', 17.2, -2.53, 6.7],
    ['v', -2.53, 12.5, 17.2, ['g', 13.0, 15.27]],
    ['v', 0.88, 12.5, 17.2, ['d', 14.4, 15.25], ['d', 15.62, 16.4]],
    ['h', 12.5, -0.19, 0.88],
    ['h', 15.48, 0.88, 6.7, ['d', 3.72, 4.48]],
    ['v', 3.58, 15.48, 17.2],
    ['v', 5.9, 15.48, 17.2],
    ['v', 6.7, 9.75, 17.2, ['e', 11.0, 12.07]],
    ['h', 9.75, -2.53, 6.7],
    ['v', -0.19, 9.75, 12.5, ['s', 9.95, 12.25]],
  ],
  columns: [[-2.63, 12.35, -0.18, 12.67], [5.95, 12.35, 6.6, 12.67]],
  rails: [['v', -2.55, 9.85, 12.35]],
  items: [
    sofa(4.35, 11.6, 'w', 2.3, 'n'), coffee(2.52, 11.5), armchair(2.45, 12.5, 's'), tv(2.58, 9.85, 'n'), lamp(5.6, 10.1), plant(0.25, 10.15, 1.6),
    dining(2.37, 14.35, 0.5, 4),
    counter([4.55, 14.78, 6.0, 15.38], 's', { sink: 5.5 }), counter([6.0, 13.35, 6.6, 15.38], 'w', { hob: 14.3 }), fridge([6.0, 12.7, 6.6, 13.35], 'w'),
    bed(-0.93, 12.68, 'n', 1.7), plant(-2.1, 16.75, 1.3), art(-0.9, 17.09, 's', 1.3),
    vanity([1.0, 16.6, 1.68, 17.1], 's'), wc(2.1, 17.1, 's'), shower([2.72, 15.6, 3.48, 17.08], 'w'),
    washer([3.7, 16.5, 4.27, 17.1], 's'), vanity([4.3, 16.6, 5.0, 17.1], 's'), wc(5.8, 16.05, 'w'),
    bistro(-1.75, 11.3, 'v'), planter([-2.4, 9.88, -1.0, 10.18]),
    art(1.0, 13.3, 'e', 0.8),
  ],
};

const NORTH_WEST: HomeSpec = {
  id: 'north-west',
  name: 'North-west two-bedroom',
  summary: 'Two ensuite bedrooms, a north-facing living room on a full-width balcony, and a second balcony to the west.',
  finish: 'smoke',
  palette: STONE,
  start: 'living',
  arrive: 'balcony',
  shell: [[-2.2, 22.12, 5.28, 25.0], [-2.2, 24.8, 7.52, 29.82], [-0.53, 18.62, 5.28, 22.32], [-2.2, 17.1, 6.78, 19.35]],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'Full-height glass to the north balcony.', at: [1.71, 25, 5.9, 29.62] },
    { id: 'kitchen', name: 'Kitchen', detail: 'One long run of walnut and marble along the wall.', at: [5.9, 25, 7.32, 29.62] },
    { id: 'dining', name: 'Dining', detail: 'A round table between the living room and the hall.', at: [1.71, 22.32, 5.08, 25] },
    { id: 'primary', name: 'Primary bedroom', detail: 'Its own dressing hall, bathroom and door to the balcony.', at: [-2, 25, 1.51, 29.62], also: [[0.1, 22.32, 1.51, 25]] },
    { id: 'ensuite', name: 'Primary bathroom', detail: 'Marble, a corner shower and a window to the west.', at: [-2, 22.32, -0.1, 24.8], floor: BATH },
    { id: 'bedroom', name: 'Second bedroom', detail: 'Opens onto its own inset balcony.', at: [-0.33, 18.82, 3.49, 22.12], also: [[1.19, 17.3, 3.49, 18.82]] },
    { id: 'bathroom', name: 'Second bathroom', detail: 'Ensuite to the second bedroom.', at: [-2, 17.3, 0.99, 18.62], floor: BATH },
    { id: 'hall', name: 'Entrance hall', detail: 'The front door, off the gallery.', at: [3.69, 18.82, 5.08, 22.32] },
    { id: 'wc', name: 'Guest WC', detail: 'With the laundry.', at: [3.69, 17.3, 6.58, 18.62], floor: BATH },
    { id: 'balcony', name: 'North balcony', detail: 'Eight and a half metres of it, off the living room and the primary bedroom.', at: [-2, 29.82, 6.45, 31.2], outdoor: true },
    { id: 'balcony-west', name: 'West balcony', detail: 'The second bedroom’s own.', at: [-2.05, 19.35, -0.53, 22.12], outdoor: true },
  ],
  walls: [
    ['v', -2.1, 22.22, 29.72, ['h', 23.2, 24.0]],
    ['h', 29.72, -2.1, 7.42, ['g', -2.0, -0.41], ['s', 0.41, 1.4], ['s', 1.75, 5.75]],
    ['v', 6.55, 29.72, 31.3],
    ['v', 1.61, 22.22, 29.72, ['d', 22.95, 23.9]],
    ['v', 7.42, 24.9, 29.72],
    ['h', 24.9, 5.18, 7.42],
    ['v', 5.18, 18.72, 24.9, ['e', 18.95, 20.0]],
    ['h', 24.9, -2.1, 0, ['d', -1.0, -0.2]],
    ['v', 0, 22.22, 24.9],
    ['h', 22.22, -2.1, 3.59, ['d', 2.61, 3.45]],
    ['v', 3.59, 17.2, 22.22],
    ['v', -0.43, 18.72, 22.22, ['s', 19.42, 21.66]],
    ['h', 19.25, -2.1, -0.43],
    ['h', 18.72, -2.1, 1.09],
    ['v', 1.09, 17.2, 18.72, ['d', 17.78, 18.52]],
    ['v', -2.1, 17.2, 19.25, ['h', 17.85, 18.5]],
    ['h', 17.2, -2.1, 6.68],
    ['h', 18.72, 3.59, 6.68, ['d', 3.73, 4.47]],
    ['v', 6.68, 17.2, 18.72],
  ],
  columns: [[-0.41, 29.55, 0.41, 29.88], [5.75, 29.55, 6.6, 29.88]],
  rails: [['h', 31.25, -2.1, 6.55], ['v', -2.1, 29.82, 31.25], ['v', -2.1, 19.35, 22.12]],
  items: [
    sofa(4.24, 26.25, 'n', 2.3, 'e'), coffee(3.5, 28.1), armchair(4.95, 28.35, 'w'), tv(1.71, 28.0, 'e'), lamp(5.65, 26.1), plant(2.05, 29.3, 1.6), plant(5.7, 29.3, 1.3),
    counter([6.7, 25.95, 7.32, 29.6], 'w', { sink: 28.6, hob: 27.1 }), fridge([6.7, 25.3, 7.32, 25.95], 'w'),
    dining(3.2, 24.0, 0.5, 4),
    bed(1.5, 27.63, 'w', 1.75), wardrobe([-2, 25.05, -1.42, 26.68], 'e'), wardrobe([0.14, 22.34, 1.47, 22.9], 'n'), plant(-1.7, 29.25, 1.2),
    vanity([-2, 24.15, -1.48, 24.78], 'e'), wc(-2, 23.68, 'e'), shower([-2, 22.34, -1.1, 23.2], 'e'),
    bed(1.12, 22.12, 's', 1.7), wardrobe([1.2, 17.32, 3.47, 17.85], 'n'), art(3.48, 20.4, 'w', 1.2),
    shower([-2, 17.32, -1.2, 18.6], 'e'), wc(-0.56, 17.3, 'n'), vanity([0.05, 17.3, 0.75, 17.8], 'n'),
    art(3.7, 20.9, 'e', 0.9),
    washer([4.46, 17.3, 5.05, 17.9], 'n'), vanity([5.08, 17.3, 5.8, 17.8], 'n'), wc(6.58, 18.2, 'w'),
    planter([-1.9, 30.88, 0.2, 31.18]), bistro(4.6, 30.75, 'u'), olive(6.05, 30.8),
    planter([-2.02, 19.4, -1.7, 20.7]),
  ],
};

const NORTH_EAST: HomeSpec = {
  id: 'north-east',
  name: 'North-east two-bedroom',
  summary: 'A glazed bay between two balconies, two ensuite bedrooms at opposite ends, and an island kitchen.',
  finish: 'oak',
  palette: SAND,
  start: 'living',
  arrive: 'balcony',
  shell: [[7.32, 24.8, 24.52, 29.82], [12.31, 23.13, 23.13, 25.0], [14.0, 29.7, 18.52, 31.4]],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'A glazed bay that steps out between the two balconies.', at: [12.51, 26.1, 18.0, 29.62], also: [[14.2, 29.62, 18.32, 31.2]] },
    { id: 'dining', name: 'Dining', detail: 'A table for six beside the north-east balcony.', at: [18.0, 26.13, 20.58, 29.62] },
    { id: 'kitchen', name: 'Kitchen', detail: 'An island with stools, and tall storage on the east side.', at: [14.22, 23.33, 18.31, 26.1] },
    { id: 'hall', name: 'Entrance hall', detail: 'The front door, off the gallery.', at: [12.51, 23.33, 14.02, 26.1] },
    { id: 'primary', name: 'Primary bedroom', detail: 'On the corner, with a wardrobe wall and its own bathroom.', at: [20.78, 25.6, 24.32, 29.62], also: [[23.13, 25.03, 24.32, 25.6]] },
    { id: 'ensuite', name: 'Primary bathroom', detail: 'A corner shower and an east window.', at: [20.78, 23.33, 22.93, 25.4], floor: BATH },
    { id: 'bedroom', name: 'Second bedroom', detail: 'At the quiet west end, on the balcony.', at: [7.52, 25, 10.7, 29.62] },
    { id: 'bathroom', name: 'Second bathroom', detail: 'Ensuite to the second bedroom.', at: [10.9, 26.63, 12.31, 29.15], floor: BATH },
    { id: 'wc', name: 'Guest WC', detail: 'Off the dining room.', at: [18.51, 23.33, 20.5, 24.73], floor: BATH },
    { id: 'balcony', name: 'North balcony', detail: 'Shared by the living room and the second bedroom.', at: [7.55, 29.82, 14.0, 31.2], outdoor: true },
    { id: 'balcony-east', name: 'Corner balcony', detail: 'Wraps the primary bedroom from north to east.', at: [18.52, 29.82, 25.2, 31.2], also: [[24.52, 25.0, 25.2, 29.82]], outdoor: true },
  ],
  walls: [
    ['v', 7.42, 24.9, 31.3],
    ['h', 29.72, 7.42, 14.1, ['s', 7.81, 10.68], ['g', 12.62, 13.9]],
    ['v', 14.1, 29.72, 31.3, ['g', 30.3, 31.2]],
    ['h', 31.3, 14.1, 18.42, ['g', 14.4, 18.2]],
    ['v', 18.42, 29.72, 31.3, ['g', 29.9, 31.2]],
    ['h', 29.72, 18.42, 24.42, ['s', 18.55, 20.2], ['g', 21.0, 22.87]],
    ['h', 24.9, 7.42, 12.41],
    ['v', 10.8, 24.9, 29.72, ['d', 25.48, 26.35], ['d', 26.75, 27.5]],
    ['v', 12.41, 26.0, 29.72],
    ['h', 26.53, 10.8, 12.41],
    ['h', 29.25, 10.8, 12.41],
    ['v', 12.41, 23.23, 24.9],
    ['h', 23.23, 12.41, 23.03, ['e', 12.64, 13.7]],
    ['v', 14.12, 23.23, 25.1],
    ['v', 18.41, 23.23, 26.03],
    ['h', 26.03, 18.41, 19.6],
    ['h', 24.83, 18.41, 20.64, ['d', 18.6, 19.37]],
    ['v', 20.68, 23.23, 29.72, ['d', 25.63, 26.42]],
    ['v', 24.42, 24.93, 29.72],
    ['h', 24.93, 23.03, 24.42],
    ['h', 25.5, 20.68, 23.03, ['d', 20.82, 21.5]],
    ['v', 23.03, 23.23, 25.5, ['h', 23.55, 24.3]],
  ],
  columns: [[13.93, 29.5, 14.25, 30.3], [20.2, 29.55, 21.0, 29.88], [22.87, 29.5, 23.2, 30.2], [14.0, 24.3, 14.25, 25.1], [20.5, 24.3, 20.8, 25.1]],
  rails: [['h', 31.25, 7.45, 14.1], ['h', 31.25, 18.5, 25.25], ['v', 25.25, 24.9, 31.25], ['h', 24.95, 24.5, 25.25]],
  items: [
    sofa(16.5, 27.65, 'w', 2.5, 's'), coffee(14.93, 27.9), armchair(14.92, 29.1, 's'), tv(12.51, 28.25, 'e'), lamp(16.75, 29.25), plant(14.6, 30.8, 1.6), plant(17.9, 30.8, 1.3),
    dining(19.25, 27.75, 0.6, 6),
    island([15.4, 24.75, 16.42, 25.38], 'n', 2), fridge([14.24, 23.35, 14.85, 23.95], 'n'),
    counter([14.85, 23.35, 17.72, 23.95], 'n', { hob: 16.05, sink: 17.2 }), wardrobe([17.72, 23.35, 18.31, 26.0], 'w'),
    art(12.52, 24.2, 'e', 0.8),
    bed(24.32, 27.4, 'w', 1.75), wardrobe([20.79, 27.07, 21.37, 29.15], 'e'), plant(23.95, 25.3, 1.2),
    vanity([21.62, 24.88, 22.3, 25.4], 's'), wc(22.43, 23.33, 'n'), shower([20.79, 23.35, 21.62, 24.2], 'n'),
    bed(7.52, 27.5, 'e', 1.75), wardrobe([7.55, 25.02, 9.8, 25.6], 'n'), plant(10.35, 29.3, 1.3), art(10.69, 28.4, 'w', 1),
    shower([10.92, 28.35, 12.29, 29.13], 's'), wc(12.31, 27.95, 'w'), vanity([11.8, 26.66, 12.31, 27.3], 'w'),
    wc(20.5, 24.25, 'w'), vanity([18.75, 23.33, 19.6, 23.83], 'n'),
    planter([7.6, 30.88, 9.6, 31.18]), bistro(11.8, 30.75, 'u'), olive(13.5, 30.85),
    bistro(20.4, 30.8, 'u'), planter([22.2, 30.88, 24.6, 31.18]),
  ],
};

const EAST: HomeSpec = {
  id: 'east',
  name: 'East one-bedroom',
  summary: 'A nine-metre living room from kitchen to balcony, a bedroom suite and a guest WC.',
  finish: 'ash',
  palette: CLAY,
  start: 'living',
  arrive: 'balcony',
  shell: [[14.0, 18.6, 23.15, 23.33], [14.0, 15.45, 23.15, 18.8]],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'Glass to the east balcony and the morning sun.', at: [18.5, 18.82, 22.95, 23.13] },
    { id: 'kitchen', name: 'Kitchen and dining', detail: 'A long marble run and a round table for four.', at: [14.2, 18.82, 18.5, 23.13] },
    { id: 'hall', name: 'Entrance hall', detail: 'Coats by the front door.', at: [14.2, 17.36, 17.33, 18.82] },
    { id: 'bedroom', name: 'Bedroom', detail: 'Full-height glass to the east, and its own bathroom.', at: [19.15, 15.65, 22.95, 18.55] },
    { id: 'bathroom', name: 'Bathroom', detail: 'Ensuite, with a shower across the end.', at: [17.53, 15.65, 18.95, 18.6], floor: BATH },
    { id: 'wc', name: 'Guest WC', detail: 'With the laundry.', at: [15.08, 15.65, 17.33, 17.16], floor: BATH },
    { id: 'balcony', name: 'Balcony', detail: 'Seven metres, off the living room and the bedroom.', at: [23.15, 15.65, 24.4, 22.4], outdoor: true },
  ],
  walls: [
    ['v', 14.1, 15.55, 23.23, ['e', 17.4, 18.28]],
    ['h', 23.23, 14.1, 23.05],
    ['v', 23.05, 15.55, 23.23, ['g', 15.75, 18.1], ['s', 19.0, 22.45]],
    ['h', 18.7, 17.43, 23.05, ['d', 22.05, 22.88]],
    ['v', 17.43, 15.55, 18.7],
    ['v', 19.05, 15.55, 18.7, ['d', 17.55, 18.32]],
    ['h', 17.26, 14.1, 17.43, ['d', 16.53, 17.27]],
    ['v', 14.98, 15.55, 17.26],
    ['h', 15.55, 14.1, 24.4],
    ['h', 22.5, 23.05, 24.4],
  ],
  columns: [[19.2, 18.55, 21.95, 18.87]],
  rails: [['v', 24.45, 15.55, 22.5]],
  items: [
    sofa(19.15, 21.03, 'e', 2.3, 's'), coffee(21.28, 21.5), armchair(21.45, 20.0, 'n'), tv(20.4, 23.13, 's'), lamp(18.95, 22.5), plant(22.6, 22.75, 1.6),
    counter([14.2, 20.35, 14.8, 23.1], 'e', { sink: 22.5, hob: 21.6 }), fridge([14.2, 19.75, 14.85, 20.35], 'e'), counter([14.2, 18.6, 14.8, 19.75], 'e'),
    counter([14.8, 22.5, 16.6, 23.1], 's', {}), dining(16.6, 20.6, 0.5, 4),
    wardrobe([14.96, 17.38, 16.4, 17.9], 'n'),
    bed(21.12, 15.65, 'n', 1.6), wardrobe([19.15, 15.67, 19.72, 17.4], 'e'), art(20.6, 18.54, 's', 1.2),
    vanity([17.53, 17.65, 18.05, 18.35], 'e'), wc(17.53, 16.95, 'e'), shower([17.55, 15.67, 18.93, 16.43], 'n'),
    wc(15.08, 16.7, 'e'), vanity([15.35, 15.65, 16.1, 16.15], 'n'), washer([16.7, 15.67, 17.3, 16.25], 'n'),
    bistro(24.1, 20.6, 'v'), planter([24.05, 16.0, 24.38, 18.0]), olive(24.05, 22.0),
  ],
};

const EAST_MID: HomeSpec = {
  id: 'east-mid',
  name: 'East one-bedroom, south of centre',
  summary: 'A kitchen of its own, a living and dining room on the balcony, and a bedroom suite.',
  finish: 'oak',
  palette: INK,
  start: 'living',
  arrive: 'balcony',
  shell: [[14.0, 8.75, 23.15, 15.65]],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'A corner sofa facing the media wall, open to the east balcony.', at: [18.6, 8.95, 22.95, 12.4] },
    { id: 'dining', name: 'Dining', detail: 'A round table for four.', at: [16.53, 8.95, 18.6, 12.4] },
    { id: 'kitchen', name: 'Kitchen', detail: 'A separate galley in walnut and marble.', at: [14.2, 12.4, 16.33, 15.45] },
    { id: 'hall', name: 'Entrance hall', detail: 'The front door, off the gallery.', at: [14.2, 10.65, 16.53, 12.4] },
    { id: 'bedroom', name: 'Bedroom', detail: 'Reached through its own lobby, with glass to the east.', at: [19.17, 12.65, 22.95, 15.45], also: [[16.53, 12.6, 19.17, 13.75]] },
    { id: 'bathroom', name: 'Bathroom', detail: 'Ensuite to the bedroom.', at: [16.53, 13.95, 18.97, 15.45], floor: BATH },
    { id: 'wc', name: 'Guest WC', detail: 'With the laundry.', at: [14.2, 8.95, 16.33, 10.45], floor: BATH },
    { id: 'balcony', name: 'Balcony', detail: 'Off the living room, along the east face.', at: [23.15, 9.65, 24.4, 15.45], outdoor: true },
  ],
  walls: [
    ['v', 14.1, 8.85, 15.55, ['e', 10.65, 11.68]],
    ['h', 15.55, 14.1, 24.4],
    ['v', 16.43, 12.5, 15.55],
    ['h', 13.85, 16.43, 19.07],
    ['v', 19.07, 13.85, 15.55, ['d', 14.0, 14.76]],
    ['h', 12.5, 16.43, 23.05, ['d', 16.6, 17.45]],
    ['h', 10.55, 14.1, 16.43, ['d', 15.5, 16.27]],
    ['v', 16.43, 8.85, 10.55],
    ['h', 8.85, 14.1, 23.05],
    ['v', 23.05, 8.85, 15.55, ['s', 9.6, 12.2], ['g', 12.65, 14.9]],
    ['h', 9.55, 23.05, 24.4],
  ],
  columns: [[19.2, 12.35, 21.9, 12.68]],
  rails: [['v', 24.45, 9.55, 15.55]],
  items: [
    sofa(19.6, 11.08, 'e', 2.3, 'n'), coffee(21.37, 10.65), armchair(21.7, 11.85, 's'), tv(21.23, 8.95, 'n'), plant(22.6, 9.3, 1.5),
    dining(17.6, 10.45, 0.45, 4),
    counter([14.2, 12.75, 14.8, 15.4], 'e', { sink: 14.9, hob: 13.7 }), fridge([14.2, 12.12, 14.85, 12.75], 'e'),
    art(16.32, 13.9, 'w', 0.9),
    bed(21.07, 15.45, 's', 1.75), art(16.54, 13.2, 'e', 0.7), plant(22.6, 13.0, 1.2),
    shower([16.55, 14.5, 17.45, 15.43], 's'), wc(17.88, 15.45, 's'), vanity([18.25, 14.95, 18.95, 15.45], 's'),
    wc(14.2, 9.98, 'e'), vanity([14.4, 8.95, 15.2, 9.45], 'n'), washer([15.72, 8.97, 16.31, 9.55], 'n'),
    bistro(24.1, 11.6, 'v'), planter([24.05, 13.0, 24.38, 15.2]), olive(24.05, 9.98),
  ],
};

const southEastItems = (kitchen: readonly PlanItem[]): PlanItem[] => [
  sofa(17.6, 1.45, 'w', 2.5, 's'), coffee(16.0, 1.73), armchair(16.02, 3.0, 's'), tv(13.59, 1.85, 'e'), lamp(17.85, 3.1), plant(13.95, 0.55, 1.6), plant(18.05, 3.45, 1.1),
  dining(15.4, 4.75, 0.6, 6),
  ...kitchen,
  washer([15.82, 8.17, 16.42, 8.77], 's'),
  wc(14.85, 8.5, 's'), vanity([14.2, 6.65, 14.7, 7.4], 'e'),
  closet([17.07, 3.92, 19.05, 4.5], 'n'), closet([18.88, 5.85, 20.5, 6.4], 's'), closet([19.92, 4.75, 20.5, 5.85], 'w'),
  shower([21.7, 5.5, 22.58, 6.4], 'w'), wc(22.6, 5.05, 'w'), vanity([22.08, 3.92, 22.6, 4.6], 'w'),
  bed(22.6, 1.8, 'w', 1.75), plant(18.95, 0.5, 1.3), art(18.59, 2.2, 'e', 1.3), 
  bed(10.2, 0.75, 'e', 1.7), wardrobe([10.22, 2.65, 11.87, 3.2], 's'), plant(13.0, -0.35, 1.2), art(13.38, 1.6, 'w', 1.2),
  shower([10.22, 5.03, 11.66, 5.8], 's'), wc(10.2, 4.5, 'e'), vanity([10.2, 3.45, 10.7, 4.05], 'e'),
  art(12.6, 5.13, 'n', 0.9),
  bistro(16.6, -1.35, 'u'), planter([18.6, -1.92, 20.6, -1.62]), planter([13.8, -1.92, 15.0, -1.62]), olive(22.15, -1.5),
  planter([10.4, -1.92, 12.2, -1.62]),
];

const SOUTH_EAST: HomeSpec = {
  id: 'south-east',
  name: 'South-east two-bedroom',
  summary: 'A primary suite with dressing room, a second ensuite bedroom, and twelve metres of balcony over the street.',
  finish: 'smoke',
  palette: SAND,
  start: 'living',
  arrive: 'balcony',
  shell: [[10.0, -0.1, 22.8, 6.63], [10.0, -0.9, 13.59, -0.1], [14.0, 6.5, 22.8, 8.97]],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'Four metres of glass onto the street-side balcony.', at: [13.59, 0.12, 18.38, 3.7] },
    { id: 'dining', name: 'Dining', detail: 'A table for six between living room and kitchen.', at: [13.59, 3.7, 16.87, 6.43] },
    { id: 'kitchen', name: 'Kitchen', detail: 'Joinery along the north wall, stools at the island, a service balcony beyond.', at: [16.8, 6.72, 21.18, 8.77], also: [[16.87, 5.8, 18.6, 6.72]] },
    { id: 'hall', name: 'Entrance hall', detail: 'The front door, off the gallery.', at: [11.88, 5.12, 13.59, 6.43] },
    { id: 'primary', name: 'Primary bedroom', detail: 'Two windows to the south, and a dressing room behind.', at: [18.58, 0.12, 22.6, 3.7] },
    { id: 'dressing', name: 'Dressing room', detail: 'Open wardrobes on three sides.', at: [17.07, 3.9, 20.5, 5.6], also: [[18.86, 5.6, 20.5, 6.43]] },
    { id: 'ensuite', name: 'Primary bathroom', detail: 'A corner shower and an east window.', at: [20.7, 3.9, 22.6, 6.43], floor: BATH },
    { id: 'bedroom', name: 'Second bedroom', detail: 'Steps forward to its own stretch of balcony.', at: [10.2, -0.69, 13.39, 3.22], also: [[11.88, 3.22, 13.39, 4.92]] },
    { id: 'bathroom', name: 'Second bathroom', detail: 'Ensuite to the second bedroom.', at: [10.2, 3.42, 11.68, 5.82], floor: BATH },
    { id: 'wc', name: 'Guest WC', detail: 'By the laundry.', at: [14.2, 6.63, 15.6, 8.5], floor: BATH },
    { id: 'laundry', name: 'Laundry', detail: 'A niche of its own beside the kitchen.', at: [15.8, 6.43, 16.6, 8.77] },
    { id: 'balcony', name: 'Balcony', detail: 'The full width of the home, over the street.', at: [13.6, -1.95, 22.6, -0.12], also: [[10.2, -1.95, 13.6, -0.92]], outdoor: true },
    { id: 'balcony-kitchen', name: 'Service balcony', detail: 'Off the kitchen, behind the screen.', at: [21.38, 7.18, 22.6, 8.77], outdoor: true },
  ],
  walls: [
    ['v', 10.1, -2.0, 6.53],
    ['h', -0.8, 10.1, 13.49, ['s', 10.22, 13.35]],
    ['v', 13.49, -0.8, 5.02, ['d', 3.98, 4.87]],
    ['h', 5.02, 11.78, 13.49],
    ['h', 6.53, 10.1, 15.7, ['e', 12.16, 13.2]],
    ['v', 11.78, 3.32, 6.53, ['d', 3.45, 4.2]],
    ['h', 5.92, 10.1, 11.78],
    ['h', 3.32, 10.1, 11.78],
    ['v', 14.1, 6.53, 8.87],
    ['v', 15.7, 6.53, 8.87, ['d', 6.95, 7.73]],
    ['h', 8.6, 14.1, 15.7],
    ['v', 16.7, 6.85, 8.87],
    ['h', 8.87, 14.1, 22.7],
    ['v', 21.28, 7.08, 8.87, ['d', 7.2, 8.05], ['g', 8.12, 8.75]],
    ['h', 7.08, 20.5, 22.7],
    ['h', 6.53, 18.76, 22.7],
    ['h', 5.7, 16.97, 18.76, ['d', 17.15, 17.95]],
    ['v', 18.76, 5.7, 6.53],
    ['v', 16.97, 3.8, 5.7],
    ['h', 3.8, 16.97, 22.7, ['d', 19.15, 20.15]],
    ['v', 20.6, 3.8, 6.53, ['d', 3.95, 4.7]],
    ['v', 22.7, 0, 7.08, ['h', 4.65, 5.35]],
    ['v', 18.48, 0, 3.8],
    ['h', 0, 13.49, 22.7, ['s', 14.4, 18.3], ['s', 18.65, 20.0], ['g', 20.9, 22.2]],
  ],
  columns: [[13.55, -0.17, 14.4, 0.17], [20.0, -0.17, 20.9, 0.17], [18.65, 6.37, 21.3, 6.7]],
  rails: [['h', -2.03, 10.1, 22.7], ['v', 22.7, -2.03, -0.1], ['v', 22.7, 7.18, 8.77]],
  items: southEastItems([
    fridge([16.82, 8.15, 17.42, 8.77], 's'), counter([17.42, 8.17, 21.15, 8.77], 's', { hob: 18.8, sink: 20.4 }), island([16.82, 6.95, 17.82, 7.5], 's', 2),
  ]),
};

/** The first-floor sheet turns the south-east kitchen round: an L from the west wall, and the island in the middle. */
const SOUTH_EAST_FIRST: HomeSpec = {
  ...SOUTH_EAST,
  id: 'south-east-first',
  items: southEastItems([
    fridge([16.82, 7.12, 17.42, 7.75], 'e'), counter([16.82, 7.75, 17.42, 8.77], 'e'), counter([17.42, 8.17, 21.15, 8.77], 's', { hob: 18.8, sink: 20.4 }),
    island([18.4, 6.92, 19.4, 7.42], 'n', 0),
  ]),
};

const SOUTH_WEST: HomeSpec = {
  id: 'south-west',
  name: 'South-west two-bedroom',
  summary: 'The largest two-bedroom: a primary suite with dressing room, a family kitchen, and balconies south and west.',
  finish: 'oak',
  palette: CLAY,
  start: 'living',
  arrive: 'balcony',
  shell: [[-2.65, -0.1, 10.18, 6.65], [6.58, -0.9, 10.18, -0.1], [-1.23, 6.45, 6.78, 9.82], [-2.65, 6.45, -1.2, 7.23]],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'Four metres of glass onto the south balcony.', at: [1.76, 0.12, 6.58, 3.7] },
    { id: 'dining', name: 'Dining', detail: 'A table for six at the centre of the home.', at: [3.28, 3.7, 6.58, 6.6] },
    { id: 'kitchen', name: 'Kitchen', detail: 'Joinery on three sides, stools at the island, a service balcony beyond.', at: [-1.03, 6.65, 3.47, 9.62] },
    { id: 'hall', name: 'Entrance hall', detail: 'The front door, off the gallery.', at: [3.47, 6.6, 6.58, 7.9] },
    { id: 'primary', name: 'Primary bedroom', detail: 'Two windows to the south, and a dressing room behind.', at: [-2.45, 0.12, 1.56, 3.7] },
    { id: 'dressing', name: 'Dressing room', detail: 'Open wardrobes between bedroom and bathroom.', at: [-0.29, 3.9, 3.08, 6.45] },
    { id: 'ensuite', name: 'Primary bathroom', detail: 'A corner shower and a west window.', at: [-2.45, 3.9, -0.49, 6.45], floor: BATH },
    { id: 'bedroom', name: 'Second bedroom', detail: 'Steps forward to its own stretch of balcony.', at: [6.78, -0.69, 9.98, 3.22], also: [[6.78, 3.22, 8.25, 6.4]] },
    { id: 'bathroom', name: 'Second bathroom', detail: 'Ensuite to the second bedroom.', at: [8.45, 3.42, 9.98, 5.85], floor: BATH },
    { id: 'utility', name: 'Utility', detail: 'Laundry and storage beside the kitchen.', at: [3.67, 7.9, 4.97, 9.62] },
    { id: 'wc', name: 'Guest WC', detail: 'By the front door.', at: [5.17, 8.1, 6.58, 9.62], floor: BATH },
    { id: 'balcony', name: 'Balcony', detail: 'The full width of the home, over the street.', at: [-2.45, -1.95, 6.58, -0.12], also: [[6.58, -1.95, 9.98, -0.92]], outdoor: true },
    { id: 'balcony-kitchen', name: 'Service balcony', detail: 'Off the kitchen, facing west.', at: [-2.45, 7.23, -1.23, 9.62], outdoor: true },
  ],
  walls: [
    ['v', -2.55, 0, 7.13, ['h', 5.05, 5.83]],
    ['h', 9.72, -2.55, 6.68],
    ['v', -1.13, 7.13, 9.72, ['d', 7.3, 8.1], ['g', 8.2, 9.33]],
    ['h', 7.13, -2.55, -0.39],
    ['h', 6.55, -2.55, 3.18, ['d', 2.24, 3.0]],
    ['v', -0.39, 3.8, 6.55, ['d', 3.98, 4.75]],
    ['h', 3.8, -2.55, 3.18, ['d', 0.44, 1.26]],
    ['v', 3.18, 3.8, 6.55],
    ['v', 1.66, 0, 3.8],
    ['h', 0, -2.55, 6.68, ['g', -1.94, -0.62], ['s', 0.24, 1.5], ['s', 1.8, 5.78]],
    ['v', 6.68, -0.9, 9.72, ['d', 4.5, 5.33], ['e', 6.75, 7.8]],
    ['v', 3.57, 8.05, 9.72],
    ['v', 5.07, 8.0, 9.72, ['d', 8.2, 8.98]],
    ['h', 8.0, 5.07, 6.68],
    ['h', 6.53, 6.68, 10.08],
    ['v', 8.35, 3.32, 6.53, ['d', 3.42, 4.18]],
    ['h', 3.32, 8.35, 10.08],
    ['h', 5.95, 8.35, 10.08],
    ['v', 10.08, -2.0, 6.53],
    ['h', -0.79, 6.68, 10.08, ['s', 6.82, 9.92]],
  ],
  columns: [[-0.62, -0.17, 0.24, 0.17], [5.78, -0.17, 6.62, 0.17], [-0.57, 6.23, -0.23, 7.03], [5.78, 6.4, 6.6, 6.7]],
  rails: [['h', -2.03, -2.55, 10.08], ['v', -2.55, -2.03, -0.1], ['v', -2.55, 7.23, 9.62]],
  items: [
    sofa(2.56, 1.45, 'e', 2.5, 's'), coffee(4.13, 1.76), armchair(4.13, 3.0, 's'), tv(6.58, 1.84, 'w'), lamp(2.15, 3.05), plant(6.2, 0.55, 1.6), plant(2.1, 3.45, 1.1),
    dining(4.93, 5.03, 0.6, 6),
    counter([-0.42, 9.02, 2.87, 9.62], 's', { hob: 1.47 }), counter([-1.03, 8.15, -0.42, 9.62], 'e', { sink: 8.7, low: true }),
    counter([2.87, 8.62, 3.47, 9.62], 'w'), fridge([2.87, 8.0, 3.47, 8.62], 'w'), island([1.05, 7.6, 2.08, 8.15], 's', 2),
    washer([4.35, 9.0, 4.95, 9.6], 's'), wardrobe([3.68, 9.02, 4.33, 9.62], 's'),
    wc(5.61, 9.62, 's'), vanity([6.08, 8.12, 6.58, 8.75], 'w'),
    bed(-2.45, 1.81, 'e', 1.75), plant(1.2, 3.4, 1.2), art(1.55, 2.0, 'w', 1.3),
    closet([-0.22, 5.87, 2.12, 6.45], 's'), closet([1.32, 3.92, 3.08, 4.5], 'n'),
    shower([-2.43, 5.6, -1.45, 6.43], 'e'), wc(-2.45, 5.05, 'e'), vanity([-2.45, 3.92, -1.93, 4.6], 'e'),
    bed(9.98, 0.75, 'w', 1.7), closet([7.68, 4.22, 8.25, 6.4], 'w'), plant(7.1, -0.35, 1.2), art(6.79, 2.0, 'e', 1.2),
    shower([8.6, 5.07, 9.96, 5.83], 's'), wc(9.98, 4.5, 'w'), vanity([9.46, 3.44, 9.98, 4.05], 'w'),
    bistro(3.6, -1.35, 'u'), planter([-1.2, -1.92, 0.9, -1.62]), planter([5.0, -1.92, 6.4, -1.62]), olive(-2.05, -1.5), planter([8.0, -1.92, 9.8, -1.62]),
    planter([-2.42, 8.2, -2.1, 9.55]),
  ],
};

const PENTHOUSE_A: HomeSpec = {
  id: 'penthouse-a',
  name: 'Penthouse A, west and south',
  summary: 'The whole west side of the floor: a north living and dining room, a lounge with a home bar, three ensuite bedrooms and five terraces.',
  finish: 'smoke',
  palette: SAND,
  start: 'living',
  arrive: 'balcony-north',
  shell: [
    [-2.2, 25.1, 10.2, 29.8], [4.0, 29.7, 10.2, 31.4], [-0.1, 22.1, 5.28, 25.2], [-2.2, 17.1, 5.28, 22.3], [5.08, 15.38, 6.8, 18.82],
    [-1.23, 7.03, 6.78, 17.3], [-2.65, -0.1, 6.78, 7.23], [6.58, -0.83, 10.2, 6.63],
  ],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'A glazed bay to the north, above the hills.', at: [4.2, 25.0, 10.0, 29.62], also: [[4.2, 29.62, 10.0, 31.2]] },
    { id: 'dining', name: 'Dining', detail: 'A round table for twelve, open to the north terrace.', at: [-2, 25.3, 4.2, 29.62], also: [[0.1, 25.0, 4.2, 25.3]] },
    { id: 'kitchen', name: 'Kitchen', detail: 'An island for three, facing the dining table.', at: [0.1, 22.3, 5.08, 25.0] },
    { id: 'hall', name: 'Entrance hall', detail: 'The front door, and the gallery that joins the two living rooms.', at: [3.68, 15.4, 5.08, 22.3], also: [[3.68, 12.4, 5.95, 15.4], [2.7, 5.35, 6.58, 6.43]] },
    { id: 'lounge', name: 'Lounge and home bar', detail: 'A second living room, with a bar the length of the wall.', at: [-1.03, 7.25, 6.58, 12.4] },
    { id: 'primary', name: 'Primary bedroom', detail: 'Three metres of glass onto the south terrace.', at: [2.7, 0.12, 6.58, 5.15] },
    { id: 'dressing', name: 'Dressing room', detail: 'Wardrobes on every side, on the way to the bathroom.', at: [-2.4, 0.12, 2.5, 2.7], also: [[0.32, 2.7, 2.5, 6.43]] },
    { id: 'ensuite', name: 'Primary bathroom', detail: 'Marble, a wide shower and a west window.', at: [-2.45, 2.9, 0.12, 6.43], floor: BATH },
    { id: 'bedroom', name: 'Second bedroom', detail: 'Facing south, with its own bathroom and terrace.', at: [6.78, -0.63, 9.98, 3.2], also: [[6.78, 3.2, 8.27, 6.43]] },
    { id: 'bathroom', name: 'Second bathroom', detail: 'Ensuite to the second bedroom.', at: [8.47, 3.4, 9.98, 5.77], floor: BATH },
    { id: 'bedroom-west', name: 'West bedroom', detail: 'Glass to the west terrace, and its own bathroom.', at: [-1.03, 12.6, 3.47, 17.1] },
    { id: 'bathroom-west', name: 'West bathroom', detail: 'Ensuite to the west bedroom.', at: [-2, 17.3, 0.8, 18.62], floor: BATH },
    { id: 'chef', name: 'Traditional kitchen', detail: 'A full second kitchen behind the first, with its own terrace.', at: [-2, 19.4, 3.48, 22.1] },
    { id: 'pantry', name: 'Pantry', detail: 'Off the traditional kitchen.', at: [1.0, 17.3, 3.48, 19.2] },
    { id: 'wc', name: 'Guest WC', detail: 'Off the entrance hall.', at: [5.28, 15.58, 6.58, 18.62], floor: BATH },
    { id: 'balcony-north', name: 'North terrace', detail: 'Off the dining room.', at: [-2, 29.82, 4.0, 31.2], outdoor: true },
    { id: 'balcony-west', name: 'West terrace', detail: 'Ten metres behind the fin screen, off the lounge and the west bedroom.', at: [-2.45, 7.23, -1.23, 17.1], outdoor: true },
    { id: 'balcony-south', name: 'South terrace', detail: 'Off the primary bedroom, over the street.', at: [-2.45, -1.95, 6.58, -0.12], outdoor: true },
    { id: 'balcony-bedroom', name: 'Bedroom terrace', detail: 'The second bedroom’s own.', at: [6.78, -1.95, 9.98, -0.83], outdoor: true },
    { id: 'balcony-chef', name: 'Kitchen terrace', detail: 'Off the traditional kitchen, facing west.', at: [-2.05, 22.32, -0.1, 25.1], outdoor: true },
  ],
  walls: [
    ['v', -2.1, 25.2, 29.72],
    ['h', 29.72, -2.1, 4.1, ['s', 0.45, 3.86]],
    ['v', 4.1, 29.72, 31.3],
    ['h', 31.3, 4.1, 10.1, ['g', 4.85, 9.35]],
    ['v', 10.1, 24.9, 31.3],
    ['h', 25.2, -2.1, 0],
    ['v', 0, 22.2, 25.2],
    ['h', 22.2, -2.1, 3.58, ['d', -1.12, -0.25]],
    ['v', 3.58, 12.5, 22.2, ['d', 21.22, 22.08]],
    ['v', -2.1, 17.2, 22.2, ['h', 17.85, 18.5], ['h', 19.6, 21.2]],
    ['h', 19.3, -2.1, 3.58, ['d', 1.08, 1.9]],
    ['v', 0.9, 17.2, 19.3],
    ['h', 18.72, -2.1, 0.9],
    ['h', 17.2, -2.1, 3.58, ['d', -0.04, 0.72]],
    ['h', 24.9, 5.18, 10.1],
    ['v', 5.18, 15.48, 24.9, ['d', 17.78, 18.54], ['e', 18.97, 20.0]],
    ['h', 18.72, 5.18, 6.68],
    ['h', 15.48, 5.18, 6.68],
    ['v', 6.68, -2.0, 18.72, ['d', 5.45, 6.3]],
    ['h', 12.5, -1.13, 3.58, ['d', 2.52, 3.36]],
    ['v', -1.13, 7.13, 17.2, ['s', 7.63, 10.93], ['s', 13.3, 16.6]],
    ['h', 7.13, -2.55, -0.3],
    ['h', 6.53, -2.55, 3.57],
    ['v', 3.57, 6.53, 7.25],
    ['h', 5.25, 2.6, 6.68, ['d', 2.78, 3.63]],
    ['v', 2.6, 0, 6.53, ['d', 4.02, 4.76]],
    ['h', 2.8, -2.55, 0.22],
    ['v', 0.22, 2.8, 6.53, ['d', 4.0, 4.76]],
    ['v', -2.55, 0, 7.13, ['h', 4.7, 5.45]],
    ['h', 0, -2.55, 6.68, ['g', -1.9, -0.6], ['g', 0.3, 1.5], ['s', 2.78, 5.8]],
    ['h', -0.73, 6.68, 10.1, ['s', 6.82, 9.95]],
    ['v', 10.1, -2.0, 6.53],
    ['v', 8.37, 3.3, 6.53, ['d', 3.42, 4.2]],
    ['h', 3.3, 8.37, 10.1],
    ['h', 5.87, 8.37, 10.1],
    ['h', 6.53, 6.68, 10.1],
  ],
  columns: [[-0.41, 29.55, 0.41, 29.88], [5.78, 29.25, 6.58, 29.82], [-1.77, 12.35, -0.16, 12.65], [5.6, 6.4, 6.6, 6.65], [-0.6, -0.17, 0.28, 0.17], [5.8, -0.17, 6.62, 0.17]],
  rails: [['h', 31.25, -2.1, 4.1], ['v', -2.1, 29.82, 31.25], ['v', -2.1, 22.32, 25.1], ['v', -2.5, 7.23, 17.2], ['h', -2.03, -2.55, 10.1], ['v', -2.55, -2.03, -0.1]],
  items: [
    sofa(6.41, 27.35, 'e', 2.5, 'n'), coffee(7.96, 27.05), armchair(8.08, 28.85, 's'), armchair(7.75, 25.75, 'n'), armchair(8.65, 25.75, 'n'), tv(10.0, 27.93, 'w', 1.8),
    lamp(6.5, 25.6), plant(9.6, 30.8, 1.7), plant(4.6, 30.8, 1.5),
    dining(0.53, 27.4, 1.0, 12), plant(-1.65, 29.25, 1.6), art(-1.99, 27.4, 'e', 1.6),
    island([1.33, 24.1, 3.68, 24.72], 'n', 3), counter([0.12, 22.32, 3.05, 22.92], 'n', { sink: 0.6, hob: 2.0 }), fridge([3.05, 22.32, 3.68, 22.94], 'n'),
    art(3.69, 18.2, 'e', 1.2), 
    sofa(0.78, 8.4, 'n', 2.5, 'w'), coffee(1.09, 9.97), armchair(2.35, 9.97, 'w'), tv(1.16, 12.4, 's', 1.8), lamp(2.4, 8.25),
    bar([6.0, 8.3, 6.58, 12.2], 'w'), armchair(4.75, 11.55, 'e'), armchair(4.75, 10.5, 'e'), armchair(4.75, 9.45, 'e'),
    wardrobe([6.0, 12.75, 6.58, 15.35], 'w'), dresser([-0.28, 6.65, 3.45, 7.2], 'n'), plant(-0.7, 12.1, 1.5),
    bed(6.58, 1.77, 'w', 1.9), plant(3.05, 0.5, 1.5), art(2.71, 2.4, 'e', 1.3), lamp(3.1, 3.4),
    closet([0.34, 4.85, 0.9, 6.41], 'e'), closet([1.92, 4.85, 2.48, 6.41], 'w'), closet([1.92, 0.75, 2.48, 3.9], 'w'), closet([-2.43, 0.75, -1.85, 2.68], 'e'),
    dresser([-2.43, 0.13, 2.48, 0.72], 'n'),
    shower([-2.43, 5.55, -0.95, 6.41], 's'), wc(-2.45, 4.36, 'e'), vanity([-0.4, 4.85, 0.12, 5.6], 'w'), plant(-2.1, 3.25, 0.9),
    bed(9.98, 1.6, 'w', 1.75), closet([7.7, 4.25, 8.27, 6.4], 'w'), plant(7.1, -0.3, 1.2), art(6.79, 2.4, 'e', 1.2),
    shower([8.5, 5.05, 9.96, 5.75], 's'), wc(9.98, 4.5, 'w'), vanity([9.46, 3.42, 9.98, 4.05], 'w'),
    bed(3.47, 15.3, 'w', 1.75), wardrobe([-1.0, 12.62, 2.35, 13.2], 'n'), plant(-0.7, 16.8, 1.3),
    shower([-2, 17.32, -1.2, 18.6], 'e'), wc(-0.6, 18.62, 's'), vanity([0.08, 18.12, 0.78, 18.62], 's'),
    counter([-2, 19.42, -1.4, 21.5], 'e', { hob: 20.72, low: true }), counter([-1.4, 19.42, -0.33, 20.02], 'n', { sink: -0.75 }), fridge([-2, 21.5, -1.38, 22.08], 'e'),
    shelves([2.93, 19.43, 3.47, 21.1], 'w'), shelves([1.02, 17.32, 3.46, 17.88], 'n'),
    vanity([6.06, 17.95, 6.58, 18.6], 'w'), wc(6.58, 16.37, 'w'), plant(5.65, 15.95, 0.9),
    bistro(2.6, 30.75, 'u'), planter([-1.9, 30.88, 0.4, 31.18]),
    bistro(-2.15, 9.3, 'v'), planter([-2.42, 11.2, -2.1, 13.2]), olive(-2.15, 16.7),
    bistro(3.2, -1.35, 'u'), planter([-1.4, -1.92, 0.8, -1.62]), olive(6.1, -1.5), olive(-2.05, -1.5),
    planter([8.0, -1.92, 9.8, -1.62]), planter([-2.03, 23.4, -1.72, 25.0]),
  ],
};

const PENTHOUSE_B: HomeSpec = {
  id: 'penthouse-b',
  name: 'Penthouse B, north-east',
  summary: 'A great room across the north face, three ensuite bedrooms in a row, and a terrace the length of the east side.',
  finish: 'chevron',
  palette: STONE,
  start: 'living',
  arrive: 'balcony-east',
  shell: [[10.0, 24.6, 25.35, 29.85], [18.35, 29.7, 23.13, 31.25], [12.33, 21.37, 15.4, 24.9], [14.0, 14.1, 23.13, 25.3]],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'The north-east corner, with a glazed bay to the hills.', at: [18.5, 25.3, 25.15, 29.6], also: [[18.55, 29.6, 22.93, 31.05]] },
    { id: 'dining', name: 'Dining', detail: 'A round table for eight beside the north terrace.', at: [12.53, 26.95, 18.35, 29.65] },
    { id: 'kitchen', name: 'Kitchen', detail: 'Joinery the width of the wall, and an island with stools.', at: [14.2, 24.8, 18.3, 26.95] },
    { id: 'hall', name: 'Entrance hall', detail: 'The front door, off the gallery.', at: [12.53, 21.57, 14.0, 26.95], also: [[10.2, 26.73, 12.53, 27.63]] },
    { id: 'gallery', name: 'Bedroom gallery', detail: 'Leads to the three bedroom suites.', at: [14.2, 14.3, 15.2, 24.6] },
    { id: 'primary', name: 'Primary bedroom', detail: 'Through its own dressing room, onto the east terrace.', at: [18.5, 22.1, 22.93, 25.1] },
    { id: 'dressing', name: 'Dressing room', detail: 'Wardrobes on both sides.', at: [15.4, 20.9, 18.3, 23.03] },
    { id: 'ensuite', name: 'Primary bathroom', detail: 'Marble throughout, with a walk-in shower.', at: [15.4, 23.23, 18.3, 24.6], floor: BATH },
    { id: 'bedroom', name: 'Second bedroom', detail: 'Glass to the east terrace.', at: [18.5, 18.88, 22.93, 21.9], also: [[15.4, 19.53, 18.5, 20.7]] },
    { id: 'bathroom', name: 'Second bathroom', detail: 'Ensuite to the second bedroom.', at: [15.4, 17.88, 18.3, 19.33], floor: BATH },
    { id: 'bedroom3', name: 'Third bedroom', detail: 'The largest of the three, at the quiet south end.', at: [18.5, 14.3, 22.93, 18.52], also: [[15.4, 14.3, 18.5, 16.05]] },
    { id: 'bathroom3', name: 'Third bathroom', detail: 'Ensuite to the third bedroom.', at: [15.4, 16.25, 18.3, 17.68], floor: BATH },
    { id: 'pantry', name: 'Pantry', detail: 'Off the hall, beside the guest WC.', at: [10.2, 25.0, 12.33, 26.53] },
    { id: 'wc', name: 'Guest WC', detail: 'Off the hall.', at: [10.2, 27.83, 12.33, 29.1], floor: BATH },
    { id: 'balcony-north', name: 'North terrace', detail: 'Off the dining room.', at: [10.2, 29.85, 18.35, 31.15], outdoor: true },
    { id: 'balcony-east', name: 'East terrace', detail: 'Ten metres long, shared by the three bedrooms.', at: [23.13, 14.35, 25.15, 25.1], outdoor: true },
    { id: 'balcony-corner', name: 'Corner terrace', detail: 'Off the living room.', at: [23.13, 29.82, 25.15, 31.15], outdoor: true },
  ],
  walls: [
    ['v', 10.1, 24.9, 31.25],
    ['h', 29.75, 10.1, 18.45, ['s', 14.33, 17.76]],
    ['v', 18.45, 29.25, 31.15],
    ['h', 31.15, 18.45, 23.03, ['g', 18.96, 22.9]],
    ['v', 23.03, 29.7, 31.15, ['g', 30.05, 31.05]],
    ['h', 29.72, 23.03, 25.25, ['s', 23.5, 25.05]],
    ['v', 25.25, 25.2, 29.72],
    ['h', 25.2, 18.4, 25.25],
    ['h', 29.2, 10.1, 12.43],
    ['h', 27.73, 10.1, 12.43, ['d', 10.3, 11.13]],
    ['v', 12.43, 27.73, 29.75],
    ['h', 26.63, 10.1, 12.43, ['d', 10.3, 11.13]],
    ['v', 12.43, 21.47, 26.63],
    ['h', 24.9, 10.1, 12.43],
    ['h', 21.47, 12.43, 14.1, ['e', 12.6, 13.6]],
    ['v', 14.1, 14.2, 21.47],
    ['h', 24.7, 14.1, 18.4],
    ['v', 18.4, 23.13, 26.9],
    ['v', 15.3, 14.2, 24.7, ['d', 14.42, 15.3], ['d', 19.8, 20.68], ['d', 21.57, 22.42]],
    ['h', 23.13, 15.3, 18.4, ['d', 17.52, 18.28]],
    ['h', 20.8, 15.3, 18.4],
    ['v', 18.4, 20.8, 22.1],
    ['h', 22.0, 18.4, 23.03],
    ['v', 23.03, 14.2, 25.2, ['s', 14.35, 17.47], ['s', 19.03, 21.6], ['s', 22.15, 24.4]],
    ['h', 19.43, 15.3, 18.4, ['d', 17.52, 18.28]],
    ['h', 17.78, 15.3, 18.4],
    ['h', 16.15, 15.3, 18.4, ['d', 17.48, 18.25]],
    ['v', 18.4, 16.15, 19.6],
    ['h', 18.7, 18.4, 23.03],
    ['h', 14.2, 14.1, 25.2],
  ],
  columns: [[14.0, 24.1, 14.2, 25.43], [20.2, 29.3, 21.0, 29.85], [19.2, 18.55, 21.9, 18.87], [13.98, 29.5, 14.2, 30.3]],
  rails: [['h', 31.2, 10.1, 18.45], ['h', 31.2, 23.03, 25.25], ['v', 25.25, 29.82, 31.2], ['v', 25.25, 14.2, 25.2]],
  items: [
    sofa(20.98, 27.33, 'e', 2.4, 's'), coffee(22.53, 27.63), armchair(22.53, 29.12, 's'), armchair(22.35, 25.85, 'n'), armchair(23.25, 25.85, 'n'), tv(25.15, 27.5, 'w', 1.8),
    lamp(19.6, 28.9), plant(19.0, 30.82, 1.7), plant(22.6, 30.82, 1.4), plant(18.9, 25.7, 1.4),
    dining(15.0, 28.0, 0.75, 8), plant(12.95, 29.25, 1.6), art(12.54, 28.4, 'e', 1.2),
    counter([15.4, 24.82, 18.28, 25.43], 'n', { hob: 16.53, sink: 17.7 }), fridge([14.22, 24.82, 15.4, 25.43], 'n'), island([16.6, 26.2, 18.28, 26.8], 'n', 2),
    art(12.54, 24.0, 'e', 1.0), wardrobe([14.22, 24.1, 15.18, 24.58], 's'),
    bed(20.95, 22.1, 'n', 1.75), plant(18.9, 24.75, 1.2), art(20.8, 25.09, 's', 1.4),
    closet([15.42, 22.45, 17.45, 23.02], 's'), closet([15.42, 20.92, 18.28, 21.48], 'n'),
    shower([15.42, 23.25, 16.15, 24.58], 'e'), wc(16.93, 24.6, 's'), vanity([17.62, 24.1, 18.3, 24.6], 's'),
    bed(20.9, 21.9, 's', 1.75), wardrobe([18.52, 20.75, 19.08, 21.88], 'e'), plant(22.55, 19.3, 1.2),
    shower([15.42, 17.9, 16.15, 19.31], 'e'), wc(16.93, 17.88, 'n'), vanity([17.62, 17.88, 18.3, 18.38], 'n'),
    bed(20.75, 18.52, 's', 1.9), plant(22.55, 14.7, 1.4), armchair(19.2, 14.95, 'n'), art(20.7, 14.31, 'n', 1.4),
    shower([15.42, 16.27, 16.15, 17.66], 'e'), wc(16.93, 17.68, 's'), vanity([17.62, 17.18, 18.3, 17.68], 's'),
    shelves([10.22, 25.02, 12.31, 25.58], 'n'),
    vanity([11.3, 28.6, 12.0, 29.1], 's'), wc(12.33, 28.15, 'w'),
    bistro(16.0, 30.8, 'u'), planter([11.0, 30.85, 13.4, 31.15]), olive(17.9, 30.7),
    bistro(24.4, 20.2, 'v'), planter([24.8, 22.0, 25.12, 24.6]), planter([24.8, 15.0, 25.12, 17.6]), olive(24.75, 18.6),
    planter([23.3, 30.85, 25.0, 31.13]),
  ],
};

const PENTHOUSE_C: HomeSpec = {
  id: 'penthouse-c',
  name: 'Penthouse C, south-east',
  summary: 'A living and dining room ten metres wide on the south terrace, and two ensuite bedrooms on the east.',
  finish: 'oak',
  palette: INK,
  start: 'living',
  arrive: 'balcony-south',
  shell: [[12.57, -0.1, 22.78, 6.0], [12.57, 5.8, 16.23, 8.3], [14.0, 8.1, 16.3, 14.3], [16.03, 5.8, 23.13, 14.3]],
  rooms: [
    { id: 'living', name: 'Living room', detail: 'Glass to the south terrace, a corner sofa and two armchairs.', at: [16.6, 0.12, 22.58, 5.8] },
    { id: 'dining', name: 'Dining', detail: 'A round table for six by the glass.', at: [12.77, 0.12, 16.6, 3.95] },
    { id: 'kitchen', name: 'Kitchen', detail: 'A long marble run, with stools at the island.', at: [12.77, 3.95, 16.03, 8.1] },
    { id: 'hall', name: 'Entrance hall', detail: 'The front door, with pantry and guest WC beside it.', at: [14.2, 8.3, 16.03, 11.35], also: [[14.2, 11.35, 14.98, 12.7]] },
    { id: 'primary', name: 'Primary bedroom', detail: 'Wardrobes on two sides, its own bathroom, and the east terrace.', at: [16.52, 11.25, 19.9, 14.1], also: [[18.05, 10.1, 22.93, 12.4], [16.23, 10.4, 18.05, 11.25]] },
    { id: 'ensuite', name: 'Primary bathroom', detail: 'A corner shower and an east window.', at: [20.07, 12.6, 22.93, 14.1], floor: BATH },
    { id: 'bedroom', name: 'Second bedroom', detail: 'Three metres of glass onto the east terrace.', at: [18.05, 6.6, 22.93, 9.9], also: [[16.23, 6.6, 18.05, 7.53]] },
    { id: 'bathroom', name: 'Second bathroom', detail: 'Ensuite to the second bedroom.', at: [16.23, 7.73, 17.85, 10.17], floor: BATH },
    { id: 'pantry', name: 'Pantry', detail: 'By the front door.', at: [15.18, 11.55, 16.32, 12.7] },
    { id: 'wc', name: 'Guest WC', detail: 'By the front door.', at: [14.2, 12.9, 16.32, 14.1], floor: BATH },
    { id: 'balcony-south', name: 'South terrace', detail: 'Nine metres over the street.', at: [13.6, -1.95, 22.6, -0.12], outdoor: true },
    { id: 'balcony-east', name: 'East terrace', detail: 'Shared by the two bedrooms.', at: [23.13, 6.6, 25.15, 14.1], outdoor: true },
  ],
  walls: [
    ['h', 14.2, 14.1, 25.2],
    ['v', 14.1, 8.2, 14.2, ['e', 8.72, 9.77]],
    ['h', 12.8, 14.1, 16.42, ['d', 14.22, 14.96]],
    ['v', 16.42, 11.45, 14.2],
    ['v', 15.08, 11.45, 12.8, ['d', 11.55, 12.3]],
    ['h', 11.45, 15.08, 16.42],
    ['v', 16.13, 5.9, 11.45, ['d', 6.65, 7.5], ['d', 10.42, 11.3]],
    ['h', 10.27, 16.13, 17.95],
    ['v', 17.95, 7.63, 10.27, ['d', 7.8, 8.57]],
    ['h', 7.63, 16.13, 17.95],
    ['h', 10.0, 17.95, 23.03],
    ['v', 19.97, 12.5, 14.2],
    ['h', 12.5, 19.3, 23.03, ['d', 21.98, 22.75]],
    ['v', 23.03, 6.5, 14.2, ['s', 6.7, 9.85], ['s', 10.15, 12.2], ['h', 12.75, 13.8]],
    ['h', 5.9, 16.13, 22.68],
    ['h', 6.5, 21.4, 25.2],
    ['h', 8.2, 12.67, 15.0],
    ['v', 12.67, 0, 8.2],
    ['h', 4.0, 12.67, 13.4],
    ['v', 22.68, 0, 6.5],
    ['h', 0, 12.67, 22.68, ['s', 14.34, 18.37], ['s', 18.66, 20.0], ['g', 20.85, 22.06]],
    ['v', 13.5, -2.0, 0],
  ],
  columns: [[13.56, -0.17, 14.34, 0.17], [20.0, -0.17, 20.85, 0.17], [19.3, 12.35, 21.95, 12.65]],
  rails: [['h', -2.03, 13.5, 22.7], ['v', 22.7, -2.03, -0.1], ['v', 25.25, 6.5, 14.2]],
  items: [
    sofa(18.05, 2.6, 'e', 2.5, 's'), coffee(19.95, 3.1), armchair(19.15, 4.7, 's'), armchair(20.12, 4.7, 's'), tv(22.58, 2.88, 'w', 1.8), lamp(17.8, 4.25), plant(22.2, 5.35, 1.7), plant(22.2, 0.55, 1.5),
    dining(15.0, 2.1, 0.62, 6), plant(13.15, 0.55, 1.6), art(12.78, 2.2, 'e', 1.4),
    counter([12.77, 4.72, 13.37, 8.08], 'e', { sink: 7.5, hob: 6.0 }), fridge([12.77, 4.1, 13.4, 4.72], 'e'), island([14.37, 5.6, 15.0, 6.75], 'e', 2),
    art(14.21, 10.6, 'e', 1.0),
    bed(17.8, 14.1, 's', 1.7), wardrobe([19.35, 12.7, 19.87, 14.08], 'w'), wardrobe([18.1, 10.12, 21.85, 10.7], 'n'), plant(22.6, 10.4, 1.1),
    shower([20.09, 13.25, 20.95, 14.08], 's'), wc(21.6, 14.1, 's'), vanity([22.22, 13.6, 22.93, 14.1], 's'),
    bed(20.75, 9.9, 's', 1.75), wardrobe([16.25, 6.02, 21.3, 6.58], 'n'), plant(18.4, 9.5, 1.2),
    shower([16.25, 9.35, 17.05, 10.15], 's'), wc(16.23, 8.9, 'e'), vanity([16.23, 7.75, 16.75, 8.4], 'e'),
    shelves([15.2, 12.35, 16.3, 12.68], 's'), vanity([14.98, 13.6, 15.55, 14.1], 's'), wc(15.95, 14.1, 's'),
    bistro(17.4, -1.35, 'u'), planter([19.2, -1.92, 21.4, -1.62]), planter([13.7, -1.92, 15.6, -1.62]), olive(22.15, -1.5),
    bistro(24.4, 9.0, 'v'), planter([24.8, 10.4, 25.12, 12.6]), olive(24.7, 13.5),
  ],
};

// ─── From the plans' figures to a scene ──────────────────────────────────

const WALL = 0.1;
/** Rooms that share a wall line with a doorway a visitor can walk through; the rest of a slider is fixed glass. */
const SLIDER = 1.6;

function compile(h: HomeSpec, level: number): TourScene {
  const partitions: Rect[] = (h.columns ?? []).map(R);
  const doors: Rect[] = [];
  const facade: FacadeRun[] = [];
  const items: PlanItem[] = [...h.items];
  for (const [dir, at, from, to, ...openings] of h.walls) {
    const rect = (a: number, b: number): Rect => (dir === 'h' ? R([a, at - WALL, b, at + WALL]) : R([at - WALL, a, at + WALL, b]));
    const run = (a: number, b: number, kind: FacadeRun['kind']): void => {
      const p: PlanPoint = dir === 'h' ? [X(a), Z(at)] : [X(at), Z(a)];
      const q: PlanPoint = dir === 'h' ? [X(b), Z(at)] : [X(at), Z(b)];
      facade.push({ from: p, to: q, kind });
    };
    let cur = from - WALL;
    for (const [kind, a, b] of [...openings].sort((m, n) => m[1] - n[1])) {
      if (kind === 'e') {
        // The front door stays shut: the tour ends at the gallery.
        items.push({ kind: 'frontdoor', ...frontDoor(dir, at, a, b, h) });
        continue;
      }
      if (a > cur) partitions.push(rect(cur, a));
      cur = b;
      if (kind === 'd') doors.push(rect(a, b));
      else if (kind === 'g') run(a, b, 'glass');
      else if (kind === 'h') run(a, b, 'high');
      else {
        // The open leaf slides toward the larger model coordinate: east, or south.
        const open = Math.min(SLIDER, b - a < 1.7 ? 0.8 : (b - a) / 2);
        if (dir === 'h') {
          run(a, a + open, 'door');
          run(a + open, b, 'glass');
        } else {
          run(b - open, b, 'door');
          run(a, b - open, 'glass');
        }
      }
    }
    if (to + WALL > cur) partitions.push(rect(cur, to + WALL));
  }

  const rails = h.rails.map(([dir, at, a, b]): Rect => (dir === 'h' ? R([a, at - 0.03, b, at + 0.03]) : R([at - 0.03, a, at + 0.03, b])));
  const shell = h.shell.map(R);
  const spread = (rs: readonly Rect[]): Rect =>
    rs.reduce<Rect>((s, r) => [Math.min(s[0], r[0]), Math.min(s[1], r[1]), Math.max(s[2], r[2]), Math.max(s[3], r[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  const outdoor = h.rooms.filter((r) => r.outdoor).flatMap((r) => [R(r.at), ...(r.also ?? []).map(R)]);
  const [bx0, bz0, bx1, bz1] = spread([...shell, ...outdoor, ...rails]);

  const scene: TourScene = {
    id: h.id,
    name: h.name,
    summary: h.summary,
    level,
    offset: [0, 0],
    placement: 'plan',
    ceiling: 2.9,
    bounds: [cm(bx0 - 0.1), cm(bz0 - 0.1), cm(bx1 + 0.1), cm(bz1 + 0.1)],
    enclosed: spread(shell),
    shell,
    rails,
    items,
    palette: h.palette,
    finish: h.finish,
    rooms: [],
    facade,
    partitions,
    doors,
    furniture: items.flatMap((i) => i.solid ?? []),
    entry: { position: [0, 0, 0], target: [0, 0, 0], room: h.arrive },
    startRoom: h.start,
  };

  const views = (VIEWS as Record<string, Record<string, number[]>>)[h.id];
  const rooms = h.rooms.map((r): TourRoom => {
    const rect = R(r.at);
    const also = r.also?.map(R);
    const view = views?.[r.id];
    const centre = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2] as const;
    return {
      id: r.id,
      name: r.name,
      detail: r.detail,
      rect,
      ...(also ? { also } : {}),
      ...(r.outdoor ? { outdoor: true } : {}),
      ...(r.floor || r.outdoor ? { floor: r.floor ?? 'paving' } : {}),
      position: view ? [view[0]!, view[1]!, view[2]!] : [centre[0], 1.55, centre[1]],
      target: view ? [view[3]!, view[4]!, view[5]!] : [centre[0], 1.1, centre[1] + 1],
    };
  });
  scene.rooms = rooms;
  const arrive = rooms.find((r) => r.id === h.arrive)!;
  const start = rooms.find((r) => r.id === h.start)!;
  scene.entry = { position: arrive.position, target: [start.position[0], 1.4, start.position[2]], room: arrive.id };
  return scene;
}

/** The front door's leaf, on the home's side of its wall. */
function frontDoor(dir: 'h' | 'v', at: number, a: number, b: number, h: HomeSpec): Omit<PlanItem, 'kind'> {
  const mid = (a + b) / 2;
  const inHome = (u: number, v: number) => h.rooms.some((r) => [r.at, ...(r.also ?? [])].some(([u0, v0, u1, v1]) => u > u0 && u < u1 && v > v0 && v < v1));
  const f: Dir = dir === 'h' ? (inHome(mid, at + 0.4) ? 'n' : 's') : inHome(at + 0.4, mid) ? 'e' : 'w';
  const off = f === 'n' || f === 'e' ? WALL : -WALL;
  return { x: X(dir === 'h' ? mid : at + off), z: Z(dir === 'h' ? at + off : mid), ry: RY[f], w: cm(b - a), d: 0.05 };
}

// ─── Which home is whose ─────────────────────────────────────────────────

const GROUND: Readonly<Record<string, HomeSpec>> = { A: WEST, B: NORTH_WEST, C: NORTH_EAST, D: EAST };
const TYPICAL: Readonly<Record<string, HomeSpec>> = { A: SOUTH_WEST, B: WEST, C: NORTH_WEST, D: NORTH_EAST, E: EAST, F: EAST_MID, G: SOUTH_EAST };
const TOP: Readonly<Record<string, HomeSpec>> = { 'PH-A': PENTHOUSE_A, 'PH-B': PENTHOUSE_B, 'PH-C': PENTHOUSE_C };

const compiled = new Map<string, TourScene>();
function sceneOf(home: HomeSpec, level: number): TourScene {
  const key = `${home.id}@${level}`;
  let s = compiled.get(key);
  if (!s) {
    // A home repeats floor after floor: compile it once.
    const twin = [...compiled.values()].find((c) => c.id === home.id);
    s = twin ? { ...twin, level } : compile(home, level);
    compiled.set(key, s);
  }
  return s;
}

/** The tour of the home in a given position on a given floor, or null when the plans draw none there. */
export function planScene(slotKey: string, level: number): TourScene | null {
  const home = (level === 0 ? GROUND : level === 4 ? TOP : level >= 1 && level <= 3 ? TYPICAL : {})[slotKey];
  if (!home) return null;
  return sceneOf(home === SOUTH_EAST && level === 1 ? SOUTH_EAST_FIRST : home, level);
}

export interface PlannedResidence {
  type: 'one-bedroom' | 'two-bedroom' | 'three-bedroom' | 'penthouse';
  bedrooms: number;
  code: string;
  floorLevel: number;
  modelSlot?: string | null;
}

/**
 * A residence's own home. `own` is false only when the building model cannot
 * place it; it then opens onto the nearest home of its kind.
 */
export function residenceScene(r: PlannedResidence): { scene: TourScene; own: boolean } {
  const slot = resolveModelSlot(r.code, r.floorLevel, r.modelSlot);
  const scene = slot ? planScene(slot.key, r.floorLevel) : null;
  if (scene) return { scene, own: true };
  const level = Math.min(3, Math.max(1, r.floorLevel));
  if (r.type === 'penthouse') return { scene: sceneOf(PENTHOUSE_A, 4), own: false };
  return { scene: sceneOf(r.bedrooms <= 1 ? WEST : SOUTH_WEST, level), own: false };
}
