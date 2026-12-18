import assert from 'node:assert/strict';
import { CAMPUS_LOCATIONS, CAMPUS_FACILITIES, BUILDINGS, CAMPUS_ROADS, GAME_CONFIG, PLAYER_START, DELIVERY_POINT, TREE_SPAWNS, PLAYER_REFERENCE_HEIGHT_METERS } from '../src/game/config.js';
import { CAMPUS_LAND } from '../src/game/campus-data.js';

assert.equal(CAMPUS_LOCATIONS.length, 60, 'Expected 60 official Trine Angola locations.');
assert.ok(BUILDINGS.length >= 150, `Expected at least 150 real building footprints, got ${BUILDINGS.length}.`);
assert.ok(CAMPUS_ROADS.length >= 200, `Expected at least 200 real road/path segments, got ${CAMPUS_ROADS.length}.`);
assert.ok(PLAYER_REFERENCE_HEIGHT_METERS >= 1.8 && PLAYER_REFERENCE_HEIGHT_METERS <= 2.05, 'Player should be modeled at human scale (about 1.9 m).');

const pointInPoly = (x, z, poly) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};

for (const location of CAMPUS_LOCATIONS) {
  assert.ok(Number.isFinite(location.x) && Number.isFinite(location.z), `${location.name} needs finite coordinates.`);
  assert.ok(Math.abs(location.x) < GAME_CONFIG.world.boundary, `${location.name} is outside the playable width.`);
  assert.ok(Math.abs(location.z) < GAME_CONFIG.world.depthBoundary, `${location.name} is outside the playable depth.`);
}
for (const building of BUILDINGS) {
  assert.ok(building.poly.length >= 4, 'Every footprint needs a polygon.');
  assert.ok(building.h > 0, 'Every footprint needs a positive height.');
}
for (const [label, point] of [['Player start', PLAYER_START], ['Delivery point', DELIVERY_POINT], ...TREE_SPAWNS.map((s) => [`Tree spawn (${s.label})`, s])]) {
  const blockers = BUILDINGS.filter((b) => pointInPoly(point.x, point.z, b.poly));
  assert.equal(blockers.length, 0, `${label} must not be inside a building footprint.`);
}

assert.equal(GAME_CONFIG.version, '0.35.0', 'Version must be 0.35.0.');
assert.ok(CAMPUS_ROADS.some((r) => r.name === 'Thunder Drive'), 'Thunder Drive must exist.');
assert.ok(!CAMPUS_ROADS.some((r) => r.name === 'Thunder Avenue'), 'Thunder Avenue must not exist.');
for (const lot of CAMPUS_LOCATIONS.filter((l) => l.kind === 'parking')) {
  assert.ok(
    CAMPUS_LAND.some((l) => l.kind === 'parking' && pointInPoly(lot.x, lot.z, l.poly)),
    `${lot.name} anchor must sit on parking asphalt.`,
  );
}
for (const place of CAMPUS_LOCATIONS.filter((l) => l.kind === 'building')) {
  assert.ok(
    BUILDINGS.some((b) => b.name === place.name),
    `${place.name} must have a same-named footprint.`,
  );
}

// Official layer memberships preserved in cats[] (v0.35.0).
const memberships = CAMPUS_LOCATIONS.reduce((n, l) => n + l.cats.length, 0);
assert.equal(memberships, 63, `Expected 63 official layer memberships, got ${memberships}.`);
assert.equal(CAMPUS_LOCATIONS.filter((l) => l.cats.includes('Campus Tour')).length, 14);
assert.equal(CAMPUS_LOCATIONS.filter((l) => l.cats.includes('Engineering')).length, 4);
assert.equal(CAMPUS_LOCATIONS.find((l) => l.name === 'Quest Hall').cats.length, 0);
assert.deepEqual(
  CAMPUS_LOCATIONS.find((l) => l.name === 'Fabiani Hall').cats, ['Campus Tour'],
);
assert.equal(CAMPUS_FACILITIES.length, 19, 'Expected 19 nested FAC facilities.');
for (const fac of CAMPUS_FACILITIES) {
  assert.ok(CAMPUS_LOCATIONS.some((l) => l.name === fac.parent),
    `${fac.name} parent ${fac.parent} must resolve.`);
}
console.log(`Campus validation passed: ${CAMPUS_LOCATIONS.length} official locations, ${BUILDINGS.length} real building footprints, ${CAMPUS_ROADS.length} real road/path segments, human-scale player, and clear spawn/tree/delivery positions.`);
