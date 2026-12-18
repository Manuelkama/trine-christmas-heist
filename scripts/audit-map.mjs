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
assert.equal(report.lotGroundSigns, 35); // 19 official + 16 unnamed polygons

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

// ---- v0.35.0 forensic evidence ----
const serviceEdgeDistance = (x, z) => {
  let best = Infinity;
  for (const road of CAMPUS_ROADS) {
    if (road.cls !== 'service') continue;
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
report.maumeeSigns = P.signs.filter(([n]) => n === 'West Maumee Street');
report.maumeeCrossings = P.crosswalks.filter(([, , n]) => n === 'West Maumee Street').length;
assert.ok(report.maumeeSigns.length >= 4, 'Maumee repeat signs');
assert.ok(report.maumeeCrossings >= 1, 'Maumee pedestrian crossing');
report.centreDashes = P.dashes.length;
let dashMesh = null;
scene.traverse((o) => { if (o.userData.kind === 'roadDashes') dashMesh = o; });
report.centreDashColour = dashMesh ? `#${dashMesh.material.color.getHexString()}` : null;
assert.equal(report.centreDashColour, '#e8c33c', 'yellow centreline');
report.dashesInCrossingBand = P.dashes.filter(([x, z]) => P.crosswalks.some(
  ([cx, cz]) => Math.hypot(x - cx, z - cz) < 9,
)).length;
report.entranceDetails = P.entranceDetails;
report.primaryEntrances = P.entranceDetails.filter((e) => !e.secondary).length;
report.secondaryEntrances = P.entranceDetails.filter((e) => e.secondary).length;
assert.equal(report.primaryEntrances, 34, 'every building location incl. Quest');
for (const name of ['MTI Center', 'Athletic and Recreation', 'Hershey Hall', 'Thunder Ice Arena']) {
  const e = P.entranceDetails.find((d) => d.name.includes(name) && !d.secondary);
  assert.ok(e && e.outX > 0.8, `${name} entrance faces east`);
}
const jamesEntrance = P.entranceDetails.find((d) => d.name.includes('James University Center'));
assert.ok(jamesEntrance.outZ > 0.8, 'James entrance faces south');
for (const name of ['Bock Center', 'Steel Dynamics Inc. Center', 'Quest Hall']) {
  const e = P.entranceDetails.find((d) => d.name.includes(name) && !d.secondary);
  assert.ok(e && e.outZ > 0.8, `${name} entrance faces south, off party wall`);
}
report.entranceApproachesInBuilding = P.entranceDetails.filter((e) => BUILDINGS.some(
  (b) => pointInPoly(e.x + e.outX * 4, e.z + e.outZ * 4, b.poly),
)).length;
assert.equal(report.entranceApproachesInBuilding, 0);
report.barrels = P.barrels;
assert.equal(kinds.barrelEndCap, 4);
report.thunderDomeEndColliders = world.propColliders.filter((c) => {
  const dome = CAMPUS_LOCATIONS.find((l) => l.name === 'Thunder Dome');
  return Math.abs(Math.abs(c.x - dome.x) - 31.5) < 1 && Math.abs(c.z - dome.z) <= 25;
}).length;
assert.ok(report.thunderDomeEndColliders >= 18, 'dome end walls collided');
report.stadiumDetail = P.stadium;
assert.equal(kinds.pressBoxLeg, 4);
assert.ok((kinds.stadiumTerrace || 0) >= 10);
report.parkingPolys = P.parkingPolys;
report.parkingStalls = P.parkingPolys.reduce((n, p2) => n + p2.stalls, 0);
report.fleetCars = P.cars.length;
report.heroCars = P.hero.length;
report.carsOnServiceAisle = [...P.cars, ...P.hero]
  .filter(([x, z]) => serviceEdgeDistance(x, z) < -0.05).length;
assert.equal(report.carsOnServiceAisle, 0, 'no car centre on a service aisle');
report.accessible = {
  count: P.accessible.length,
  van: P.accessible.filter((a) => a.van).length,
  withAisleStall: P.accessible.filter((a) => a.hasAisle).length,
  signed: P.accessible.filter((a) => a.sign).length,
  occupied: P.accessible.filter((a) => [...P.cars, ...P.hero]
    .some(([x, z]) => Math.hypot(x - a.x, z - a.z) < 1.7)).length,
  byAnchor: P.accessible.reduce((m, a) => ({ ...m, [a.anchor]: (m[a.anchor] || 0) + 1 }), {}),
};
assert.equal(report.accessible.occupied, 0);
assert.equal(report.accessible.signed, report.accessible.count);
assert.ok(report.accessible.byAnchor['Lot 14'] >= 1 && report.accessible.byAnchor['Lot 7'] >= 1);
report.festiveTrees = P.festiveTrees || 0;
report.festiveMissing = P.festiveMissing || 0;
assert.equal(report.festiveTrees, 4, 'both festive pairs placed');
report.ponds = P.ponds;
report.grassPatches = P.grassPatches;
report.minOrnamentalPineClearanceM = +Math.min(
  ...P.ornamentalPines.map(([x, z]) => roadEdgeDistance(x, z)),
).toFixed(2);
assert.ok(report.minOrnamentalPineClearanceM > 1.45);
report.facilities = P.facilities.length;
assert.equal(report.facilities, 19);
report.signFaces = P.signFaces;
report.bannersTotal = P.banners.length;
report.lamps = P.lamps.length;
report.diamondPitchDistances = P.diamonds.map((d) => [d.label, d.pitchDist]);
report.heightRecords = Object.fromEntries(
  ['Ford Hall', 'Reiners Hall/Stadium Hall', 'Taylor Hall', 'Ingledue Villas', 'Quest Hall']
    .map((n) => [n, CAMPUS_LOCATIONS.find((l) => l.name === n)?.h]),
);

console.log(JSON.stringify(report, null, 2));
console.log('Map audit passed.');
process.exit(0);
