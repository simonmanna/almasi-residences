import * as THREE from 'three';
import { treeGeometry, rand, type Bucket, type V3 } from './geometry';

/**
 * House plants, grown leaf by leaf: each blade is a curved, folded surface on
 * its own stalk, painted with its species' veins (`leafTexture`). They are what
 * a visitor stands beside, so they get the care that trees seen through a window
 * do not need.
 */

export type Species = 'fig' | 'monstera' | 'kentia' | 'strelitzia' | 'sansevieria';

/** Metres free from the plant in a direction, measured from +z toward +x: walls and glass stop a leaf. */
export type Room = (spin: number) => number;
const OPEN: Room = () => Infinity;

/** Sends any geometry somewhere: a bucket, or a kit that places it. */
type Put = (key: string, g: THREE.BufferGeometry) => void;

interface Blade {
  len: number;
  width: number;
  /** Radians from upright where the blade leaves its stalk, and how much further it bends by the tip. */
  lean: number;
  bend: number;
  /** How far the halves fold up from the midrib, as a share of the half width. */
  fold?: number;
  ruffle?: number;
  twist?: number;
  steps?: number;
}

/** A leaf blade growing from the origin up and out along +z; its texture runs from stalk (v 0) to tip (v 1). */
function blade({ len, width, lean, bend, fold = 0.2, ruffle = 0, twist = 0, steps = 8 }: Blade) {
  const across = 4;
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const phase = rand() * 6.28;
  let y = 0;
  let z = 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = lean + bend * t;
    if (i) {
      const m = lean + bend * (t - 0.5 / steps);
      y += (Math.cos(m) * len) / steps;
      z += (Math.sin(m) * len) / steps;
    }
    const tw = twist * t;
    for (let j = 0; j <= across; j++) {
      const s = (j / across) * 2 - 1;
      const x = (s * width) / 2;
      // Off the midrib the blade rises toward its upper face, and its edge waves a little.
      const up = Math.abs(x) * fold + Math.sin(t * 11 + phase + s * 2) * ruffle * width * s * s;
      const [px, pn] = [x * Math.cos(tw) - up * Math.sin(tw), x * Math.sin(tw) + up * Math.cos(tw)];
      pos.push(px, y + Math.sin(a) * pn, z - Math.cos(a) * pn);
      uv.push(j / across, t);
      if (i < steps && j < across) {
        const k = i * (across + 1) + j;
        const n = k + across + 1;
        index.push(k, k + 1, n + 1, k, n + 1, n);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  // Shared corners give one smooth, curved surface.
  g.computeVertexNormals();
  return g;
}

/** A tapering stem through three points. */
function stem(a: THREE.Vector3, mid: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, sides = 6, steps = 7) {
  const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
  const g = new THREE.TubeGeometry(curve, steps, r0, sides, false);
  const p = g.attributes.position!;
  const c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const t = Math.floor(i / (sides + 1)) / steps;
    curve.getPointAt(t, c);
    const k = (r0 + (r1 - r0) * t) / r0;
    p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k);
  }
  return g;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const polar = (spin: number, r: number, y: number) => v(Math.sin(spin) * r, y, Math.cos(spin) * r);

/** Turns a leaf that has no room to where there is some, and holds in what still does not fit. */
function fit(room: Room, spin: number, reach: number): [spin: number, share: number] {
  if (room(spin) >= reach) return [spin, 1];
  let best = spin;
  for (let i = 1; i <= 12; i++) {
    const s = spin + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.5;
    if (room(s) > room(best)) best = s;
    if (room(best) >= reach) return [best, 1];
  }
  return [best, Math.max(0.25, room(best) / reach)];
}

const GROW: Record<Species, (put: Put, h: number, room: Room) => void> = {
  /** A fiddle-leaf fig: a slender branching trunk, and big waxy leaves all the way up it. */
  fig(put, h, room) {
    const top = h * 0.8;
    const lines: [THREE.Vector3, THREE.Vector3, THREE.Vector3, number][] = [];
    const lead = polar(rand() * 6.28, h * 0.05, top);
    lines.push([v(0, 0, 0), v(-lead.x * 1.2, top * 0.5, -lead.z * 1.2), lead, 1]);
    const start = rand() * 6.28;
    for (let i = 0; i < 3; i++) {
      const [s, k] = fit(room, start + i * 2.1, h * 0.36);
      const from = polar(s, 0.01, top * (0.42 + i * 0.09));
      const end = polar(s, h * 0.15 * k, top * (0.8 + i * 0.05));
      lines.push([from, polar(s, h * 0.12 * k, from.y + h * 0.08), end, 0.6]);
    }
    let n = 0;
    for (const [a, m, b, k] of lines) {
      put('bark', stem(a, m, b, 0.013 * h * (k + 0.25), 0.005 * h, 8));
      const curve = new THREE.QuadraticBezierCurve3(a, m, b);
      const count = k === 1 ? 19 : 9;
      for (let i = 0; i < count; i++) {
        const t = k === 1 ? 0.36 + (0.64 * i) / (count - 1) : 0.3 + (0.7 * i) / (count - 1);
        const young = i / (count - 1);
        const len = h * (0.185 - young * 0.05 + rand() * 0.03);
        const [s, share] = fit(room, n++ * 2.39996 + rand() * 0.5, len + 0.06);
        // The newest stand up at the tip; the oldest hang.
        const lean = (1.5 - young * 1.05 + rand() * 0.25) * share;
        const g = blade({ len, width: len * 0.66, lean, bend: 0.55 + rand() * 0.35, fold: 0.16, ruffle: 0.05, twist: (rand() - 0.5) * 0.5, steps: 6 });
        g.rotateY(s);
        const p = curve.getPoint(t);
        g.translate(p.x, p.y, p.z);
        put('figLeaf', g);
      }
    }
  },

  /** A monstera: long stalks fanning from the soil, each holding out one split, heart-shaped leaf. */
  monstera(put, h, room) {
    const n = 17;
    for (let i = 0; i < n; i++) {
      const age = i / (n - 1);
      const len = h * (0.27 + rand() * 0.08) * (1 - 0.25 * Math.abs(age - 0.45));
      const out = h * (0.08 + age * 0.3);
      const [s, k] = fit(room, i * 2.39996 + rand() * 0.4, out + len * 0.75);
      const tip = polar(s, out * k, h * (0.86 - age * 0.56 + rand() * 0.07));
      const root = polar(s, 0.02, 0);
      put('stem', stem(root, polar(s, out * k * 0.35, tip.y * 0.75), tip, 0.0075 * h, 0.004 * h, 6));
      const g = blade({ len, width: len * 1.02, lean: 0.75 + k * (0.5 + age * 0.35 + rand() * 0.2), bend: 0.55 + rand() * 0.3, fold: 0.14, ruffle: 0.025, twist: (rand() - 0.5) * 0.5, steps: 8 });
      // The heart's lobes reach back past the stalk.
      const a = 0.75 + k * 0.6;
      g.translate(0, -Math.cos(a) * len * 0.17, -Math.sin(a) * len * 0.17);
      g.rotateY(s + (rand() - 0.5) * 0.5);
      g.translate(tip.x, tip.y, tip.z);
      put('monsteraLeaf', g);
    }
  },

  /** A kentia palm: several slim canes and long feathered fronds arching over. */
  kentia(put, h, room) {
    const n = 13;
    for (let i = 0; i < n; i++) {
      const age = i / (n - 1);
      const len = h * (0.6 + rand() * 0.12);
      const lean = 0.08 + age * 0.42;
      const bend = 0.75 + age * 0.75 + rand() * 0.2;
      const [s, k] = fit(room, i * 2.39996 + rand() * 0.5, len * 0.72);
      const foot = polar(rand() * 6.28, 0.045 * h * rand(), 0);
      const up = h * (0.42 - age * 0.22);
      const neck = polar(s, Math.sin(lean * k) * up, Math.cos(lean * k) * up).add(foot);
      put('stem', stem(foot, foot.clone().lerp(neck, 0.5).add(v(0, h * 0.02, 0)), neck, 0.009 * h, 0.0045 * h, 6));
      const g = blade({ len, width: len * 0.5, lean: lean * k, bend: bend * k, fold: -0.32, twist: (rand() - 0.5) * 0.45, steps: 12 });
      g.rotateY(s);
      g.translate(neck.x, neck.y, neck.z);
      put('frondLeaf', g);
    }
  },

  /** A bird of paradise: tall paddles, upright in the middle and falling open around it. */
  strelitzia(put, h, room) {
    const n = 13;
    for (let i = 0; i < n; i++) {
      const age = i / (n - 1);
      const len = h * (0.42 + rand() * 0.08);
      const lean = 0.05 + age * 0.4;
      const stalk = h * (0.52 - age * 0.24 + rand() * 0.05);
      const [s, k] = fit(room, i * 2.39996 + rand() * 0.4, Math.sin(lean) * stalk + len * 0.75);
      const foot = polar(s, 0.03 * h, 0);
      const neck = polar(s, 0.03 * h + Math.sin(lean * k) * stalk, Math.cos(lean * k) * stalk);
      put('stem', stem(foot, foot.clone().lerp(neck, 0.5).add(polar(s, -0.012 * h, 0)), neck, 0.012 * h, 0.005 * h, 6));
      const g = blade({ len, width: len * 0.4, lean: lean * k, bend: (0.55 + age * 0.85 + rand() * 0.2) * k, fold: 0.34, ruffle: 0.035, twist: (rand() - 0.5) * 0.7, steps: 10 });
      g.rotateY(s);
      g.translate(neck.x, neck.y, neck.z);
      put('paddleLeaf', g);
    }
  },

  /** A snake plant: banded swords, close together. */
  sansevieria(put, h, room) {
    const n = 19;
    for (let i = 0; i < n; i++) {
      const age = i / (n - 1);
      const len = h * (0.92 - age * 0.5 + rand() * 0.12);
      const [s, k] = fit(room, i * 2.39996, 0.1 + age * 0.12);
      const g = blade({ len, width: h * 0.085 + 0.012, lean: (0.02 + age * 0.26) * k, bend: (rand() - 0.35) * 0.22, fold: 0.42, twist: (rand() - 0.5) * 1.3, steps: 9 });
      g.rotateY(s + (rand() - 0.5) * 1.4);
      const p = polar(s, 0.015 + age * 0.075 * Math.max(0.7, h), 0);
      g.translate(p.x, p.y, p.z);
      put('swordLeaf', g);
    }
  },
};

/** A turned pot, its soil and a scatter of pebbles. Returns the height of the soil. */
function pot(put: Put, key: string, r: number, h: number, fluted: boolean) {
  const profile = fluted
    ? [[0, 0], [0.7, 0], [0.74, 0.03], [0.98, 0.93], [1.03, 0.95], [1.03, 1], [0.92, 1], [0.9, 0.86]]
    : [[0, 0], [0.62, 0], [0.74, 0.05], [0.93, 0.26], [1.02, 0.5], [1, 0.74], [0.9, 0.95], [0.9, 1], [0.82, 1], [0.82, 0.86]];
  // Straight runs need rows of their own, or the shading of one bends into the next.
  const points = profile.map(([x, y]) => new THREE.Vector2(x! * r, y! * h));
  const line = fluted ? points : [points[0]!, ...new THREE.SplineCurve(points.slice(1, 7)).getPoints(18), ...points.slice(7)];
  const g = new THREE.LatheGeometry(line, fluted ? 96 : 44);
  if (fluted) {
    const p = g.attributes.position!;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / h;
      if (y < 0.02 || y > 0.94) continue;
      const k = 1 + Math.cos(Math.atan2(p.getX(i), p.getZ(i)) * 32) * 0.016;
      p.setX(i, p.getX(i) * k);
      p.setZ(i, p.getZ(i) * k);
    }
    g.computeVertexNormals();
  }
  put(key, g);
  const soil = h * 0.9;
  put('soil', new THREE.CircleGeometry(r * 0.9, 28).rotateX(-Math.PI / 2).translate(0, soil, 0));
  for (let i = 0; i < 34; i++) {
    const s = 0.009 + rand() * 0.012;
    const at = polar(rand() * 6.28, Math.sqrt(rand()) * r * 0.78, soil + s * 0.2);
    put('pebble', new THREE.IcosahedronGeometry(s, 1).scale(1, 0.55, 0.8).rotateY(rand() * 6).translate(at.x, at.y, at.z));
  }
  return soil;
}

/** A plant in its pot, about `height` metres in all, standing at (x, z). */
export function housePlant(b: Bucket, species: Species, potKey: string, x: number, z: number, height: number, seed: number, room: Room = OPEN) {
  rand(seed * 97 + 13);
  const put: Put = (key, g) => b.add(key, g.translate(x, 0, z));
  const low = species === 'sansevieria';
  const ph = low ? Math.max(0.2, height * 0.32) : 0.2 + height * 0.15;
  const pr = low ? Math.max(0.13, height * 0.17) : 0.1 + height * 0.085;
  const soil = pot(put, potKey, pr, ph, seed % 2 === 0);
  GROW[species]((key, g) => put(key, g.translate(0, soil, 0)), height - soil, room);
}

/** A small olive tree in a pot. */
export function oliveTree(b: Bucket, x: number, z: number, height: number, seed: number) {
  rand(seed);
  const put: Put = (key, g) => b.add(key, g.translate(x, 0, z));
  const soil = pot(put, 'potDark', 0.13 + height * 0.075, 0.2 + height * 0.14, true);
  const { wood, crown } = treeGeometry(seed, 170);
  const k = (height - soil) / 2.05;
  put('bark', wood.scale(k * 0.72, k, k * 0.72).translate(0, soil, 0));
  put('hedge', crown.scale(k * 0.72, k, k * 0.72).translate(0, soil, 0));
}

/** One petal, cupped toward the middle of its flower, growing up and out along +z. */
function petal(size: number, lean: number) {
  const g = new THREE.PlaneGeometry(1, 1, 3, 3);
  const p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const s = p.getX(i) * 2;
    const t = p.getY(i) + 0.5;
    const w = Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.72)) * 0.52;
    // It opens as it rises, curls over at the lip and hugs the flower at its sides.
    const a = lean * (0.35 + 0.65 * t);
    const cup = s * s * 0.2;
    p.setXYZ(i, s * w * size, (Math.cos(a) * t - (t > 0.9 ? s * s * 0.1 : 0)) * size, (Math.sin(a) * t - cup * (1 - lean * 0.2)) * size);
  }
  g.computeVertexNormals();
  return g;
}

/** A vase of peonies among their leaves. */
export function bouquet(put: Put, x: number, y: number, z: number, seed: number) {
  rand(seed * 31 + 7);
  const profile = [[0.001, 0], [0.05, 0], [0.066, 0.05], [0.072, 0.1], [0.062, 0.16], [0.042, 0.205], [0.046, 0.23], [0.04, 0.228], [0.036, 0.19]];
  const line = new THREE.SplineCurve(profile.map(([a, b]) => new THREE.Vector2(a, b))).getPoints(26);
  put('ceramic', new THREE.LatheGeometry(line, 36).translate(x, y, z));
  const mouth = v(0, 0.2, 0);
  const color = seed % 3 === 0 ? 'petalBlush' : 'petal';
  const n = 8;
  const up = v(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const age = Math.sqrt(i / (n - 1));
    const spin = i * 2.39996 + rand() * 0.4;
    const head = polar(spin, age * 0.115, 0.39 - age * age * 0.1 + rand() * 0.02);
    put('stem', stem(mouth, mouth.clone().lerp(head, 0.55).add(v(0, 0.03, 0)), head, 0.0028, 0.0024, 5, 5).translate(x, y, z));
    const size = 0.056 + rand() * 0.014;
    const face = new THREE.Quaternion().setFromUnitVectors(up, head.clone().sub(mouth).normalize().lerp(up, 0.35).normalize());
    const layers = [[4, 0.12, 0.62], [5, 0.34, 0.8], [6, 0.68, 0.94], [7, 1.08, 1]] as const;
    layers.forEach(([count, lean, k], l) => {
      for (let j = 0; j < count; j++) {
        const g = petal(size * k, lean + rand() * 0.14);
        g.translate(0, 0, 0.004 * (l + 0.4));
        g.rotateY((j / count) * 6.283 + l * 0.7 + rand() * 0.25);
        g.applyQuaternion(face);
        put(color, g.translate(x + head.x, y + head.y, z + head.z));
      }
    });
  }
  for (let i = 0; i < 13; i++) {
    const spin = i * 2.39996 + 0.9;
    const len = 0.085 + rand() * 0.04;
    const at = polar(spin, 0.03 + rand() * 0.05, 0.24 + rand() * 0.07);
    const g = blade({ len, width: len * 0.46, lean: 0.75 + rand() * 0.7, bend: 0.6, fold: 0.22, steps: 4 });
    put('figLeaf', g.rotateY(spin).translate(x + at.x, y + at.y, z + at.z));
  }
}

export type { V3 };
