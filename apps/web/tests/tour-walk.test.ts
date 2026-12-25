import { describe, expect, it } from 'vitest';
import { modelSlotsForLevel } from '@avida/types';
import { PENTHOUSE, canWalk, roomAt, roomById, type PlanPoint, type TourScene } from '../lib/digital-twin';
import { planScene } from '../lib/residence-plans';
import { findPath } from '../lib/tour-nav';
import { Walk, aimAt, sightsIn, wrap } from '../lib/tour-walk';

const HOMES: TourScene[] = [
  PENTHOUSE,
  ...new Map([0, 1, 2, 3, 4].flatMap((l) => modelSlotsForLevel(l).map((s) => planScene(s.key, l)!)).map((s) => [s.id, s])).values(),
];
const named = HOMES.map((s) => [s.id, s] as const);
const DT = 1 / 30;

const viewOf = (scene: TourScene, id: string) => {
  const { position: p, target: t } = roomById(scene, id);
  return { stand: [p[0], p[2]] as PlanPoint, view: { yaw: Math.atan2(t[0] - p[0], t[2] - p[2]), pitch: -0.1 } };
};

describe('walking a home', () => {
  it.each(named)('%s: walks to every room at a person’s pace, through no wall, and ends on its view', (_, scene) => {
    const start = viewOf(scene, scene.startRoom);
    for (const room of scene.rooms) {
      if (room.id === scene.startRoom) continue;
      const end = viewOf(scene, room.id);
      const way = findPath(scene, start.stand, end.stand);
      expect(way, room.id).not.toBeNull();
      const walk = new Walk(scene, [start.stand, ...way!.slice(1, -1), end.stand], start.view, end.view, sightsIn(scene, room.id, end.stand, end.view));
      let last = { x: walk.x, z: walk.z, yaw: walk.yaw };
      let t = 0;
      for (; walk.phase !== 'done' && t < 90; t += DT) {
        walk.step(DT);
        const label = `${room.id} at ${t.toFixed(1)}s`;
        expect(Math.hypot(walk.x - last.x, walk.z - last.z) / DT, label).toBeLessThan(1.85);
        // The head never whips round.
        expect(Math.abs(wrap(walk.yaw - last.yaw)) / DT, label).toBeLessThan(1.6);
        expect(canWalk(scene, walk.x, walk.z, 0.12), `${label}: ${walk.x},${walk.z}`).toBe(true);
        last = { x: walk.x, z: walk.z, yaw: walk.yaw };
      }
      expect(walk.phase, room.id).toBe('done');
      expect(t, room.id).toBeLessThan(45);
      expect(roomAt(scene, walk.x, walk.z)).toBe(room.id);
      expect(Math.abs(wrap(walk.yaw - end.view.yaw)), room.id).toBeLessThan(0.06);
    }
  });

  it.each(named)('%s: a click anywhere leads somewhere a visitor can stand, on this side of the wall', (_, scene) => {
    for (const room of scene.rooms) {
      const { stand, view } = viewOf(scene, room.id);
      for (let i = -3; i <= 3; i++)
        for (const down of [-0.8, -0.35, -0.1, 0, 0.3]) {
          const yaw = view.yaw + i * 0.2;
          const aim = aimAt(scene, [stand[0], 1.6, stand[1]], [Math.sin(yaw) * Math.cos(down), Math.sin(down), Math.cos(yaw) * Math.cos(down)]);
          if (!aim || aim.turnOnly) continue;
          expect(canWalk(scene, ...aim.to), `${room.id} ${aim.to}`).toBe(true);
          expect(findPath(scene, stand, aim.to), `${room.id} ${aim.to}`).not.toBeNull();
        }
    }
  });

  it('walks up to a piece of furniture and looks at it', () => {
    // From the living room, down at the coffee table.
    const aim = aimAt(PENTHOUSE, [-1.9, 1.6, 1.3], [-3.5, -1.2, 2.1])!;
    expect(aim.to[0]).toBeGreaterThan(-4.75);
    expect(aim.gaze.pitch).toBeLessThan(-0.1);
  });

  it('turns before it sets off when the way lies behind', () => {
    const { stand, view } = viewOf(PENTHOUSE, 'living');
    const end = viewOf(PENTHOUSE, 'primary');
    const way = findPath(PENTHOUSE, stand, end.stand)!;
    const walk = new Walk(PENTHOUSE, way, view, end.view);
    walk.step(0.2);
    expect(walk.speed).toBeLessThan(0.3);
  });
});
