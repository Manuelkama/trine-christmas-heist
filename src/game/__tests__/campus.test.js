import { describe, expect, it } from 'vitest';
import { BUILDINGS, CAMPUS_FACILITIES, CAMPUS_LOCATIONS, CAMPUS_ROADS, DELIVERY_POINT, GAME_CONFIG, PLAYER_START, TREE_SPAWNS } from '../config.js';
import { GUARD_ROUTES } from '../guards.js';
import { CAMPUS_LAND } from '../campus-data.js';
import { HEIGHT_OVERRIDES, ROOF_OVERRIDES } from '../world.js';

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
  it('contains the 60 official Angola locations and real footprints', () => {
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

describe('v0.27.0 map verification', () => {
  const distToPoly = (x, z, poly) => {
    if (pointInPoly(x, z, poly)) return 0;
    let best = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
      const [ax, az] = poly[j]; const [bx, bz] = poly[i];
      const dx = bx - ax; const dz = bz - az;
      let t = ((x - ax) * dx + (z - az) * dz) / ((dx * dx + dz * dz) || 1);
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(x - (ax + t * dx), z - (az + t * dz)));
    }
    return best;
  };

  it('is version 0.35.0', () => {
    expect(GAME_CONFIG.version).toBe('0.35.0');
  });

  it('names the campus road Thunder Drive, Park Avenue only east of College', () => {
    expect(CAMPUS_ROADS.some((r) => r.name === 'Thunder Drive')).toBe(true);
    expect(CAMPUS_ROADS.some((r) => r.name === 'Thunder Avenue')).toBe(false);
    for (const road of CAMPUS_ROADS.filter((r) => r.name === 'Park Avenue')) {
      expect(Math.min(...road.points.map((pt) => pt[0]))).toBeGreaterThanOrEqual(385.5);
    }
    for (const road of CAMPUS_ROADS.filter((r) => r.name === 'Thunder Drive')) {
      expect(Math.max(...road.points.map((pt) => pt[0]))).toBeLessThanOrEqual(386);
    }
  });

  it('every building location has a same-named footprint (Quest inferred)', () => {
    for (const place of CAMPUS_LOCATIONS.filter((l) => l.kind === 'building')) {
      const matches = BUILDINGS.filter((b) => b.name === place.name);
      expect(matches.length, place.name).toBeGreaterThanOrEqual(1);
      const nearest = Math.min(...matches.map((b) => distToPoly(place.x, place.z, b.poly)));
      // Quest Hall's footprint is a labelled inference offset east of
      // its official point to clear the service drive.
      expect(nearest, `${place.name} point to footprint`)
        .toBeLessThanOrEqual(place.name === 'Quest Hall' ? 12 : 6);
    }
  });

  it('preserves official layer memberships in cats[]', () => {
    expect(CAMPUS_LOCATIONS.reduce((n, l) => n + l.cats.length, 0)).toBe(63);
    expect(CAMPUS_LOCATIONS.filter((l) => l.cats.includes('Campus Tour'))).toHaveLength(14);
    expect(CAMPUS_LOCATIONS.filter((l) => l.cats.includes('Engineering'))).toHaveLength(4);
    expect(CAMPUS_LOCATIONS.find((l) => l.name === 'Quest Hall').cats).toEqual([]);
    expect(CAMPUS_LOCATIONS.find((l) => l.name === 'Fabiani Hall').cats)
      .toEqual(['Campus Tour']);
  });

  it('has 19 nested FAC facilities with resolvable parents', () => {
    expect(CAMPUS_FACILITIES).toHaveLength(19);
    for (const fac of CAMPUS_FACILITIES) {
      expect(CAMPUS_LOCATIONS.some((l) => l.name === fac.parent), fac.name).toBe(true);
    }
  });

  it('height records match effective mesh heights', () => {
    const effective = (place) => {
      const matches = BUILDINGS.filter((b) => b.name === place.name);
      const containing = matches.find((b) => pointInPoly(place.x, place.z, b.poly));
      const target = containing || matches[0];
      const override = HEIGHT_OVERRIDES.find(([n]) => target.name.includes(n));
      return override ? override[1] : target.h;
    };
    for (const name of ['Ford Hall', 'Reiners Hall/Stadium Hall', 'Taylor Hall',
      'Ingledue Villas', 'Quest Hall', 'Thunder Dome']) {
      const place = CAMPUS_LOCATIONS.find((l) => l.name === name);
      if (name === 'Thunder Dome') {
        expect([place.w, place.d]).toEqual([64, 52]);
      } else {
        expect(place.h, name).toBe(effective(place));
      }
    }
  });

  it('no dead roof/height overrides', () => {
    for (const [name] of [...ROOF_OVERRIDES, ...HEIGHT_OVERRIDES]) {
      expect(
        BUILDINGS.some((b) => b.name.includes(name)),
        `override ${name} matches a footprint`,
      ).toBe(true);
    }
  });

  it('every lot anchor sits on parking asphalt', () => {
    const parking = CAMPUS_LAND.filter((l) => l.kind === 'parking');
    for (const lot of CAMPUS_LOCATIONS.filter((l) => l.kind === 'parking')) {
      expect(
        parking.some((l) => pointInPoly(lot.x, lot.z, l.poly)),
        `${lot.name} anchor on asphalt`,
      ).toBe(true);
    }
  });

  it('stadium pitch long axis runs NW-SE with SE/NW end centres', () => {
    const stadium = CAMPUS_LOCATIONS.find((l) => l.kind === 'stadium');
    const pitch = CAMPUS_LAND.find(
      (l) => l.kind === 'pitch' && pointInPoly(stadium.x, stadium.z, l.poly),
    );
    expect(pitch).toBeTruthy();
    const verts = pitch.poly.slice(0, 4);
    const cx = verts.reduce((n, q) => n + q[0], 0) / 4;
    const cz = verts.reduce((n, q) => n + q[1], 0) / 4;
    expect(cx).toBeCloseTo(55.05, 1);
    expect(cz).toBeCloseTo(37.13, 1);
    // Longest edge direction: dx and dz same sign => NW-SE axis.
    let longest = null;
    for (let i = 0; i < 4; i += 1) {
      const [ax, az] = verts[i]; const [bx, bz] = verts[(i + 1) % 4];
      const len = Math.hypot(bx - ax, bz - az);
      if (!longest || len > longest.len) longest = { len, dx: bx - ax, dz: bz - az };
    }
    expect(longest.len).toBeGreaterThan(105);
    expect(Math.sign(longest.dx)).toBe(Math.sign(longest.dz));
  });

  it('tennis courts are two groups spanning the real court polygons', () => {
    const courts = CAMPUS_LAND
      .filter((l) => l.kind === 'pitch')
      .map((l) => {
        const xs = l.poly.map((q) => q[0]); const zs = l.poly.map((q) => q[1]);
        return {
          w: Math.max(...xs) - Math.min(...xs), d: Math.max(...zs) - Math.min(...zs),
          cx: (Math.max(...xs) + Math.min(...xs)) / 2,
          cz: (Math.max(...zs) + Math.min(...zs)) / 2,
        };
      })
      .filter((c) => c.w < 20 && c.d < 30)
      .sort((a, b) => a.cx - b.cx);
    expect(courts).toHaveLength(6);
    expect(courts[5].cx - courts[0].cx).toBeGreaterThan(90); // ~104.7 m span
    expect(courts[2].cx - courts[1].cx).toBeGreaterThan(25); // central gap
    for (const court of courts) expect(court.cz).toBeCloseTo(-73.6, 0);
  });
});
