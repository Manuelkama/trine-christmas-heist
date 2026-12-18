// Numeric map-verification audit (v0.27.0): builds the world headlessly
// with a canvas stub and checks placement geometry against the real
// polygons. No screenshot/visual claim is made anywhere in this audit.
import assert from 'node:assert/strict';

const ctxStub = () => new Proxy({
  canvas: { width: 512, height: 512 },
  measureText: () => ({ width: 100 }),
  createLinearGradient: () => ({ addColorStop() {} }),
  getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
}, { get: (t, p) => (p in t ? t[p] : () => {}), set: () => true });
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub(), style: {} }),
};
globalThis.ProgressEvent = class { constructor(type, opts) { Object.assign(this, opts); } };

const THREE = await import('three');
const { createWorld, ROOF_OVERRIDES, HEIGHT_OVERRIDES, LAND_STYLE, GROUND_PAL, PALETTES } =
  await import('../src/game/world.js');
const { BUILDINGS, CAMPUS_LOCATIONS, CAMPUS_ROADS, GAME_CONFIG } =
  await import('../src/game/config.js');
const { CAMPUS_LAND, CAMPUS_TREES } = await import('../src/game/campus-data.js');

const scene = new THREE.Scene();
const t0 = Date.now();
const world = createWorld(scene);
const P = scene.userData.placement;
const kinds = {};
scene.traverse((o) => { if (o.userData.kind) kinds[o.userData.kind] = (kinds[o.userData.kind] || 0) + 1; });

const pointInPoly = (x, z, poly) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i]; const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};
const roadEdgeDistance = (x, z) => {
  let best = Infinity;
  for (const road of CAMPUS_ROADS) {
    for (let i = 1; i < road.points.length; i += 1) {
      const [ax, az] = road.points[i - 1]; const [bx, bz] = road.points[i];
      const dx = bx - ax; const dz = bz - az;
      let t = ((x - ax) * dx + (z - az) * dz) / ((dx * dx + dz * dz) || 1);
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(x - (ax + t * dx), z - (az + t * dz)) - road.width / 2);
    }
  }
  return best;
};

const report = {};
report.version = GAME_CONFIG.version;
report.buildMs = Date.now() - t0;
report.sceneChildren = scene.children.length;
report.detailInstances = Object.values(scene.userData.detailCounts).reduce((a, b) => a + b, 0);
report.colliders = world.propColliders.length;
report.buildings = BUILDINGS.length;
report.entrances = P.entrances.length;

// Stadium frame vs polygon geometry.
const stadium = CAMPUS_LOCATIONS.find((l) => l.kind === 'stadium');
const pitch = CAMPUS_LAND.find((l) => l.kind === 'pitch' && pointInPoly(stadium.x, stadium.z, l.poly));
const verts = pitch.poly.slice(0, 4);
report.stadiumPolygonCentre = [
  +(verts.reduce((n, q) => n + q[0], 0) / 4).toFixed(2),
  +(verts.reduce((n, q) => n + q[1], 0) / 4).toFixed(2),
];
report.stadiumEndZones = P.stadium.endZones.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]);
for (const [x, z] of P.stadium.endZones) {
  assert.ok(pointInPoly(x, z, pitch.poly), 'end zone centre inside pitch polygon');
}
report.endzoneMeshes = kinds.endzone || 0;
report.stadiumStands = kinds.stadiumStand || 0;
report.floodlights = kinds.floodlightPole || 0;

// Soccer markings only on Weaver.
report.pitchMarkingPitches = P.pitchMarkings.length;
report.soccerGoals = kinds.goal || 0;
assert.equal(P.pitchMarkings.length, 1);
assert.equal(kinds.goal, 2);

// Diamonds: home NW of mound, bases east/south.
report.diamonds = P.diamonds.map((d) => ({
  label: d.label,
  home: d.home.map((v) => +v.toFixed(1)),
  mound: d.mound,
  homeNWofMound: d.home[0] < d.mound[0] && d.home[1] < d.mound[1],
}));
for (const d of report.diamonds) assert.ok(d.homeNWofMound, `${d.label} home NW`);
report.dugouts = kinds.dugout || 0;

// Allée: no allee plane sample inside Forman Hall.
const forman = BUILDINGS.find((b) => b.name.includes('Forman Hall'));
let alleeInForman = 0;
scene.traverse((o) => {
  if (o.userData.kind !== 'allee') return;
  const pos = o.geometry.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = o.position.x + pos.getX(i); const z = o.position.z + pos.getZ(i);
    if (pointInPoly(x, z, forman.poly)) alleeInForman += 1;
  }
});
report.alleeVerticesInForman = alleeInForman;
assert.equal(alleeInForman, 0);
report.fountainIce = kinds.fountainIce || 0;

// Tennis groups.
report.tennisCourts = P.tennisCourts.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]);
report.tennisSpanM = +(P.tennisCourts[5][0] - P.tennisCourts[0][0]).toFixed(1);
report.tennisCentralGapM = +(P.tennisCourts[2][0] - P.tennisCourts[1][0]).toFixed(1);

// Signs: count, Thunder Drive present, every pole clear of carriageway.
report.streetSigns = P.signs.length;
report.thunderDriveSigns = P.signs.filter(([n]) => n === 'Thunder Drive').length;
report.parkAvenueSigns = P.signs.filter(([n]) => n === 'Park Avenue').length;
report.elliotDriveSigns = P.signs.filter(([n]) => n === 'Elliot Drive').length;
report.minSignClearanceM = +Math.min(...P.signs.map(([, x, z]) => roadEdgeDistance(x, z))).toFixed(2);
assert.ok(report.thunderDriveSigns >= 2);
assert.ok(report.minSignClearanceM >= 0.2, 'no sign pole on a carriageway');
report.crosswalks = P.crosswalks.length;
assert.ok(report.crosswalks >= 10);

// Parking: anchors on asphalt, ground signs for every lot.
const parkingPolys = CAMPUS_LAND.filter((l) => l.kind === 'parking');
report.lotAnchorsOnAsphalt = CAMPUS_LOCATIONS
  .filter((l) => l.kind === 'parking')
  .filter((l) => parkingPolys.some((p) => pointInPoly(l.x, l.z, p.poly))).length;
report.lotGroundSigns = P.lotSigns.length;
report.minLotSignClearanceM = +Math.min(
  ...P.lotSigns.map(([, x, z]) => roadEdgeDistance(x, z)),
).toFixed(2);
assert.equal(report.lotAnchorsOnAsphalt, 19);
assert.equal(report.lotGroundSigns, 19);

// Dead overrides + label relocation cap.
report.deadRoofOverrides = ROOF_OVERRIDES
  .filter(([n]) => !BUILDINGS.some((b) => b.name.includes(n))).map(([n]) => n);
report.deadHeightOverrides = HEIGHT_OVERRIDES
  .filter(([n]) => !BUILDINGS.some((b) => b.name.includes(n))).map(([n]) => n);
assert.equal(report.deadRoofOverrides.length, 0);
assert.equal(report.deadHeightOverrides.length, 0);
report.maxLabelRelocationM = +Math.max(...P.labels.map((label) => {
  const place = CAMPUS_LOCATIONS.find((l) => l.name === label.name);
  return Math.hypot(label.x - place.x, label.z - place.z);
})).toFixed(1);
assert.ok(report.maxLabelRelocationM <= 15.01);

// Trees off fairways/greens (placed trees from PLACEMENT).
const onKind = (x, z, kind) => CAMPUS_LAND.some(
  (l) => l.kind === kind && pointInPoly(x, z, l.poly),
);
report.placedTrees = P.trees.length;
report.treesOnFairway = P.trees.filter(([x, z]) => onKind(x, z, 'fairway')).length;
report.treesOnGreen = P.trees.filter(([x, z]) => onKind(x, z, 'green')).length;
report.surveyedTreesInData = CAMPUS_TREES.length;
assert.equal(report.treesOnFairway, 0);
assert.equal(report.treesOnGreen, 0);

// Banners by street, hedges, rail crossings, colours.
report.bannersByStreet = P.banners.reduce((m, [n]) => ({ ...m, [n]: (m[n] || 0) + 1 }), {});
assert.ok(report.bannersByStreet['University Avenue'] >= 5);
report.hedges = kinds.hedge || 0;
report.railCrossbuckPosts = P.railCrossings.length;
report.ornamentalPines = P.ornamentalPines.length;
report.colours = {
  grassBase: GROUND_PAL.base,
  landPitch: LAND_STYLE.pitch[0],
  landStadium: LAND_STYLE.stadium[0],
  landBunker: LAND_STYLE.bunker[0],
  landWater: LAND_STYLE.water[0],
  sageRoofNominal: PALETTES.Academic.roof,
  formanRoofNominal: ROOF_OVERRIDES.find(([n]) => n === 'Forman Hall')[1],
  hersheyRoofNominal: ROOF_OVERRIDES.find(([n]) => n === 'Hershey Hall')[1],
  bockRoofNominal: ROOF_OVERRIDES.find(([n]) => n === 'Bock Center')[1],
  sdiRoofNominal: ROOF_OVERRIDES.find(([n]) => n === 'Steel Dynamics Inc. Center')[1],
};

console.log(JSON.stringify(report, null, 2));
console.log('Map audit passed.');
process.exit(0);
