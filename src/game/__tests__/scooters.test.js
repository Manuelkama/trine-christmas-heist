import { describe, expect, it } from 'vitest';
import {
  SCOOTER_SPEED, SCOOTER_BATTERY_SECONDS, drainBattery, canRide, mulberry32, roadEdgeDistance,
} from '../scooters.js';
import { GAME_CONFIG } from '../config.js';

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
});
