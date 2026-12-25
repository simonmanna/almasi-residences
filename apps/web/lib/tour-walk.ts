/**
 * Walking through a home the way a person does: at a person's pace, slowing to
 * turn, glancing at the furniture on the way past, and looking the room over on
 * arrival. Pure arithmetic in the scene's own plan; the engine puts a camera on it.
 */

import type { PlanPoint, Rect, RoomId, TourScene } from './digital-twin';
import { canWalk, inRect, reachable, roomRects } from './tour-nav';

/** A direction to look in: `yaw` turns from +z toward +x, `pitch` up. */
export interface Gaze {
  yaw: number;
  pitch: number;
}

/** Metres a second: an unhurried viewing, and the most a long corridor is taken at. */
const PACE = 1.15;
const BRISK = 1.75;
/** A long way is taken a little faster, so that it lasts about this many seconds. */
const LONG = 9;
const ACCEL = 1.1;
const BRAKE = 0.75;
/** Head turns, radians a second: on the move, and looking a room over. */
const TURN = 1.25;
const BROWSE = 0.55;
/** Seconds a visitor rests on each thing in a room. */
const REST = 0.5;
const DOOR_HEAD = 2.45;
const TAU = Math.PI * 2;

export const wrap = (a: number) => a - TAU * Math.round(a / TAU);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (v: number, a: number, b: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** A critically damped approach with a top speed: no jerk at the start, no overshoot at the end. */
function approach(gap: number, vel: number, time: number, max: number, dt: number): [move: number, vel: number] {
  const w = 2 / time;
  const x = w * dt;
  const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const g = clamp(gap, -max * time, max * time);
  const t = (vel - w * g) * dt;
  return [g - (g - t) * e, (vel - w * t) * e];
}

type Box = readonly [Rect, bottom: number, top: number];

/** Everything that closes off a view: walls and glazing to the ceiling, and the wall over a doorway. */
function screens(scene: TourScene): Box[] {
  const H = scene.ceiling;
  const facade = scene.facade
    .filter((f) => f.kind !== 'door')
    .map(({ from: [ax, az], to: [bx, bz] }): Box => [[Math.min(ax, bx) - 0.05, Math.min(az, bz) - 0.05, Math.max(ax, bx) + 0.05, Math.max(az, bz) + 0.05], 0, H]);
  return [...scene.partitions.map((r): Box => [r, 0, H]), ...facade, ...scene.doors.map((r): Box => [r, DOOR_HEAD, H])];
}

/** How far along a ray it enters a box, or Infinity. */
function enters([[a, b, c, d], y0, y1]: Box, o: readonly number[], v: readonly number[]) {
  let t0 = 0;
  let t1 = Infinity;
  const slab = (p: number, q: number, lo: number, hi: number) => {
    if (Math.abs(q) < 1e-9) {
      if (p < lo || p > hi) t1 = -1;
      return;
    }
    const m = (lo - p) / q;
    const n = (hi - p) / q;
    t0 = Math.max(t0, Math.min(m, n));
    t1 = Math.min(t1, Math.max(m, n));
  };
  slab(o[0]!, v[0]!, a, c);
  slab(o[1]!, v[1]!, y0, y1);
  slab(o[2]!, v[2]!, b, d);
  return t1 > t0 && t0 > 0.02 ? t0 : Infinity;
}

const sees = (walls: readonly Box[], [ax, az]: PlanPoint, [bx, bz]: PlanPoint) =>
  !walls.some((w) => enters(w, [ax, 1.2, az], [bx - ax, 0, bz - az]) < 1);

export interface Aim {
  /** Where to stand. */
  to: PlanPoint;
  /** What to look at on arrival. */
  gaze: Gaze;
  /** The visitor is there already, and need only turn. */
  turnOnly: boolean;
}

/**
 * Where a click leads. A spot on the floor is walked to; a piece of furniture or
 * a wall is walked up to, and looked at.
 */
export function aimAt(scene: TourScene, eye: readonly [number, number, number], dir: readonly [number, number, number]): Aim | null {
  const walls = screens(scene);
  const wall = Math.min(...walls.map((w) => enters(w, eye, dir)));
  let piece: Rect | null = null;
  let furniture = Infinity;
  for (const r of scene.furniture) {
    const t = enters([r, 0, 0.85], eye, dir);
    if (t < furniture) [furniture, piece] = [t, r];
  }
  const floor = dir[1] < -1e-4 ? -eye[1] / dir[1] : Infinity;
  const ceiling = dir[1] > 1e-4 ? (scene.ceiling - eye[1]) / dir[1] : Infinity;
  const hit = Math.min(wall, furniture, floor, ceiling);
  if (!Number.isFinite(hit)) return null;
  const flat = Math.hypot(dir[0], dir[2]);
  if (flat < 1e-4) return null;
  const [ux, uz] = [dir[0] / flat, dir[2] / flat];
  const reach = hit * flat;
  // Back from what was clicked, along the line of sight, to the first place with room to stand: never through a wall.
  let back = hit === floor ? 0 : hit === furniture ? 0.45 : 1.15;
  const stands = (d: number) => canWalk(scene, eye[0] + ux * d, eye[2] + uz * d, 0.28) && reachable(scene, eye[0] + ux * d, eye[2] + uz * d);
  while (back < reach && !stands(reach - back)) back += 0.08;
  const go = Math.max(0, reach - back);
  const turnOnly = go < 0.45;
  const to: PlanPoint = turnOnly ? [eye[0], eye[2]] : [eye[0] + ux * go, eye[2] + uz * go];
  let at: PlanPoint | null = null;
  if (hit === furniture && piece) at = [(piece[0] + piece[2]) / 2, (piece[1] + piece[3]) / 2];
  const yaw = at && Math.hypot(at[0] - to[0], at[1] - to[1]) > 0.5 ? Math.atan2(at[0] - to[0], at[1] - to[1]) : Math.atan2(ux, uz);
  const pitch = hit === furniture ? -0.24 : hit === floor ? -0.08 : clamp(Math.atan2(dir[1], flat), -0.2, 0.15);
  return { to, gaze: { yaw, pitch }, turnOnly };
}

/** What a visitor's eye rests on in a room, from where they stand: to one side, to the other, and back to the view. */
export function sightsIn(scene: TourScene, room: RoomId, from: PlanPoint, view: Gaze): Gaze[] {
  const r = scene.rooms.find((x) => x.id === room);
  if (!r) return [];
  const walls = screens(scene);
  const rects = roomRects(r);
  const seen = scene.furniture
    .map((f): PlanPoint => [(f[0] + f[2]) / 2, (f[1] + f[3]) / 2])
    .filter((p) => rects.some((q) => inRect(p[0], p[1], q)) && Math.hypot(p[0] - from[0], p[1] - from[1]) > 0.8 && sees(walls, from, p))
    .map((p) => ({ off: wrap(Math.atan2(p[0] - from[0], p[1] - from[1]) - view.yaw), pitch: clamp(Math.atan2(-0.75, Math.hypot(p[0] - from[0], p[1] - from[1])), -0.32, -0.1) }))
    .filter((s) => Math.abs(s.off) < 1.35)
    .sort((a, b) => a.off - b.off);
  const ends = seen.length > 1 ? [seen[0]!, seen[seen.length - 1]!] : seen;
  // A lamp or a plant at arm's length hides whatever is behind it.
  const inTheWay = (off: number) =>
    (scene.items ?? []).some((i) => {
      if (i.kind !== 'lamp' && i.kind !== 'plant') return false;
      const [dx, dz] = [i.x - from[0], i.z - from[1]];
      return Math.hypot(dx, dz) < 1.7 && Math.abs(wrap(Math.atan2(dx, dz) - view.yaw - off)) < 0.95;
    });
  const looks = ends.map((s) => ({ ...s, off: clamp(s.off * 0.85, -0.65, 0.65) })).filter((s) => Math.abs(s.off) > 0.2 && !inTheWay(s.off));
  if (!looks.length) {
    // Nothing to either side: let the eye drift across the view all the same.
    return [...[-0.28, 0.28].filter((off) => !inTheWay(off)).map((off) => ({ yaw: view.yaw + off, pitch: view.pitch })), view];
  }
  return [...looks.sort((a, b) => Math.abs(a.off) - Math.abs(b.off)).map((s) => ({ yaw: view.yaw + s.off, pitch: s.pitch })), view];
}

/** Rounds a path's corners off. */
function round(points: readonly PlanPoint[]): PlanPoint[] {
  let p = points.slice();
  for (let pass = 0; pass < 2 && p.length > 2; pass++) {
    const out: PlanPoint[] = [p[0]!];
    for (let i = 0; i < p.length - 1; i++) {
      const [a, b] = [p[i]!, p[i + 1]!];
      if (i > 0) out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      if (i < p.length - 2) out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    out.push(p[p.length - 1]!);
    p = out;
  }
  return p;
}

export class Walk {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  /** The rise and sway of a step, metres. */
  rise = 0;
  sway = 0;
  speed: number;
  /** On the feet, then looking round, then finished. */
  phase: 'walking' | 'looking' | 'done' = 'walking';
  readonly length: number;
  private path: PlanPoint[];
  private along: number[] = [0];
  private s = 0;
  private yawVel = 0;
  private pitchVel = 0;
  private stride = 0;
  private cruise: number;
  private heading: number;
  /** The turn from the way ahead to the view at the end, followed without ever changing sides. */
  private finish: number | null = null;
  private glance = 0;
  private rest = 0;
  private walls: Box[];
  private things: PlanPoint[];

  constructor(
    private scene: TourScene,
    path: readonly PlanPoint[],
    start: Gaze & { speed?: number },
    private view: Gaze,
    private looks: Gaze[] = [],
  ) {
    this.path = round(path);
    for (let i = 1; i < this.path.length; i++) {
      const [a, b] = [this.path[i - 1]!, this.path[i]!];
      this.along.push(this.along[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.length = this.along[this.along.length - 1]!;
    this.cruise = clamp(this.length / LONG, PACE, BRISK);
    [this.x, this.z] = this.path[0]!;
    this.yaw = start.yaw;
    this.pitch = start.pitch;
    this.speed = Math.min(start.speed ?? 0, this.cruise);
    this.heading = this.length > 0.3 ? this.toward(0.7) : start.yaw;
    this.walls = screens(scene);
    this.things = scene.furniture.map((f): PlanPoint => [(f[0] + f[2]) / 2, (f[1] + f[3]) / 2]);
  }

  /** The way the visitor is moving, scene frame. */
  get direction() {
    return this.toward(0.3);
  }

  private at(s: number): PlanPoint {
    const d = clamp(s, 0, this.length);
    let i = 1;
    while (i < this.along.length - 1 && this.along[i]! < d) i++;
    const a = this.path[i - 1]!;
    const b = this.path[i] ?? a;
    const span = (this.along[i] ?? 0) - this.along[i - 1]!;
    const t = span > 1e-6 ? (d - this.along[i - 1]!) / span : 0;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  /** The direction of the path a little way ahead; near its end, the last one it had. */
  private toward(ahead: number) {
    const s = Math.min(this.s, Math.max(0, this.length - ahead));
    const [ax, az] = this.at(s);
    const [bx, bz] = this.at(s + ahead);
    return Math.hypot(bx - ax, bz - az) > 0.05 ? Math.atan2(bx - ax, bz - az) : this.heading;
  }

  /** How far along the path the eye can see: round a corner it goes to the opening, not to the wall beside it. */
  private sight() {
    for (const d of [3.4, 2.6, 1.9]) if (this.s + d < this.length && sees(this.walls, [this.x, this.z], this.at(this.s + d))) return d;
    return 1.2;
  }

  /** A look, part of the way, at whatever stands to the side of the path. */
  private noticed(): number {
    let pull = 0;
    let weight = 0;
    for (const p of this.things) {
      const d = Math.hypot(p[0] - this.x, p[1] - this.z);
      if (d > 3.6 || d < 0.7) continue;
      const off = wrap(Math.atan2(p[0] - this.x, p[1] - this.z) - this.heading);
      const side = Math.abs(off);
      if (side < 0.2 || side > 1.3 || !sees(this.walls, [this.x, this.z], p)) continue;
      const w = (1 - d / 3.6) * smooth(side, 1.3, 0.9);
      pull += off * w;
      weight += w;
    }
    return weight > 0.05 ? clamp((pull / weight) * 0.55, -0.45, 0.45) * Math.min(1, weight * 2) : 0;
  }

  step(dt: number) {
    for (let left = Math.min(dt, 0.25); left > 1e-6; left -= 1 / 60) this.tick(Math.min(left, 1 / 60));
  }

  private tick(dt: number) {
    if (this.phase === 'done') return;
    if (this.phase === 'looking') return this.look(dt);
    const left = this.length - this.s;
    const ahead = this.toward(this.sight());
    this.heading += wrap(ahead - this.heading) * (1 - Math.exp(-dt * 5));
    // Nobody strides off sideways: turn first, then go.
    const astray = Math.abs(wrap(this.toward(0.4) - this.yaw));
    const near = smooth(left, 2.6, 0.5);
    const willing = Math.max(0.12, 1 - smooth(astray, 0.7, 1.7) * (1 - near));
    const goal = Math.min(this.cruise * willing, Math.sqrt(2 * BRAKE * Math.max(0, left)) + 0.03);
    this.speed += clamp(goal - this.speed, -2.4 * dt, ACCEL * dt);
    this.s = Math.min(this.length, this.s + this.speed * dt);
    [this.x, this.z] = this.at(this.s);
    this.glance += (this.noticed() * (1 - near) - this.glance) * (1 - Math.exp(-dt * 1.6));
    const turn = wrap(this.view.yaw - this.heading);
    this.finish = this.finish === null ? turn : this.finish + wrap(turn - this.finish);
    this.face(this.heading + this.glance + this.finish * near, -0.05 - Math.abs(this.glance) * 0.18 + (this.view.pitch + 0.05) * near, 0.75, TURN, dt);
    const pace = this.speed / PACE;
    this.stride += (this.speed * dt * TAU) / 0.72;
    this.rise = Math.sin(this.stride) * 0.008 * pace;
    this.sway = Math.sin(this.stride / 2) * 0.007 * pace;
    if (left < 0.015 && this.settled(this.view, 0.03)) {
      this.rise = this.sway = 0;
      this.speed = 0;
      this.phase = this.looks.length ? 'looking' : 'done';
    }
  }

  private look(dt: number) {
    const to = this.looks[0];
    if (!to) {
      this.phase = 'done';
      return;
    }
    this.face(to.yaw, to.pitch, 1.1, BROWSE, dt);
    if (!this.settled(to, 0.04)) return;
    this.rest += dt;
    if (this.rest < REST && this.looks.length > 1) return;
    this.rest = 0;
    this.looks.shift();
  }

  private face(yaw: number, pitch: number, time: number, max: number, dt: number) {
    // Follow the shorter way round, measured from where the head points now.
    const [dy, vy] = approach(wrap(yaw - this.yaw), this.yawVel, time, max, dt);
    const [dp, vp] = approach(pitch - this.pitch, this.pitchVel, time, max * 0.6, dt);
    this.yaw += dy;
    this.pitch += dp;
    this.yawVel = vy;
    this.pitchVel = vp;
  }

  private settled(g: Gaze, by: number) {
    return Math.abs(wrap(g.yaw - this.yaw)) < by && Math.abs(g.pitch - this.pitch) < by;
  }
}
