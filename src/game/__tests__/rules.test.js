import { describe, expect, it } from 'vitest';
import { getKiskoHolderCount, getTeamSizes, isInsideDeliveryZone, isRadarActive } from '../rules.js';

describe('match rules', () => {
  it('balances teams with no more than one player difference', () => {
    expect(getTeamSizes(12, 2)).toEqual([6, 6]);
    expect(getTeamSizes(11, 2)).toEqual([6, 5]);
    expect(getTeamSizes(10, 3)).toEqual([4, 3, 3]);
  });

  it('scales hidden Kisko holders to player count, capped at three', () => {
    expect(getKiskoHolderCount(3)).toBe(0);
    expect(getKiskoHolderCount(4)).toBe(1);
    expect(getKiskoHolderCount(8)).toBe(2);
    expect(getKiskoHolderCount(12)).toBe(3);
    expect(getKiskoHolderCount(24)).toBe(3);
  });

  it('checks the tree delivery radius using horizontal distance', () => {
    expect(isInsideDeliveryZone({ x: 3, z: 4 }, { x: 0, z: 0 }, 5)).toBe(true);
    expect(isInsideDeliveryZone({ x: 4, z: 4 }, { x: 0, z: 0 }, 5)).toBe(false);
  });

  it('reveals radar for the first three seconds of every ten-second cycle', () => {
    expect(isRadarActive(0)).toBe(true);
    expect(isRadarActive(2.9)).toBe(true);
    expect(isRadarActive(3)).toBe(false);
    expect(isRadarActive(9.9)).toBe(false);
    expect(isRadarActive(10)).toBe(true);
  });
});
