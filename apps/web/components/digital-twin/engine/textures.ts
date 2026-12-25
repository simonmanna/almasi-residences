import * as THREE from 'three';

/** Photographs under public/media/twin/textures; their sources and licence are in docs/3D-DESIGN.md. */
export type Photo =
  | 'foliage' | 'bloom' | 'leaf' | 'frond' | 'bark'
  | 'grass' | 'grass-normal' | 'asphalt' | 'asphalt-normal' | 'paving' | 'paving-normal' | 'plaster-normal'
  | 'sky-day' | 'sky-sunset';

const loader = new THREE.TextureLoader();

/** A photograph, usable at once and filled in when it arrives; `settled` hears either way. */
export function photo(name: Photo, settled?: () => void) {
  const t = loader.load(`/media/twin/textures/${name}.webp`, settled, undefined, settled);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (!name.endsWith('-normal')) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Deterministic value noise, so every visit paints the same stone and timber. */
function makeNoise(seed: number) {
  const perm = new Uint8Array(512);
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [p[i], p[j]] = [p[j]!, p[i]!];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255]!;
  const grad = new Float32Array(256).map(() => rnd());
  const fade = (t: number) => t * t * (3 - 2 * t);
  const n2 = (x: number, y: number, period: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const X0 = ((xi % period) + period) % period;
    const Y0 = ((yi % period) + period) % period;
    const X1 = (X0 + 1) % period;
    const Y1 = (Y0 + 1) % period;
    const v = (a: number, b: number) => grad[perm[perm[a & 255]! + (b & 255)]!]!;
    const u = fade(xf);
    const w = fade(yf);
    return (v(X0, Y0) * (1 - u) + v(X1, Y0) * u) * (1 - w) + (v(X0, Y1) * (1 - u) + v(X1, Y1) * u) * w;
  };
  /** Tileable fBm in [0, 1]. */
  return (x: number, y: number, period: number, octaves = 4) => {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let f = 1;
    for (let o = 0; o < octaves; o++) {
      sum += n2(x * f, y * f, period * f) * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2;
    }
    return sum / norm;
  };
}

const noise = makeNoise(20260918);

function canvas(w: number, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

function texture(c: HTMLCanvasElement, repeat: [number, number] = [1, 1], srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Paints a tileable noise field through a colour function. */
function field(size: number, period: number, paint: (n: number, x: number, y: number) => [number, number, number], octaves = 4) {
  const { c, g } = canvas(size);
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = noise((x / size) * period, (y / size) * period, period, octaves);
      const [r, gg, b] = paint(n, x, y);
      const i = (y * size + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = gg;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function plasterTexture() {
  return texture(
    field(256, 8, (n) => {
      const v = 236 + (n - 0.5) * 9;
      return [v + 4, v + 1, v - 4];
    }),
  );
}

/** Wet patches: dark where the road holds water, so reflections pool. */
export function puddleRoughness() {
  return texture(
    field(512, 6, (n) => {
      const t = Math.min(1, Math.max(0, (n - 0.42) / 0.3));
      const v = 165 - 130 * t * t * (3 - 2 * t);
      return [v, v, v];
    }, 4),
    [1, 1],
    false,
  );
}

/** Planks along U. */
export function woodTexture(kind: 'oak' | 'walnut' | 'teak') {
  const base: Record<typeof kind, [number, number, number, number, number, number]> = {
    oak: [196, 158, 116, 150, 110, 74],
    walnut: [112, 74, 50, 66, 42, 28],
    teak: [168, 120, 80, 118, 80, 52],
  };
  const [r0, g0, b0, r1, g1, b1] = base[kind];
  const size = 512;
  const { c, g } = canvas(size);
  const img = g.createImageData(size, size);
  const planks = 6;
  for (let y = 0; y < size; y++) {
    const plank = Math.floor((y / size) * planks);
    const shift = ((plank * 0.37) % 1) * size;
    for (let x = 0; x < size; x++) {
      const u = (x + shift) % size;
      const grain = noise((u / size) * 3, (y / size) * 60 + plank * 7.3, 60, 3);
      const figure = Math.sin((y / size) * 180 + grain * 9 + plank) * 0.5 + 0.5;
      const t = grain * 0.6 + figure * 0.25 + ((plank * 13) % 5) * 0.03;
      const seam = (y * planks) % size < 3 || (u % (size / 1)) < 2 ? 0.55 : 1;
      const i = (y * size + x) * 4;
      img.data[i] = mix(r0, r1, t) * seam;
      img.data[i + 1] = mix(g0, g1, t) * seam;
      img.data[i + 2] = mix(b0, b1, t) * seam;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return texture(c);
}

export type Timber = 'oak' | 'walnut' | 'ash' | 'smoke' | 'chevron';

const TIMBER: Record<Timber, [number, number, number, number, number, number]> = {
  oak: [205, 170, 128, 158, 118, 80],
  walnut: [128, 88, 60, 74, 48, 32],
  ash: [222, 204, 176, 184, 160, 128],
  smoke: [112, 98, 84, 66, 55, 46],
  chevron: [192, 150, 106, 142, 102, 68],
};

/** Grain running along U: one band per board, each its own cut of the log. */
function grain(tone: (typeof TIMBER)[Timber], boards: number, height: number) {
  const W = 512;
  const [r0, g0, b0, r1, g1, b1] = tone;
  const { c, g } = canvas(W, height);
  const img = g.createImageData(W, height);
  for (let y = 0; y < height; y++) {
    const board = Math.floor((y / height) * boards);
    const v = (y / height) * boards - board;
    const shade = (((board * 47) % 11) / 11 - 0.5) * 0.26;
    const heart = 0.3 + ((board * 29) % 7) / 17;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const sway = noise(u * 4, board * 1.7 + v, 4, 2);
      // Cathedral figure widens away from the heart of the board; fine pores run along it.
      const rings = Math.sin((Math.abs(v - heart) * 4 + sway * 2) * 6.283) * 0.5 + 0.5;
      const pores = noise(u * 8, v * 90 + board * 13, 256, 2);
      const t = Math.min(1, Math.max(0, 0.2 + rings * 0.13 + pores * 0.44 + shade));
      const i = (y * W + x) * 4;
      img.data[i] = mix(r0, r1, t);
      img.data[i + 1] = mix(g0, g1, t);
      img.data[i + 2] = mix(b0, b1, t);
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Metres of floor one tile of `floorTexture` covers. */
export const FLOOR_TILE = 2.4;

/** A timber floor at about a millimetre a pixel: 200 mm boards in staggered lengths, or a chevron. */
export function floorTexture(kind: Timber, size = 2048) {
  const { c, g } = canvas(size);
  const boards = 12;
  const src = grain(TIMBER[kind], boards, 1536);
  const seam = kind === 'smoke' || kind === 'walnut' ? 'rgba(18,10,6,0.75)' : 'rgba(58,36,20,0.62)';
  g.imageSmoothingQuality = 'high';
  g.strokeStyle = seam;
  g.lineWidth = 2;
  if (kind !== 'chevron') {
    const h = size / boards;
    const sh = src.height / boards;
    for (let i = 0; i < boards; i++) {
      const start = (((i * 5) % 12) / 12) * size;
      for (const x of [start - size, start]) g.drawImage(src, 0, i * sh, src.width, sh, x, i * h, size, h);
      for (const x of [start, (start + size / 2) % size]) {
        g.beginPath();
        g.moveTo(x, i * h);
        g.lineTo(x, (i + 1) * h);
        g.stroke();
      }
      g.beginPath();
      g.moveTo(0, i * h);
      g.lineTo(size, i * h);
      g.stroke();
    }
    return texture(c);
  }
  // Four columns of boards cut at 45 degrees, mirrored so the ends meet in a line.
  const col = size / 4;
  const step = size / 16;
  for (let k = 0; k < 4; k++) {
    g.save();
    g.beginPath();
    g.rect(k * col, 0, col, size);
    g.clip();
    const s = k % 2 ? 1 : -1;
    for (let i = -5; i < 21; i++) {
      const id = (((i % 16) + 16) % 16) + k * 5;
      g.save();
      g.setTransform(1, s, 0, 1, k * col, i * step + (s < 0 ? col : 0));
      g.drawImage(src, (id * 61) % 200, ((id * 7) % boards) * (src.height / boards), 300, src.height / boards, 0, 0, col, step);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(col, 0);
      g.stroke();
      g.restore();
    }
    g.restore();
    g.beginPath();
    g.moveTo(k * col, 0);
    g.lineTo(k * col, size);
    g.stroke();
  }
  return texture(c);
}

/** Cabinet veneer: the grain stands upright and has no board joints. */
export function veneerTexture(kind: 'oak' | 'walnut') {
  const src = grain(TIMBER[kind], 3, 768);
  const { c, g } = canvas(1024);
  g.translate(1024, 0);
  g.rotate(Math.PI / 2);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, 1024, 1024);
  return texture(c);
}

/** Calacatta-like: warm white with soft grey and gold veins. */
export function marbleTexture(dark = false) {
  const size = dark ? 512 : 1024;
  return texture(
    field(size, 4, (n, x, y) => {
      const u = x / size;
      const v = y / size;
      const warp = noise(u * 3, v * 3, 4, 5) * (dark ? 2.2 : 0.8) + (dark ? 0 : noise(u * 16, v * 16, 3, 7) * 0.1);
      const vein = Math.abs(Math.sin((u * 1.1 + v * 0.8 + warp) * Math.PI * 1.6));
      const thin = Math.pow(1 - vein, 26);
      if (dark) {
        const base = 38 + n * 18;
        return [base + thin * 150, base + thin * 128, base + thin * 90];
      }
      // Soft grey primary veins, a finer secondary network and a faint halo: Calacatta, not a map.
      const warp2 = noise(u * 7 + 3, v * 7, 3, 9);
      const fine = Math.pow(1 - Math.abs(Math.sin((v * 1.3 - u * 0.7 + warp2 * 0.7) * Math.PI * 3.1)), 40) * 0.5;
      const halo = Math.pow(1 - vein, 5) * 0.22;
      const base = 241 - n * 10;
      const d = thin * 72 + fine * 44 + halo * 30;
      return [base - d * 0.8, base - d * 0.86, base - d * 0.96];
    }, 5),
  );
}

export function fabricTexture(rgb: [number, number, number]) {
  return texture(
    field(256, 64, (n, x, y) => {
      const weave = ((x + y) % 4 < 2 ? 1 : 0.96) * (0.9 + n * 0.2);
      return [rgb[0] * weave, rgb[1] * weave, rgb[2] * weave];
    }, 2),
  );
}

/** A tangent-space normal map from noise: the pool's ripples and soft stone relief. */
export function normalFromNoise(period: number, strength: number, size = 256) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) h[y * size + x] = noise((x / size) * period, (y / size) * period, period, 4);
  const { c, g } = canvas(size);
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)]!;
      const r = h[y * size + ((x + 1) % size)]!;
      const u = h[((y - 1 + size) % size) * size + x]!;
      const d = h[((y + 1) % size) * size + x]!;
      const nx = (l - r) * strength;
      const ny = (u - d) * strength;
      const len = Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      img.data[i] = ((nx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return texture(c, [1, 1], false);
}

/** The name over the roof: the monogram and the name in lit brass, on bronze. */
export function pylonTexture(text: string) {
  const W = 1536;
  const H = 512;
  const { c, g } = canvas(W, H);
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#3A2C22');
  bg.addColorStop(0.5, '#4A392C');
  bg.addColorStop(1, '#30241B');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const gold = g.createLinearGradient(0, 120, 0, 400);
  gold.addColorStop(0, '#FFF0CF');
  gold.addColorStop(1, '#F0C27E');
  g.shadowColor = 'rgba(255,186,104,0.85)';
  g.shadowBlur = 26;
  // The monogram, as in public/icon.svg.
  g.save();
  g.translate(70, 92);
  g.scale(5.2, 5.2);
  g.strokeStyle = gold;
  g.lineWidth = 2.4;
  for (const line of [[7, 47, 25, 25, 34, 37], [13.5, 47, 25, 33, 31, 41], [22, 47, 40, 17, 58, 47], [30, 47, 40, 30, 50, 47]]) {
    g.beginPath();
    g.moveTo(line[0]!, line[1]!);
    g.lineTo(line[2]!, line[3]!);
    g.lineTo(line[4]!, line[5]!);
    g.stroke();
  }
  g.restore();
  g.fillStyle = gold;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  const [first, ...rest] = text.split(' ');
  g.font = '600 178px Gambetta, Georgia, serif';
  g.letterSpacing = '12px';
  g.fillText(first!, 440, 186);
  g.font = '500 128px Gambetta, Georgia, serif';
  g.letterSpacing = '18px';
  g.fillText(rest.join(' '), 444, 348);
  const t = texture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** The rooftop name, in brass on walnut, as in the renders. */
export function signTexture(text: string) {
  const { c, g } = canvas(1024, 160);
  const bg = g.createLinearGradient(0, 0, 0, 160);
  bg.addColorStop(0, '#4A3222');
  bg.addColorStop(1, '#2E1E14');
  g.fillStyle = bg;
  g.fillRect(0, 0, 1024, 160);
  g.strokeStyle = 'rgba(232,196,140,0.55)';
  g.lineWidth = 4;
  g.strokeRect(10, 10, 1004, 140);
  g.font = '600 86px Gambetta, Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = 'rgba(255,190,110,0.9)';
  g.shadowBlur = 18;
  const grad = g.createLinearGradient(0, 40, 0, 120);
  grad.addColorStop(0, '#FFE7B8');
  grad.addColorStop(1, '#D8A860');
  g.fillStyle = grad;
  g.fillText(text, 512, 86);
  const t = texture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** A soft radial sprite: wall-washes under downlights, city lights, garden glow. */
export function glowTexture(inner = 'rgba(255,236,200,1)', outer = 'rgba(255,200,140,0)') {
  const { c, g } = canvas(128);
  const rg = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  rg.addColorStop(0, inner);
  rg.addColorStop(0.35, inner.replace(/[\d.]+\)$/, '0.45)'));
  rg.addColorStop(1, outer);
  g.fillStyle = rg;
  g.fillRect(0, 0, 128, 128);
  const t = texture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** A downlight's scallop on a wall: bright at the top, fading in a cone. */
export function scallopTexture() {
  const { c, g } = canvas(128, 256);
  for (let y = 0; y < 256; y++) {
    const t = y / 256;
    const width = 12 + t * 70;
    const a = Math.pow(1 - t, 1.6) * 0.9;
    const rg = g.createLinearGradient(64 - width, 0, 64 + width, 0);
    rg.addColorStop(0, 'rgba(255,214,160,0)');
    rg.addColorStop(0.5, `rgba(255,222,176,${a.toFixed(3)})`);
    rg.addColorStop(1, 'rgba(255,214,160,0)');
    g.fillStyle = rg;
    g.fillRect(0, y, 128, 1);
  }
  const t = texture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** Artwork for the residence walls: warm abstract fields. */
export function artTexture(seed: number) {
  const { c, g } = canvas(768, 960);
  g.scale(3, 3);
  const palettes = [
    ['#E9DCC6', '#C48A5A', '#6E4B35', '#2F3B35'],
    ['#EDE6DA', '#9DA792', '#C9A77C', '#3A342E'],
    ['#F1E9DC', '#B96F4A', '#DDB88A', '#42382F'],
  ];
  const p = palettes[seed % palettes.length]!;
  g.fillStyle = p[0]!;
  g.fillRect(0, 0, 256, 320);
  for (let i = 0; i < 5; i++) {
    g.fillStyle = p[1 + (i % 3)]!;
    g.globalAlpha = 0.75;
    g.beginPath();
    g.ellipse(60 + ((seed * 37 + i * 53) % 150), 60 + ((seed * 29 + i * 71) % 200), 30 + i * 12, 50 + ((i * 17) % 40), i, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  return texture(c);
}

// ─── Leaves ──────────────────────────────────────────────────────────────

export type LeafKind = 'fig' | 'monstera' | 'paddle' | 'sword';

/** How wide a leaf is along its length (0 at the stalk, 1 at the tip), as a share of the sheet's half width. */
const OUTLINE: Record<LeafKind, readonly (readonly [at: number, half: number])[]> = {
  fig: [[0, 0.05], [0.04, 0.3], [0.16, 0.56], [0.36, 0.6], [0.6, 0.86], [0.8, 0.95], [0.92, 0.74], [1, 0]],
  monstera: [[0, 0.32], [0.05, 0.66], [0.16, 0.92], [0.32, 0.97], [0.55, 0.84], [0.78, 0.5], [0.93, 0.17], [1, 0]],
  paddle: [[0, 0.06], [0.06, 0.46], [0.2, 0.84], [0.45, 0.96], [0.7, 0.84], [0.9, 0.42], [1, 0]],
  sword: [[0, 0.62], [0.25, 0.86], [0.6, 0.95], [0.85, 0.66], [0.96, 0.22], [1, 0]],
};

/**
 * One leaf seen flat. `map` is its colour, carried past its edge so no dark
 * line shows there; `cut` holds the height of its surface in red, for the
 * veins, and its outline in green.
 */
export function leafTexture(kind: LeafKind): { map: THREE.Texture; cut: THREE.Texture } {
  const [w, h] = kind === 'sword' ? [128, 1024] : kind === 'paddle' ? [384, 768] : [512, 512];
  const a = canvas(w, h);
  const b = canvas(w, h);
  const color = a.g.createImageData(w, h);
  const cut = b.g.createImageData(w, h);
  const outline = OUTLINE[kind];
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  const step = (n: number, lo: number, hi: number) => {
    const t = clamp((n - lo) / (hi - lo));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < h; y++) {
    const t = 1 - (y + 0.5) / h;
    let k = 1;
    while (k < outline.length - 1 && outline[k]![0] < t) k++;
    const [t0, w0] = outline[k - 1]!;
    const [t1, w1] = outline[k]!;
    const half = Math.max(0.001, w0 + (w1 - w0) * step(t, t0, t1));
    for (let x = 0; x < w; x++) {
      const s = ((x + 0.5) / w) * 2 - 1;
      const side = Math.abs(s);
      const out = side / half;
      const speck = noise((x / w) * 5, (y / h) * 5 + 3, 5, 4);
      let edge = (half - side) * w * 0.5;
      let rib = 0;
      let rgb: [number, number, number];
      if (kind === 'sword') {
        // Dark, broken bands across a grey-green blade, with a yellow margin.
        const band = noise((x / w) * 2, (y / h) * 34, 34, 3) + Math.sin(t * 95 + speck * 7) * 0.16;
        const m = step(band, 0.4, 0.62);
        const margin = step(out, 0.76, 0.86);
        rgb = [mix(mix(44, 118, m), 206, margin), mix(mix(74, 142, m), 192, margin), mix(mix(42, 96, m), 96, margin)];
        rib = 0.4 + 0.1 * Math.sin(s * 30);
      } else {
        const lean = kind === 'paddle' ? 0.1 : kind === 'fig' ? 0.2 : 0.3;
        const rows = kind === 'paddle' ? 40 : kind === 'fig' ? 9 : 7.5;
        // Side veins sweep up and out from the midrib, bowing toward the tip; the two halves are offset.
        const along = (t - side * lean - side * side * 0.1 + (s > 0 ? 0.4 / rows : 0)) * rows;
        const f = Math.abs(along - Math.floor(along) - 0.5);
        const mid = 1 - step(side, 0.006, kind === 'paddle' ? 0.05 : 0.034 * (1.3 - t));
        const thin = kind === 'paddle' ? 0.2 : 0.055;
        const vein = (1 - step(f, 0.012, thin)) * (1 - out * 0.55) * (kind === 'paddle' ? 0.32 : 1);
        const net = noise((x / w) * 34, (y / h) * 34, 34, 2);
        rib = Math.max(mid, vein * 0.75);
        const deep: [number, number, number] = kind === 'fig' ? [44, 84, 32] : kind === 'monstera' ? [24, 68, 32] : [52, 94, 44];
        const fresh: [number, number, number] = kind === 'fig' ? [92, 138, 56] : kind === 'monstera' ? [56, 112, 50] : [98, 142, 70];
        const pale: [number, number, number] = kind === 'monstera' ? [112, 152, 82] : [166, 186, 112];
        const lit = clamp(0.12 + speck * 0.55 + (net - 0.5) * 0.24 + step(f, 0.1, 0.4) * 0.14);
        const r = clamp(rib * (kind === 'paddle' ? 0.8 : 0.72));
        rgb = [0, 1, 2].map((i) => mix(mix(deep[i]!, fresh[i]!, lit), pale[i]!, r)) as [number, number, number];
        // The margin is a touch lighter, where the blade is thin.
        const rim = step(out, 0.93, 1) * 0.25;
        rgb = rgb.map((c, i) => mix(c, pale[i]!, rim)) as [number, number, number];
        if (kind === 'monstera') {
          // Split between the veins from the edge inward, and pierced near the midrib.
          const from = 0.46 + noise(Math.floor(along) * 0.37 + (s > 0 ? 5 : 1), 0.5, 8, 1) * 0.14;
          const gap = Math.max(0, out - from) * 0.42;
          // `f` is 0 between two veins' midpoints; veins sit where it is 0, so the cut runs where it is 0.5.
          if (t > 0.1 && t < 0.9 && out > from) edge = Math.min(edge, ((0.5 - f - Math.min(0.15, gap)) / rows) * h);
          const hole = Math.hypot((0.5 - f) / 0.17, (out - 0.27) / 0.1);
          if (t > 0.16 && t < 0.72 && Math.floor(along) % 2 === 0) edge = Math.min(edge, (hole - 1) * 7);
        }
        // The cord the blade hangs by.
        if (t < 0.96) edge = Math.max(edge, (0.018 - side) * w * 0.5);
      }
      const i = (y * w + x) * 4;
      color.data[i] = rgb[0];
      color.data[i + 1] = rgb[1];
      color.data[i + 2] = rgb[2];
      color.data[i + 3] = 255;
      cut.data[i] = 128 + rib * 90 + (speck - 0.5) * 40;
      cut.data[i + 1] = clamp(0.5 + edge * 0.5) * 255;
      cut.data[i + 2] = 0;
      cut.data[i + 3] = 255;
    }
  }
  a.g.putImageData(color, 0, 0);
  b.g.putImageData(cut, 0, 0);
  const map = texture(a.c);
  const outlineMap = texture(b.c);
  outlineMap.colorSpace = THREE.NoColorSpace;
  for (const t of [map, outlineMap]) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return { map, cut: outlineMap };
}
