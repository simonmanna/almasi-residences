import * as THREE from 'three';
import { Bucket, instanced, palmGeometry, rand, shrubCore, shrubGeometry, treeGeometry, tuftGeometry, wholeTile, type V3 } from './geometry';
import type { Materials } from './materials';
import * as T from './textures';
import { StreetMirror, wetRoad } from './reflection';
import { roomPanel } from './rooms';
import { suv } from './vehicles';
import { FOOTPRINT, STREET_FACE_Z } from '../../../lib/building-model';

/**
 * The plot, from the site plans: 1,276 m², the building a metre off its west
 * boundary, the basement drive down its east side, planting behind, and the
 * street — a 4 m reserve, the walkway, then 11.4 m of asphalt — to the south.
 */
const PLOT = { x0: -15.6, x1: 18.8, z0: -20.2, z1: 21 } as const;
const DRIVE = { x0: 14.5, x1: 18.5 } as const;
const STREET = { walk: 25, kerb: 26.5, far: 37.9, farWalk: 39.4 } as const;
/** The way in from the street, under the canopy. */
const GATE = { x0: -6.2, x1: 4 } as const;

const inSite = (x: number, z: number) => x > PLOT.x0 - 1.5 && x < PLOT.x1 + 1.5 && z > PLOT.z0 - 2 && z < STREET.walk;
/** The houses next door, [x, z, width, depth, storeys]: illustrative, not surveyed. */
const HOUSES = [
  [38, 6, 12, 10, 2], [58, -14, 13, 11, 2], [36, -30, 11, 10, 2], [78, 8, 12, 11, 2], [-38, -8, 11, 11, 2], [-60, 6, 13, 11, 2],
  [-44, -38, 12, 10, 2], [8, -52, 14, 10, 2], [-16, -60, 12, 11, 2], [64, -48, 13, 11, 2], [-84, -24, 12, 11, 2],
  [-88, 56, 12, 10, 2], [2, 56, 14, 10, 1], [34, 55, 12, 10, 2], [66, 54, 13, 10, 2], [-62, 56, 13, 11, 1],
] as const;
const inHouse = (x: number, z: number) => HOUSES.some(([hx, hz, w, d]) => Math.abs(x - hx) < w / 2 + 2.6 && Math.abs(z - hz) < d / 2 + 2.6);
/** Kept clear of trees and houses, so the building is seen whole from across the street; phones stand further back. */
const inView = (x: number, z: number) => x > -54 && x < 22 && z > 14 && z < 78;
const inStreet = (z: number) => z > STREET.walk - 1.5 && z < STREET.farWalk + 2.5;

/** Everything outside the building: grounds, street, gardens, and the hills of Kigali beyond. */
export class Landscape {
  readonly near = new THREE.Group();
  readonly far = new THREE.Group();
  /** Everything drawn as leaf cards; passes that see only solid quads leave it out. */
  readonly foliage: THREE.Object3D[] = [];
  readonly road = new THREE.Group();
  readonly mirror = new StreetMirror(0.01);
  private cityLights!: THREE.Points;
  private windows!: THREE.MeshStandardMaterial;
  private sway: { mesh: THREE.InstancedMesh; base: THREE.Matrix4[]; phase: number[] }[] = [];

  constructor(private mats: Materials) {
    this.near.name = 'landscape';
    this.far.name = 'hills';
  }

  build(quality: 'high' | 'lite') {
    this.ground();
    this.street();
    this.gardens(quality);
    this.neighbours();
    this.cars();
    this.hills(quality);
  }

  private ground() {
    const grass = T.photo('grass');
    const blades = T.photo('grass-normal');
    grass.repeat.set(330, 330);
    blades.repeat.set(330, 330);
    this.mats.own(new THREE.MeshBasicMaterial(), blades);
    const lawn = new THREE.MeshStandardMaterial({ map: grass, normalMap: blades, normalScale: new THREE.Vector2(1.2, 1.2), color: '#C9D2B0', roughness: 0.95, envMapIntensity: 0.6 });
    // One photograph repeated 330 times shows; the same one at another scale over it does not.
    lawn.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
vec3 broad = texture2D(map, vMapUv * 0.073 + 0.31).rgb; vec3 wide = texture2D(map, vMapUv * 0.0113).rgb;
diffuseColor.rgb *= 0.45 + dot(broad, vec3(1.7)) + dot(wide, vec3(0.9));`,
      );
    };
    const g = new THREE.Mesh(new THREE.CircleGeometry(700, 96).rotateX(-Math.PI / 2), this.mats.own(lawn, grass));
    g.position.y = -0.05;
    g.receiveShadow = true;
    this.near.add(g);

    const b = new Bucket();
    const [, , fx1] = FOOTPRINT;
    // Forecourt in pale stone, from the building to the street's walkway.
    b.box('paving', PLOT.x0, -0.04, STREET_FACE_Z - 0.5, DRIVE.x0, 0.02, STREET.walk);
    // The narrow passage down the west boundary, and the walk between the building and the drive.
    b.box('paving', PLOT.x0, -0.04, PLOT.z0, FOOTPRINT[0] + 0.5, 0.02, STREET_FACE_Z - 0.5);
    b.box('paving', fx1 - 3, -0.04, PLOT.z0 + 3, DRIVE.x0, 0.02, STREET_FACE_Z - 0.5);
    // The drive down to the basement, in darker setts.
    b.box('stone', DRIVE.x0, -0.03, PLOT.z0, DRIVE.x1, 0.03, STREET.kerb);
    // Boundary walls on three sides.
    b.box('plaster', PLOT.x0 - 0.2, 0, PLOT.z0 - 0.2, PLOT.x0, 1.6, PLOT.z1);
    b.box('plaster', PLOT.x0 - 0.2, 0, PLOT.z0 - 0.2, PLOT.x1 + 0.2, 1.6, PLOT.z0);
    b.box('plaster', PLOT.x1, 0, PLOT.z0 - 0.2, PLOT.x1 + 0.2, 1.6, PLOT.z1);
    b.build(this.near, (k) => this.mats.get(k), { uvScale: (k) => (k === 'paving' ? 0.22 : 0.35) });
  }

  private street() {
    const width = STREET.far - STREET.kerb;
    const mid = (STREET.kerb + STREET.far) / 2;
    const asphalt = T.photo('asphalt');
    const grit = T.photo('asphalt-normal');
    for (const t of [asphalt, grit]) t.repeat.set(900 / 4, width / 4);
    const rough = T.puddleRoughness();
    rough.repeat.set(900 / 26, width / 22);
    this.mats.own(new THREE.MeshBasicMaterial(), grit);
    const surface = new THREE.MeshStandardMaterial({ map: asphalt, normalMap: grit, normalScale: new THREE.Vector2(0.7, 0.7), roughnessMap: rough, roughness: 1, color: '#9DA0A6', envMapIntensity: 1 });
    wetRoad(surface, this.mirror);
    const road = new THREE.Mesh(new THREE.PlaneGeometry(900, width).rotateX(-Math.PI / 2), this.mats.own(surface, asphalt));
    this.mats.own(new THREE.MeshBasicMaterial(), rough);
    road.position.set(0, 0.01, mid);
    road.receiveShadow = true;
    this.road.add(road);
    this.near.add(this.road);

    const b = new Bucket();
    // A 1.5 m walkway either side of the asphalt.
    b.box('paving', -450, -0.04, STREET.far, 450, 0.08, STREET.farWalk);
    b.box('paving', -450, -0.04, STREET.walk, 450, 0.06, STREET.kerb);
    for (let x = -300; x < 300; x += 7) b.box('paint-line', x, 0.011, mid - 0.06, x + 3.2, 0.016, mid + 0.06);
    for (const z of [STREET.kerb + 0.55, STREET.far - 0.55]) b.box('paint-line', -300, 0.011, z - 0.05, 300, 0.016, z + 0.05);
    b.build(this.near, (k) => this.mats.get(k), { uvScale: (k) => (k === 'paving' ? 0.3 : null) });

    // The black-and-white striped kerb from the renders.
    const kerb = new THREE.BoxGeometry(0.98, 0.18, 0.28);
    const white: { p: V3; s: number }[] = [];
    const black: { p: V3; s: number }[] = [];
    for (let i = -140; i < 140; i++) {
      for (const z of [STREET.kerb + 0.1, STREET.far - 0.1]) {
        // The kerb drops where the drive and the entrance meet the street.
        if (z < mid && ((i > DRIVE.x0 - 1 && i < DRIVE.x1) || (i > GATE.x0 && i < GATE.x1 - 1))) continue;
        (i % 2 ? white : black).push({ p: [i + 0.5, 0.09, z], s: 1 });
      }
    }
    this.near.add(instanced(kerb, this.mats.get('potWhite'), white, false));
    this.near.add(instanced(kerb, this.mats.get('black'), black, false));

    // Street lamps: slim poles, warm heads.
    const pole = new THREE.CylinderGeometry(0.045, 0.07, 6, 10).translate(0, 3, 0);
    const arm = new THREE.BoxGeometry(1.2, 0.08, 0.12).translate(0.5, 5.95, 0);
    const lamps: { p: V3; s: number; ry: number }[] = [];
    // None stands between the opening view and the entrance.
    for (const x of [-116, -96, -76, -56, -38, 20, 38, 56, 76, 96, 116]) lamps.push({ p: [x, 0, STREET.far + 0.9], s: 1, ry: Math.PI / 2 });
    this.near.add(instanced(pole, this.mats.get('frame'), lamps));
    this.near.add(instanced(arm, this.mats.get('frame'), lamps));
    const head = new THREE.BoxGeometry(0.5, 0.06, 0.25).translate(0, 5.88, -1.05);
    this.near.add(instanced(head, this.mats.get('bulb'), lamps.map((l) => ({ p: l.p, s: 1 })), false));
    const glowMat = this.mats.get('glowSprite');
    for (const l of lamps) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), glowMat);
      s.position.set(l.p[0], 0.05, STREET.far - 1);
      s.renderOrder = 2;
      this.near.add(s);
    }
  }

  private gardens(quality: 'high' | 'lite') {
    rand(9001);
    // Trees in the neighbouring gardens and along the street: full crowns nearby, lighter ones beyond.
    const high = quality === 'high';
    const kinds = [3, 11, 29].map((k) => ({ near: treeGeometry(k, high ? 620 : 420), far: treeGeometry(k, 110) }));
    type Tree = { p: V3; s: V3; ry: number; color: THREE.Color };
    const trees: Tree[] = [];
    const plant = (x: number, z: number, s: number) => {
      const tint = 0.8 + rand() * 0.35;
      const warm = rand() * 0.16;
      trees.push({ p: [x, 0, z], s: [s, s * (0.92 + rand() * 0.25), s], ry: rand() * 6.28, color: new THREE.Color((0.86 + warm) * tint, 0.95 * tint, (0.78 - warm) * tint) });
    };
    let guard = 0;
    while (trees.length < (high ? 210 : 170) && guard++ < 4000) {
      const x = (rand() - 0.5) * 230;
      const z = (rand() - 0.5) * 210 - 10;
      if (inSite(x, z) || inStreet(z) || inHouse(x, z) || inView(x, z)) continue;
      plant(x, z, 2.7 + rand() * 2.3);
    }
    // A row behind the north boundary, so the building stands against green.
    for (let x = PLOT.x0 - 2; x <= PLOT.x1 + 4; x += 7) plant(x + rand() * 2, PLOT.z0 - 4 - rand() * 2, 3 + rand());
    const canopyMat = this.mats.get('canopy');
    kinds.forEach((kind, k) => {
      for (const close of [true, false]) {
        const some = trees.filter((t, i) => i % kinds.length === k && Math.hypot(t.p[0], t.p[2] - 10) < 52 === close);
        const { wood, crown } = close ? kind.near : kind.far;
        const leaves = instanced(crown, canopyMat, some);
        this.foliage.push(leaves);
        this.near.add(leaves, instanced(wood, this.mats.get('bark'), some.map(({ p, s, ry }) => ({ p, s, ry }))));
      }
    });

    // Palms: either side of the entrance, by the pool, and in the planting behind the building.
    const front = STREET_FACE_Z + 2.6;
    const palms: { p: V3; s: number; ry: number }[] = [];
    // A crown reaches 0.54 of the palm's height: none may grow into a home, so each leans away and fits its gap.
    const fits = (gap: number, tall: number) => Math.min(tall, gap / 0.54);
    const back = PLOT.z0 + 0.4;
    for (const x of [GATE.x0 - 4.4, GATE.x0 - 1, GATE.x1 + 1.2, GATE.x1 + 6]) palms.push({ p: [x, 0, front], s: fits(front - STREET_FACE_Z, 4.4 + rand() * 1.4), ry: 3.6 + rand() * 2 });
    for (let x = PLOT.x0 + 2.5; x < DRIVE.x0 - 2; x += 6.5) palms.push({ p: [x + rand() * 1.5, 0, back], s: fits(FOOTPRINT[1] - back, 6.5 + rand() * 3.5), ry: 0.5 + rand() * 2 });
    const palm = palmGeometry(5);
    const trunks = instanced(palm.trunk, this.mats.get('bark'), palms);
    const crowns = instanced(palm.crown, this.mats.get('palmLeaf'), palms);
    this.near.add(trunks, crowns);
    this.foliage.push(crowns);
    this.trackSway(crowns);

    // Clipped hedges along the street, broken for the entrance and the drive; flowering shrubs among them.
    const clipped: { p: V3; s: V3; ry: number }[] = [];
    const hedges: { p: V3; s: V3; ry: number }[] = [];
    const flowers: { p: V3; s: V3; ry: number }[] = [];
    const open = (x: number) => (x > GATE.x0 && x < GATE.x1) || (x > DRIVE.x0 - 0.6 && x < DRIVE.x1 + 0.6);
    for (let x = -60; x <= 60; x += 0.95) {
      if (open(x)) continue;
      clipped.push({ p: [x, 0.42, PLOT.z1 - 0.5], s: [0.62, 0.5, 0.46], ry: rand() > 0.5 ? Math.PI : 0 });
    }
    // Planting beds in front of the building, left and right of the way in.
    for (let i = 0; i < 44; i++) {
      const left = i % 2 === 0;
      const x = left ? GATE.x0 - 0.4 - rand() * 4.3 : GATE.x1 + 0.4 + rand() * 9;
      const z = STREET_FACE_Z + 1.2 + rand() * 2.6;
      const s = 0.45 + rand() * 0.75;
      (rand() > 0.84 ? flowers : hedges).push({ p: [x, 0.05, z], s: [s, s * 0.8, s], ry: rand() * 6 });
    }
    // The planted strip behind the building.
    for (let i = 0; i < 40; i++) {
      const x = PLOT.x0 + 1 + rand() * (DRIVE.x0 - PLOT.x0 - 2);
      const s = 0.6 + rand() * 0.8;
      (rand() > 0.8 ? flowers : hedges).push({ p: [x, 0.05, PLOT.z0 + 0.8 + rand() * 2], s: [s, s * 0.8, s], ry: rand() * 6 });
    }
    // The neighbours' gardens, beyond the boundary walls.
    for (let i = 0; i < 60; i++) {
      const side = i % 2 ? 1 : -1;
      const x = side > 0 ? PLOT.x1 + 2 + rand() * 20 : PLOT.x0 - 2 - rand() * 20;
      const s = 0.6 + rand() * 0.9;
      (rand() > 0.9 ? flowers : hedges).push({ p: [x, 0.05, PLOT.z0 + rand() * (PLOT.z1 - PLOT.z0)], s: [s, s * 0.8, s], ry: rand() * 6 });
    }
    // Each kind of planting is leaves over a dark heart.
    const core = shrubCore();
    for (const [g, key, items] of [
      [shrubGeometry(8, 54, true), 'hedge', clipped],
      [shrubGeometry(8, 40), 'hedge', hedges],
      [wholeTile(shrubGeometry(5, 36)), 'flower', flowers],
    ] as const) {
      const leaves = instanced(g, this.mats.get(key), [...items]);
      this.foliage.push(leaves);
      this.near.add(leaves, instanced(core, this.mats.get('foliageCore'), [...items], false));
    }
    // Grass grows ragged where the lawn meets the wall and the walkway.
    const tufts: { p: V3; s: number; ry: number }[] = [];
    for (let i = 0; i < (high ? 2600 : 1400); i++) {
      const x = (rand() - 0.5) * 100;
      const z = PLOT.z1 + 0.2 + Math.pow(rand(), 1.4) * (STREET.walk - PLOT.z1 - 0.3);
      if (open(x) || (x > PLOT.x0 && x < DRIVE.x0)) continue;
      tufts.push({ p: [x, -0.05, z], s: 0.7 + rand() * 0.8, ry: rand() * 6 });
    }
    this.near.add(instanced(tuftGeometry(), this.mats.get('blade'), tufts, false));

    // Bollards light the forecourt beds; uplights sit under the entrance palms.
    const bollards: { p: V3; s: number }[] = [];
    for (const x of [GATE.x0 - 5, GATE.x0 - 2.2, GATE.x0 - 0.2, GATE.x1 + 0.2, GATE.x1 + 3, GATE.x1 + 6.5]) bollards.push({ p: [x, 0, STREET_FACE_Z + 3.4], s: 1 });
    const bollard = new THREE.CylinderGeometry(0.07, 0.07, 0.7, 10).translate(0, 0.35, 0);
    const cap = new THREE.CylinderGeometry(0.075, 0.075, 0.08, 10).translate(0, 0.62, 0);
    this.near.add(instanced(bollard, this.mats.get('frame'), bollards, false));
    this.near.add(instanced(cap, this.mats.get('bulb'), bollards, false));
    const glowMat = this.mats.get('glowSprite');
    for (const bl of bollards) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2).rotateX(-Math.PI / 2), glowMat);
      s.position.set(bl.p[0], 0.06, bl.p[2]);
      this.near.add(s);
    }
    for (const p of palms.slice(0, 4)) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2), glowMat);
      s.position.set(p.p[0], 0.07, p.p[2]);
      this.near.add(s);
    }
    const b = new Bucket();
    // A bench by the planting, looking back at the entrance.
    b.rounded('teak', [GATE.x1 + 2.2, 0.45, PLOT.z1 - 1.5], [1.8, 0.08, 0.5], 0.02);
    b.rounded('stone', [GATE.x1 + 2.2, 0.2, PLOT.z1 - 1.5], [1.4, 0.4, 0.35], 0.04);
    // A low wall along the street, with piers at the entrance and at the drive.
    for (const [x0, x1] of [[-60, GATE.x0], [GATE.x1, DRIVE.x0 - 0.6], [DRIVE.x1 + 0.6, 60]] as const) b.box('stone', x0, 0, PLOT.z1 - 0.1, x1, 0.55, PLOT.z1 + 0.15);
    for (const x of [GATE.x0 - 0.4, GATE.x1 + 0.4, DRIVE.x0 - 1, DRIVE.x1 + 1]) b.rounded('plaster', [x, 1.2, PLOT.z1], [0.8, 2.4, 0.8], 0.06);
    b.build(this.near, (k) => this.mats.get(k), { uvScale: () => 0.4 });
  }

  private cars() {
    const b = new Bucket();
    // One drawn up outside the entrance, one on its way down to the basement.
    suv(b, GATE.x1 + 3.8, STREET.walk - 2.1, Math.PI + 0.05, 'paintWhite');
    suv(b, (DRIVE.x0 + DRIVE.x1) / 2, 6, Math.PI / 2, 'paint');
    b.build(this.near, (k) => this.mats.get(k));
  }

  /** The houses next door: white walls, clay roofs, lamps lit behind their windows. */
  private neighbours() {
    const b = new Bucket();
    for (const [x, z, w, d, storeys] of HOUSES) {
      const h = storeys * 3.1;
      b.box('plaster', x - w / 2, -0.1, z - d / 2, x + w / 2, h, z + d / 2);
      b.box('slab', x - w / 2 - 0.5, h, z - d / 2 - 0.5, x + w / 2 + 0.5, h + 0.18, z + d / 2 + 0.5);
      const roof = new THREE.CylinderGeometry(0.28, 1, 1, 4, 1).rotateY(Math.PI / 4).toNonIndexed();
      roof.computeVertexNormals();
      roof.scale((w / 2 + 0.55) * Math.SQRT2, d * 0.22, (d / 2 + 0.55) * Math.SQRT2);
      roof.translate(x, h + 0.18 + d * 0.11, z);
      b.add('clay', roof);
      // Windows on the sides that face the street and the building.
      const inward = x > 0 ? -1 : 1;
      for (let s = 0; s < storeys; s++) {
        const y = s * 3.1 + 1.55;
        for (let i = 0; i < 3; i++) {
          const wx = x - w / 2 + (w * (i + 0.5)) / 3;
          b.box('frame', wx - 0.9, y - 0.85, z + d / 2, wx + 0.9, y + 0.85, z + d / 2 + 0.03);
          b.add('room', roomPanel(1.66, 1.56, 0.8).translate(wx, y, z + d / 2 + 0.04));
        }
        for (let i = 0; i < 2; i++) {
          const wz = z - d / 2 + (d * (i + 0.5)) / 2;
          const face = x + (inward * w) / 2;
          b.box('frame', Math.min(face, face + inward * 0.03), y - 0.85, wz - 0.8, Math.max(face, face + inward * 0.03), y + 0.85, wz + 0.8);
          b.add('room', roomPanel(1.46, 1.56, 0.8).rotateY((inward * Math.PI) / 2).translate(face + inward * 0.04, y, wz));
        }
      }
    }
    b.build(this.near, (k) => this.mats.get(k), { uvScale: (k) => (k === 'plaster' || k === 'slab' ? 0.3 : null), shadows: (k) => ({ cast: k !== 'room' && k !== 'frame', receive: k !== 'room' }) });
  }

  /** Rolling hills with a scatter of the city on them; lights come on at night. */
  private hills(quality: 'high' | 'lite') {
    const seg = quality === 'high' ? 200 : 120;
    const g = new THREE.RingGeometry(230, 1100, seg, 64);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position!;
    const colors = new Float32Array(p.count * 3);
    const near = new THREE.Color('#34472F');
    const far = new THREE.Color('#5D6B5B');
    const ridge = (x: number, z: number) => {
      const a = Math.atan2(z, x);
      const r = Math.hypot(x, z);
      const k = Math.min(1, (r - 230) / 220);
      const h =
        (Math.sin(a * 3 + 1.2) * 0.5 + 0.5) * 16 +
        (Math.sin(a * 7.3 + r * 0.01) * 0.5 + 0.5) * 10 +
        (Math.sin(a * 17 + 2) * 0.5 + 0.5) * 4;
      return h * k * (1 + Math.max(0, r - 500) / 260) - 2;
    };
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const y = ridge(x, z);
      p.setY(i, y);
      const c = near.clone().lerp(far, Math.min(1, (Math.hypot(x, z) - 230) / 700));
      colors.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    const hillMat = this.mats.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    const hills = new THREE.Mesh(g, hillMat);
    hills.receiveShadow = false;
    this.far.add(hills);

    // Distant buildings, white boxes that catch the sun; their windows glow after dark.
    rand(31337);
    const count = quality === 'high' ? 900 : 450;
    const boxes: { p: V3; s: V3; ry: number }[] = [];
    const lights: number[] = [];
    let guard = 0;
    while (boxes.length < count && guard++ < 20000) {
      const a = rand() * Math.PI * 2;
      const r = 240 + Math.pow(rand(), 0.8) * 380;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      // Kigali spreads over the hills to the south and west; keep the view to the north greener.
      if (z < -100 && rand() > 0.35) continue;
      const y = ridge(x, z);
      const w = 4 + rand() * 6;
      const h = 3 + rand() * (rand() > 0.95 ? 22 : 7);
      boxes.push({ p: [x, y + h / 2 - 3, z], s: [w, h, 4 + rand() * 6], ry: rand() * 3 });
      for (let k = 0; k < 3; k++) lights.push(x + (rand() - 0.5) * w, y + rand() * h, z + (rand() - 0.5) * w);
    }
    this.windows = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.95, emissive: '#FFB86B', emissiveIntensity: 0 });
    this.mats.own(this.windows);
    const walls = ['#D9D2C6', '#C9BBA6', '#B9B4AC', '#D2B79A', '#E4DFD6'].map((h) => new THREE.Color(h));
    const roofs = ['#8C5140', '#A2664C', '#75665C', '#6E4236'].map((h) => new THREE.Color(h));
    this.far.add(instanced(new THREE.BoxGeometry(1, 1, 1), this.windows, boxes.map((x) => ({ ...x, color: walls[Math.floor(rand() * walls.length)]! })), false));
    const hip = new THREE.CylinderGeometry(0.2, 0.78, 1, 4, 1).rotateY(Math.PI / 4).toNonIndexed();
    hip.computeVertexNormals();
    this.far.add(
      instanced(hip, this.mats.get('clayFar'), boxes.map((x) => ({ p: [x.p[0], x.p[1] + x.s[1] / 2 + 0.8, x.p[2]] as V3, s: [x.s[0], 1.6, x.s[2]] as V3, ry: x.ry, color: roofs[Math.floor(rand() * roofs.length)]! })), false),
    );
    // Trees between the houses, too far off to be more than their colour.
    const blob = new THREE.IcosahedronGeometry(1, 0);
    blob.setAttribute('normal', blob.attributes.position!.clone());
    const green: { p: V3; s: V3; color: THREE.Color }[] = [];
    for (let i = 0; i < count * 10; i++) {
      const a = rand() * Math.PI * 2;
      const r = 235 + Math.pow(rand(), 0.8) * 420;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const s = 1.4 + rand() * 2.4;
      const k = 0.7 + rand() * 0.6;
      green.push({ p: [x, ridge(x, z) + s * 0.4, z], s: [s * 1.25, s * 0.7, s], color: new THREE.Color(0.055 * k, 0.095 * k, 0.04 * k) });
    }
    this.far.add(instanced(blob, this.mats.get('green'), green, false));

    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(lights, 3));
    const sprite = T.glowTexture('rgba(255,210,150,1)', 'rgba(255,180,100,0)');
    const pm = new THREE.PointsMaterial({ size: 4.6, map: sprite, color: new THREE.Color(2.2, 1.6, 1), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
    this.mats.own(pm, sprite);
    this.cityLights = new THREE.Points(pg, pm);
    this.far.add(this.cityLights);
  }

  private trackSway(mesh: THREE.InstancedMesh) {
    const base: THREE.Matrix4[] = [];
    const phase: number[] = [];
    for (let i = 0; i < mesh.count; i++) {
      const m = new THREE.Matrix4();
      mesh.getMatrixAt(i, m);
      base.push(m);
      phase.push(Math.random() * 6.28);
    }
    this.sway.push({ mesh, base, phase });
  }

  /** Night 0…1 turns on the city; t drives the breeze in the palms. */
  update(t: number, night: number, reducedMotion: boolean) {
    (this.cityLights.material as THREE.PointsMaterial).opacity = Math.min(1, night * 1.2);
    this.cityLights.visible = night > 0.02;
    this.windows.emissiveIntensity = night * 0.06;
    if (reducedMotion || !this.sway.length) return;
    const r = new THREE.Matrix4();
    const m = new THREE.Matrix4();
    for (const s of this.sway) {
      for (let i = 0; i < s.base.length; i++) {
        const a = Math.sin(t * 0.9 + s.phase[i]!) * 0.025;
        r.makeRotationZ(a);
        m.multiplyMatrices(s.base[i]!, r);
        s.mesh.setMatrixAt(i, m);
      }
      s.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.mirror.dispose();
  }
}
