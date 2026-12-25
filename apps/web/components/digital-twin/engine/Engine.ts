import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FLOOR_H, FOOTPRINT, SLAB, STREET_FACE_Z, levelBase } from '../../../lib/building-model';
import {
  CINEMATIC,
  EXTERIOR_HOTSPOTS,
  canWalk,
  placeById,
  roomAt,
  roomById,
  sceneKey,
  wayTo,
  type Environment,
  type FinishId,
  type InteriorMode,
  type Place,
  type PlanPoint,
  type RoomId,
  type Shot,
  type TourScene,
} from '../../../lib/digital-twin';
import { Walk, aimAt, sightsIn, type Gaze } from '../../../lib/tour-walk';
import { findPath } from '../../../lib/tour-nav';
import { AccumulatePass } from './accumulate';
import { Atmosphere } from './atmosphere';
import { BUILDING_LEVELS, Building, type UnitRef } from './building';
import { Landscape } from './landscape';
import { LiveView } from './live';
import { Materials } from './materials';
import { Outlook } from './outlook';
import { ResidenceInterior } from './residence';

export type Quality = 'high' | 'lite';
export type UnitStatus = 'available' | 'reserved' | 'booked' | 'sold' | 'unavailable';
export interface EngineUnit extends UnitRef {
  status: UnitStatus;
}

export interface EngineCallbacks {
  progress: (percent: number, step: string) => void;
  hover: (id: string | null) => void;
  select: (id: string | null) => void;
  pose: (p: { x: number; z: number; yaw: number; room: RoomId | null }) => void;
  caption: (text: string | null) => void;
  fade: (on: boolean) => void;
  quality: (q: Quality) => void;
  interacted: () => void;
  /** The guided tour's progress, or null when it ends. */
  guide: (at: { step: number; of: number } | null) => void;
  /** The room the visitor is on the way to, or null once there. */
  heading: (room: RoomId | null) => void;
}

type Ctl =
  | { kind: 'orbit'; target: THREE.Vector3; theta: number; phi: number; radius: number; minR: number; maxR: number; minPhi: number; maxPhi: number; auto: number }
  | { kind: 'look'; pos: THREE.Vector3; yaw: number; pitch: number };

interface Flight {
  fromPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toPos: THREE.Vector3;
  toTarget: THREE.Vector3;
  t: number;
  duration: number;
  arc: number;
  then: Ctl;
  done?: () => void;
}

const EYE = 1.6;
const STATUS_COLOR: Record<UnitStatus, string> = {
  available: '#8FD3A8',
  reserved: '#E8B660',
  booked: '#E8B660',
  sold: '#A29C92',
  unavailable: '#6E6A64',
};
const GOLD = new THREE.Color('#F0C987');

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const v3 = (p: readonly number[]) => new THREE.Vector3(p[0], p[1], p[2]);
/** Seconds the guided tour stands in each room, once it has been looked over. */
const DWELL = 1.6;
/** A camera at rest indoors for this long, in milliseconds, is redrawn once in full resolution. */
const SETTLE = 320;
/** Samples in a still of the building, the first of them it is shown from, and how often it is shown after that. */
const STILL = { samples: 72, first: 12, every: 12 } as const;
/** Where a scene's frame origin lands in the world: its level's finished floor, at its plan offset. */
const originOf = (s: TourScene) => new THREE.Vector3(s.offset[0], levelBase(s.level) + SLAB, s.offset[1]);

export class TwinEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private composer!: EffectComposer;
  private bloom!: UnrealBloomPass;
  private clamp!: ShaderPass;
  private ao: GTAOPass | null = null;
  private mats: Materials;
  private atmosphere: Atmosphere;
  private building: Building;
  private landscape: Landscape;
  private residence: ResidenceInterior;
  private tour: TourScene;
  /** The residence frame's origin in the world: its level's finished floor, at the scene's plan offset. */
  private origin: THREE.Vector3;
  /** Settles once the interior for the current residence is built; every entry waits on it. */
  private interiorReady: Promise<void>;
  private interiorKey: string;
  /** An interior is being furnished; an entry asked for now waits behind the fade. */
  private furnishing = false;
  private loaded!: () => void;
  private warmed = false;
  private timer = new THREE.Timer();
  private raf = 0;
  private disposed = false;
  private ctl: Ctl;
  private flight: Flight | null = null;
  /** The visitor on foot, and where they are bound. */
  private walk: { step: Walk; room: RoomId | null } | null = null;
  /** A drag while walking turns the head; let go, and it comes back to the way ahead. */
  private aside = { yaw: 0, pitch: 0 };
  private live = new LiveView();
  /** One pixel, for drawings made only for their shadows. */
  private dark = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  /** Scene pixels per screen pixel while moving indoors; follows what the device can do. */
  private walkRatio = 1;
  private outlook: Outlook;
  /** The spot on the floor under the pointer, where a click would lead. */
  private mark: THREE.Vector3 | null = null;
  private lookAt = new THREE.Vector3();
  private units: EngineUnit[] = [];
  private hovered: string | null = null;
  private selected: string | null = null;
  private focus: number | null = null;
  private availability = false;
  private levelFx = new Map<number, { y: number; o: number }>();
  private interior = false;
  /** Between the approach flight and the fade indoors: labels stay hidden. */
  private entering = false;
  private mode: InteriorMode = 'tour';
  private room: RoomId;
  private lights = true;
  private env: Environment = 'sunset';
  private place: Place = 'exterior';
  private labels = new Map<string, HTMLElement>();
  private keys = new Set<string>();
  private stick = new THREE.Vector2();
  private pointer = { down: false, x: 0, y: 0, sx: 0, sy: 0, t: 0, moved: 0, id: -1 };
  private touches = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private hoverNdc: THREE.Vector2 | null = null;
  /** What a drag leaves behind: the orbit carries on and settles. */
  private spin = new THREE.Vector2();
  private lastDrag = 0;
  private raycaster = new THREE.Raycaster();
  private lastInteract = 0;
  private cine: { i: number; t: number } | null = null;
  private frameTimes: number[] = [];
  private warmup = 30;
  private quality: Quality;
  private reducedMotion: boolean;
  private poseClock = 0;
  private occlusionClock = 0;
  private occluded = new Set<string>();
  private resizeObserver: ResizeObserver;
  private fov = 38;
  /** The lens the camera is easing towards. */
  private lens = 38;
  /** The guided tour: which room, and how long the visitor has stood in it. */
  private guide: { i: number; t: number } | null = null;
  /** The last camera drawn, and when the picture last changed. */
  private seen = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 0 };
  private stirred = 0;
  private still = false;
  private liveRatio = 1;
  /** Ambient occlusion for the still picture alone, on devices too slow to run it live. */
  private stillAo: GTAOPass | null = null;
  /** Builds the still of the building from many samples of light. */
  private still3d!: AccumulatePass;
  /** Samples taken for the still on screen. */
  private taken = 0;
  /** Something that throws a shadow moved. */
  private shadowsDue = true;
  /** Warm washes on the street face and the lobby, lit from dusk. */
  private washes: THREE.Light[] = [];

  constructor(
    private host: HTMLElement,
    private cb: EngineCallbacks,
    opts: { quality: Quality; reducedMotion: boolean; scene: TourScene },
  ) {
    this.tour = opts.scene;
    this.room = opts.scene.startRoom;
    this.origin = originOf(opts.scene);
    this.interiorKey = sceneKey(opts.scene);
    this.interiorReady = new Promise((r) => (this.loaded = r));
    this.quality = opts.quality;
    this.reducedMotion = opts.reducedMotion;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality === 'high' ? 1.75 : 0.85));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.domElement.setAttribute('aria-label', 'Interactive 3D model of Almasi Residence');
    this.renderer.domElement.tabIndex = 0;
    host.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(this.fov, 1, 0.1, 9000);
    this.scene.fog = new THREE.FogExp2('#C79A80', 0.0024);
    this.mats = new Materials(this.renderer.capabilities.getMaxAnisotropy());
    this.atmosphere = new Atmosphere(this.renderer, this.quality === 'high' ? 4096 : 1536);
    this.building = new Building(this.mats);
    this.landscape = new Landscape(this.mats);
    this.residence = new ResidenceInterior(this.mats, this.tour);
    this.outlook = new Outlook(this.quality === 'high' ? 1536 : 1280);
    this.walkRatio = this.quality === 'high' ? 1.25 : 1;
    this.camera.position.set(-150, 95, 190);
    this.lookAt.set(0, 8, 0);
    this.camera.lookAt(this.lookAt);
    this.ctl = this.orbitFrom(this.camera.position, this.lookAt);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
  }

  // ─── Loading ───────────────────────────────────────────────────────────

  async load() {
    const step = async (p: number, label: string, fn: () => void | Promise<void>) => {
      this.cb.progress(p, label);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      if (this.disposed) throw new Error('disposed');
      await fn();
    };
    await step(6, 'Preparing materials', () => this.atmosphere.set('sunset', true));
    // The photographs come in while the building goes up; a slow line waits a little, not for ever.
    const photographs = Promise.race([Promise.all([this.mats.ready, this.atmosphere.ready]), new Promise((r) => setTimeout(r, 8000))]);
    void this.atmosphere.ready.then(() => !this.disposed && this.atmosphere.refreshEnv());
    void this.mats.ready.then(() => this.stir());
    void Promise.all([this.mats.ready, this.atmosphere.ready]).then(() => this.outlook.stale());
    await step(18, 'Loading architecture', () => this.building.build());
    await step(42, 'Planting the gardens', () => this.landscape.build(this.quality));
    await step(64, 'Furnishing the residence', async () => {
      await this.residence.build(this.quality);
      this.roofDeck(this.residence);
    });
    await step(80, 'Preparing light', () => {
      this.scene.add(this.atmosphere.group, this.landscape.near, this.landscape.far, this.building.root, this.residence.root, this.outlook.mesh);
      for (const [x, z] of [[-10, 31], [-1, 34], [8, 31]] as const) {
        const s = new THREE.SpotLight('#FFC58A', 0, 70, 0.55, 0.9, 1.4);
        s.position.set(x, 1, z);
        s.target.position.set(x * 0.7, 11, STREET_FACE_Z);
        s.userData.base = 110;
        this.building.root.add(s, s.target);
        this.washes.push(s);
      }
      for (const [x, z] of [[-1.1, 11.4], [0.2, 13.3]] as const) {
        const l = new THREE.PointLight('#FFC98F', 0, 9, 2);
        l.position.set(x, 2.6, z);
        l.userData.base = 9;
        this.building.levels.get(0)!.add(l);
        this.washes.push(l);
      }
      this.residence.root.position.copy(this.origin);
      this.residence.light(this.origin);
      this.residence.root.visible = false;
      this.setupComposer();
      this.resize();
      this.applyGlow();
    });
    await step(92, 'Compiling shaders', async () => {
      await photographs;
      if (this.disposed) return;
      this.atmosphere.update(0, this.scene, false);
      await this.prepare();
    });
    this.bindInput();
    this.cb.progress(100, 'Welcome');
    this.loop();
    // The reveal: a long, slow descent onto the building at golden hour.
    this.fly(this.homeShot(), this.reducedMotion ? 0.01 : 5.5, 'orbit', { arc: 0 });
    window.setTimeout(() => this.warmHome(), this.reducedMotion ? 400 : 7500);
  }

  /** The rooms' own shaders, compiled once the opening flight has landed or as soon as an entry needs them. */
  private warmHome() {
    if (this.warmed || this.disposed || !this.composer) return;
    this.warmed = true;
    void this.prepare(true)
      .then(() => this.rehearse())
      .then(() => this.loaded());
  }

  private setupComposer() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: this.quality === 'high' ? 4 : 2 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    if (this.quality === 'high') {
      this.ao = this.occlusion(size.x, size.y);
      this.composer.addPass(this.ao);
    }
    // A lamp's highlight on polished stone can overflow the half-float buffer; one Inf pixel then
    // blooms into a white-out. Clamp (and scrub NaN) before bloom sees it.
    this.still3d = new AccumulatePass(size.x, size.y);
    this.still3d.enabled = false;
    this.composer.addPass(this.still3d);
    this.clamp = new ShaderPass({
        uniforms: { tDiffuse: { value: null }, ceiling: { value: 48 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'uniform sampler2D tDiffuse; uniform float ceiling; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); if (any(isnan(c.rgb)) || any(isinf(c.rgb))) c.rgb = vec3(0.0); gl_FragColor = vec4(min(c.rgb, vec3(ceiling)), c.a); }',
      });
    this.composer.addPass(this.clamp);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.45, 0.6, 2.2);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    if (this.still) {
      this.still = false;
      this.setResolution(false);
    }
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    // Portrait phones need a wider lens to hold the whole building.
    this.camera.clearViewOffset();
    this.landscape.mirror.setSize(w * 0.6, h * 0.6);
    this.fov = w / h < 0.8 ? 52 : w / h < 1.2 ? 44 : 38;
    if (!this.interior) this.camera.fov = this.lens = this.fov;
    this.stir();
    this.camera.updateProjectionMatrix();
    if (this.interior) this.sizeLive();
    else if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }
  }

  // ─── Public API ────────────────────────────────────────────────────────

  setUnits(units: EngineUnit[]) {
    const same =
      units.length === this.units.length &&
      units.every((u, i) => u.id === this.units[i]?.id && u.modelSlot === this.units[i]?.modelSlot && u.floorLevel === this.units[i]?.floorLevel);
    this.units = units;
    if (!same) {
      this.stir();
      this.shadowsDue = true;
      this.building.setUnits(units);
      if (this.focus !== null) this.building.showCutaway(this.focus, units);
    }
  }

  setEnvironment(env: Environment) {
    this.env = env;
    this.atmosphere.set(env);
    this.outlook.stale();
    // The light takes a few seconds to turn.
    this.stir(6000);
  }

  setLights(on: boolean) {
    this.lights = on;
    this.stir();
  }

  setFinish(f: FinishId) {
    this.mats.setFinish(f);
    this.stir();
  }

  setAvailability(on: boolean) {
    this.availability = on;
    this.stir();
  }

  hover(id: string | null) {
    this.hovered = id;
  }

  bindLabel(key: string, el: HTMLElement | null) {
    if (el) this.labels.set(key, el);
    else this.labels.delete(key);
  }

  /** Opens a floor like the homepage maquette: floors above lift away, this one opens up furnished. */
  focusFloor(level: number | null, fly = true) {
    this.stopCinematic();
    if (this.interior) this.leaveInterior();
    this.focus = level;
    this.building.showCutaway(level, this.units);
    this.shadowsDue = true;
    if (!fly) return;
    if (level === null) {
      this.fly(this.homeShot(), 2.4, 'orbit');
      return;
    }
    const y = levelBase(level) + 1;
    this.flyOrbit(new THREE.Vector3(0, y, 0), -0.55, 0.62, level === 0 ? 68 : 62, 2.4, 0);
  }

  select(id: string | null) {
    this.stopCinematic();
    this.selected = id;
    if (!id) return;
    const u = this.units.find((x) => x.id === id);
    const vis = this.building.units.get(id);
    if (!u || !vis) return;
    if (this.interior) this.leaveInterior();
    if (this.focus !== u.floorLevel) {
      this.focus = u.floorLevel;
      this.building.showCutaway(u.floorLevel, this.units);
    }
    const c = vis.center.clone();
    let n = new THREE.Vector3(c.x, 0, c.z * 1.6);
    if (n.lengthSq() < 4) n.set(0, 0, 1);
    n.normalize();
    const theta = Math.atan2(n.x, n.z);
    this.flyOrbit(c, theta, 0.86, 36, 2.4, 0);
  }

  goTo(place: Exclude<Place, 'residence'>) {
    this.stopCinematic();
    if (this.interior) this.leaveInterior();
    this.place = place;
    this.focus = null;
    this.selected = null;
    this.building.showCutaway(null, this.units);
    const look = place === 'arrival' || place === 'reception';
    this.fly(place === 'exterior' ? this.homeShot() : placeById(place).shot, place === 'exterior' ? 2.6 : 3.2, look ? 'look' : 'orbit');
  }

  /**
   * Build and furnish another residence's own interior, where it stands in the
   * building. Entries wait until it is ready.
   */
  setInterior(scene: TourScene): Promise<void> {
    const key = sceneKey(scene);
    if (key === this.interiorKey) return this.interiorReady;
    this.warmHome();
    this.interiorKey = key;
    const run = async () => {
      if (this.disposed || this.interiorKey !== key) return;
      this.furnishing = true;
      const next = new ResidenceInterior(this.mats, scene);
      await next.build(this.quality).finally(() => (this.furnishing = false));
      if (this.disposed || this.interiorKey !== key) {
        next.dispose();
        return;
      }
      if (this.interior) this.leaveInterior();
      const old = this.residence;
      this.tour = scene;
      this.room = scene.startRoom;
      this.origin = originOf(scene);
      this.mats.setFinish(scene.finish ?? 'oak');
      this.residence = next;
      this.roofDeck(next);
      next.root.position.copy(this.origin);
      next.light(this.origin);
      this.scene.add(next.root);
      old.dispose();
      // A different lamp count changes every lit shader: compile now, not on the first frame inside.
      next.root.visible = false;
      if (this.composer) {
        await this.prepare(true);
        await this.rehearse();
      }
    };
    this.interiorReady = this.interiorReady.then(run, run);
    return this.interiorReady;
  }

  /**
   * Compiles what the next view needs, off the main thread where the browser
   * can. Shaders differ by where they draw to and by how many lamps are lit, so
   * this aims at the composer's own target, with the home's lamps on or off.
   */
  private prepare(home = false) {
    const root = this.residence.root;
    const was = root.visible;
    const target = this.renderer.getRenderTarget();
    root.visible = home;
    this.lightWashes(!home);
    this.renderer.setRenderTarget(home ? this.live.surface : this.composer.renderTarget1);
    const done = this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(target);
    root.visible = was;
    this.lightWashes(!was);
    return done;
  }

  /**
   * Hands the home's pictures to the graphics card a few at a time, then draws it
   * once out of sight, so stepping inside does not wait for either.
   */
  private async rehearse() {
    const home = this.residence;
    const maps = new Set<THREE.Texture>();
    home.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      for (const t of [m?.map, m?.normalMap]) if (t?.image) maps.add(t);
    });
    for (const t of maps) {
      if (this.disposed || home !== this.residence) return;
      this.renderer.initTexture(t);
      await new Promise((r) => setTimeout(r, 0));
    }
    if (this.disposed || this.interior || home !== this.residence) return;
    const eye = this.camera.clone();
    eye.position.copy(this.toWorld(this.tour.entry.position));
    eye.lookAt(this.toWorld(this.tour.entry.target));
    eye.updateMatrixWorld();
    home.root.visible = true;
    this.lightWashes(false);
    this.castShadows(eye);
    home.root.visible = false;
    this.lightWashes(true);
    this.shadowsDue = true;
  }

  /** The street's washes are no use indoors, and every lit surface would pay for them. */
  private lightWashes(on: boolean) {
    for (const w of this.washes) w.visible = on;
  }

  /** A point in the residence's frame, in the world. */
  private toWorld(p: readonly number[]): THREE.Vector3 {
    return v3(p).add(this.origin);
  }

  /** A world point, in the residence's frame. */
  private toLocal(v: THREE.Vector3): THREE.Vector3 {
    return v.clone().sub(this.origin);
  }

  /**
   * Into the residence: approach the facade, fade, arrive on the terrace, then
   * glide through the open slider into the room, as if walking in. Waits for
   * the interior the current residence needs.
   */
  enterResidence(room?: RoomId) {
    this.warmHome();
    // Still furnishing: fade now, and arrive straight on the terrace once it is built.
    const waiting = this.furnishing && !this.interior;
    if (waiting) this.cb.fade(true);
    void this.interiorReady.then(() => {
      if (this.disposed) return;
      this.enterNow(room && this.tour.rooms.some((r) => r.id === room) ? room : this.tour.startRoom, waiting);
    });
  }

  private enterNow(room: RoomId, direct = false) {
    this.stopCinematic();
    const go = () => {
      this.cb.fade(true);
      window.setTimeout(() => {
        if (this.disposed) return;
        this.entering = false;
        this.showInterior(true);
        const e = this.tour.entry;
        const pos = this.toWorld(e.position);
        const target = this.toWorld(e.target);
        this.camera.position.copy(pos);
        this.lookAt.copy(target);
        this.camera.lookAt(target);
        this.ctl = this.lookFrom(pos, target);
        this.flight = null;
        this.room = e.room;
        if (this.mode === 'dollhouse') this.mode = 'tour';
        this.residence.ceiling.visible = true;
        // Under the fade, the view from the windows is taken in.
        this.atmosphere.update(0, this.scene, true);
        this.updateLevels(0);
        while (!this.look());
        // The first steps follow at once: no still in between.
        this.stir(1500);
        this.cb.fade(false);
        window.setTimeout(() => {
          if (!this.disposed && this.interior) this.goToRoom(room);
        }, this.reducedMotion ? 0 : 450);
      }, this.reducedMotion ? 50 : 520);
    };
    if (this.interior) {
      this.goToRoom(room);
      return;
    }
    this.entering = true;
    const vis = this.selected ? this.building.units.get(this.selected) : null;
    const c = vis?.center ?? this.toWorld([0, 1.6, this.tour.enclosed[3]]);
    const out = new THREE.Vector3(c.x, 0, c.z).normalize();
    if (!Number.isFinite(out.x)) out.set(0, 0, 1);
    if (direct) go();
    else this.fly({ position: c.clone().addScaledVector(out, 9).toArray() as Shot['position'], target: c.toArray() as Shot['target'] }, this.reducedMotion ? 0.01 : 1.3, 'look', { arc: 0, done: go });
  }

  exitResidence() {
    if (!this.interior) return;
    this.cb.fade(true);
    window.setTimeout(() => {
      if (this.disposed) return;
      this.leaveInterior();
      const vis = this.selected ? this.building.units.get(this.selected) : null;
      if (vis) this.select(this.selected);
      else this.goTo('exterior');
      this.cb.fade(false);
    }, this.reducedMotion ? 50 : 480);
  }

  goToRoom(id: RoomId) {
    if (!this.interior) {
      this.enterResidence(id);
      return;
    }
    const r = roomById(this.tour, id);
    const position = this.toWorld(r.position);
    const target = this.toWorld(r.target);
    const fromAbove = this.mode === 'dollhouse' || this.ctl.kind !== 'look' || !!this.flight;
    if (this.mode === 'dollhouse') {
      this.mode = 'tour';
      this.residence.ceiling.visible = true;
    }
    this.room = id;
    if (fromAbove || this.reducedMotion) {
      this.fly({ position: position.toArray() as Shot['position'], target: target.toArray() as Shot['target'] }, 1.8, 'look', { arc: 0 });
      this.lens = this.roomLens(id);
      return;
    }
    const d = v3(r.target).sub(v3(r.position)).normalize();
    const view = { yaw: Math.atan2(d.x, d.z), pitch: Math.asin(clamp(d.y, -1, 1)) };
    const stand: PlanPoint = [r.position[0], r.position[2]];
    this.setOff(stand, view, sightsIn(this.tour, id, stand, view), id);
  }

  /** Walks from here to a spot in the home, through its doors. */
  private setOff(to: PlanPoint, view: Gaze, looks: Gaze[], room: RoomId | null) {
    const from = this.toLocal(this.camera.position);
    const here: PlanPoint = this.walk ? [this.walk.step.x, this.walk.step.z] : [from.x, from.z];
    const way = Math.hypot(to[0] - here[0], to[1] - here[1]) < 0.3 ? [] : findPath(this.tour, here, to)?.slice(1, -1) ?? wayTo(this.tour, here, roomAt(this.tour, ...here) ?? this.room, room ?? this.room);
    const d = this.lookAt.clone().sub(this.camera.position).normalize();
    const start: Gaze & { speed?: number } = { yaw: Math.atan2(d.x, d.z), pitch: Math.asin(clamp(d.y, -1, 1)) };
    const step = new Walk(this.tour, [here, ...way, to], start, view, looks);
    // A change of mind mid-step keeps the pace it had, as far as the new way goes the same way.
    if (this.walk) step.speed = this.walk.step.speed * Math.max(0, Math.cos(step.direction - this.walk.step.direction));
    this.aside.yaw = this.aside.pitch = 0;
    this.flight = null;
    this.walk = { step, room };
    this.cb.heading(room);
  }

  /** Stops where the visitor stands, looking where they look. */
  private halt() {
    if (!this.walk) return;
    this.ctl = this.lookFrom(this.camera.position, this.lookAt);
    (this.ctl as Extract<Ctl, { kind: 'look' }>).pos.y = this.origin.y + EYE;
    this.walk = null;
    this.aside.yaw = this.aside.pitch = 0;
    this.cb.heading(null);
  }

  setMode(mode: InteriorMode, fly = true) {
    const wasDoll = this.mode === 'dollhouse';
    this.mode = mode;
    if (!this.interior) return;
    this.shadowsDue = true;
    // Walk mode takes over from wherever the visitor has got to.
    if (this.walk) {
      this.halt();
      if (mode !== 'dollhouse') return;
    }
    if (mode === 'dollhouse') this.residence.ceiling.visible = false;
    else if (!wasDoll || !fly) this.residence.ceiling.visible = true;
    this.lens = mode === 'dollhouse' ? this.fov : this.roomLens(this.room);
    if (mode === 'dollhouse') {
      const [x0, z0, x1, z1] = this.tour.bounds;
      const target = this.toWorld([(x0 + x1) / 2, 0, (z0 + z1) / 2]);
      const span = Math.max(x1 - x0, z1 - z0);
      this.flyOrbit(target, -0.5, 0.7, span * 1.35, fly ? 2 : 0.01, this.reducedMotion ? 0 : 0.04, { minR: span * 0.5, maxR: span * 2.6, maxPhi: 1.2 });
    } else if (this.ctl.kind !== 'look' || fly) {
      const r = roomById(this.tour, this.room);
      const at = (p: readonly number[]) => this.toWorld(p).toArray() as Shot['position'];
      this.fly({ position: at(r.position), target: at(r.target) }, fly ? 1.8 : 0.01, 'look', {
        arc: 0,
        done: () => {
          this.residence.ceiling.visible = true;
        },
      });
    }
  }

  startCinematic() {
    if (this.interior) this.leaveInterior();
    this.focus = null;
    this.selected = null;
    this.building.showCutaway(null, this.units);
    this.cine = { i: -1, t: 0 };
    this.nextShot();
  }

  stopCinematic() {
    if (!this.cine) return;
    this.cine = null;
    this.cb.caption(null);
  }

  /** Walk the visitor through every room of the home in turn, standing a while in each. */
  startGuide() {
    if (!this.interior || !this.tour.rooms.length) return;
    this.mode = 'tour';
    this.residence.ceiling.visible = true;
    this.guide = { i: -1, t: 0 };
    this.nextRoom();
  }

  stopGuide() {
    if (!this.guide) return;
    this.guide = null;
    this.cb.guide(null);
  }

  private nextRoom() {
    const g = this.guide;
    if (!g) return;
    const room = this.tour.rooms[++g.i];
    if (!room) {
      this.stopGuide();
      this.goToRoom(this.tour.startRoom);
      return;
    }
    g.t = 0;
    this.goToRoom(room.id);
    this.cb.guide({ step: g.i + 1, of: this.tour.rooms.length });
  }

  zoom(f: number) {
    if (this.ctl.kind === 'orbit') this.ctl.radius = clamp(this.ctl.radius * f, this.ctl.minR, this.ctl.maxR);
    else {
      this.lens = clamp(this.lens * f, 30, 80);
    }
    this.touch();
  }

  /** Virtual joystick: x strafes, y walks. */
  move(x: number, y: number) {
    if (x || y) this.halt();
    this.stick.set(x, y);
    if (x || y) this.touch();
  }

  // ─── Camera ────────────────────────────────────────────────────────────

  /** The opening view of the building, stood further back on a narrow screen so the whole of it fits. */
  private homeShot(): Shot {
    const { position, target } = placeById('exterior').shot;
    const back = this.camera.aspect < 0.8 ? 1.45 : this.camera.aspect < 1.2 ? 1.2 : 1;
    const p = v3(position).sub(v3(target)).multiplyScalar(back).add(v3(target));
    return { position: [p.x, p.y, p.z], target };
  }

  private orbitFrom(pos: THREE.Vector3, target: THREE.Vector3, extra: Partial<Extract<Ctl, { kind: 'orbit' }>> = {}): Ctl {
    const d = pos.clone().sub(target);
    const r = d.length();
    const phi = Math.acos(clamp(d.y / r, -1, 1));
    return {
      kind: 'orbit',
      target: target.clone(),
      theta: Math.atan2(d.x, d.z),
      phi,
      radius: r,
      minR: 7,
      maxR: 240,
      minPhi: 0.12,
      // A view from the street looks up at its target, and keeps doing so.
      maxPhi: Math.max(1.5, phi),
      auto: 0,
      ...extra,
    };
  }

  private lookFrom(pos: THREE.Vector3, target: THREE.Vector3): Ctl {
    const d = target.clone().sub(pos).normalize();
    return { kind: 'look', pos: pos.clone(), yaw: Math.atan2(d.x, d.z), pitch: Math.asin(clamp(d.y, -1, 1)) };
  }

  private fly(
    shot: Shot,
    duration: number,
    kind: 'orbit' | 'look',
    opts: { arc?: number; done?: () => void; offset?: THREE.Vector3; auto?: number } = {},
  ) {
    const toPos = v3(shot.position);
    const toTarget = v3(shot.target);
    if (opts.offset) {
      toPos.add(opts.offset);
      toTarget.add(opts.offset);
    }
    this.walk = null;
    this.cb.heading(null);
    const then = kind === 'orbit' ? this.orbitFrom(toPos, toTarget, { auto: opts.auto ?? 0 }) : this.lookFrom(toPos, toTarget);
    const dist = this.camera.position.distanceTo(toPos);
    this.flight = {
      fromPos: this.camera.position.clone(),
      fromTarget: this.lookAt.clone(),
      toPos,
      toTarget,
      t: 0,
      duration: this.reducedMotion ? 0.01 : duration,
      arc: opts.arc ?? Math.min(18, dist * 0.18),
      then,
      done: opts.done,
    };
  }

  private flyOrbit(
    target: THREE.Vector3,
    theta: number,
    phi: number,
    radius: number,
    duration: number,
    auto: number,
    limits: { minR?: number; maxR?: number; maxPhi?: number } = {},
  ) {
    this.walk = null;
    this.cb.heading(null);
    const s = Math.sin(phi);
    const pos = new THREE.Vector3(target.x + radius * s * Math.sin(theta), target.y + radius * Math.cos(phi), target.z + radius * s * Math.cos(theta));
    const then = this.orbitFrom(pos, target, { auto, ...limits });
    this.flight = {
      fromPos: this.camera.position.clone(),
      fromTarget: this.lookAt.clone(),
      toPos: pos,
      toTarget: target.clone(),
      t: 0,
      duration: this.reducedMotion ? 0.01 : duration,
      arc: Math.min(10, this.camera.position.distanceTo(pos) * 0.12),
      then,
    };
  }

  private nextShot() {
    if (!this.cine) return;
    this.cine.i = (this.cine.i + 1) % CINEMATIC.length;
    this.cine.t = 0;
    const s = CINEMATIC[this.cine.i]!;
    this.cb.caption(s.caption);
    const look = s.position[1] < 2.5 && Math.hypot(s.position[0], s.position[2]) < 35;
    this.fly(s, 3.4, look ? 'look' : 'orbit', { auto: look ? 0 : 0.05, arc: 0 });
  }

  private touch() {
    this.lastInteract = performance.now();
  }

  /** One frame of a walk: the feet from the path, the head from the walk and the visitor's own drag. */
  private stride(dt: number) {
    const { step, room } = this.walk!;
    step.step(dt);
    const held = this.pointer.down && this.pointer.moved > 6;
    if (!held) {
      const k = Math.exp(-dt * 1.3);
      this.aside.yaw *= k;
      this.aside.pitch *= k;
    }
    const yaw = step.yaw + this.aside.yaw;
    const pitch = clamp(step.pitch + this.aside.pitch, -0.9, 0.7);
    const feet = this.toWorld([step.x, EYE + step.rise, step.z]);
    feet.x += Math.cos(step.yaw) * step.sway;
    feet.z -= Math.sin(step.yaw) * step.sway;
    // A last softening, so no corner of the path is felt.
    this.camera.position.lerp(feet, 1 - Math.exp(-dt * 9));
    this.lookAt.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).add(this.camera.position);
    this.camera.lookAt(this.lookAt);
    // The lens belongs to the room it is seen in, not to the one ahead.
    const here = roomAt(this.tour, step.x, step.z);
    if (here) this.lens = this.roomLens(here);
    if (step.phase !== 'walking') this.cb.heading(null);
    if (step.phase === 'done') {
      if (room) this.room = room;
      this.halt();
    }
  }

  private updateCamera(dt: number) {
    if (this.walk) {
      this.stride(dt);
      return;
    }
    const f = this.flight;
    if (f) {
      f.t = Math.min(1, f.t + dt / f.duration);
      const k = ease(f.t);
      const pos = f.fromPos.clone().lerp(f.toPos, k);
      pos.y += Math.sin(k * Math.PI) * f.arc;
      const target = f.fromTarget.clone().lerp(f.toTarget, k);
      this.camera.position.copy(pos);
      this.lookAt.copy(target);
      this.camera.lookAt(target);
      if (f.t >= 1) {
        this.flight = null;
        this.ctl = f.then;
        f.done?.();
      }
      return;
    }
    const c = this.ctl;
    const idle = performance.now() - this.lastInteract > 5000;
    if (c.kind === 'orbit') {
      if (!this.pointer.down && !this.reducedMotion && this.spin.lengthSq() > 1e-8) {
        c.theta += this.spin.x * dt * 60;
        c.phi += this.spin.y * dt * 60;
        this.spin.multiplyScalar(Math.exp(-dt * 4.5));
      }
      if (c.auto && idle) c.theta += dt * c.auto;
      c.phi = clamp(c.phi, c.minPhi, c.maxPhi);
      const s = Math.sin(c.phi);
      const goal = new THREE.Vector3(c.target.x + c.radius * s * Math.sin(c.theta), c.target.y + c.radius * Math.cos(c.phi), c.target.z + c.radius * s * Math.cos(c.theta));
      if (!this.interior) goal.y = Math.max(goal.y, 0.9);
      const k = this.reducedMotion ? 1 : 1 - Math.exp(-dt * 6);
      this.camera.position.lerp(goal, k);
      this.lookAt.lerp(c.target, k);
      this.camera.lookAt(this.lookAt);
    } else {
      // Walking: WASD, arrows, or the on-screen stick.
      const fwd = (this.keys.has('w') || this.keys.has('arrowup') ? 1 : 0) - (this.keys.has('s') || this.keys.has('arrowdown') ? 1 : 0) + this.stick.y;
      const side = (this.keys.has('d') ? 1 : 0) - (this.keys.has('a') ? 1 : 0) + this.stick.x;
      const turn = (this.keys.has('arrowleft') ? 1 : 0) - (this.keys.has('arrowright') ? 1 : 0);
      c.yaw += turn * dt * 1.6;
      if ((fwd || side) && this.interior) {
        const speed = 1.9 * dt;
        const dir = new THREE.Vector3(Math.sin(c.yaw), 0, Math.cos(c.yaw));
        const right = new THREE.Vector3(-dir.z, 0, dir.x);
        const step = dir.multiplyScalar(fwd * speed).addScaledVector(right, side * speed);
        // Colliders live in the residence's frame: slide along walls there, one axis at a time.
        const local = this.toLocal(c.pos);
        const dx = canWalk(this.tour, local.x + step.x, local.z) ? step.x : 0;
        const dz = canWalk(this.tour, local.x + dx, local.z + step.z) ? step.z : 0;
        c.pos.copy(this.toWorld([local.x + dx, local.y, local.z + dz]));
        this.touch();
      }
      c.pitch = clamp(c.pitch, -0.9, 0.7);
      const k = this.reducedMotion ? 1 : 1 - Math.exp(-dt * 10);
      this.camera.position.lerp(c.pos, k);
      const look = c.pos.clone().add(new THREE.Vector3(Math.sin(c.yaw) * Math.cos(c.pitch), Math.sin(c.pitch), Math.cos(c.yaw) * Math.cos(c.pitch)));
      this.lookAt.lerp(look.sub(c.pos).add(this.camera.position), 1);
      this.camera.lookAt(this.lookAt);
    }
  }

  // ─── Interior ──────────────────────────────────────────────────────────

  /** A plain roof over the rest of the floor plate, so the terrace never looks down into open rooms. */
  private roofDeck(target: ResidenceInterior) {
    const [x0, z0, x1, z1] = FOOTPRINT;
    const g = new THREE.BoxGeometry(x1 - x0 + 0.2, SLAB, z1 - z0 + 0.2);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (x1 - x0) * 0.35, uv.getY(i) * (z1 - z0) * 0.35);
    const m = new THREE.Mesh(g, this.mats.get('paving'));
    m.receiveShadow = true;
    m.position.copy(this.toLocal(new THREE.Vector3((x0 + x1) / 2, this.origin.y - SLAB / 2 - 0.04, (z0 + z1) / 2)));
    target.root.add(m);
  }

  private showInterior(on: boolean) {
    this.interior = on;
    this.outlook.stale();
    this.residence.root.visible = on;
    this.building.unitRoot.visible = !on;
    this.lightWashes(!on);
    // From a room most of the sky is behind a wall: draw it last, where it still shows.
    this.atmosphere.drawSkyLast(on);
    if (this.taken) this.liveLight();
    this.stir();
    this.shadowsDue = true;
    const [x0, z0, x1, z1] = this.tour.bounds;
    const center = on ? this.toWorld([(x0 + x1) / 2, 0, (z0 + z1) / 2]) : new THREE.Vector3();
    this.atmosphere.aimShadow(on ? 'interior' : 'exterior', center, on ? Math.max(x1 - x0, z1 - z0) * 0.72 : undefined);
    this.atmosphere.reaim();
    this.still = false;
    if (on) {
      this.liveRatio = this.renderer.getPixelRatio();
      this.sizeLive();
    } else this.setResolution(false);
    this.lens = on ? this.roomLens(this.tour.entry.room) : this.fov;
    this.camera.fov = this.lens;
    this.camera.near = on ? 0.05 : 0.1;
    this.camera.updateProjectionMatrix();
    if (!on) this.residence.ceiling.visible = true;
    this.place = on ? 'residence' : this.place;
  }

  private leaveInterior() {
    if (!this.interior) return;
    this.stopGuide();
    this.walk = null;
    this.mark = null;
    this.cb.heading(null);
    this.showInterior(false);
    this.place = 'exterior';
    this.ctl = this.orbitFrom(this.camera.position.clone().add(new THREE.Vector3(0, 20, 40)), new THREE.Vector3(0, 8, 0));
  }

  // ─── Input ─────────────────────────────────────────────────────────────

  private bindInput() {
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    el.addEventListener('pointerleave', this.onLeave);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  private onDown = (e: PointerEvent) => {
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size === 2) {
      const [a, b] = [...this.touches.values()] as [{ x: number; y: number }, { x: number; y: number }];
      this.pinch = Math.hypot(a.x - b.x, a.y - b.y);
    }
    this.pointer = { down: true, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: 0, id: e.pointerId };
    this.spin.set(0, 0);
    this.interrupt();
  };

  /** Any hands-on input takes over from the cinematic reel or a running glide. */
  private interrupt() {
    this.touch();
    this.cb.interacted();
    if (this.cine) this.stopCinematic();
    this.stopGuide();
    if (this.flight && this.flight.duration > 1 && this.flight.t > 0.15 && !this.flight.done) {
      this.ctl = this.flight.then;
      if (this.ctl.kind === 'orbit') {
        const d = this.camera.position.clone().sub(this.ctl.target);
        this.ctl.theta = Math.atan2(d.x, d.z);
        this.ctl.phi = Math.acos(clamp(d.y / d.length(), -1, 1));
        this.ctl.radius = d.length();
      } else {
        this.ctl.pos.copy(this.camera.position);
      }
      this.flight = null;
    }
  }

  private onMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!this.pointer.down) {
      if (e.target === this.renderer.domElement) {
        this.hoverNdc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      } else this.mark = null;
      return;
    }
    const prev = this.touches.get(e.pointerId);
    if (prev) this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size === 2) {
      const [a, b] = [...this.touches.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinch) this.zoom(this.pinch / d);
      this.pinch = d;
      this.pointer.moved = 99;
      return;
    }
    if (e.pointerId !== this.pointer.id) return;
    const dx = e.clientX - this.pointer.x;
    const dy = e.clientY - this.pointer.y;
    this.pointer.x = e.clientX;
    this.pointer.y = e.clientY;
    this.pointer.moved += Math.abs(dx) + Math.abs(dy);
    if (this.flight) return;
    const c = this.ctl;
    if (this.walk) {
      this.aside.yaw = clamp(this.aside.yaw + dx * 0.0042, -2.4, 2.4);
      this.aside.pitch = clamp(this.aside.pitch + dy * 0.0036, -0.7, 0.7);
      // Looking round for oneself ends the look round, not the walk.
      if (this.walk.step.phase === 'looking' && this.pointer.moved > 6) this.halt();
    } else if (c.kind === 'orbit') {
      c.theta -= dx * 0.005;
      c.phi = clamp(c.phi - dy * 0.004, c.minPhi, c.maxPhi);
      this.spin.lerp(new THREE.Vector2(-dx * 0.005, -dy * 0.004), 0.5);
      this.lastDrag = performance.now();
    } else {
      c.yaw += dx * 0.0042;
      c.pitch = clamp(c.pitch + dy * 0.0036, -0.9, 0.7);
    }
    this.touch();
  };

  private onUp = (e: PointerEvent) => {
    this.touches.delete(e.pointerId);
    if (this.touches.size < 2) this.pinch = 0;
    if (!this.pointer.down || e.pointerId !== this.pointer.id) return;
    this.pointer.down = false;
    // A drag that came to rest before the release leaves nothing behind.
    if (performance.now() - this.lastDrag > 90) this.spin.set(0, 0);
    const click = this.pointer.moved < 6 && performance.now() - this.pointer.t < 600 && e.target === this.renderer.domElement;
    if (click) this.click(e);
  };

  private onLeave = () => {
    this.hoverNdc = null;
    this.mark = null;
    if (this.hovered && !this.pointer.down) this.setHover(null);
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.interrupt();
    this.zoom(1 + clamp(e.deltaY, -120, 120) * 0.0012);
  };

  private onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      if (this.ctl.kind === 'orbit' && !this.flight) {
        if (k === 'arrowleft' || k === 'a') this.ctl.theta += 0.2;
        if (k === 'arrowright' || k === 'd') this.ctl.theta -= 0.2;
        if (k === 'arrowup' || k === 'w') this.ctl.phi = clamp(this.ctl.phi - 0.1, this.ctl.minPhi, this.ctl.maxPhi);
        if (k === 'arrowdown' || k === 's') this.ctl.phi = clamp(this.ctl.phi + 0.1, this.ctl.minPhi, this.ctl.maxPhi);
      } else {
        this.halt();
        this.keys.add(k);
      }
      if (document.activeElement === this.renderer.domElement) e.preventDefault();
      this.interrupt();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };

  private onBlur = () => {
    this.keys.clear();
    this.stick.set(0, 0);
  };

  private ndc(e: { clientX: number; clientY: number }) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  }

  private click(e: PointerEvent) {
    const ndc = this.ndc(e);
    if (this.interior) {
      if (this.mode === 'dollhouse') {
        // Pick a room from above.
        const p = this.floorPoint(ndc);
        const room = p ? roomAt(this.tour, p.x, p.z) : null;
        if (room) this.goToRoom(room);
        return;
      }
      // Anywhere in the picture is somewhere to go: a spot on the floor, a sofa, the next room through a door.
      const aim = this.aim(ndc);
      if (!aim || this.flight || this.ctl.kind !== 'look') return;
      const room = roomAt(this.tour, ...aim.to);
      const from = this.toLocal(this.camera.position);
      const elsewhere = room !== null && room !== roomAt(this.tour, from.x, from.z);
      if (this.reducedMotion) {
        const d = new THREE.Vector3(Math.sin(aim.gaze.yaw), Math.sin(aim.gaze.pitch), Math.cos(aim.gaze.yaw));
        const to = this.toWorld([aim.to[0], EYE, aim.to[1]]);
        this.fly({ position: to.toArray() as Shot['position'], target: to.clone().add(d).toArray() as Shot['target'] }, 0.01, 'look', { arc: 0 });
      } else this.setOff(aim.to, aim.gaze, elsewhere ? sightsIn(this.tour, room, aim.to, aim.gaze) : [], elsewhere ? room : null);
      if (room) this.room = room;
      return;
    }
    const id = this.pickUnit(ndc);
    this.cb.select(id);
  }

  /** Where a click at this point of the picture would lead. */
  private aim(ndc: THREE.Vector2) {
    this.raycaster.setFromCamera(ndc, this.camera);
    const { origin, direction } = this.raycaster.ray;
    return aimAt(this.tour, this.toLocal(origin).toArray(), direction.toArray());
  }

  /** A point on the residence floor, in the residence's frame. */
  private floorPoint(ndc: THREE.Vector2) {
    this.raycaster.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.origin.y);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, hit)) return null;
    return this.toLocal(hit);
  }

  private pickUnit(ndc: THREE.Vector2): string | null {
    this.raycaster.setFromCamera(ndc, this.camera);
    const targets: THREE.Object3D[] = [];
    for (const v of this.building.units.values()) {
      const fx = this.levelFx.get(v.level);
      if ((fx?.o ?? 1) < 0.5) continue;
      if (this.focus !== null && v.level !== this.focus) continue;
      targets.push(...v.meshes);
    }
    if (this.focus === null) {
      for (const o of this.building.occluders) if (o.parent?.visible) targets.push(o);
    }
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    return (hit?.object.userData.unitId as string | undefined) ?? null;
  }

  private setHover(id: string | null) {
    if (id === this.hovered) return;
    this.hovered = id;
    this.renderer.domElement.style.cursor = id ? 'pointer' : '';
    this.cb.hover(id);
  }

  // ─── Frame ─────────────────────────────────────────────────────────────

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (document.hidden) return;
    this.timer.update();
    const dt = Math.min(0.1, this.timer.getDelta());
    const t = this.timer.getElapsed();
    this.watchPerformance(dt);

    if (this.cine) {
      this.cine.t += dt;
      if (this.cine.t > CINEMATIC[this.cine.i]!.seconds) this.nextShot();
    }
    if (this.guide && !this.flight && !this.walk) {
      this.guide.t += dt;
      if (this.guide.t > DWELL) this.nextRoom();
    }
    this.updateCamera(dt);
    this.updateLens(dt);
    this.updateLevels(dt);
    this.updateUnits(dt);
    if (this.atmosphere.update(dt, this.scene, this.interior)) {
      this.stir();
      this.shadowsDue = true;
    }
    if (!this.still) this.atmosphere.time(t);
    this.applyGlow();
    // Eyes adjust indoors: the exposure set for a bright facade leaves a daylit room too dark.
    this.renderer.toneMappingExposure = this.interior ? Math.max(0.64, this.atmosphere.current.exposure) : this.atmosphere.current.exposure;
    if (!this.still) this.mats.tick(t);
    // The city's lights come on with the lamps, before the sky is fully dark.
    const p = this.atmosphere.current;
    if (!this.still) this.landscape.update(t, Math.max(p.night, (p.lamp - 0.2) * 0.9), this.reducedMotion, this.camera.position, this.interior);
    // Indoors the low sun sits in the glazing; only lamps and the sun disc itself should bloom.
    this.bloom.strength = this.atmosphere.current.bloom * (this.interior ? 0.6 : 1);
    this.bloom.threshold = this.interior ? 5 : 2.2;
    // The sunset sky through the glass is far brighter than any lamp; cap it so it glows, not glares.
    this.clamp.uniforms.ceiling!.value = this.interior ? 7 : 48;
    if (this.hoverNdc && this.interior) {
      const aim = this.mode === 'dollhouse' || this.flight ? null : this.aim(this.hoverNdc);
      this.mark = aim && !aim.turnOnly ? this.toWorld([aim.to[0], 0.01, aim.to[1]]) : null;
      this.renderer.domElement.style.cursor = 'pointer';
      if (!this.walk) this.hoverNdc = null;
    } else if (this.hoverNdc && !this.interior && !this.flight) {
      this.setHover(this.pickUnit(this.hoverNdc));
      this.hoverNdc = null;
    }
    this.draw(dt);
    this.projectLabels();
    this.poseClock += dt;
    if (this.interior && this.poseClock > 0.12) {
      this.poseClock = 0;
      const p = this.toLocal(this.camera.position);
      const d = this.lookAt.clone().sub(this.camera.position);
      if (this.mode === 'walk') this.room = roomAt(this.tour, p.x, p.z) ?? this.room;
      // On the way, the title names the room being walked through.
      const room = this.walk ? roomAt(this.tour, p.x, p.z) ?? this.room : this.room;
      this.cb.pose({ x: p.x, z: p.z, yaw: Math.atan2(d.x, d.z), room });
    }
  };

  /** Something in the picture changed: draw live for at least `ms` longer. */
  private stir(ms = 0) {
    this.stirred = Math.max(this.stirred, performance.now() + ms);
  }

  /**
   * Draws the frame. While the camera moves, at the live resolution; once it
   * rests, one picture at a higher one, held until something changes. Indoors
   * that is a single drawing; outdoors it gathers light over many.
   */
  private draw(dt: number) {
    const cam = this.camera;
    const { pos, quat, fov } = this.seen;
    if (cam.position.distanceToSquared(pos) > 1e-7 || 1 - Math.abs(cam.quaternion.dot(quat)) > 1e-8 || Math.abs(cam.fov - fov) > 0.01) {
      pos.copy(cam.position);
      quat.copy(cam.quaternion);
      this.seen.fov = cam.fov;
      this.stir();
    }
    // The show home's terrace has moving water; everything else indoors stands still.
    const moving = this.flight || this.walk || (this.interior && this.tour.placement === 'show' && roomById(this.tour, this.room).outdoor);
    const rest = !moving && performance.now() - this.stirred > SETTLE;
    if (rest && this.still) {
      if (!this.interior && this.taken < STILL.samples) this.develop(dt);
      return;
    }
    if (rest !== this.still) {
      if (this.taken) this.liveLight();
      this.still = rest;
      this.setResolution(rest);
      this.shadowsDue = true;
    }
    // Nothing that throws a shadow moves on its own: they are drawn again only when something changed.
    if (this.interior && this.shadowsDue) this.castShadows();
    else this.renderer.shadowMap.needsUpdate = this.shadowsDue;
    this.shadowsDue = false;
    if (this.ao) this.ao.enabled = this.interior;
    if (this.interior) {
      const backdrop = this.backdrop();
      this.outsideShown(!backdrop);
      if (!rest) this.live.render(this.renderer, this.scene, this.camera, this.clamp.uniforms.ceiling!.value as number);
      else this.composer.render(dt);
      this.outsideShown(true);
      return;
    }
    this.reflect(!this.interior && (rest || this.quality === 'high'));
    this.composer.render(dt);
  }

  /** From a room the city is a backdrop, once it has been taken in; from above, and while the light turns, it is drawn. */
  private backdrop() {
    if (this.mode === 'dollhouse' || this.flight?.arc) return false;
    if (!this.outlook.ready && !this.atmosphere.turning) this.look();
    return this.outlook.ready;
  }

  /** Takes in one of six directions of the view from this home's windows. Returns true once it has them all. */
  private look() {
    if (this.outlook.ready) return true;
    const [x0, z0, x1, z1] = this.tour.enclosed;
    const home = this.residence.root.visible;
    const above = this.building.levels.get(this.tour.level + 1);
    const shown = above?.visible;
    this.residence.root.visible = false;
    if (above) above.visible = false;
    this.renderer.shadowMap.needsUpdate = false;
    const done = this.outlook.capture(this.renderer, this.scene, this.toWorld([(x0 + x1) / 2, EYE, (z0 + z1) / 2]));
    this.residence.root.visible = home;
    if (above) above.visible = shown!;
    if (done) this.stir();
    return done;
  }

  /** The world outside as it stands, or the backdrop in its place. The floor above stays: its balcony is overhead. */
  private outsideShown(on: boolean) {
    this.atmosphere.showSky(on);
    this.landscape.near.visible = this.landscape.far.visible = on;
    this.outlook.mesh.visible = !on;
    for (const level of BUILDING_LEVELS) {
      const g = this.building.levels.get(level);
      if (!g || level === this.tour.level + 1) continue;
      if (!on) {
        g.userData.shown = g.visible;
        g.visible = false;
      } else if (g.userData.shown !== undefined) g.visible = g.userData.shown as boolean;
      if (on) delete g.userData.shown;
    }
  }

  /** The whole building throws its shadow into the home, seen or not. */
  private castShadows(camera: THREE.Camera = this.camera) {
    const target = this.renderer.getRenderTarget();
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.setRenderTarget(this.dark);
    this.renderer.render(this.scene, camera);
    this.renderer.setRenderTarget(target);
  }

  /** The street's reflection, or none. */
  private reflect(on: boolean) {
    const m = this.landscape.mirror;
    m.uniforms.mirrorAmount.value = 0;
    if (!on) return;
    m.render(this.renderer, this.scene, this.camera, [this.landscape.road, this.building.unitRoot]);
    m.uniforms.mirrorAmount.value = 1;
  }

  /** Adds one sample of light to the still of the building, and shows it as it comes clear. */
  private develop(dt: number) {
    const i = this.taken++;
    const n = this.taken;
    if (i === 0) this.still3d.reset();
    // Each sample looks through a slightly different part of the pixel (R2 sequence), which smooths every edge.
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.camera.setViewOffset(size.x, size.y, ((i * 0.7548776662) % 1) - 0.5, ((i * 0.5698402909) % 1) - 0.5, size.x, size.y);
    this.atmosphere.sample(i);
    this.landscape.mirror.uniforms.mirrorSeed.value = i + 1;
    this.renderer.shadowMap.needsUpdate = true;
    const show = n >= STILL.first && (n % STILL.every === 0 || n === STILL.samples);
    this.still3d.enabled = true;
    const after = this.composer.passes.slice(this.composer.passes.indexOf(this.still3d) + 1);
    const was = after.map((p) => p.enabled);
    if (!show) for (const p of after) p.enabled = false;
    this.composer.render(dt);
    after.forEach((p, k) => (p.enabled = was[k]!));
    if (n === STILL.samples) this.liveLight(n);
  }

  /** Puts back the light and the camera a still borrowed. */
  private liveLight(taken = 0) {
    this.taken = taken;
    this.still3d.enabled = false;
    this.camera.clearViewOffset();
    this.atmosphere.reaim();
    this.landscape.mirror.uniforms.mirrorSeed.value = 0;
    this.shadowsDue = true;
  }

  private setResolution(sharp: boolean) {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    if (this.interior && !sharp) {
      this.sizeLive();
      return;
    }
    if (sharp && !this.interior) this.liveRatio = this.renderer.getPixelRatio();
    // Up to twice the screen's own pixels, within about nine million in all.
    // The building's still smooths itself over many samples, so it needs only the screen's own.
    const ratio = sharp && !this.interior ? Math.min(Math.max(1, window.devicePixelRatio), 2, Math.max(1, Math.sqrt(5e6 / (w * h)))) : sharp ? Math.max(this.liveRatio, Math.min(Math.max(1.5, window.devicePixelRatio * 1.25), 2, Math.sqrt(9e6 / (w * h)))) : this.liveRatio;
    if (sharp && this.interior && !this.ao && !this.stillAo && window.matchMedia('(pointer: fine)').matches) {
      this.stillAo = this.occlusion(w, h);
      this.composer.insertPass(this.stillAo, 1);
    }
    if (this.stillAo) this.stillAo.enabled = sharp && this.interior && !this.ao;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
  }

  /** Indoors on the move: the screen at its own pixels, the scene at what the device can keep up with. */
  private sizeLive() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    const screen = Math.min(window.devicePixelRatio, 1.5);
    this.renderer.setPixelRatio(screen);
    this.renderer.setSize(w, h, false);
    this.live.setSize(w * this.walkRatio, h * this.walkRatio);
  }

  private occlusion(w: number, h: number) {
    const ao = new GTAOPass(this.scene, this.camera, w, h);
    ao.blendIntensity = 0.85;
    // The pass sees geometry, not the holes in a leaf: leave the leaves out of it.
    const render = ao.render.bind(ao);
    ao.render = (...args: Parameters<typeof render>) => {
      const leaves = [...this.landscape.foliage, ...this.residence.foliage];
      const shown = leaves.map((o) => o.visible);
      for (const o of leaves) o.visible = false;
      render(...args);
      leaves.forEach((o, i) => (o.visible = shown[i]!));
    };
    ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1, samples: 12 });
    return ao;
  }

  /** Small rooms need a wider lens to be seen whole; an upright screen, wider still. */
  private roomLens(id: RoomId) {
    const r = roomById(this.tour, id);
    const [x0, z0, x1, z1] = r.rect;
    const across = Math.min(x1 - x0, z1 - z0);
    const base = r.outdoor || this.tour.placement === 'show' || across > 3.6 ? 62 : across > 2.6 ? 68 : 74;
    return Math.min(80, base + (this.camera.aspect < 0.8 ? 10 : 0));
  }

  /** Beside the room panel, the middle of the picture moves over to the open part of the screen. */
  private centre() {
    const offset = this.interior && this.host.clientWidth > 1000 ? -3.2 : 0;
    if (this.camera.filmOffset === offset) return;
    this.camera.filmOffset = offset;
    this.camera.updateProjectionMatrix();
    this.stir();
  }

  private updateLens(dt: number) {
    this.centre();
    const gap = this.lens - this.camera.fov;
    if (Math.abs(gap) < 0.01) return;
    this.camera.fov += Math.abs(gap) < 0.05 || this.reducedMotion ? gap : gap * (1 - Math.exp(-dt * 4));
    this.camera.updateProjectionMatrix();
  }

  private applyGlow() {
    const p = this.atmosphere.current;
    const inside = this.interior;
    const lamp = inside ? (this.lights ? Math.max(0.7, p.lamp) : 0) : p.lamp;
    this.mats.setGlow({
      interior: inside ? p.interior * 0.2 : p.interior,
      lamp,
      pool: p.pool,
      sign: 0.35 + p.lamp * 0.65,
      garden: p.lamp,
    });
    this.residence.setLights(this.lights ? 0.35 + p.lamp * 0.9 : 0);
    for (const w of this.washes) w.intensity = (w.userData.base as number) * (inside ? 0 : Math.max(0.12, p.lamp));
  }

  private updateLevels(dt: number) {
    if (this.interior) {
      // Inside, the floors below stay as the building under the terrace; this floor and above give way to the residence.
      for (const level of BUILDING_LEVELS) {
        const g = this.building.levels.get(level);
        if (g) {
          g.position.y = levelBase(level);
          // The show home opens to the sky; a residence keeps the floors and the roof above it overhead,
          // until the dollhouse lifts them off to look in from above.
          const above = this.tour.placement === 'plan' && this.mode !== 'dollhouse';
          const visible = level < this.tour.level || (above && level > this.tour.level);
          if (g.visible !== visible) {
            g.visible = visible;
            this.shadowsDue = true;
          }
        }
        this.mats.setLevelOpacity(level, 1);
      }
      return;
    }
    const k = this.reducedMotion ? 1 : 1 - Math.exp(-dt * 4.5);
    for (const level of BUILDING_LEVELS) {
      const target =
        this.focus === null || level <= this.focus ? { y: 0, o: 1 } : { y: 14 + (level - this.focus) * 3.5, o: 0 };
      const cur = this.levelFx.get(level) ?? { y: 0, o: 1 };
      if (cur.y !== target.y || cur.o !== target.o) {
        cur.y += (target.y - cur.y) * k;
        cur.o += (target.o - cur.o) * k;
        if (Math.abs(cur.o - target.o) < 0.002) cur.o = target.o;
        if (Math.abs(cur.y - target.y) < 0.004) cur.y = target.y;
        this.stir();
        this.shadowsDue = true;
      }
      this.levelFx.set(level, cur);
      const g = this.building.levels.get(level);
      if (g) {
        g.position.y = levelBase(level) + cur.y;
        g.visible = cur.o > 0.01;
      }
      const ug = this.building.unitGroup(level);
      if (ug) {
        ug.position.y = levelBase(level) + cur.y;
        ug.visible = cur.o > 0.3;
      }
      this.mats.setLevelOpacity(level, cur.o);
    }
  }

  private updateUnits(dt: number) {
    const k = 1 - Math.exp(-dt * 9);
    const status = new Map(this.units.map((u) => [u.id, u.status]));
    for (const v of this.building.units.values()) {
      const s = status.get(v.id) ?? 'unavailable';
      const hot = v.id === this.selected || v.id === this.hovered;
      const onFocus = this.focus !== null && v.level === this.focus;
      let fill = 0;
      let tile = 0;
      let edge = 0;
      if (this.focus === null) {
        if (hot) fill = v.id === this.selected ? 0.5 : 0.42;
        else if (this.availability) fill = 0.34;
        edge = hot ? 1 : this.availability ? 0.35 : 0;
      } else if (onFocus) {
        tile = hot ? 0.55 : 0.26;
        edge = hot ? 1 : 0.18;
      }
      const color = hot ? GOLD : new THREE.Color(STATUS_COLOR[s]);
      if (Math.abs(fill - v.fill.opacity) + Math.abs(tile - v.tile.opacity) + Math.abs(edge - v.edge.opacity) > 0.004) this.stir();
      v.fill.color.lerp(color, k);
      v.tile.color.lerp(color, k);
      v.fill.opacity += (fill - v.fill.opacity) * k;
      v.tile.opacity += (tile - v.tile.opacity) * k;
      v.edge.opacity += (edge - v.edge.opacity) * k;
      for (const t of v.tiles) t.visible = v.tile.opacity > 0.01;
    }
  }

  private anchor(key: string): THREE.Vector3 | null {
    if (this.entering) return null;
    const [kind, id] = key.split(':') as [string, string];
    if (kind === 'unit' || kind === 'hover') {
      const uid = kind === 'hover' ? this.hovered : id;
      if (!uid || this.interior) return null;
      const v = this.building.units.get(uid);
      if (!v) return null;
      const fx = this.levelFx.get(v.level);
      if ((fx?.o ?? 1) < 0.5) return null;
      if (kind === 'unit' && uid !== this.selected && !(this.focus !== null && v.level === this.focus)) return null;
      if (kind === 'hover' && (uid === this.selected || this.focus !== null)) return null;
      return v.center.clone().setY(v.center.y + (fx?.y ?? 0) + FLOOR_H * 0.5 + 0.9);
    }
    if (kind === 'place') {
      if (this.interior || this.focus !== null || this.cine || this.flight || this.place !== 'exterior') return null;
      const h = EXTERIOR_HOTSPOTS.find((x) => x.id === id);
      return h ? v3(h.position) : null;
    }
    if (kind === 'room') {
      if (!this.interior || this.flight || this.walk) return null;
      if (this.mode !== 'dollhouse' && id === this.room) return null;
      const r = this.tour.rooms.find((x) => x.id === id);
      if (!r) return null;
      const [x0, z0, x1, z1] = r.rect;
      return this.toWorld([(x0 + x1) / 2, this.mode === 'dollhouse' ? 0.4 : 1.0, (z0 + z1) / 2]);
    }
    return null;
  }

  private projectLabels() {
    const w = this.renderer.domElement.clientWidth;
    const h = this.renderer.domElement.clientHeight;
    this.occlusionClock++;
    const checkOcclusion = this.interior && this.mode !== 'dollhouse' && this.occlusionClock % 12 === 0;
    this.placeMark(this.labels.get('mark:'), w, h);
    for (const [key, el] of this.labels) {
      if (key === 'mark:') continue;
      const a = this.anchor(key);
      if (!a) {
        if (el.dataset.visible !== 'false') el.dataset.visible = 'false';
        continue;
      }
      if (checkOcclusion && key.startsWith('room:')) {
        const dir = a.clone().sub(this.camera.position);
        const dist = dir.length();
        this.raycaster.set(this.camera.position, dir.normalize());
        this.raycaster.far = dist;
        const hit = this.raycaster
          .intersectObject(this.residence.root, true)
          .find((x) => (x.object as THREE.Mesh).isMesh && !((x.object as THREE.Mesh).material as THREE.Material).transparent && x.object.parent?.visible !== false);
        this.raycaster.far = Infinity;
        if (hit && hit.distance < dist - 0.4) this.occluded.add(key);
        else this.occluded.delete(key);
      }
      const p = a.project(this.camera);
      const off = p.z > 1 || p.x < -1.1 || p.x > 1.1 || p.y < -1.1 || p.y > 1.1;
      if (off) {
        el.dataset.visible = 'false';
        continue;
      }
      el.style.transform = `translate3d(${((p.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-p.y * 0.5 + 0.5) * h).toFixed(1)}px, 0)`;
      el.dataset.visible = 'true';
      el.dataset.occluded = this.occluded.has(key) ? 'true' : 'false';
    }
  }

  /** The ring on the floor under the pointer, flattened as the floor is seen. */
  private placeMark(el: HTMLElement | undefined, w: number, h: number) {
    if (!el) return;
    const at = this.mark;
    const to = at?.clone().sub(this.camera.position);
    const p = at?.clone().project(this.camera);
    if (!to || !p || p.z > 1 || this.pointer.down) {
      el.dataset.visible = 'false';
      return;
    }
    const d = to.length();
    const size = ((h / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 0.6) / d;
    el.style.width = el.style.height = `${size.toFixed(1)}px`;
    el.style.transform = `translate3d(${((p.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-p.y * 0.5 + 0.5) * h).toFixed(1)}px, 0) translate(-50%, -50%) scaleY(${Math.max(0.12, -to.y / d).toFixed(3)})`;
    el.dataset.visible = 'true';
  }

  /**
   * Steps down gracefully on slower devices instead of stuttering: first the
   * ambient occlusion, then resolution, then shadow detail, then bloom.
   */
  private watchPerformance(dt: number) {
    // A held picture says nothing about how fast the scene draws.
    if (this.still) return;
    if (this.warmup > 0) {
      this.warmup--;
      return;
    }
    this.frameTimes.push(dt);
    if (this.frameTimes.length < (this.interior ? 24 : 40)) return;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    this.frameTimes = [];
    if (this.interior) {
      // A picture that stutters is worse than one a little softer; one that runs free can be sharper.
      const next = clamp(this.walkRatio * (median > 1 / 27 ? 0.85 : median < 1 / 50 ? 1.12 : 1), 0.7, Math.min(2, window.devicePixelRatio * 1.25, 1.75));
      if (Math.abs(next - this.walkRatio) > 0.02) {
        this.walkRatio = next;
        this.live.setSize(this.host.clientWidth * next, this.host.clientHeight * next);
        this.warmup = 6;
      }
      return;
    }
    if (median < 1 / 30) return;
    const ratio = this.renderer.getPixelRatio();
    if (this.ao) {
      this.ao.enabled = false;
      this.ao = null;
      this.quality = 'lite';
      this.cb.quality('lite');
    } else if (ratio > 0.61) {
      // Soft only while it moves: at rest the picture is drawn again at the screen's own resolution.
      this.renderer.setPixelRatio(Math.max(0.6, ratio - 0.25));
      this.resize();
    } else if (this.atmosphere.sun.shadow.mapSize.x > 1024) {
      this.atmosphere.sun.shadow.mapSize.set(1024, 1024);
      this.atmosphere.sun.shadow.map?.dispose();
      this.atmosphere.sun.shadow.map = null;
      this.shadowsDue = true;
    } else if (this.bloom.enabled) {
      this.bloom.enabled = false;
    }
    this.warmup = 10;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    el.removeEventListener('pointerleave', this.onLeave);
    el.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.mats.dispose();
    this.atmosphere.dispose();
    this.landscape.dispose();
    this.still3d?.dispose();
    this.live.dispose();
    this.dark.dispose();
    this.outlook.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    el.remove();
  }
}
