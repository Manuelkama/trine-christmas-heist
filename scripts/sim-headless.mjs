// Headless simulation: 7 modes present, 8 characters build + animate,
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

assert.equal(GAME_MODES.length, 7);
assert.ok(GAME_MODES.every((m) => m.status === 'PLAY'));
console.log(`modes: ${GAME_MODES.map((m) => m.id).join(', ')}`);

assert.equal(CHARACTER_INFO.length, 8);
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
console.log('Headless sim passed: 7 modes, 8 characters.');
process.exit(0);
