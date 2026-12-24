import { describe, expect, it } from 'vitest';
import { modelSlotsForLevel } from '@avida/types';
import { CINEMATIC, EXTERIOR_HOTSPOTS, INITIAL_TWIN, PENTHOUSE, PLACES, canWalk, roomAt, roomById, routeBetween, sceneFor, sceneKey, type TourScene } from '../lib/digital-twin';
import { planScene } from '../lib/residence-plans';
import { findPath, inRect, roomRects } from '../lib/tour-nav';

const S = PENTHOUSE;
/** Every home the building model has a place for, floor by floor. */
const PLACES_IN_BUILDING = [0, 1, 2, 3, 4].flatMap((level) => modelSlotsForLevel(level).map((slot) => ({ level, slot })));
const HOMES: TourScene[] = [...new Map(PLACES_IN_BUILDING.map(({ level, slot }) => planScene(slot.key, level)!).map((s) => [s.id, s])).values()];
const named = (list: TourScene[]) => list.map((s) => [s.id, s] as const);

describe('3D design data', () => {
  it.each(named([PENTHOUSE, ...HOMES]))('%s: starts every room camera where a visitor can stand, inside that room', (_, scene) => {
    for (const room of scene.rooms) {
      expect(canWalk(scene, room.position[0], room.position[2]), room.id).toBe(true);
      expect(roomAt(scene, room.position[0], room.position[2]), room.id).toBe(room.id);
    }
    expect(canWalk(scene, scene.entry.position[0], scene.entry.position[2])).toBe(true);
    expect(scene.rooms.some((r) => r.id === scene.startRoom)).toBe(true);
    expect(new Set(scene.rooms.map((r) => r.id)).size).toBe(scene.rooms.length);
  });

  it('routes the show home through walkable doors', () => {
    for (const room of S.rooms) for (const [x, z] of room.route ?? []) expect(canWalk(S, x, z), `${room.id} ${x},${z}`).toBe(true);
  });

  it('blocks walls, furniture, the glazing and the pool, but not the doors', () => {
    expect(canWalk(S, 8, 1.5)).toBe(false); // king bed
    expect(canWalk(S, -5.5, -5.4)).toBe(false); // kitchen island
    expect(canWalk(S, -10, 3)).toBe(false); // west glazing
    expect(canWalk(S, -10, -3.5)).toBe(true); // west sliding door
    expect(canWalk(S, -3, 6)).toBe(true); // south sliding door
    expect(canWalk(S, 1.45, -1.2)).toBe(true); // third-bedroom door
    expect(canWalk(S, 4.9, 0.4)).toBe(true); // primary suite door
    expect(canWalk(S, -5, 8.5)).toBe(false); // pool
    expect(canWalk(S, 0, 20)).toBe(false); // off the terrace
  });

  it('shares corridor stretches instead of doubling back', () => {
    expect(routeBetween(S, 'primary', 'dressing')).toEqual([[4.9, 1.1], [4.9, 1.45]]);
    expect(routeBetween(S, 'bedroom', 'shower')).toEqual([[8.65, -0.4], [5.85, -0.4], [5.85, -1.5]]);
    expect(routeBetween(S, 'living', 'kitchen')).toEqual([]);
  });

  it('gives every exterior hotspot a destination with a camera shot', () => {
    for (const h of EXTERIOR_HOTSPOTS) expect(PLACES.some((p) => p.id === h.id), h.id).toBe(true);
    expect(CINEMATIC.length).toBeGreaterThan(3);
  });

  it('opens at sunset, outside, with the lights on', () => {
    expect(INITIAL_TWIN).toMatchObject({ place: 'exterior', environment: 'sunset', lights: true });
  });
});

describe('a tour of its own for every home', () => {
  it('has a scene for every position in the building, on its own floor', () => {
    for (const { level, slot } of PLACES_IN_BUILDING) {
      const scene = planScene(slot.key, level);
      expect(scene, `${slot.key} on ${level}`).not.toBeNull();
      expect(scene!.level).toBe(level);
    }
  });

  it('stands each home where the building draws it', () => {
    for (const { level, slot } of PLACES_IN_BUILDING) {
      const [x0, z0, x1, z1] = planScene(slot.key, level)!.enclosed;
      for (const { rect } of slot.volumes) {
        expect(rect[0], `${slot.key}${level} west`).toBeGreaterThan(x0 - 0.8);
        expect(rect[1], `${slot.key}${level} north`).toBeGreaterThan(z0 - 0.8);
        // PH-A's volume takes in a staff suite entered from the gallery, which is not part of the tour.
        if (slot.key !== 'PH-A') expect(rect[2], `${slot.key}${level} east`).toBeLessThan(x1 + 0.8);
        expect(rect[3], `${slot.key}${level} south`).toBeLessThan(z1 + 0.8);
      }
    }
  });

  it.each(named(HOMES))('%s: a visitor can walk from the living room to every other room', (_, scene) => {
    const from = roomById(scene, scene.startRoom).position;
    for (const room of scene.rooms) {
      const way = findPath(scene, [from[0], from[2]], [room.position[0], room.position[2]]);
      expect(way, room.id).not.toBeNull();
      for (const [x, z] of way!) expect(canWalk(scene, x, z, 0.2), `${room.id} ${x},${z}`).toBe(true);
    }
  });

  it.each(named(HOMES))('%s: keeps its walls out of its rooms and its furniture out of its doorways', (_, scene) => {
    for (const [a, b, c, d] of scene.doors) {
      for (const f of scene.furniture) {
        const overlap = Math.min(c, f[2]) - Math.max(a, f[0]) > 0.05 && Math.min(d, f[3]) - Math.max(b, f[1]) > 0.05;
        expect(overlap, `door ${a},${b} blocked by ${f.join()}`).toBe(false);
      }
    }
    // The middle of a room is never inside a wall.
    for (const r of scene.rooms) {
      const [x0, z0, x1, z1] = roomRects(r)[0]!;
      expect(scene.partitions.some((p) => inRect((x0 + x1) / 2, (z0 + z1) / 2, p)), r.id).toBe(false);
    }
  });

  it('opens each residence onto its own home', () => {
    const at = (code: string, floorLevel: number, bedrooms: number, type: 'one-bedroom' | 'two-bedroom' | 'penthouse', modelSlot: string | null = null) =>
      sceneFor({ code, floorLevel, bedrooms, type, modelSlot });
    expect(at('A2', 2, 2, 'two-bedroom').scene.id).toBe('south-west');
    expect(at('F3', 3, 1, 'one-bedroom').scene.id).toBe('east-mid');
    expect(at('PH-B', 4, 3, 'penthouse').scene.id).toBe('penthouse-b');
    expect(at('G1', 1, 2, 'two-bedroom').scene.id).not.toBe(at('G2', 2, 2, 'two-bedroom').scene.id);
    // The admin's chosen position wins over the code.
    const moved = at('X9', 1, 2, 'two-bedroom', 'D');
    expect(sceneKey(moved.scene)).toBe(sceneKey(at('D1', 1, 2, 'two-bedroom').scene));
    expect(moved.own).toBe(true);
    // One the model cannot place still gets a tour, and says it is not its own.
    expect(at('X9', 2, 1, 'one-bedroom')).toMatchObject({ own: false, scene: { id: 'west' } });
    expect(sceneFor(null).scene).toBe(PENTHOUSE);
  });
});
