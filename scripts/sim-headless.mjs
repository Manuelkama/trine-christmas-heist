// Headless simulation: 8 modes present, 8 characters build + animate,
// guard routes clear of buildings, scooters drain, world builds.
// Logic/geometry level only — no rendering or screenshot claim.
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
const { GAME_MODES, GAME_CONFIG, BUILDINGS } = await import('../src/game/config.js');
const { CHARACTER_INFO, createCharacter } = await import('../src/game/characters/index.js');
const { GUARD_ROUTES } = await import('../src/game/guards.js');
const { SCOOTER_COUNT, SCOOTER_BATTERY_SECONDS, drainBattery, canRide } =
  await import('../src/game/scooters.js');
const { createWorld } = await import('../src/game/world.js');

assert.equal(GAME_MODES.length, 8);
assert.ok(GAME_MODES.every((m) => m.status === 'PLAY'));
console.log(`modes: ${GAME_MODES.map((m) => m.id).join(', ')}`);

assert.equal(CHARACTER_INFO.length, 8);
assert.ok(!CHARACTER_INFO.some((c) => c.id === 'blondie'), 'Blondie removed');
for (const info of CHARACTER_INFO) {
  const character = createCharacter(info.id);
  let meshes = 0;
  const colours = new Set();
  character.group.traverse((obj) => {
    if (!obj.isMesh) return;
    meshes += 1;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) if (mat?.color) colours.add(mat.color.getHexString());
  });
  for (const state of ['idle', 'walk', 'run', 'idle']) {
    character.setState(state);
    for (let i = 0; i < 30; i += 1) character.update(1 / 30);
  }
  assert.ok(meshes > 5, `${info.id} has meshes`);
  assert.ok(colours.size > 3, `${info.id} is coloured, not blank`);
  console.log(`character ${info.id}: ${meshes} meshes, ${colours.size} colours, height ${character.height}`);
  character.dispose();
}

const pointInPoly = (x, z, poly) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i]; const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};
let guardSamples = 0;
for (const route of GUARD_ROUTES) {
  for (let i = 0; i < route.points.length; i += 1) {
    const a = route.points[i];
    const b = route.points[(i + 1) % route.points.length];
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let d = 0; d <= dist; d += 2) {
      guardSamples += 1;
      const x = a[0] + ((b[0] - a[0]) * d) / dist;
      const z = a[1] + ((b[1] - a[1]) * d) / dist;
      assert.ok(!BUILDINGS.some((bd) => pointInPoly(x, z, bd.poly)),
        `${route.name} leg ${i} clear`);
    }
  }
}
console.log(`guards: ${GUARD_ROUTES.length} routes, ${guardSamples} samples clear of ${BUILDINGS.length} footprints`);

const scooter = { battery: SCOOTER_BATTERY_SECONDS };
assert.ok(canRide(scooter));
drainBattery(scooter, 30, true);
assert.equal(scooter.battery, 30);
drainBattery(scooter, 45, true);
assert.equal(scooter.battery, 0);
assert.ok(!canRide(scooter));
console.log(`scooters: ${SCOOTER_COUNT} count, ${SCOOTER_BATTERY_SECONDS}s battery drains and locks out`);

const scene = new THREE.Scene();
const world = createWorld(scene);
console.log(`world v${GAME_CONFIG.version}: ${scene.children.length} scene children, `
  + `${world.propColliders.length} prop colliders, ${world.locationLabels.length} labels`);
{
  const { BUILDINGS: B, CAMPUS_ROADS: R } = await import('../src/game/config.js');
  const { CAMPUS_LAND } = await import('../src/game/campus-data.js');
  const P = scene.userData.placement;
  const pip = (x, z, poly) => { let ins = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i]; const [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } return ins; };
  const segD = (x, z, a, b) => { const dx = b[0] - a[0]; const dz = b[1] - a[1]; let t = ((x - a[0]) * dx + (z - a[1]) * dz) / ((dx * dx + dz * dz) || 1); t = Math.max(0, Math.min(1, t)); return Math.hypot(x - (a[0] + t * dx), z - (a[1] + t * dz)); };
  const onRoad = (x, z) => R.some((r) => r.points.some((pt, i) => i > 0 && segD(x, z, r.points[i - 1], pt) < r.width / 2));
  const inB = (x, z) => B.some((b) => pip(x, z, b.poly));
  const parking = CAMPUS_LAND.filter((l) => l.kind === 'parking');
  assert.equal(P.cars.filter(([x, z]) => parking.some((l) => pip(x, z, l.poly))).length, P.cars.length, 'all cars in parking');
  assert.equal(P.cars.filter(([x, z]) => inB(x, z)).length, 0, 'no cars in buildings');
  for (const key of ['trees', 'lamps', 'lotSigns', 'ornamentalPines']) {
    const pts = P[key].map((v) => (typeof v[0] === 'string' ? [v[1], v[2]] : v));
    assert.equal(pts.filter(([x, z]) => inB(x, z) || onRoad(x, z)).length, 0, `${key} clear of buildings/roads`);
  }
  assert.equal(P.signs.filter(([, x, z]) => inB(x, z) || onRoad(x, z)).length, 0, 'signs clear');
  let overlaps = 0;
  for (let i = 0; i < P.cars.length; i++) for (let j = i + 1; j < P.cars.length; j++) {
    const dx = P.cars[i][0] - P.cars[j][0]; const dz = P.cars[i][1] - P.cars[j][1];
    if (dx * dx + dz * dz < 4) overlaps++;
  }
  assert.equal(overlaps, 0, 'no car overlaps');
  console.log(`campus placement: ${P.cars.length} cars in parking, ${P.trees.length} trees/${P.lamps.length} lamps/${P.signs.length} signs clear, 0 overlaps`);
}
const { sanitizeChat, danceState, createChatBubble, createPartyInterior } =
  await import('../src/game/party.js');
assert.equal(sanitizeChat('<b>hi</b>'), 'b hi /b');
assert.ok(danceState({ inParty: true, moving: false }));
assert.ok(!danceState({ inParty: true, moving: true }));
const bubble = createChatBubble();
assert.ok(bubble.show('hello party', 10));
assert.equal(bubble.text, 'hello party');
bubble.update(10 + 99);
assert.equal(bubble.visible, false);
const partyScene = new THREE.Scene();
const party = createPartyInterior(partyScene, () => 0);
party.update(1.5);
assert.ok(party.colliders.length > 20, 'party furniture colliders');
let partyMeshes = 0;
partyScene.traverse((o) => { if (o.isMesh) partyMeshes += 1; });
assert.ok(partyMeshes > 100, 'party interior built');
console.log(`party: interior ${partyMeshes} meshes, ${party.colliders.length} colliders, chat bubble + dance ok`);
assert.equal(party.dj.name, 'DJ GLENN');
let djMeshes = 0;
party.dj.group.traverse((o) => { if (o.isMesh) djMeshes += 1; });
assert.ok(djMeshes >= 12, 'DJ GLENN built with accessories');
assert.equal(party.dj.character, 'calm-dude', 'DJ GLENN is a real character recoloured');
assert.ok(party.counts.bottles >= 48 && party.counts.glasses >= 19, 'drinks detail');
assert.ok(party.counts.chairs >= 12 && party.counts.stools === 7, 'furniture detail');
assert.ok(party.counts.posters >= 9 && party.counts.pendants >= 11, 'walls/lights detail');
assert.ok(party.counts.balloons >= 20 && party.counts.confetti >= 90, 'party detail');
assert.ok(party.audit.spawnClearance > 0.5, 'spawn clear of furniture');
console.log(`party detail: ${JSON.stringify(party.counts)} spawnClearance ${party.audit.spawnClearance.toFixed(2)}m`);
assert.equal(party.audit.perimeter.outsideBlocked, party.audit.perimeter.outsideTested, 'party perimeter fully blocked');
assert.ok(party.screen && party.screen.name === 'party-screen', 'TIP THE DJ / DEPOT PARTY screen present');
assert.ok(Math.abs(party.groundYAt(269.5, -282) - party.audit.danceFloorTop) < 1e-9, 'feet on dance tile top');
assert.ok(Math.abs(party.groundYAt(263.5, -275) - party.audit.floorTop) < 1e-9, 'feet on wood floor top');
assert.ok(Math.abs(party.dj.group.position.y - (party.floorY + 0.18 - 0.025)) < 1e-9, 'DJ soles on stage');
console.log(`party v0.34.0: perimeter ${party.audit.perimeter.outsideBlocked}/${party.audit.perimeter.outsideTested} blocked, screen ok, floorTop ${party.audit.floorTop.toFixed(2)} danceTop ${party.audit.danceFloorTop.toFixed(2)}`);
assert.equal(party.dj.sign.name, 'dj-glenn-sign');
assert.equal(party.dj.beams.length, 3);
assert.equal(party.audit.placement.floating, 0, 'party nothing floating');
assert.equal(party.audit.placement.intersections, 0, 'party no intersections');
assert.equal(party.audit.placement.blockedPaths, 0, 'party paths/cavities correct');
assert.equal(party.audit.placement.speakersMisaimed, 0, 'speakers face dance floor');
assert.ok(party.counts.npcsTotal >= 14 && party.counts.npcsTotal <= 18, 'party feels full');
assert.equal(party.counts.speakerWoofers, 2); assert.equal(party.counts.speakerTweeters, 2);
party.update(2.25);
party.update(2.6);
console.log(`party DJ: DJ GLENN ${djMeshes} meshes, sign + ${party.dj.beams.length} beams, mixing animation ok`);
const { EMOTES, sanitizeEmote, activeEmote, emoteForKey } = await import('../src/game/emotes.js');
assert.equal(EMOTES.length, 8);
assert.equal(sanitizeEmote('dab'), 'dab');
assert.equal(sanitizeEmote('<b>dab</b>'), null);
assert.equal(emoteForKey('2'), 'jump');
assert.ok(activeEmote({ id: 'heart', startedAt: 0 }, 1));
assert.equal(activeEmote({ id: 'heart', startedAt: 0 }, 99), null);
console.log('emotes: 8 emotes, sanitise + timing ok');
console.log('Headless sim passed: 8 modes, 8 characters.');
process.exit(0);
