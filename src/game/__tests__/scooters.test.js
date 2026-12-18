import { describe, expect, it } from 'vitest';
import {
  SCOOTER_SPEED, SCOOTER_BATTERY_SECONDS, SCOOTER_COUNT,
  drainBattery, canRide, mulberry32, roadEdgeDistance, placeScooters,
} from '../scooters.js';
import { CAMPUS_ROADS, DELIVERY_POINT, GAME_CONFIG, PLAYER_START, TREE_SPAWNS } from '../config.js';
import { CAMPUS_LAND } from '../campus-data.js';

describe('e-scooters', () => {
  it('is faster than sprinting', () => {
    expect(SCOOTER_SPEED).toBeGreaterThan(GAME_CONFIG.playerSprintSpeed);
  });

  it('battery lasts exactly 60 seconds of riding', () => {
    const scooter = { battery: SCOOTER_BATTERY_SECONDS };
    let diedAt = null;
    for (let t = 0; t < 70; t += 0.1) {
      if (drainBattery(scooter, 0.1, true)) { diedAt = t + 0.1; break; }
    }
    expect(diedAt).toBeGreaterThan(59.5);
    expect(diedAt).toBeLessThanOrEqual(60.2);
    expect(scooter.battery).toBe(0);
    expect(canRide(scooter)).toBe(false);
  });

  it('battery does not drain while parked and persists per scooter', () => {
    const scooter = { battery: 30 };
    drainBattery(scooter, 10, false);
    expect(scooter.battery).toBe(30);
    drainBattery(scooter, 12, true);
    expect(scooter.battery).toBe(18);
    expect(canRide(scooter)).toBe(true);
  });

  it('placement RNG is deterministic', () => {
    const a = mulberry32(20261217); const b = mulberry32(20261217);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('road edge distance is negative on the surface, positive off it', () => {
    const roads = [{ cls: 'footway', width: 3, points: [[0, 0], [100, 0]] }];
    expect(roadEdgeDistance(roads, 50, 0)).toBeLessThan(0);
    expect(roadEdgeDistance(roads, 50, 5)).toBeGreaterThan(3);
  });

  it('parks every scooter sensibly: campus verge, off pavement, off lots/pitches/golf/forest', () => {
    const inPoly = (x, z, poly) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
        const [xi, zi] = poly[i]; const [xj, zj] = poly[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      return inside;
    };
    const noPark = new Set(['parking', 'pitch', 'stadium', 'fairway', 'green', 'tee', 'bunker', 'water', 'forest']);
    const placed = placeScooters({
      roads: CAMPUS_ROADS,
      isBlocked: () => false,
      heightAt: () => 0,
      avoidPoints: [PLAYER_START, DELIVERY_POINT, ...TREE_SPAWNS],
    });
    expect(placed).toHaveLength(SCOOTER_COUNT);
    for (const s of placed) {
      expect(s.x).toBeGreaterThanOrEqual(-500);
      expect(s.x).toBeLessThanOrEqual(520);
      expect(s.z).toBeGreaterThanOrEqual(-475);
      expect(s.z).toBeLessThanOrEqual(465);
      expect(roadEdgeDistance(CAMPUS_ROADS, s.x, s.z)).toBeGreaterThanOrEqual(0.85);
      const badLand = CAMPUS_LAND.filter((l) => noPark.has(l.kind) && inPoly(s.x, s.z, l.poly));
      expect(badLand).toHaveLength(0);
      for (const p of [PLAYER_START, DELIVERY_POINT, ...TREE_SPAWNS]) {
        expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThanOrEqual(9);
      }
    }
  });
});
