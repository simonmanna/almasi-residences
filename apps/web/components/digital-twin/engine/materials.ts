import * as THREE from 'three';
import * as T from './textures';
import { lampLit, lampUniforms } from './lamplight';
import { roomMaterial } from './rooms';

type Glow = 'interior' | 'lamp' | 'pool' | 'sign' | 'garden';

interface Entry {
  make: () => THREE.Material;
  glow?: Glow;
  /** Emissive intensity (standard) or colour scale (basic) at glow = 1. */
  base?: number;
}

/**
 * Every material the scene uses, by key. Building levels get their own clones
 * so a floor can fade out on its own; glow materials follow the time of day.
 */
export class Materials {
  private defs = new Map<string, Entry>();
  private cache = new Map<string, THREE.Material>();
  private byLevel = new Map<number, THREE.Material[]>();
  private glowing: { m: THREE.Material; glow: Glow; base: number; color?: THREE.Color }[] = [];
  private textures: THREE.Texture[] = [];
  readonly waterNormal: THREE.Texture;
  private anisotropy: number;
  private finish: T.Timber = 'oak';
  private timbers = new Map<string, THREE.Texture>();
  /** The lamplight of the home the visitor is in. */
  readonly lamps = lampUniforms();

  /** Settles once every photograph has arrived, or failed to. */
  readonly ready: Promise<unknown>;

  constructor(maxAnisotropy: number) {
    const arrivals: Promise<void>[] = [];
    const photo = (name: T.Photo, repeat?: [number, number]) => {
      let t!: THREE.Texture;
      arrivals.push(new Promise<void>((r) => (t = T.photo(name, () => r()))));
      return tex(t, repeat);
    };
    this.anisotropy = Math.min(8, maxAnisotropy);
    const tex = <X extends THREE.Texture>(t: X, repeat?: [number, number]) => {
      t.anisotropy = this.anisotropy;
      if (repeat) t.repeat.set(...repeat);
      this.textures.push(t);
      return t;
    };
    const plaster = tex(T.plasterTexture());
    const walnut = tex(T.woodTexture('walnut'));
    const oak = tex(T.woodTexture('oak'));
    const teak = tex(T.woodTexture('teak'));
    const marble = tex(T.marbleTexture());
    const marbleDark = tex(T.marbleTexture(true));
    const paving = photo('paving');
    const pavingNormal = photo('paving-normal');
    const plasterNormal = photo('plaster-normal');
    const stoneNormal = tex(T.normalFromNoise(8, 3));
    const foliage = photo('foliage');
    const bloom = photo('bloom');
    const leaf = photo('leaf');
    const frond = photo('frond');
    const bark = photo('bark');
    this.waterNormal = tex(T.normalFromNoise(6, 6));
    const sign = tex(T.signTexture('ALMASI RESIDENCE'));
    const pylon = tex(T.pylonTexture('ALMASI RESIDENCE'));
    const scallop = tex(T.scallopTexture());
    const glow = tex(T.glowTexture());
    const boucle = tex(T.fabricTexture([236, 230, 219]));
    const linen = tex(T.fabricTexture([226, 214, 196]));
    const sage = tex(T.fabricTexture([150, 160, 136]));
    const terracotta = tex(T.fabricTexture([176, 104, 72]));
    const olive = tex(T.fabricTexture([104, 110, 66]));
    const taupe = tex(T.fabricTexture([186, 170, 150]));
    const ink = tex(T.fabricTexture([62, 72, 88]));
    const weave = tex(T.normalFromNoise(48, 5));
    const cloth = { normalMap: weave, normalScale: new THREE.Vector2(0.45, 0.45) };

    const std = (p: THREE.MeshStandardMaterialParameters) => () => new THREE.MeshStandardMaterial(p);
    const phys = (p: THREE.MeshPhysicalMaterialParameters) => () => new THREE.MeshPhysicalMaterial(p);
    // Leaves are lit as part of a crown, so both sides of a card take the crown's normal, and a little light comes through.
    const leafy = (p: THREE.MeshStandardMaterialParameters) => () => {
      const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, envMapIntensity: 0.8, ...p });
      m.alphaToCoverage = true;
      m.onBeforeCompile = (s) => {
        s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
      };
      m.customProgramCacheKey = () => 'leafy';
      return m;
    };
    // A leaf by the window: waxy above, and a little of the light behind it comes through.
    const housePlant = (kind: T.LeafKind | null, p: THREE.MeshStandardMaterialParameters = {}) => () => {
      const skin = kind ? T.leafTexture(kind) : null;
      const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaTest: 0.42, roughness: 0.42, ...p });
      if (skin) {
        m.map = m.emissiveMap = tex(skin.map);
        m.alphaMap = m.bumpMap = tex(skin.cut);
        m.bumpScale = 1.4;
      } else m.emissiveMap = m.map;
      m.emissive.set('#FFFFFF');
      m.emissiveIntensity = 0.035;
      m.alphaToCoverage = true;
      return m;
    };
    const light = (r: number, g: number, b: number) => () => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), toneMapped: true });

    const defs: Record<string, Entry> = {
      // Architecture.
      plaster: { make: std({ color: '#EDE9E2', map: plaster, roughness: 0.9, normalMap: plasterNormal, normalScale: new THREE.Vector2(0.5, 0.5) }) },
      slab: { make: std({ color: '#F1EDE6', map: plaster, roughness: 0.82, normalMap: plasterNormal, normalScale: new THREE.Vector2(0.3, 0.3) }) },
      // The two framing colours of the supplied render, and the undersides their downlights warm.
      frameTaupe: { make: std({ color: '#A79A8A', map: plaster, roughness: 0.62, normalMap: plasterNormal, normalScale: new THREE.Vector2(0.25, 0.25) }) },
      frameSlate: { make: std({ color: '#77736E', map: plaster, roughness: 0.6, normalMap: plasterNormal, normalScale: new THREE.Vector2(0.25, 0.25) }) },
      louvre: { make: std({ color: '#DAD5CC', roughness: 0.5, metalness: 0.1 }) },
      soffit: { make: std({ color: '#EFE6D8', roughness: 0.85, emissive: '#FFC083' }), glow: 'lamp', base: 0.2 },
      charcoal: { make: std({ color: '#4A4C50', roughness: 0.5, metalness: 0.15 }) },
      walnut: { make: std({ color: '#C9B3A6', map: walnut, roughness: 0.55 }) },
      oak: { make: std({ color: '#FFFFFF', map: oak, roughness: 0.55 }) },
      teak: { make: std({ color: '#FFFFFF', map: teak, roughness: 0.7 }) },
      frame: { make: std({ color: '#23221F', roughness: 0.35, metalness: 0.7 }) },
      brass: { make: std({ color: '#C8A064', roughness: 0.28, metalness: 1 }) },
      steel: { make: std({ color: '#B9BCBE', roughness: 0.3, metalness: 1 }) },
      stone: { make: std({ color: new THREE.Color(1.7, 1.5, 1.26), map: paving, roughness: 0.82, normalMap: stoneNormal, normalScale: new THREE.Vector2(0.3, 0.3) }) },
      paving: { make: std({ color: new THREE.Color(1.35, 1.28, 1.18), map: paving, roughness: 0.74, normalMap: pavingNormal, normalScale: new THREE.Vector2(0.8, 0.8) }) },
      glass: {
        make: phys({
          color: '#1E2A2F',
          roughness: 0.04,
          metalness: 0,
          transparent: true,
          opacity: 0.38,
          envMapIntensity: 1.6,
          specularIntensity: 1,
          depthWrite: false,
        }),
      },
      clearGlass: {
        make: phys({ color: '#7E9294', roughness: 0.02, transparent: true, opacity: 0.1, envMapIntensity: 1.4, depthWrite: false, side: THREE.DoubleSide }),
      },
      balustrade: {
        make: phys({ color: '#6F8A8C', roughness: 0.03, transparent: true, opacity: 0.13, envMapIntensity: 2.4, depthWrite: false, side: THREE.DoubleSide }),
      },
      room: { make: roomMaterial, glow: 'interior', base: 1 },
      signRoof: { make: std({ color: '#FFFFFF', map: pylon, emissive: '#FFFFFF', emissiveMap: pylon, roughness: 0.35, metalness: 0.2 }), glow: 'sign', base: 1.5 },
      sign: { make: std({ color: '#FFFFFF', map: sign, emissive: '#FFFFFF', emissiveMap: sign, roughness: 0.5 }), glow: 'sign', base: 1.6 },
      downlight: { make: light(3.2, 2.4, 1.6), glow: 'lamp', base: 1 },
      led: { make: light(2.2, 1.55, 0.95), glow: 'lamp', base: 1 },
      scallop: {
        make: () =>
          new THREE.MeshBasicMaterial({
            map: scallop,
            color: new THREE.Color(0.7, 0.52, 0.34),
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
          }),
        glow: 'lamp',
        base: 1,
      },
      glowSprite: {
        make: () =>
          new THREE.MeshBasicMaterial({ map: glow, color: new THREE.Color(0.55, 0.4, 0.26), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
        glow: 'garden',
        base: 1,
      },
      // Landscape.
      leaf: { make: leafy({ color: '#C4D0B4', map: leaf, roughness: 0.72, alphaTest: 0.4, envMapIntensity: 0.45 }) },
      figLeaf: { make: housePlant('fig') },
      monsteraLeaf: { make: housePlant('monstera', { roughness: 0.34 }) },
      paddleLeaf: { make: housePlant('paddle', { roughness: 0.46 }) },
      swordLeaf: { make: housePlant('sword', { roughness: 0.5 }) },
      frondLeaf: { make: housePlant(null, { map: frond, color: '#B9CC9C', roughness: 0.55, alphaTest: 0.34 }) },
      petal: { make: std({ color: '#F7EFE6', roughness: 0.75, side: THREE.DoubleSide, emissive: '#F7E6D8', emissiveIntensity: 0.05 }) },
      petalBlush: { make: std({ color: '#EDB9B4', roughness: 0.75, side: THREE.DoubleSide, emissive: '#EDB9B4', emissiveIntensity: 0.05 }) },
      pebble: { make: std({ color: '#CFC6B8', roughness: 0.7 }) },
      stem: { make: std({ color: '#5F7440', roughness: 0.7 }) },
      soil: { make: std({ color: '#2E241C', roughness: 1 }) },
      palmLeaf: { make: leafy({ color: '#D3DCBE', map: frond, roughness: 0.5, alphaTest: 0.32 }) },
      bark: { make: std({ color: '#A89A8A', map: bark, roughness: 0.95 }) },
      canopy: { make: leafy({ color: '#FFFFFF', map: foliage, roughness: 0.72, alphaTest: 0.36, vertexColors: true }) },
      hedge: { make: leafy({ color: '#C9D2BC', map: foliage, roughness: 0.68, alphaTest: 0.36, vertexColors: true }) },
      flower: { make: leafy({ color: '#F0D2DC', map: bloom, roughness: 0.75, alphaTest: 0.36, vertexColors: true }) },
      clay: { make: std({ color: '#5E3B2E', roughness: 0.85, normalMap: stoneNormal }) },
      clayFar: { make: std({ color: '#FFFFFF', roughness: 0.9 }) },
      green: { make: std({ color: '#FFFFFF', roughness: 1 }) },
      'paint-line': { make: std({ color: '#C9C7C0', roughness: 0.7 }) },
      foliageCore: { make: std({ color: '#1B2614', roughness: 1 }) },
      blade: { make: std({ color: '#5E7A35', roughness: 0.8, side: THREE.DoubleSide }) },
      potWhite: { make: std({ color: '#E9E4DC', roughness: 0.5 }) },
      potDark: { make: std({ color: '#3C3B39', roughness: 0.55 }) },
      water: {
        make: phys({
          color: '#2E93A4',
          roughness: 0.04,
          metalness: 0,
          transparent: true,
          opacity: 0.72,
          normalMap: this.waterNormal,
          normalScale: new THREE.Vector2(0.35, 0.35),
          envMapIntensity: 1.3,
          emissive: '#1A8A99',
        }),
        glow: 'pool',
        base: 0.3,
      },
      poolTile: { make: std({ color: '#7FC9CF', roughness: 0.35, emissive: '#1C6F7A' }), glow: 'pool', base: 0.4 },
      // Interior.
      marble: { make: phys({ color: '#FFFFFF', map: marble, roughness: 0.14, clearcoat: 0.6, clearcoatRoughness: 0.1 }) },
      marbleDark: { make: phys({ color: '#FFFFFF', map: marbleDark, roughness: 0.18, clearcoat: 0.5 }) },
      wall: { make: std({ color: '#EDE7DE', roughness: 0.92 }) },
      ceiling: { make: std({ color: '#F4F1EC', roughness: 0.95 }) },
      boucle: { make: std({ color: '#FFFFFF', map: boucle, roughness: 0.98, ...cloth, normalScale: new THREE.Vector2(0.9, 0.9) }) },
      linen: { make: std({ color: '#FFFFFF', map: linen, roughness: 0.96, ...cloth }) },
      duvet: { make: std({ color: '#F7F3EC', map: boucle, roughness: 1 }) },
      sage: { make: std({ color: '#FFFFFF', map: sage, roughness: 0.96, ...cloth }) },
      terracotta: { make: std({ color: '#FFFFFF', map: terracotta, roughness: 0.96, ...cloth }) },
      ink: { make: std({ color: '#FFFFFF', map: ink, roughness: 0.94, ...cloth }) },
      veneer: { make: std({ color: '#FFFFFF', map: this.timber('veneer:walnut'), roughness: 0.5 }) },
      frosted: { make: phys({ color: '#E6EEEE', roughness: 0.75, transparent: true, opacity: 0.86, depthWrite: false, side: THREE.DoubleSide }) },
      leather: { make: std({ color: '#8A5433', roughness: 0.55 }) },
      black: { make: std({ color: '#141414', roughness: 0.25, metalness: 0.2 }) },
      ceramic: { make: phys({ color: '#F7F5F1', roughness: 0.12, clearcoat: 1 }) },
      curtain: {
        make: std({ color: '#F4EEE3', roughness: 1, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, emissive: '#FFE7C4' }),
        glow: 'interior',
        base: 0.08,
      },
      lampShade: { make: std({ color: '#F6E7CF', emissive: '#FFD39A', roughness: 0.9 }), glow: 'lamp', base: 2.2 },
      bulb: { make: light(3.4, 2.5, 1.6), glow: 'lamp', base: 1 },
      fire: { make: light(3.2, 1.3, 0.4), glow: 'lamp', base: 1 },
      screen: { make: std({ color: '#0B0C0D', roughness: 0.08, metalness: 0.3 }) },
      mirror: { make: std({ color: '#E8ECEE', roughness: 0.04, metalness: 1, envMapIntensity: 3.2 }) },
      rug: { make: std({ color: '#D8CDBB', map: linen, roughness: 1, ...cloth, normalScale: new THREE.Vector2(1, 1) }) },
      rugDark: { make: std({ color: '#8C7A66', map: linen, roughness: 1, ...cloth, normalScale: new THREE.Vector2(1, 1) }) },
      // Penthouse finishes, after the ph-* renders: warm polished marble, olive velvet, smoked glass.
      marbleFloor: {
        make: phys({ color: '#F1E6D6', map: marble, roughness: 0.18, clearcoat: 0.9, clearcoatRoughness: 0.12, envMapIntensity: 1.25 }),
      },
      olive: { make: phys({ color: '#FFFFFF', map: olive, roughness: 0.82, sheen: 1, sheenColor: '#C8CE96', sheenRoughness: 0.45 }) },
      taupe: { make: phys({ color: '#FFFFFF', map: taupe, roughness: 0.9, sheen: 0.6, sheenColor: '#E6D6C2', sheenRoughness: 0.6 }) },
      bronze: { make: std({ color: '#6B5236', roughness: 0.32, metalness: 1 }) },
      smoked: {
        make: phys({ color: '#3B332C', roughness: 0.05, transparent: true, opacity: 0.42, envMapIntensity: 1.4, depthWrite: false }),
      },
      globe: {
        make: phys({ color: '#F4E3C4', roughness: 0.05, transparent: true, opacity: 0.35, emissive: '#FFCB8A', depthWrite: false }),
        glow: 'lamp',
        base: 0.35,
      },
      bottle: { make: phys({ color: '#2E1B14', roughness: 0.08, clearcoat: 1 }) },
      paint: { make: phys({ color: '#1C1F22', roughness: 0.25, metalness: 0.6, clearcoat: 1, clearcoatRoughness: 0.05 }) },
      paintWhite: { make: phys({ color: '#E9EAEC', roughness: 0.3, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.04 }) },
      chrome: { make: std({ color: '#C9CCD0', roughness: 0.18, metalness: 1 }) },
      carGlass: { make: phys({ color: '#0A0D10', roughness: 0.03, clearcoat: 1, envMapIntensity: 1.5 }) },
      tyre: { make: std({ color: '#151515', roughness: 0.9 }) },
      tail: { make: light(4, 0.25, 0.2), glow: 'lamp', base: 1 },
      grass: { make: std({ color: '#FFFFFF', roughness: 1 }) },
      asphalt: { make: std({ color: '#FFFFFF', roughness: 0.4 }) },
    };
    for (const [k, v] of Object.entries(defs)) this.defs.set(k, v);
    this.ready = Promise.all(arrivals);
  }

  /** Shared material (landscape, interior). */
  get(key: string): THREE.Material {
    let m = this.cache.get(key);
    if (m) return m;
    m = this.create(key);
    this.cache.set(key, m);
    return m;
  }

  /** The same material for use inside a home, where lamplight comes from the home's own grid. */
  home(key: string): THREE.Material {
    const k = `home:${key}`;
    let m = this.cache.get(k);
    if (!m) this.cache.set(k, (m = this.homely(this.create(key))));
    return m;
  }

  /** Lights a material made elsewhere by the home's lamps. */
  homely<M extends THREE.Material>(m: M): M {
    return lampLit(m, this.lamps);
  }

  /** A clone owned by one building level so it can fade independently. */
  forLevel(key: string, level: number): THREE.Material {
    const k = `${key}@${level}`;
    let m = this.cache.get(k);
    if (m) return m;
    m = this.create(key);
    m.userData.baseOpacity = m.opacity;
    m.userData.baseTransparent = m.transparent;
    m.userData.baseDepthWrite = m.depthWrite;
    this.cache.set(k, m);
    const list = this.byLevel.get(level) ?? [];
    list.push(m);
    this.byLevel.set(level, list);
    return m;
  }

  private create(key: string) {
    const def = this.defs.get(key);
    if (!def) throw new Error(`Unknown material ${key}`);
    const m = def.make();
    if (def.glow) {
      const color = m instanceof THREE.MeshBasicMaterial ? m.color.clone() : undefined;
      this.glowing.push({ m, glow: def.glow, base: def.base ?? 1, color });
    }
    return m;
  }

  /** Register a material made elsewhere (textures on landscape planes) for disposal. */
  own(m: THREE.Material, t?: THREE.Texture) {
    this.cache.set(`own:${this.cache.size}`, m);
    if (t) this.textures.push(t);
    return m;
  }

  setLevelOpacity(level: number, o: number) {
    for (const m of this.byLevel.get(level) ?? []) {
      const base = m.userData.baseOpacity as number;
      const fading = o < 0.999;
      const transparent = fading || (m.userData.baseTransparent as boolean);
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.needsUpdate = true;
      }
      m.opacity = base * o;
      m.depthWrite = fading ? o > 0.7 && (m.userData.baseDepthWrite as boolean) : (m.userData.baseDepthWrite as boolean);
    }
  }

  /** Levels: 0 = off, 1 = the preset's reference brightness. */
  setGlow(levels: Record<Glow, number>) {
    for (const g of this.glowing) {
      const v = levels[g.glow] * g.base;
      if (g.m instanceof THREE.MeshBasicMaterial) {
        if (g.color) g.m.color.copy(g.color).multiplyScalar(v);
        if (g.m.blending === THREE.AdditiveBlending) g.m.opacity = Math.min(1, v);
      } else if ('emissiveIntensity' in g.m) {
        (g.m as THREE.MeshStandardMaterial).emissiveIntensity = v;
      }
    }
  }

  /** A timber texture, painted the first time a home asks for it. */
  private timber(key: string) {
    let t = this.timbers.get(key);
    if (!t) {
      t = key === 'veneer:walnut' || key === 'veneer:oak' ? T.veneerTexture(key === 'veneer:oak' ? 'oak' : 'walnut') : T.floorTexture(key as T.Timber);
      if (!key.startsWith('veneer')) t.repeat.set(1 / T.FLOOR_TILE, 1 / T.FLOOR_TILE);
      t.anisotropy = this.anisotropy;
      this.timbers.set(key, t);
      this.textures.push(t);
    }
    return t;
  }

  /** The timber underfoot, with joinery in the tone that sets it off. */
  setFinish(finish: T.Timber) {
    this.finish = finish;
    const floor = this.cache.get('floorWood') as THREE.MeshStandardMaterial | undefined;
    if (floor) floor.map = this.timber(finish);
    const joinery = this.timber(finish === 'oak' || finish === 'chevron' ? 'veneer:walnut' : 'veneer:oak');
    for (const m of [this.get('veneer'), this.home('veneer')]) (m as THREE.MeshStandardMaterial).map = joinery;
  }

  /** The residence floor, whose timber the visitor can switch. */
  floorWood() {
    let m = this.cache.get('floorWood');
    if (!m) {
      m = this.homely(new THREE.MeshStandardMaterial({ color: '#FFFFFF', map: this.timber(this.finish), roughness: 0.42, envMapIntensity: 0.9 }));
      this.cache.set('floorWood', m);
    }
    return m;
  }

  tick(t: number) {
    this.waterNormal.offset.set(t * 0.012, t * 0.008);
  }

  dispose() {
    for (const m of this.cache.values()) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}
