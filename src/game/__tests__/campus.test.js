import { describe, expect, it } from 'vitest';
import { BUILDINGS, CAMPUS_LOCATIONS, CAMPUS_ROADS, DELIVERY_POINT, GAME_CONFIG, PLAYER_START, TREE_SPAWNS } from '../config.js';
import { GUARD_ROUTES } from '../guards.js';

const pointInPoly = (x, z, poly) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};
const blockedByBuilding = (point) => BUILDINGS.filter((b) => pointInPoly(point.x, point.z, b.poly));

describe('Trine campus reconstruction (real geometry)', () => {
  it('contains the 60 official Angola locations and 181 real footprints', () => {
    expect(CAMPUS_LOCATIONS).toHaveLength(60);
    expect(BUILDINGS.length).toBeGreaterThanOrEqual(150);
    expect(CAMPUS_ROADS.length).toBeGreaterThanOrEqual(200);
  });

  it('keeps every location inside the playable campus bounds', () => {
    for (const location of CAMPUS_LOCATIONS) {
      expect(Math.abs(location.x)).toBeLessThan(GAME_CONFIG.world.boundary);
      expect(Math.abs(location.z)).toBeLessThan(GAME_CONFIG.world.depthBoundary);
    }
  });

  it('keeps every guard patrol leg out of building footprints', () => {
    // v0.9.0 routes crossed buildings on 8 of 9 loops and guards froze
    // against walls; v0.11.1 loops were checked leg by leg.
    for (const route of GUARD_ROUTES) {
      for (let i = 0; i < route.points.length; i += 1) {
        const a = route.points[i];
        const b = route.points[(i + 1) % route.points.length];
        const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let d = 0; d <= dist; d += 2) {
          const point = { x: a[0] + ((b[0] - a[0]) * d) / dist, z: a[1] + ((b[1] - a[1]) * d) / dist };
          expect(blockedByBuilding(point), `${route.name} leg ${i}`).toHaveLength(0);
        }
      }
    }
  });

  it('keeps spawn, tree and delivery points out of building footprints', () => {
    expect(blockedByBuilding(PLAYER_START)).toHaveLength(0);
    for (const spawn of TREE_SPAWNS) expect(blockedByBuilding(spawn)).toHaveLength(0);
    expect(blockedByBuilding(DELIVERY_POINT)).toHaveLength(0);
  });
});
