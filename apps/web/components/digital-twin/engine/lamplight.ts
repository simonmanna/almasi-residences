import * as THREE from 'three';
import type { Rect, TourScene } from '../../../lib/digital-twin';

/**
 * The light of a home's lamps, worked out once when the home is furnished.
 *
 * Lighting every pixel from every lamp is what makes a furnished room slow to
 * draw. Lamps do not move, so their light is measured on a fine grid of points
 * through the home instead: at each, which way the light flows and how much
 * arrives from all round. A material then needs one look-up, however many lamps
 * there are, and walls stop the light of the room next door.
 */

export interface Lamp {
  p: readonly [number, number, number];
  intensity: number;
  distance: number;
}

/** Metres between the points of the grid, across and up. */
const CELL = 0.2;
const RISE = 0.24;
/** The top of a doorway. */
const HEAD = 2.45;
/** The share of a lamp's light that comes back off walls and floor. */
const BOUNCE = 0.45;

/** What stops lamplight: walls the whole way up, and the wall over each doorway. */
function walls(scene: TourScene): { full: Rect[]; heads: Rect[] } {
  const facade = scene.facade
    .filter((f) => f.kind === 'wall' || f.kind === 'high')
    .map(({ from: [ax, az], to: [bx, bz] }): Rect => [Math.min(ax, bx) - 0.05, Math.min(az, bz) - 0.05, Math.max(ax, bx) + 0.05, Math.max(az, bz) + 0.05]);
  return { full: [...scene.partitions, ...facade], heads: [...scene.doors] };
}

/** Where a line in plan enters a rectangle, as a share of its length; 2 when it misses. `leaves` holds where it comes out. */
let leaves = 0;
function enters(r: Rect, x: number, z: number, dx: number, dz: number): number {
  let t0 = 0;
  let t1 = 1;
  if (Math.abs(dx) < 1e-6) {
    if (x < r[0] || x > r[2]) return 2;
  } else {
    const a = (r[0] - x) / dx;
    const b = (r[2] - x) / dx;
    t0 = Math.max(t0, a < b ? a : b);
    t1 = Math.min(t1, a < b ? b : a);
  }
  if (Math.abs(dz) < 1e-6) {
    if (z < r[1] || z > r[3]) return 2;
  } else {
    const a = (r[1] - z) / dz;
    const b = (r[3] - z) / dz;
    t0 = Math.max(t0, a < b ? a : b);
    t1 = Math.min(t1, a < b ? b : a);
  }
  if (t0 >= t1) return 2;
  leaves = t1;
  return t0;
}

export interface LampField {
  size: [number, number, number];
  /** Per point: the flow of light (x, y, z), and what arrives evenly from all round. */
  data: Float32Array;
}

/** Measures the lamps' light through a home, in the scene's own frame. */
export function measureLamps(scene: TourScene, lamps: readonly Lamp[]): LampField {
  const [x0, z0, x1, z1] = scene.bounds;
  const nx = Math.ceil((x1 - x0) / CELL) + 1;
  const ny = Math.ceil(scene.ceiling / RISE) + 1;
  const nz = Math.ceil((z1 - z0) / CELL) + 1;
  const data = new Float32Array(nx * ny * nz * 4);
  const total = new Float32Array(nx * ny * nz);
  const solid = walls(scene);
  for (const { p: [lx, ly, lz], intensity, distance } of lamps) {
    const near = (b: Rect) => b[0] < lx + distance && b[2] > lx - distance && b[1] < lz + distance && b[3] > lz - distance;
    const full = solid.full.filter(near);
    const heads = solid.heads.filter(near);
    const i0 = Math.max(0, Math.floor((lx - distance - x0) / CELL));
    const i1 = Math.min(nx - 1, Math.ceil((lx + distance - x0) / CELL));
    const k0 = Math.max(0, Math.floor((lz - distance - z0) / CELL));
    const k1 = Math.min(nz - 1, Math.ceil((lz + distance - z0) / CELL));
    for (let k = k0; k <= k1; k++)
      for (let i = i0; i <= i1; i++) {
        const dx = lx - (x0 + i * CELL);
        const dz = lz - (z0 + k * CELL);
        const flat = dx * dx + dz * dz;
        if (flat > distance * distance) continue;
        // A wall stands floor to ceiling, so it shades the whole column of points behind it.
        let shaded = false;
        for (let w = 0; w < full.length && !shaded; w++) shaded = enters(full[w]!, lx, lz, -dx, -dz) < 2;
        if (shaded) continue;
        // Through a doorway, light passes only below its head.
        const spans: number[] = [];
        for (const h of heads) {
          const t = enters(h, lx, lz, -dx, -dz);
          if (t < 2) spans.push(t, leaves);
        }
        for (let j = 0; j < ny; j++) {
          const y = j * RISE;
          const dy = ly - y;
          // A lamp has a size: right beside it, light does not grow without end.
          const d2 = Math.max(0.12, flat + dy * dy);
          const fall = 1 - (d2 / (distance * distance)) ** 2;
          if (fall <= 0) continue;
          let over = false;
          for (let h = 0; h < spans.length; h += 2) over ||= Math.max(ly - dy * spans[h]!, ly - dy * spans[h + 1]!) > HEAD;
          if (over) continue;
          const e = (intensity * fall * fall) / d2;
          const d = Math.sqrt(d2);
          const at = (k * ny + j) * nx + i;
          data[at * 4]! += (e * dx) / d;
          data[at * 4 + 1]! += (e * dy) / d;
          data[at * 4 + 2]! += (e * dz) / d;
          total[at]! += e;
        }
      }
  }
  for (let at = 0; at < total.length; at++) {
    const flow = Math.hypot(data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!);
    // Light that meets from opposite sides cancels in the flow, not in the room.
    data[at * 4 + 3] = (total[at]! - flow) * 0.25 + total[at]! * BOUNCE * 0.25;
  }
  return { size: [nx, ny, nz], data };
}

export const lampTexture = ({ size, data }: LampField) => {
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]!);
  const t = new THREE.Data3DTexture(half, ...size);
  t.format = THREE.RGBAFormat;
  t.type = THREE.HalfFloatType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
};

/** Shared by every material indoors: whichever home the visitor is in sets them. */
export const lampUniforms = () => ({
  lampField: { value: lampTexture({ size: [1, 1, 1], data: new Float32Array(4) }) },
  /** Turns a point in the world into a place in the grid: `world * scale + shift`. */
  lampScale: { value: new THREE.Vector3(1, 1, 1) },
  lampShift: { value: new THREE.Vector3() },
  lampColor: { value: new THREE.Color(0, 0, 0) },
});
export type LampUniforms = ReturnType<typeof lampUniforms>;

/** Fits the grid of a home, standing at `origin` in the world, to the uniforms. */
export function placeLamps(u: LampUniforms, scene: TourScene, texture: THREE.Data3DTexture, origin: THREE.Vector3) {
  const { width, height, depth } = texture.image as { width: number; height: number; depth: number };
  const [x0, z0] = scene.bounds;
  u.lampField.value = texture;
  u.lampScale.value.set(1 / (CELL * width), 1 / (RISE * height), 1 / (CELL * depth));
  // The first point sits in the middle of the first texel.
  u.lampShift.value.set(0.5 / width, 0.5 / height, 0.5 / depth).sub(new THREE.Vector3(x0, 0, z0).add(origin).multiply(u.lampScale.value));
}

const DECLARE = `
uniform highp sampler3D lampField;
uniform vec3 lampScale;
uniform vec3 lampShift;
uniform vec3 lampColor;
#include <lights_physical_pars_fragment>`;

// The flow lights a surface like one lamp from its direction, highlight and all; the rest is even.
const APPLY = `
#include <lights_fragment_begin>
{
  vec3 lampAt = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
  vec3 lampOut = normalize( ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz );
  // Half a step off the wall, so a room never reads the light behind it.
  vec4 lamps = texture( lampField, ( lampAt + lampOut * 0.14 ) * lampScale + lampShift );
  float flow = length( lamps.xyz );
  if ( flow > 0.001 ) {
    directLight.direction = normalize( ( viewMatrix * vec4( lamps.xyz, 0.0 ) ).xyz );
    directLight.color = lampColor * flow;
    directLight.visible = true;
    // Several lamps seen as one: their highlight on polished stone is broad, never a glare.
    PhysicalMaterial soft = material;
    soft.roughness = max( soft.roughness, 0.42 );
    #ifdef USE_CLEARCOAT
      soft.clearcoatRoughness = max( soft.clearcoatRoughness, 0.42 );
    #endif
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, soft, reflectedLight );
  }
  irradiance += lampColor * lamps.w;
}`;

/**
 * Reflections come from a studio of bright panels. Polished stone seen at a
 * shallow angle would mirror one at full strength, as no lit ceiling here could:
 * keep a reflection within what the room itself holds.
 */
const CALM = `
#include <lights_fragment_maps>
radiance = min( radiance, vec3( 1.1 ) );
clearcoatRadiance = min( clearcoatRadiance, vec3( 1.1 ) );`;

/** Teaches a standard or physical material to take its lamplight from the grid. */
export function lampLit<M extends THREE.Material>(m: M, u: LampUniforms): M {
  // Glass shows what is behind it; lamplight on the pane itself is not worth its price.
  if (!(m instanceof THREE.MeshStandardMaterial) || (m instanceof THREE.MeshPhysicalMaterial && m.transparent)) return m;
  const before = m.onBeforeCompile.bind(m);
  const key = m.customProgramCacheKey.bind(m)();
  const plain = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? key : '';
  m.onBeforeCompile = (s, r) => {
    before(s, r);
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_pars_fragment>', DECLARE).replace('#include <lights_fragment_begin>', APPLY).replace('#include <lights_fragment_maps>', CALM);
  };
  m.customProgramCacheKey = () => `lamplit:${plain}`;
  return m;
}
