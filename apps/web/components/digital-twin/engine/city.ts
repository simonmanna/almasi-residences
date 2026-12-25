import * as THREE from 'three';
import { loft, rand, type V3 } from './geometry';
import * as T from './textures';

/**
 * The city around the plot: Kimihurura's embassies, offices, shops and hotels,
 * the streets between them, and the skyline on the hills. Illustrative, not
 * surveyed; only the embassy to the north, the Convention Centre to the east
 * and downtown to the west stand where they really are, brought closer.
 *
 * Every building is drawn in one call. Its walls are plain; the shader lays out
 * storeys, bays, frames, glass and lit rooms from metres along the wall.
 */

/** Centre lines of the streets, and half their width. The first across is the plot's own. */
export const STREETS = { z: [32.2, 116, 196, -84, -160, -236], x: [-76, 78, -156, 158, -238, 240], half: 5.2, walk: 2.6 } as const;
const OWN = { half: 5.7, z: 32.2 };
/** [x0, z0, x1, z1]: the embassy's garden, the beds of the square, the strip by the coffee house. */
const LAWNS = [
  [-19.6, -71.6, 33.8, -31.4], [-52, 50, -38, 57], [-31, 50, -12, 57], [-5, 50, 16, 57], [-26, -10, -17.4, 21.2],
] as const;
/** Kept open, so the building is seen whole from across the street; phones stand further back. */
const SQUARE = { x0: -58, x1: 24, z0: 40, z1: 84 } as const;

export const atJunction = (x: number, pad = 0) => STREETS.x.some((s) => Math.abs(x - s) < STREETS.half + STREETS.walk + pad);
const onStreet = (x: number, z: number, pad: number) =>
  STREETS.x.some((s) => Math.abs(x - s) < STREETS.half + pad) || STREETS.z.some((s) => Math.abs(z - s) < STREETS.half + pad);

/** How a wall is laid out. */
const PLAIN = 0;
const CURTAIN = 1;
const PUNCHED = 2;
const RIBBON = 3;
const FINS = 4;
type Style = 0 | 1 | 2 | 3 | 4;

const SIGNS = ['EMBASSY', 'BANK', 'HOTEL', 'COFFEE HOUSE', 'PHARMACY', 'SUPERMARKET', 'RESTAURANT', 'BUSINESS CENTRE', 'CLINIC', 'BAKERY', 'BOOKSHOP', 'OFFICES', 'FITNESS', 'GALLERY', 'TRAVEL', 'FLAG'] as const;
type Sign = (typeof SIGNS)[number];
const GROUNDS: Partial<Record<Sign, string>> = { BANK: '#12325A', HOTEL: '#2A211B', PHARMACY: '#0F5B3C', SUPERMARKET: '#8E2A1E', CLINIC: '#1B5870', FITNESS: '#26262A', RESTAURANT: '#5A2A1C', EMBASSY: '#3A2F24' };

const TONES = ['#E6E0D6', '#D6CDBF', '#C2B8A8', '#EFEBE4', '#B4A692', '#A9AAA8', '#CDB79B', '#8F8A84'];

/** Writes boxes into one mesh. A lot is the ground a building stands on: it leaves the picture as one. */
class Blocks {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private wall: number[] = [];
  private lot: number[] = [];
  private at: [number, number, number, number] = [0, 0, 0, 0];

  /** What follows stands on this lot. A radius of nought never leaves the picture. */
  on(x: number, z: number, r: number, top: number) {
    this.at = [x, z, r, top];
  }

  quad(a: V3, b: V3, c: V3, d: V3, n: V3, uv: [number, number, number, number], color: THREE.Color, wall: [number, number, number, number]) {
    for (const [p, u, v] of [[a, uv[0], uv[1]], [b, uv[2], uv[1]], [c, uv[2], uv[3]], [a, uv[0], uv[1]], [c, uv[2], uv[3]], [d, uv[0], uv[3]]] as const) {
      this.pos.push(...p);
      this.nor.push(...n);
      this.uv.push(u, v);
      this.col.push(color.r, color.g, color.b);
      this.wall.push(...wall);
      this.lot.push(...this.at);
    }
  }

  /** A box on a base at `y0`, turned `ry`; its four walls in `style`. */
  box(cx: number, cz: number, w: number, d: number, y0: number, y1: number, color: THREE.Color, style: Style = PLAIN, seed = 0, ry = 0, roof = color) {
    const [c, s] = [Math.cos(ry), Math.sin(ry)];
    const P = (x: number, y: number, z: number): V3 => [cx + x * c + z * s, y, cz - x * s + z * c];
    const N = (x: number, z: number): V3 => [x * c + z * s, 0, -x * s + z * c];
    const h = y1 - y0;
    const [a, b] = [w / 2, d / 2];
    const side = (x0: number, z0: number, x1: number, z1: number, n: V3, len: number, k: number) =>
      this.quad(P(x0, y0, z0), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z0), n, [0, 0, len, h], color, [style, seed + k, len, h]);
    side(-a, b, a, b, N(0, 1), w, 0.1);
    side(a, -b, -a, -b, N(0, -1), w, 0.2);
    side(a, b, a, -b, N(1, 0), d, 0.3);
    side(-a, -b, -a, b, N(-1, 0), d, 0.4);
    this.quad(P(-a, y1, b), P(a, y1, b), P(a, y1, -b), P(-a, y1, -b), [0, 1, 0], [0, 0, w, d], roof, [PLAIN, 0, w, h]);
  }

  /** A hipped roof over a house. */
  hip(cx: number, cz: number, w: number, d: number, y0: number, h: number, ry: number, color: THREE.Color) {
    const [c, s] = [Math.cos(ry), Math.sin(ry)];
    const P = (x: number, y: number, z: number): V3 => [cx + x * c + z * s, y, cz - x * s + z * c];
    const [a, b] = [w / 2 + 0.5, d / 2 + 0.5];
    const r = Math.max(0, a - b);
    const corners = [[-a, b], [a, b], [a, -b], [-a, -b]] as const;
    const ridge = [[-r, 0], [r, 0], [r, 0], [-r, 0]] as const;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const p = [P(corners[i]![0], y0, corners[i]![1]), P(corners[j]![0], y0, corners[j]![1]), P(ridge[j]![0], y0 + h, ridge[j]![1]), P(ridge[i]![0], y0 + h, ridge[i]![1])] as const;
      const [u, v] = [new THREE.Vector3(...p[1]).sub(new THREE.Vector3(...p[0])), new THREE.Vector3(...p[2]).sub(new THREE.Vector3(...p[0]))];
      const n = u.cross(v).normalize();
      this.quad(p[0], p[1], p[2], p[3], [n.x, n.y, n.z], [0, 0, 1, 1], color, [PLAIN, 0, w, h]);
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('wall', new THREE.Float32BufferAttribute(this.wall, 4));
    g.setAttribute('lot', new THREE.Float32BufferAttribute(this.lot, 4));
    return g;
  }
}

/**
 * Whatever stands between the visitor and the residence sinks out of the way.
 * `viewer.w` is 0 where nothing should: from inside a home the city is the view.
 */
const SINK_HEAD = 'attribute vec4 lot; uniform vec4 viewer;';
const SINK = `
if (lot.z > 0.0 && viewer.w > 0.5) {
  vec2 sight = viewer.xz;
  float along = clamp(dot(lot.xy, sight) / max(1.0, dot(sight, sight)), 0.0, 1.15);
  float off = length(lot.xy - sight * along);
  float level = mix(4.0, viewer.y, min(1.0, along));
  float wide = lot.z + 4.0 + 24.0 * (1.0 - min(1.0, along));
  float hides = (1.0 - smoothstep(wide, wide + 9.0, off)) * smoothstep(-3.0, 1.0, lot.w - level) * smoothstep(0.12, 0.2, along);
  transformed.y = transformed.y * (1.0 - hides) - hides * 0.3;
}`;

const FACADE = `
varying vec2 vWall; varying vec4 vLay; varying vec3 vAtCity; varying vec3 vOutCity;
uniform float cityNight;
vec3 cityGlow = vec3(0.0); float cityGlass = 0.0;
float cHash(float n){ return fract(sin(n * 78.233) * 43758.5453); }
float cHash2(vec2 p, float s){ return fract(sin(dot(p, vec2(127.1, 311.7)) + s * 17.17) * 43758.5453); }
// How much of the pixel lies between two lines; past the size of a bay, its share of the bay.
float between(float x, float lo, float hi, float px, float bay){
  float m = clamp((x - lo) / px + 0.5, 0.0, 1.0) * clamp((hi - x) / px + 0.5, 0.0, 1.0);
  return mix(m, max(0.0, hi - lo) / bay, smoothstep(0.3, 0.9, px / bay));
}
vec3 facade(vec3 wall){
  float style = floor(vLay.x + 0.5);
  float px = max(1e-4, fwidth(vWall.x)); float py = max(1e-4, fwidth(vWall.y));
  // Walls darken toward the pavement and are never quite even.
  vec3 col = wall * mix(0.72, 1.0, smoothstep(0.0, 3.5, vWall.y));
  if (style < 0.5) return col;
  float seed = vLay.y;
  float S = vLay.w / max(1.0, floor(vLay.w / 3.5));
  float want = style < 1.5 ? 1.5 : style < 2.5 ? 3.3 : style < 3.5 ? 5.0 : 1.7;
  float n = max(1.0, floor(vLay.z / want + 0.5)); float bay = vLay.z / n;
  float level = floor(vWall.y / S); float v = vWall.y - level * S;
  float c = floor(vWall.x / bay); float u = vWall.x - c * bay;
  float lo = 0.06, hi = bay - 0.06, sill = 0.75, head = S - 0.12;
  vec3 tint = vec3(0.055, 0.095, 0.115);
  if (style > 1.5) { lo = bay * 0.2; hi = bay * 0.8; sill = 0.95; head = S - 0.6; tint = vec3(0.05, 0.06, 0.065); }
  if (style > 2.5) { lo = 0.05; hi = bay - 0.05; sill = 1.05; head = S - 0.5; tint = vec3(0.045, 0.075, 0.085); }
  if (style > 3.5) { lo = 0.3; hi = bay - 0.3; sill = 0.35; head = S - 0.3; tint = vec3(0.06, 0.07, 0.07); }
  // The top storey keeps a parapet; the ground floor is all shop window.
  bool shop = level < 0.5;
  if (shop) { float k = floor(bay < 2.5 ? 2.0 : 1.0); bay *= k; c = floor(vWall.x / bay); u = vWall.x - c * bay; lo = 0.12; hi = bay - 0.12; sill = 0.25; head = S - 0.75; }
  float open = between(u, lo, hi, px, bay) * between(v, sill, head, py, S);
  float pane = between(u, lo + 0.06, hi - 0.06, px, bay) * between(v, sill + 0.06, head - 0.06, py, S);
  if (style < 1.5 && !shop) {
    // Glass from edge to edge: the floors behind show as darker bands.
    float band = 1.0 - between(v, sill, head, py, S);
    float mull = 1.0 - between(u, 0.04, bay - 0.04, px, bay);
    col = mix(tint * 1.5 + wall * 0.05, vec3(0.16, 0.165, 0.17), max(mull, 0.35 * band));
    cityGlass = 1.0 - 0.75 * mull;
  }
  if (style > 2.5 && style < 3.5 && !shop) col *= 1.0 - 0.12 * between(v, head, head + 0.12, py, S);
  col = mix(col, vec3(0.03), max(0.0, open - pane));
  // Inside: a ceiling with its lights, and a back wall, followed along the line of sight.
  vec3 ray = normalize(vAtCity - viewerAt); vec3 out3 = normalize(vOutCity);
  vec3 along = vec3(out3.z, 0.0, -out3.x);
  vec3 d = vec3(dot(ray, along), ray.y, max(0.03, -dot(ray, out3)));
  float rise = d.y > 0.0 ? (S - 0.3 - v) / max(d.y, 1e-3) : v / max(-d.y, 1e-3);
  float deep = 6.0 / d.z; float t = min(rise, deep);
  vec3 q = vec3(vWall.x + d.x * t, v + d.y * t, d.z * t);
  float room = style < 1.5 || style > 2.5 ? floor(vWall.x / (bay * floor(6.0 / bay + 0.5))) : c;
  float who = cHash2(vec2(room, level), seed);
  float on = shop ? step(cHash2(vec2(room, 3.0), seed), 0.88) : step(who, style > 1.5 && style < 2.5 ? 0.5 : 0.44);
  float strip = d.y > 0.0 && rise < deep ? smoothstep(0.62, 0.8, sin(q.z * 3.4) * 0.5 + 0.5) * 2.2 + 0.55 : (rise < deep ? 0.28 : 0.42 + 0.22 * cHash(floor(q.x * 0.7) + who * 9.0));
  float near2 = smoothstep(0.35, 0.05, max(px / bay, py / S));
  strip = mix(0.6, strip, near2);
  vec3 lamp = mix(vec3(1.0, 0.66, 0.36), vec3(0.86, 0.92, 1.0), step(0.62, cHash(who * 31.0 + 2.0)) * (style > 1.5 && style < 2.5 ? 0.0 : 0.8));
  if (shop) {
    // Shelves along the back wall, a counter before them, spots above.
    vec2 g = vec2(vWall.x + d.x * 3.2 / d.z, v + d.y * 3.2 / d.z);
    float goods = 0.5 + 0.4 * cHash2(floor(g * vec2(1.6, 2.4)), seed);
    float shelf = step(0.12, fract(g.y * 2.4)) * step(0.05, fract(g.x * 0.7));
    float counter = step(g.y, 0.95) * step(0.35, cHash(floor(g.x / 2.6) + seed));
    float spot = exp(-pow(fract(g.x / 1.5) - 0.5, 2.0) * 14.0) * smoothstep(0.6, 2.8, g.y);
    strip = mix(0.75, mix(goods * shelf, 0.22, counter) * (0.55 + 0.9 * spot), near2);
    if (rise < deep && d.y < 0.0 && t < 3.2 / d.z) strip = 0.34;
    lamp = mix(vec3(1.0, 0.70, 0.42), vec3(1.0, 0.86, 0.68), cHash(who * 13.0)) * 1.25;
  }
  // Blinds, some down, some half way.
  float blind = step(0.5, cHash2(vec2(c, level), seed + 5.0)) * step(head - (head - sill) * cHash2(vec2(c, level), seed + 9.0) * 0.8, v) * (shop ? 0.0 : near2);
  vec3 behind = mix(tint, vec3(0.30, 0.29, 0.27), blind * 0.5) + (shop ? vec3(0.05, 0.035, 0.02) : vec3(0.0));
  col = mix(col, behind, pane);
  cityGlass = max(cityGlass * (1.0 - 0.5 * blind), pane * (1.0 - 0.6 * blind));
  cityGlow = lamp * strip * on * pane * (1.0 - 0.45 * blind) * cityNight * (0.3 + 0.55 * cHash(who * 7.0));
  return col;
}`;

export class City {
  readonly root = new THREE.Group();
  /** Ground plan of everything built near the plot, so nothing is planted through a wall. */
  private taken: [number, number, number, number][] = [];
  private uniforms = { viewer: { value: new THREE.Vector4(0, 0, 0, 0) }, viewerAt: { value: new THREE.Vector3() }, cityNight: { value: 0 } };
  private signs = new THREE.MeshStandardMaterial({ roughness: 0.5, emissive: '#FFFFFF', emissiveIntensity: 0.2 });
  private dome = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.2, emissive: '#FFFFFF', emissiveIntensity: 0 });
  private blocks = new Blocks();
  private boards = new Blocks();
  private seed = 1;

  constructor(private own: (m: THREE.Material, t?: THREE.Texture) => THREE.Material, private frame: THREE.Material) {
    this.root.name = 'city';
  }

  /** Anything standing within `pad` metres. */
  built(x: number, z: number, pad: number) {
    return this.taken.some(([x0, z0, x1, z1]) => x > x0 - pad && x < x1 + pad && z > z0 - pad && z < z1 + pad);
  }

  /** On the asphalt or its walkway. */
  static street(x: number, z: number, pad: number = STREETS.walk) {
    return onStreet(x, z, pad);
  }

  build(quality: 'high' | 'lite', ridge: (x: number, z: number) => number) {
    rand(4242);
    this.neighbours();
    this.district();
    this.skyline(quality === 'high' ? 1700 : 1150, ridge);
    const m = this.facadeMaterial();
    const walls = new THREE.Mesh(this.blocks.geometry(), m);
    walls.receiveShadow = true;
    const atlas = signAtlas();
    this.signs.map = this.signs.emissiveMap = atlas;
    this.signs.onBeforeCompile = (s) => {
      s.uniforms.viewer = this.uniforms.viewer;
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${SINK_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${SINK}`);
    };
    this.own(this.signs, atlas);
    const boards = new THREE.Mesh(this.boards.geometry(), this.signs);
    for (const o of [walls, boards]) o.frustumCulled = false;
    this.root.add(walls, boards);
    this.convention(ridge);
    this.traffic();
  }

  private facadeMaterial() {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, envMapIntensity: 1 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${SINK_HEAD}\nattribute vec4 wall; varying vec2 vWall; varying vec4 vLay; varying vec3 vAtCity; varying vec3 vOutCity;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvWall = uv; vLay = wall; vOutCity = normal; ${SINK}\nvAtCity = transformed;`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform vec3 viewerAt;\n${FACADE}`)
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = facade(diffuseColor.rgb);')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.07, cityGlass);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = 0.0;')
        // Coated glass gives back more of the sky than clear glass does.
        .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = mix(material.specularColor, vec3(0.17, 0.19, 0.2), cityGlass);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += cityGlow;');
    };
    m.customProgramCacheKey = () => 'city';
    return this.own(m) as THREE.MeshStandardMaterial;
  }

  /** One building: its body, floor edges, parapet, plant on the roof, and a name over the door. */
  private put(cx: number, cz: number, w: number, d: number, floors: number, style: Style, o: { sign?: Sign; face?: 1 | -1; tone?: string; crown?: boolean; hipped?: boolean } = {}) {
    const b = this.blocks;
    const seed = this.seed++;
    const h = floors * 3.5;
    const wall = new THREE.Color(o.tone ?? TONES[Math.floor(rand() * TONES.length)]!);
    const roof = new THREE.Color('#8A8680').multiplyScalar(0.8 + rand() * 0.4);
    const pale = wall.clone().lerp(new THREE.Color('#F4F1EC'), 0.45);
    b.on(cx, cz, Math.hypot(w, d) / 2, h + 3);
    this.boards.on(cx, cz, Math.hypot(w, d) / 2, h + 3);
    this.taken.push([cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2]);
    b.box(cx, cz, w, d, 0, h, wall, style, seed, 0, roof);
    // Floor edges catch the light and give the flat wall its depth.
    if (style === RIBBON || style === FINS) for (let f = 1; f <= floors; f++) b.box(cx, cz, w + 0.7, d + 0.7, f * 3.5 - 0.3, f * 3.5, pale);
    if (style === PUNCHED) {
      for (let f = 1; f < floors; f++) {
        // Balconies on the street side.
        const n = Math.max(1, Math.round(w / 9));
        for (let i = 0; i < n; i++) {
          const x = cx - w / 2 + (w * (i + 0.5)) / n;
          for (const s of [1, -1]) {
            b.box(x, cz + s * (d / 2 + 0.6), 3.4, 1.2, f * 3.5 - 0.12, f * 3.5 + 0.06, pale);
            b.box(x, cz + s * (d / 2 + 1.17), 3.4, 0.06, f * 3.5 + 0.06, f * 3.5 + 1.0, new THREE.Color('#3B4548'));
          }
        }
      }
    }
    if (style === FINS) {
      const n = Math.round(w / 1.7);
      for (let i = 0; i <= n; i++) for (const s of [1, -1]) b.box(cx - w / 2 + (w * i) / n, cz + s * (d / 2 + 0.22), 0.14, 0.44, 3.5, h, pale);
    }
    // Parapet, then the lift house and the plant.
    if (!o.hipped) {
      for (const s of [1, -1]) {
        b.box(cx, cz + s * (d / 2 - 0.12), w, 0.24, h, h + 0.9, pale);
        b.box(cx + s * (w / 2 - 0.12), cz, 0.24, d, h, h + 0.9, pale);
      }
      b.box(cx + w * 0.16, cz - d * 0.1, w * 0.3, d * 0.34, h, h + 2.8, pale, PLAIN, 0, 0, roof);
      for (let i = 0; i < 3; i++) b.box(cx - w * 0.3 + i * 2.2, cz + d * 0.18, 1.5, 1.2, h, h + 1.1, new THREE.Color('#9EA1A2'));
    }
    if (o.crown) {
      b.box(cx, cz, w * 0.72, d * 0.72, h, h + 3.5, wall, CURTAIN, seed, 0, roof);
      b.box(cx, cz, w * 0.72 + 1.6, d * 0.72 + 1.6, h + 3.5, h + 3.8, pale);
    }
    const face = o.face ?? 1;
    const z = cz + face * (d / 2);
    // A canopy over the pavement, and the name on it.
    b.box(cx, z + face * 0.9, w * 0.5, 1.8, 2.95, 3.12, new THREE.Color('#33312E'));
    if (o.sign) this.board(o.sign, cx, 3.62, z + face * 0.3 + (style === RIBBON || style === FINS ? face * 0.25 : 0), Math.min(w * 0.45, 9), face);
  }

  /** A lit board `w` wide, its middle at (x, y, z), read from the side it faces. */
  private board(sign: Sign, x: number, y: number, z: number, w: number, face: 1 | -1, h = w / 8) {
    const i = SIGNS.indexOf(sign);
    const [u0, v0] = [(i % 2) * 0.5, 1 - (Math.floor(i / 2) + 1) / 8];
    const a = (face * w) / 2;
    this.boards.quad([x - a, y - h / 2, z], [x + a, y - h / 2, z], [x + a, y + h / 2, z], [x - a, y + h / 2, z], [0, 0, face], [u0 + 0.002, v0 + 0.002, u0 + 0.498, v0 + 0.123], new THREE.Color(1, 1, 1), [0, 0, 0, 0]);
  }

  /** Rwanda's flag on a mast. */
  private flag(x: number, z: number, h: number) {
    this.blocks.box(x, z, 0.09, 0.09, 0, h, new THREE.Color('#D8DADB'));
    for (const face of [1, -1] as const) this.board('FLAG', x + 0.85, h - 0.6, z + face * 0.015, 1.6, face, 1.06);
  }

  /** The buildings that share the residence's own block, and those across the street. */
  private neighbours() {
    const b = this.blocks;
    // Behind the north wall: the embassy, low in its own walled garden.
    this.put(6, -52, 30, 13, 2, PUNCHED, { tone: '#EFEBE4', sign: 'EMBASSY', face: 1, hipped: true });
    b.on(6, -50, 26, 9);
    this.boards.on(6, -50, 26, 9);
    const cream = new THREE.Color('#E8E2D7');
    for (const [x0, z0, x1, z1] of [[-20, -31.2, 2, -30.9], [10, -31.2, 34, -30.9], [-20.3, -72, -20, -30.9], [34, -72, 34.3, -30.9], [-20, -72.3, 34, -72]] as const)
      b.box((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, 0, 2.4, cream);
    for (const x of [2, 10]) b.box(x, -31, 0.7, 0.7, 0, 3, cream);
    for (const x of [-8, -4.6, -1.2]) this.flag(x, -42, 8.5);
    b.hip(6, -52, 30, 13, 7, 2.6, 0, new THREE.Color('#7A4434'));
    // West: a coffee house on the street, offices behind it.
    this.put(-46, 5, 17, 11, 1, CURTAIN, { sign: 'COFFEE HOUSE', tone: '#8A7358' });
    // Kept low and back: the homes on this side look out over it.
    this.put(-55, -26, 20, 24, 3, FINS, { sign: 'OFFICES', tone: '#D6CDBF' });
    this.put(-46, -64, 28, 14, 3, RIBBON, { sign: 'CLINIC', face: -1 });
    // East: the bank, a business centre behind, a hotel at the corner.
    this.put(38, 4, 24, 20, 4, CURTAIN, { sign: 'BANK', tone: '#C2B8A8' });
    this.put(52, -30, 26, 24, 6, RIBBON, { sign: 'BUSINESS CENTRE', tone: '#EFEBE4', crown: true });
    this.put(54, -62, 26, 17, 5, PUNCHED, { sign: 'HOTEL', face: -1 });
    // Low walls along the street, and the coffee house's terrace under its parasols.
    b.on(0, 0, 0, 0);
    const stone = new THREE.Color('#B7A791');
    for (const [x0, x1] of [[-67, -58], [-31, -17]] as const) b.box((x0 + x1) / 2, 21, x1 - x0, 0.3, 0, 0.7, stone);
    for (let i = 0; i < 5; i++) {
      const [x, z] = [-53 + i * 3.6, 13.2 + (i % 2) * 1.4];
      b.box(x, z, 0.07, 0.07, 0, 2.5, new THREE.Color('#5A4632'));
      b.hip(x, z, 1.9, 1.9, 2.25, 0.55, 0.3 * i, new THREE.Color(i % 2 ? '#E9E0D0' : '#A4553A'));
      b.box(x, z, 0.9, 0.9, 0.7, 0.75, new THREE.Color('#6B4A32'));
      for (const [dx, dz] of [[0.85, 0], [-0.85, 0], [0, 0.85], [0, -0.85]] as const) b.box(x + dx, z + dz, 0.45, 0.45, 0, 0.46, new THREE.Color('#3A342E'));
    }
    // Benches round the lawns of the square.
    for (const x of [-34.5, -8.5]) for (const z of [51.5, 55.5]) b.box(x, z, 0.5, 2, 0.02, 0.45, stone);
    // Across the street, either side of the square.
    this.put(50, 53, 34, 18, 3, RIBBON, { sign: 'SUPERMARKET', face: -1, tone: '#E6E0D6' });
    this.put(48, 88, 30, 22, 5, CURTAIN, { sign: 'BUSINESS CENTRE', tone: '#A9AAA8' });
    this.put(6, 97, 32, 16, 3, PUNCHED, { sign: 'RESTAURANT', face: -1 });
    this.put(-34, 97, 30, 16, 2, FINS, { sign: 'BOOKSHOP', face: -1 });
  }

  /** The blocks around: streets in both directions, buildings along each, higher the further out. */
  private district() {
    const xs = [...STREETS.x].sort((a, b) => a - b);
    const zs = [...STREETS.z].sort((a, b) => a - b);
    const inset = STREETS.half + STREETS.walk + 2.5;
    const styles: Style[] = [CURTAIN, PUNCHED, RIBBON, FINS, PUNCHED];
    const names = SIGNS.filter((s) => s !== 'FLAG' && s !== 'EMBASSY');
    let k = 0;
    for (let i = 0; i < xs.length - 1; i++)
      for (let j = 0; j < zs.length - 1; j++) {
        const [x0, x1, z0, z1] = [xs[i]! + inset, xs[i + 1]! - inset, zs[j]! + inset, zs[j + 1]! - inset];
        // The residence's own block, and the square opposite, are placed by hand.
        if (x0 < 0 && x1 > 0 && z0 < 100 && z1 > -60) continue;
        const deep = z1 - z0;
        const rows = deep > 62 ? 2 : 1;
        for (let r = 0; r < rows; r++) {
          const face: 1 | -1 = r === rows - 1 && rows > 1 ? 1 : j % 2 && rows === 1 ? 1 : -1;
          let x = x0;
          while (x < x1 - 12) {
            const w = Math.min(x1 - x, 17 + rand() * 13);
            const d = 15 + rand() * 7;
            const cx = x + w / 2;
            const cz = face > 0 ? z1 - d / 2 : z0 + d / 2;
            const out = Math.hypot(cx, cz);
            const floors = Math.round(2 + rand() * 2.8 + Math.max(0, out - 120) * 0.008 + (rand() > 0.9 ? 3 + rand() * 3 : 0));
            this.put(cx, cz, w - 2, d, floors, styles[k % styles.length]!, { face, sign: out < 190 ? names[k % names.length]! : undefined, crown: rand() > 0.7 });
            k++;
            x += w + 2 + rand() * 4;
          }
        }
      }
  }

  /** Buildings thick on the hills, offices among the houses, and downtown's towers on the ridge to the west. */
  private skyline(count: number, ridge: (x: number, z: number) => number) {
    const b = this.blocks;
    b.on(0, 0, 0, 0);
    const roofs = ['#8C5140', '#A2664C', '#75665C', '#6E4236', '#9A9A98'].map((h) => new THREE.Color(h));
    const walls = TONES.map((h) => new THREE.Color(h));
    const pick = <X>(l: X[]) => l[Math.floor(rand() * l.length)]!;
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const r = 262 + Math.pow(rand(), 0.85) * 400;
      const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
      const y = ridge(x, z) - 2;
      const ry = Math.round(rand() * 2) * 0.35 + Math.floor(a * 2) * 0.4;
      if (rand() < 0.74) {
        const [w, d] = [9 + rand() * 7, 8 + rand() * 4];
        const h = rand() > 0.5 ? 5 : 8.3;
        b.box(x, z, w, d, y, y + h, pick(walls), PUNCHED, i, ry);
        b.hip(x, z, w, d, y + h, 2.2, ry, pick(roofs));
      } else {
        const floors = 2 + Math.floor(rand() * 4) + (rand() > 0.95 ? 5 : 0);
        b.box(x, z, 13 + rand() * 13, 11 + rand() * 8, y, y + 2 + floors * 3.5, pick(walls), pick([CURTAIN, RIBBON, PUNCHED, FINS]), i, ry, new THREE.Color('#87837C'));
      }
    }
    // Downtown, two and a half kilometres to the west, drawn in.
    for (let i = 0; i < 34; i++) {
      const a = Math.PI + 0.346 + (rand() - 0.5) * 0.42;
      const r = 400 + rand() * 130;
      const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
      const mid = 1 - Math.min(1, Math.abs(a - Math.PI - 0.346) / 0.21);
      const h = 24 + rand() * 24 + mid * 42 * rand();
      const y = ridge(x, z) - 2;
      const [w, d] = [16 + rand() * 9, 15 + rand() * 8];
      const tone = pick(walls);
      b.box(x, z, w, d, y, y + h, tone, pick([CURTAIN, CURTAIN, RIBBON, FINS]), 900 + i, 0.3, new THREE.Color('#87837C'));
      if (h > 48) b.box(x, z, w * 0.6, d * 0.6, y + h, y + h + 8, tone, CURTAIN, 950 + i, 0.3);
    }
  }

  /** The Convention Centre's dome, east along the ridge, its rings lit in the colours of the flag after dark. */
  private convention(ridge: (x: number, z: number) => number) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const g = c.getContext('2d')!;
    g.fillStyle = '#2C3338';
    g.fillRect(0, 0, 256, 256);
    const hues = ['#2FA9E8', '#2FA9E8', '#F2CF3A', '#3FA45A'];
    for (let i = 0; i < 22; i++) {
      g.strokeStyle = hues[Math.floor((i / 22) * hues.length)]!;
      g.lineWidth = 3.4;
      g.beginPath();
      // The rings climb round the dome in one long spiral.
      g.moveTo(0, (i + 1) * 11.6);
      g.lineTo(256, i * 11.6);
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    this.dome.map = this.dome.emissiveMap = t;
    this.own(this.dome, t);
    const [x, z] = [440, -46];
    const y = ridge(x, z) - 2;
    const shell = new THREE.Mesh(new THREE.SphereGeometry(27, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.56), this.dome);
    shell.scale.y = 1.12;
    shell.position.set(x, y + 11, z);
    this.root.add(shell);
  }

  /** Cars along the street and drawn up by the square. */
  private traffic() {
    const body = loft([{ x: -2.15, y0: 0.45, y1: 0.86, w0: 0.72, w1: 0.68 }, { x: -2, y0: 0.32, y1: 0.98, w0: 0.88, w1: 0.8 }, { x: 0.4, y0: 0.3, y1: 0.98, w0: 0.9, w1: 0.82 }, { x: 1.6, y0: 0.32, y1: 0.86, w0: 0.88, w1: 0.76 }, { x: 2.15, y0: 0.42, y1: 0.68, w0: 0.7, w1: 0.6 }], 0.74, 20);
    const glass = loft([{ x: -1.85, y0: 0.94, y1: 1.0, w0: 0.78, w1: 0.74 }, { x: -1.3, y0: 0.94, y1: 1.46, w0: 0.8, w1: 0.6 }, { x: 0.1, y0: 0.94, y1: 1.48, w0: 0.8, w1: 0.6 }, { x: 1.0, y0: 0.92, y1: 0.98, w0: 0.78, w1: 0.72 }], 0.76, 18);
    const wheel = new THREE.CylinderGeometry(0.33, 0.33, 1.84, 18).rotateX(Math.PI / 2);
    const lamps = new THREE.BoxGeometry(0.06, 0.07, 1.4).translate(2.13, 0.64, 0);
    const tails = new THREE.BoxGeometry(0.05, 0.08, 1.4).translate(-2.13, 0.78, 0);
    const paint = this.own(new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.35 }));
    const dark = this.own(new THREE.MeshStandardMaterial({ color: '#0E1114', roughness: 0.12 }));
    const cars: [number, number, number][] = [];
    const lane = 2.7;
    // Rwanda drives on the right.
    for (const x of [-128, -101, -88, 47, 66, 112, 139]) cars.push([x, OWN.z - lane, Math.PI]);
    for (const x of [-140, -112, -70, 58, 92, 124]) cars.push([x, OWN.z + lane, 0]);
    for (const [x, zs] of [[-76, [-60, -24, 8, 62, 90]], [78, [-48, -8, 60, 98]]] as const) for (const z of zs) cars.push(z % 4 ? [x - lane, z, -Math.PI / 2] : [x + lane, z, Math.PI / 2]);
    // Parked nose to the kerb: by the square, the coffee house and the bank.
    for (let i = 0; i < 15; i++) if (rand() > 0.25) cars.push([-50 + i * 4.6, 77, Math.PI / 2 + Math.PI * (rand() > 0.6 ? 1 : 0)]);
    for (let i = 0; i < 6; i++) if (rand() > 0.3) cars.push([-33 + i * 3.1 - 34, 17, Math.PI / 2]);
    for (let i = 0; i < 6; i++) if (rand() > 0.3) cars.push([31 + i * 3.1, 19, Math.PI / 2]);
    const colors = ['#EDEDEA', '#EDEDEA', '#1C1E21', '#7D8286', '#A9ADB0', '#5B1F1C', '#22344F', '#C9C2B4'].map((c) => new THREE.Color(c));
    const m = new THREE.Matrix4();
    for (const [g, mat] of [[body, paint], [glass, dark]] as const) {
      const mesh = new THREE.InstancedMesh(g, mat, cars.length);
      cars.forEach(([x, z, ry], i) => {
        mesh.setMatrixAt(i, m.makeRotationY(ry).setPosition(x, 0.02, z));
        if (g === body) mesh.setColorAt(i, colors[Math.floor(rand() * colors.length)]!);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      this.root.add(mesh);
    }
    const wheels = new THREE.InstancedMesh(wheel, dark, cars.length * 2);
    cars.forEach(([x, z, ry], i) => [1.32, -1.32].forEach((o, k) => wheels.setMatrixAt(i * 2 + k, m.makeRotationY(ry).setPosition(x + Math.cos(ry) * o, 0.34, z - Math.sin(ry) * o))));
    this.root.add(wheels);
    // Those on the road have their lights on.
    const moving = cars.slice(0, 22);
    for (const [g, c] of [[lamps, new THREE.Color(3, 2.7, 2.2)], [tails, new THREE.Color(1.6, 0.08, 0.05)]] as const) {
      const mesh = new THREE.InstancedMesh(g, this.own(new THREE.MeshBasicMaterial({ color: c })), moving.length);
      moving.forEach(([x, z, ry], i) => mesh.setMatrixAt(i, m.makeRotationY(ry).setPosition(x, 0.02, z)));
      this.root.add(mesh);
    }
    // Street lamps along the side streets, and round the square.
    const pole = new THREE.CylinderGeometry(0.05, 0.08, 7, 6).translate(0, 3.5, 0);
    const spots: V3[] = [];
    for (const x of STREETS.x.slice(0, 2)) for (let z = -70; z < 110; z += 22) if (Math.abs(z - OWN.z) > 9) spots.push([x + Math.sign(x) * -7, 0, z]);
    for (let x = SQUARE.x0 + 6; x < SQUARE.x1; x += 18) spots.push([x, 0, SQUARE.z1 - 2]);
    const poles = new THREE.InstancedMesh(pole, this.frame, spots.length);
    spots.forEach((p, i) => poles.setMatrixAt(i, m.makeTranslation(...p)));
    this.root.add(poles);
  }

  /** `from` is where the visitor stands; `clear` whether what blocks the residence should make way. */
  update(from: THREE.Vector3, clear: boolean, night: number) {
    this.uniforms.viewer.value.set(from.x, from.y, from.z, clear ? 1 : 0);
    this.uniforms.viewerAt.value.copy(from);
    this.uniforms.cityNight.value = 0.03 + night * 0.95;
    this.signs.emissiveIntensity = 0.12 + night * 1.1;
    this.dome.emissiveIntensity = night * 1.5;
  }
}

/** Boards for the businesses, and a flag: two across, eight down. */
function signAtlas() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  SIGNS.forEach((s, i) => {
    const [x, y] = [(i % 2) * 512, Math.floor(i / 2) * 128];
    if (s === 'FLAG') {
      for (const [hue, from, to] of [['#00A1DE', 0, 64], ['#FAD201', 64, 96], ['#20603D', 96, 128]] as const) {
        g.fillStyle = hue;
        g.fillRect(x, y + from, 512, to - from);
      }
      g.fillStyle = '#E5BE01';
      g.beginPath();
      // The board is half as wide again as it is high, the sheet four times: the sun is drawn stretched.
      g.ellipse(x + 430, y + 30, 46, 17, 0, 0, Math.PI * 2);
      g.fill();
      return;
    }
    g.fillStyle = GROUNDS[s] ?? '#24262A';
    g.fillRect(x, y, 512, 128);
    // The board is drawn at half the sheet's height.
    g.save();
    g.translate(x + 256, y + 66);
    g.scale(0.5, 1);
    g.fillStyle = '#FFF3DC';
    g.font = `600 ${s.length > 12 ? 78 : 92}px Satoshi, "Helvetica Neue", Arial, sans-serif`;
    g.letterSpacing = '8px';
    g.fillText(s, 0, 0);
    g.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The ground under the city: asphalt, walkways and paved lots, with green only where it is planted. */
export const CITY_GROUND = {
  uniforms: {
    streetX: { value: [...STREETS.x] },
    streetZ: { value: [...STREETS.z] },
    lawns: { value: LAWNS.map((l) => new THREE.Vector4(...l)) },
  },
  head: `uniform float streetX[${STREETS.x.length}]; uniform float streetZ[${STREETS.z.length}]; uniform vec4 lawns[${LAWNS.length}];
float gHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + 1.0), f.x), f.y); }
vec3 cityGround(vec2 p, vec3 lawn){
  float away = length(p);
  float dx = 1e4, dz = 1e4; float ax = 0.0, az = 0.0;
  for (int i = 0; i < ${STREETS.x.length}; i++) { float d = abs(p.x - streetX[i]); if (d < dx) { dx = d; ax = p.y; } }
  for (int i = 0; i < ${STREETS.z.length}; i++) { float d = abs(p.y - streetZ[i]); if (d < dz) { dz = d; az = p.x; } }
  float px = max(0.02, fwidth(p.x) + fwidth(p.y));
  float s = min(dx, dz); float w = dx < dz ? ax : az;
  float n = gNoise(p * 0.35) * 0.5 + gNoise(p * 2.3) * 0.3 + gNoise(p * 9.0) * 0.2;
  // Lots: some in concrete, some in setts, some in warmer brick.
  float lotTone = gHash(floor(p / vec2(23.0, 19.0)));
  vec3 lot = mix(vec3(0.27, 0.255, 0.235), vec3(0.36, 0.335, 0.30), lotTone);
  if (lotTone > 0.86) lot = vec3(0.30, 0.255, 0.215);
  vec2 slab = abs(fract(p / vec2(0.6, 0.3)) - 0.5) * vec2(0.6, 0.3);
  float joint = max(smoothstep(0.3 - px, 0.3, slab.x), smoothstep(0.15 - px, 0.15, slab.y)) * (1.0 - smoothstep(0.02, 0.1, px));
  lot *= (0.72 + 0.5 * n) * (1.0 - 0.22 * joint) * (0.93 + 0.14 * gHash(floor(p / vec2(0.6, 0.3))) * (1.0 - smoothstep(0.1, 0.4, px)));
  // A planted verge behind each walkway, open where people and cars go in; lawns where a garden is laid out.
  float verge = step(${(STREETS.half + STREETS.walk + 0.15).toFixed(2)}, s) * step(s, ${(STREETS.half + STREETS.walk + 1.9).toFixed(2)}) * step(0.3, fract(w / 17.0 + 0.2));
  float planted = verge;
  for (int i = 0; i < ${LAWNS.length}; i++) { vec4 l = lawns[i]; vec2 e = min(p - l.xy, l.zw - p); planted = max(planted, smoothstep(-px, px, min(e.x, e.y))); }
  lot = mix(lot, lawn, planted);
  float walk = 1.0 - smoothstep(-px, px, s - ${(STREETS.half + STREETS.walk).toFixed(2)});
  vec3 col = mix(lot, vec3(0.40, 0.375, 0.34) * (0.8 + 0.35 * n) * (1.0 - 0.25 * joint), walk);
  float kerb = (1.0 - smoothstep(-px, px, s - ${(STREETS.half + 0.25).toFixed(2)}));
  col = mix(col, vec3(0.55), kerb);
  float road = 1.0 - smoothstep(-px, px, s - ${STREETS.half.toFixed(2)});
  vec3 tar = vec3(0.075, 0.077, 0.082) * (0.8 + 0.45 * n);
  // Dashes down the middle, none across a junction.
  float dash = (1.0 - smoothstep(0.07, 0.07 + px, s)) * step(0.55, fract(w / 6.5)) * step(${(STREETS.half + 1).toFixed(1)}, max(dx, dz)) * (1.0 - smoothstep(0.15, 0.6, px));
  tar = mix(tar, vec3(0.6), dash);
  col = mix(col, tar, road);
  return mix(col, mix(vec3(0.20, 0.19, 0.165), lawn, 0.35), smoothstep(250.0, 300.0, away));
}`,
};

/** Where trees stand in the city: along the streets, round the square, in the courts between buildings. */
export function treeSpots(city: City, some: number, blocked: (x: number, z: number) => boolean): { x: number; z: number; s: number }[] {
  rand(777);
  const out: { x: number; z: number; s: number }[] = [];
  const add = (x: number, z: number, s: number, pad: number = 2.6) => {
    if (!blocked(x, z) && !city.built(x, z, pad) && !City.street(x, z, 1)) out.push({ x, z, s });
  };
  for (let x = -146; x <= 146; x += 14.5) {
    add(x + rand() * 2, 23.4, 2 + rand() * 0.7, 1);
    add(x + 6 + rand() * 2, 41.6, 2 + rand() * 0.7, 1);
  }
  // The far side of the square, and the embassy's garden.
  for (let x = SQUARE.x0 + 3; x < SQUARE.x1; x += 10) out.push({ x, z: SQUARE.z1 - 2.5, s: 2.2 + rand() * 0.6 });
  for (const [x, z] of [[-15, -40], [-14, -57], [27, -39], [29, -58], [16, -66]] as const) out.push({ x, z, s: 2.8 + rand() * 0.9 });
  for (const [x, z] of [[-22, -2], [-40, -14], [-38, -36], [-33, -46], [27, -16], [24, -23]] as const) out.push({ x, z, s: 2.2 + rand() * 0.5 });
  let guard = 0;
  const near = out.length;
  while (out.length < near + some && guard++ < 6000) {
    const x = (rand() - 0.5) * 460;
    const z = (rand() - 0.5) * 420;
    if (Math.hypot(x, z) < 70) continue;
    add(x, z, 2 + rand() * 1.8);
  }
  return out;
}
