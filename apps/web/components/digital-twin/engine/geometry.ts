import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type V3 = [number, number, number];

/** Strip to the attributes every merged mesh shares, non-indexed. */
function normalise(g: THREE.BufferGeometry, tinted = false): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && !(tinted && name === 'color')) out.deleteAttribute(name);
  }
  if (!out.attributes.uv) {
    out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((out.attributes.position!.count) * 2), 2));
  }
  if (!out.attributes.normal) out.computeVertexNormals();
  out.clearGroups();
  return out;
}

/**
 * Box-projected UVs in metres, so a plaster wall 30 m long gets the same
 * texture density as a 1 m pier. `scale` is texture repeats per metre.
 */
export function worldUV(g: THREE.BufferGeometry, scale = 0.25) {
  const p = g.attributes.position!;
  const n = g.attributes.normal!;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n.getX(i));
    const ny = Math.abs(n.getY(i));
    const nz = Math.abs(n.getZ(i));
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    if (ny >= nx && ny >= nz) uv.setXY(i, x * scale, z * scale);
    else if (nx >= nz) uv.setXY(i, z * scale, y * scale);
    else uv.setXY(i, x * scale, y * scale);
  }
  uv.needsUpdate = true;
}

/** Collects geometry by material key and merges it into one mesh per key. */
export class Bucket {
  private parts = new Map<string, THREE.BufferGeometry[]>();

  add(key: string, g: THREE.BufferGeometry, m?: THREE.Matrix4) {
    const n = normalise(g, key === 'hedge' || key === 'flower');
    if (m) n.applyMatrix4(m);
    const list = this.parts.get(key) ?? [];
    list.push(n);
    this.parts.set(key, list);
  }

  box(key: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const g = new THREE.BoxGeometry(Math.max(0.01, x1 - x0), Math.max(0.01, y1 - y0), Math.max(0.01, z1 - z0));
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    this.add(key, g);
  }

  rounded(key: string, center: V3, size: V3, radius = 0.05, rotY = 0, segments = 3) {
    const r = Math.min(radius, size[0] / 2 - 0.001, size[1] / 2 - 0.001, size[2] / 2 - 0.001);
    const g = new RoundedBoxGeometry(size[0], size[1], size[2], segments, Math.max(0.002, r));
    if (rotY) g.rotateY(rotY);
    g.translate(...center);
    this.add(key, g);
  }

  cylinder(key: string, center: V3, rTop: number, rBottom: number, h: number, seg = 20) {
    const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg);
    g.translate(...center);
    this.add(key, g);
  }

  /** Merge into `group`; `material(key)` resolves each key. */
  build(
    group: THREE.Object3D,
    material: (key: string) => THREE.Material,
    opts: {
      uvScale?: (key: string) => number | null;
      shadows?: (key: string) => { cast: boolean; receive: boolean };
      /** Keeps parts in different places as different meshes, so those out of view are not drawn. */
      zone?: (x: number, z: number) => string;
    } = {},
  ) {
    const meshes: THREE.Mesh[] = [];
    const groups: [string, THREE.BufferGeometry[]][] = [];
    for (const [key, list] of this.parts) {
      if (!opts.zone) {
        groups.push([key, list]);
        continue;
      }
      const zones = new Map<string, THREE.BufferGeometry[]>();
      for (const g of list) {
        g.computeBoundingBox();
        const { min, max } = g.boundingBox!;
        const z = opts.zone((min.x + max.x) / 2, (min.z + max.z) / 2);
        const at = zones.get(z);
        if (at) at.push(g);
        else zones.set(z, [g]);
      }
      for (const l of zones.values()) groups.push([key, l]);
    }
    for (const [key, list] of groups) {
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      const s = opts.uvScale?.(key);
      if (s) worldUV(merged, s);
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, material(key));
      const sh = opts.shadows?.(key) ?? { cast: true, receive: true };
      mesh.castShadow = sh.cast;
      mesh.receiveShadow = sh.receive;
      mesh.name = key;
      group.add(mesh);
      meshes.push(mesh);
    }
    this.parts.clear();
    return meshes;
  }
}

export function roundedRectShape(x0: number, y0: number, x1: number, y1: number, r: number, corners = [true, true, true, true]) {
  const s = new THREE.Shape();
  const [bl, br, tr, tl] = corners;
  s.moveTo(x0 + (bl ? r : 0), y0);
  s.lineTo(x1 - (br ? r : 0), y0);
  if (br) s.quadraticCurveTo(x1, y0, x1, y0 + r);
  s.lineTo(x1, y1 - (tr ? r : 0));
  if (tr) s.quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + (tl ? r : 0), y1);
  if (tl) s.quadraticCurveTo(x0, y1, x0, y1 - r);
  s.lineTo(x0, y0 + (bl ? r : 0));
  if (bl) s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}

function rectPath(x0: number, y0: number, x1: number, y1: number, r: number) {
  const p = new THREE.Path();
  p.moveTo(x0 + r, y0);
  p.quadraticCurveTo(x0, y0, x0, y0 + r);
  p.lineTo(x0, y1 - r);
  p.quadraticCurveTo(x0, y1, x0 + r, y1);
  p.lineTo(x1 - r, y1);
  p.quadraticCurveTo(x1, y1, x1, y1 - r);
  p.lineTo(x1, y0 + r);
  p.quadraticCurveTo(x1, y0, x1 - r, y0);
  p.lineTo(x0 + r, y0);
  return p;
}

/**
 * The signature Almasi "picture frame": a rounded rectangle band in the XY
 * plane, extruded along +z from `z0` by `depth`.
 */
export function frameGeometry(x0: number, y0: number, x1: number, y1: number, thickness: number, radius: number, z0: number, depth: number) {
  const s = roundedRectShape(x0, y0, x1, y1, radius);
  s.holes.push(rectPath(x0 + thickness, y0 + thickness, x1 - thickness, y1 - thickness, Math.max(0.05, radius - thickness * 0.6)));
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 20 });
  g.translate(0, 0, z0);
  // The band turns its corners smoothly; only its edges are crisp.
  return toCreasedNormals(g, 0.5);
}

/**
 * A horizontal slab in plan (x, z) from y0 to y1. Corners are
 * [front-left (x0,z1), front-right (x1,z1), back-right (x1,z0), back-left (x0,z0)].
 */
export function slabGeometry(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, r: number, corners = [true, true, true, true]) {
  // Shape in (x, -z) so that after rotating -90° about X the plan lands on (x, z).
  const s = roundedRectShape(x0, -z1, x1, -z0, r, corners);
  const g = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false, curveSegments: 24 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return toCreasedNormals(g, 0.5);
}

// ─── Vegetation ──────────────────────────────────────────────────────────

let seed = 7;
export function rand(reset?: number) {
  if (reset !== undefined) seed = reset;
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}

/** Four sprays of leaves share one sheet (`foliage.webp`), two by two. */
const SPRAYS = 4;

/** Collects leaf cards: small quads of photographed leaves whose normals follow the crown, not the quad. */
class Cards {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];

  /** `size` across, facing `face`, lit as if the surface there faced `light`; `shade` darkens the inside of a crown. */
  add(at: THREE.Vector3, face: THREE.Vector3, light: THREE.Vector3, size: number, shade: number, atlas: boolean) {
    const n = face.clone().normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(n);
    if (u.lengthSq() < 1e-4) u.set(1, 0, 0);
    u.normalize();
    const v = n.clone().cross(u);
    const spin = rand() * Math.PI * 2;
    const a = u.clone().multiplyScalar(Math.cos(spin)).addScaledVector(v, Math.sin(spin)).multiplyScalar(size / 2);
    const b = v.multiplyScalar(Math.cos(spin)).addScaledVector(u, -Math.sin(spin)).multiplyScalar(size / 2);
    const tile = atlas ? Math.floor(rand() * SPRAYS) : 0;
    const k = atlas ? 0.5 : 1;
    const u0 = atlas ? (tile % 2) * 0.5 : 0;
    const v0 = atlas ? Math.floor(tile / 2) * 0.5 : 0;
    const l = light.clone().normalize();
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      this.pos.push(at.x + a.x * i + b.x * j, at.y + a.y * i + b.y * j, at.z + a.z * i + b.z * j);
      this.nor.push(l.x, l.y, l.z);
      this.uv.push(u0 + ((i + 1) / 2) * k, v0 + ((j + 1) / 2) * k);
      this.col.push(shade, shade, shade);
    }
  }

  geometry(colors = true) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

/**
 * A broadleaf tree, a metre across the crown's radius: a forked trunk, limbs
 * reaching into the crown, and sprays of leaves gathered in clumps with sky
 * between them. The foot of the trunk stands on the origin.
 */
export function treeGeometry(s: number, sprays: number): { wood: THREE.BufferGeometry; crown: THREE.BufferGeometry; height: number } {
  rand(s);
  const wood: THREE.BufferGeometry[] = [];
  const cards = new Cards();
  const fork = 0.62 + rand() * 0.2;
  const centre = new THREE.Vector3(0, fork + 0.72, 0);
  const lean = new THREE.Vector3((rand() - 0.5) * 0.14, fork, (rand() - 0.5) * 0.14);
  const limb = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, sag = 0.06) => {
    const mid = a.clone().lerp(b, 0.5).add(new THREE.Vector3((rand() - 0.5) * sag, sag * 0.6, (rand() - 0.5) * sag));
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    const g = new THREE.TubeGeometry(curve, 5, r0, 7, false);
    const p = g.attributes.position!;
    // Taper along the length: rings of eight vertices from end to end.
    for (let i = 0; i < p.count; i++) {
      const t = Math.floor(i / 8) / 5;
      const c = curve.getPoint(t);
      const k = (r0 + (r1 - r0) * t) / r0;
      p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k);
    }
    wood.push(normalise(g));
  };
  limb(new THREE.Vector3(0, -0.05, 0), lean, 0.075, 0.05);
  // Clumps of leaves on a flattened dome, each at the end of its own limb.
  const clumps: { c: THREE.Vector3; r: number }[] = [{ c: centre.clone().add(new THREE.Vector3(0, 0.34, 0)), r: 0.5 }];
  const n = 9 + Math.floor(rand() * 3);
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996 + rand() * 0.6;
    const up = -0.32 + ((i * 0.618) % 1) * 0.85;
    const out = Math.sqrt(Math.max(0.1, 1 - up * up * 1.1)) * (0.6 + rand() * 0.16);
    clumps.push({ c: centre.clone().add(new THREE.Vector3(Math.cos(a) * out, up * 0.66, Math.sin(a) * out)), r: 0.3 + rand() * 0.17 });
  }
  for (const { c } of clumps) limb(lean, c, 0.032, 0.008, 0.16);
  const total = clumps.reduce((v, c) => v + c.r * c.r, 0);
  const d = new THREE.Vector3();
  for (const { c, r } of clumps) {
    const count = Math.max(3, Math.round((sprays * r * r) / total));
    for (let i = 0; i < count; i++) {
      const y = 1 - (2 * (i + 0.5)) / count;
      const a = i * 2.39996 + rand();
      const q = Math.sqrt(1 - y * y);
      d.set(Math.cos(a) * q, y, Math.sin(a) * q);
      const depth = 0.55 + 0.45 * Math.sqrt(rand());
      const at = c.clone().addScaledVector(d, r * depth);
      at.y = c.y + (at.y - c.y) * 0.8;
      const out = at.clone().sub(centre);
      const light = d.clone().multiplyScalar(0.7).addScaledVector(out, 0.8).add(new THREE.Vector3(0, 0.25, 0));
      const face = d.clone().add(new THREE.Vector3(rand() - 0.5, rand() - 0.3, rand() - 0.5));
      // Leaves deep in the crown, and those under it, see less of the sky.
      const shade = THREE.MathUtils.clamp(0.34 + out.length() * 0.42 + d.y * 0.2 + (depth - 0.8) * 0.5, 0.26, 1.05);
      cards.add(at, face, light, r * (1.05 + rand() * 0.5) * Math.min(1.5, Math.max(1, Math.sqrt(26 / count))), shade, true);
    }
  }
  return { wood: mergeGeometries(wood)!, crown: cards.geometry(), height: centre.y };
}

/** One palm frond as a folded strip with the photographed feather on it, arching out along +x. */
function frondGeometry(length: number, rise: number, droop: number, width: number) {
  const steps = 7;
  const pos: number[] = [];
  const uv: number[] = [];
  const at = (t: number, side: number): V3 => {
    const x = t * length * (1 - 0.18 * t * t);
    const y = Math.sin(rise) * length * t - droop * length * t * t;
    // The leaflets hang from the rib, more toward the tip.
    return [x, y - Math.abs(side) * width * (0.22 + 0.25 * t), side * width];
  };
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps;
    const t1 = (i + 1) / steps;
    for (const s of [-1, 1]) {
      const q: [V3, number, number][] = [[at(t0, 0), 0.5, t0], [at(t1, 0), 0.5, t1], [at(t1, s), 0.5 + s * 0.5, t1], [at(t0, s), 0.5 + s * 0.5, t0]];
      for (const k of s > 0 ? [0, 3, 2, 0, 2, 1] : [0, 1, 2, 0, 2, 3]) {
        pos.push(...q[k]![0]);
        uv.push(q[k]![1], q[k]![2]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** A whole palm: a gently curved, ringed trunk and a crown of fronds. Height ~1; scale per instance. */
export function palmGeometry(s = 3): { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry } {
  rand(s);
  const bend = 0.12 + rand() * 0.12;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(bend * 0.3, 0.35, 0),
    new THREE.Vector3(bend * 0.8, 0.7, 0),
    new THREE.Vector3(bend, 1, 0),
  ]);
  const rings = 36;
  const trunk = new THREE.TubeGeometry(curve, rings, 0.028, 10, false);
  const p = trunk.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const ring = Math.floor(i / 11);
    const t = ring / rings;
    const c = curve.getPointAt(t);
    // A swollen foot, and the scars old fronds leave behind.
    const k = (1.3 - 0.55 * t + 0.5 * Math.exp(-t * 22)) * (ring % 2 ? 0.9 : 1);
    p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k);
  }
  trunk.computeVertexNormals();
  const fronds: THREE.BufferGeometry[] = [];
  const n = 19;
  for (let i = 0; i < n; i++) {
    // Young fronds stand up in the middle; the oldest hang around the outside.
    const age = i / (n - 1);
    const f = frondGeometry(0.46 + rand() * 0.08, 1.25 - age * 1.15, 0.38 + age * 0.4, 0.105 + rand() * 0.02);
    f.rotateY(i * 2.39996 + rand() * 0.3);
    f.translate(bend, 0.985, 0);
    fronds.push(normalise(f));
  }
  return { trunk: normalise(trunk), crown: mergeGeometries(fronds)! };
}

/** A broad leaf on its stalk, arching up and out along +z; half of `leaf.webp` each. */
function broadLeaf(len: number, width: number, stalk: number, lean: number, half: number) {
  const steps = 5;
  const pos: number[] = [];
  const uv: number[] = [];
  const spine = (t: number): [number, number] => {
    const d = stalk + len * t;
    const bend = lean + t * t * 0.62;
    return [Math.cos(bend) * d * (1 - 0.12 * t), Math.sin(bend) * d];
  };
  const quad = (a: V3, b: V3, c: V3, d: V3, u0: number, v0: number, u1: number, v1: number) => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  };
  // The blade is folded along its midrib.
  for (let i = 0; i < steps; i++) {
    const [y0, z0] = spine(i / steps);
    const [y1, z1] = spine((i + 1) / steps);
    const w = width / 2;
    const lift = width * 0.16;
    const m = half * 0.5 + 0.25;
    quad([-w, y0 + lift, z0], [0, y0, z0], [0, y1, z1], [-w, y1 + lift, z1], half * 0.5 + 0.02, i / steps, m, (i + 1) / steps);
    quad([0, y0, z0], [w, y0 + lift, z0], [w, y1 + lift, z1], [0, y1, z1], m, i / steps, half * 0.5 + 0.48, (i + 1) / steps);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** The leaves of a broad-leaved plant (bird of paradise, rubber plant) growing from a point. */
export function broadLeaves(b: Bucket, leafKey: string, x: number, y: number, z: number, scale: number, leaves = 13) {
  for (let i = 0; i < leaves; i++) {
    const age = i / (leaves - 1);
    const len = (0.42 + rand() * 0.16) * scale;
    const stalk = (0.56 - age * 0.38 + rand() * 0.08) * scale;
    const lean = 0.1 + age * 0.55 + rand() * 0.1;
    const spin = i * 2.39996 + rand() * 0.4;
    const g = broadLeaf(len, len * 0.34, stalk, lean, i % 2);
    g.rotateY(spin);
    g.translate(x, y, z);
    b.add(leafKey, g);
    const stem = new THREE.CylinderGeometry(0.008 * scale, 0.013 * scale, stalk, 5).translate(0, stalk / 2, 0);
    stem.rotateX(lean);
    stem.rotateY(spin);
    stem.translate(x, y, z);
    b.add('stem', stem);
  }
}

/** A potted plant: a tapered planter with a rim, soil, and broad leaves on arching stalks. */
export function pottedPlant(b: Bucket, potKey: string, leafKey: string, x: number, y: number, z: number, scale = 1, s = 1) {
  rand(s * 97 + 13);
  const h = 0.52 * scale;
  b.cylinder(potKey, [x, y + h / 2, z], 0.25 * scale, 0.18 * scale, h, 24);
  b.cylinder(potKey, [x, y + h - 0.02 * scale, z], 0.265 * scale, 0.26 * scale, 0.05 * scale, 24);
  b.cylinder('soil', [x, y + h + 0.004, z], 0.23 * scale, 0.23 * scale, 0.01, 20);
  broadLeaves(b, leafKey, x, y + h * 0.95, z, scale);
}

/** Sprays of leaves over a rounded mass: a shrub, or a length of hedge when `box` squares it off. Unit radius. */
export function shrubGeometry(s = 5, sprays = 34, box = false) {
  rand(s);
  const cards = new Cards();
  const d = new THREE.Vector3();
  const up = new THREE.Vector3(0, 0.35, 0);
  for (let i = 0; i < sprays; i++) {
    const y = 1 - (1.35 * (i + 0.5)) / sprays;
    const a = i * 2.39996 + rand() * 0.5;
    const q = Math.sqrt(Math.max(0, 1 - y * y));
    d.set(Math.cos(a) * q, y, Math.sin(a) * q);
    const at = d.clone();
    if (box) {
      // Push the sphere out toward its cube, as shears would leave it.
      const m = Math.max(Math.abs(d.x), Math.abs(d.y), Math.abs(d.z));
      at.multiplyScalar(0.55 + 0.45 / m);
    }
    at.multiplyScalar(0.72 + rand() * (box ? 0.08 : 0.22));
    const face = d.clone().add(new THREE.Vector3(rand() - 0.5, rand() * 0.7, rand() - 0.5).multiplyScalar(box ? 0.5 : 1));
    cards.add(at, face, d.clone().add(up), (box ? 0.95 : 0.85) + rand() * 0.35, THREE.MathUtils.clamp(0.62 + d.y * 0.42, 0.3, 1.05), true);
  }
  return cards.geometry();
}

/** The dark heart of a shrub, so no light shows through it. */
export function shrubCore() {
  const g = new THREE.IcosahedronGeometry(0.72, 1);
  g.scale(1, 0.95, 1);
  return normalise(g);
}

/** A shrub set straight into a bucket, for planters and roof gardens. */
export function bush(b: Bucket, key: 'hedge' | 'flower', x: number, y: number, z: number, r: V3, s: number, sprays = 20) {
  const g = shrubGeometry(s, sprays);
  g.scale(...r);
  if (key === 'flower') wholeTile(g);
  g.translate(x, y, z);
  b.add(key, g);
  b.add('foliageCore', shrubCore().scale(...r).translate(x, y, z));
}

/** Blossom has a sheet of its own: spread each card's quarter over the whole of it. */
export function wholeTile(g: THREE.BufferGeometry) {
  const uv = g.attributes.uv!;
  for (let i = 0; i < uv.count; i += 6) {
    const u0 = Math.min(uv.getX(i), uv.getX(i + 1), uv.getX(i + 2));
    const v0 = Math.min(uv.getY(i), uv.getY(i + 1), uv.getY(i + 2));
    for (let k = i; k < i + 6; k++) uv.setXY(k, (uv.getX(k) - u0) * 2, (uv.getY(k) - v0) * 2);
  }
  return g;
}

/** A tuft of grass blades, to break the edge where a lawn meets stone. */
export function tuftGeometry(s = 11) {
  rand(s);
  const pos: number[] = [];
  const nor: number[] = [];
  for (let i = 0; i < 26; i++) {
    const a = rand() * 6.283;
    const r = Math.sqrt(rand()) * 0.5;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = 0.09 + rand() * 0.11;
    const t = rand() * 6.283;
    const w = 0.011;
    const lx = (rand() - 0.5) * 0.1;
    const lz = (rand() - 0.5) * 0.1;
    pos.push(x - Math.cos(t) * w, 0, z - Math.sin(t) * w, x + Math.cos(t) * w, 0, z + Math.sin(t) * w, x + lx, h, z + lz);
    for (let k = 0; k < 3; k++) nor.push(0, 1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return normalise(g);
}

/**
 * A closed shell lofted through sections along x. Each station gives the
 * half-widths at the foot and the top and the heights between; `square` near 0
 * is a rounded tube, near 1 a crisp box.
 */
export function loft(stations: { x: number; y0: number; y1: number; w0: number; w1: number }[], square = 0.75, around = 28) {
  const pos: number[] = [];
  const index: number[] = [];
  const e = 1 - square;
  const pw = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), Math.max(0.12, e));
  for (const s of stations) {
    for (let i = 0; i <= around; i++) {
      const a = (i / around) * Math.PI * 2;
      const v = (pw(Math.sin(a)) + 1) / 2;
      const w = s.w0 + (s.w1 - s.w0) * v;
      pos.push(s.x, s.y0 + (s.y1 - s.y0) * v, pw(Math.cos(a)) * w);
    }
  }
  const row = around + 1;
  for (let k = 0; k < stations.length - 1; k++)
    for (let i = 0; i < around; i++) {
      const a = k * row + i;
      index.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  // Cap both ends on their middle.
  for (const [k, flip] of [[0, true], [stations.length - 1, false]] as const) {
    const s = stations[k]!;
    const mid = pos.length / 3;
    pos.push(s.x, (s.y0 + s.y1) / 2, 0);
    for (let i = 0; i < around; i++) {
      const a = k * row + i;
      if (flip) index.push(mid, a, a + 1);
      else index.push(mid, a + 1, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Instanced placement helper. */
export function instanced(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  items: { p: V3; s: V3 | number; ry?: number; color?: THREE.Color }[],
  cast = true,
) {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  items.forEach((it, i) => {
    e.set(0, it.ry ?? 0, 0);
    q.setFromEuler(e);
    const sc = typeof it.s === 'number' ? new THREE.Vector3(it.s, it.s, it.s) : new THREE.Vector3(...it.s);
    m.compose(new THREE.Vector3(...it.p), q, sc);
    mesh.setMatrixAt(i, m);
    if (it.color) mesh.setColorAt(i, it.color);
  });
  mesh.count = items.length;
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}
