import * as THREE from 'three';
import { CAMPUS_LAND } from './campus-data.js';

// Rideable campus e-scooters (v0.25.0, user request).
// Spec: scattered randomly around campus, faster than sprinting, and the
// battery lasts exactly 1 minute of riding. Battery is per scooter and
// persists where you leave it (no recharge), so a half-used scooter still
// has half a minute when you come back; a dead one stays dead.

export const SCOOTER_COUNT = 14;
export const SCOOTER_SPEED = 11; // m/s, vs sprint 7.0
export const SCOOTER_BATTERY_SECONDS = 60;
export const SCOOTER_DECK_HEIGHT = 0.14; // player stands this far above terrain
export const SCOOTER_MOUNT_RADIUS = 1.7;

const SCOOTER_COLOURS = [
  '#e63946', '#f77f00', '#e8c766', '#2a9d8f', '#17b6a6', '#4361ee',
  '#7b2cbf', '#ef476f', '#06d6a0', '#118ab2', '#f4f1de', '#e07a5f',
  '#81b29a', '#5e60ce',
];

// Deterministic RNG so every player sees the same "random" scooter spots.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Pure battery logic (unit-tested): drains 1 s per second while ridden,
// clamps at 0, reports when it just died.
export function drainBattery(scooter, delta, riding) {
  if (!riding || scooter.battery <= 0) return false;
  scooter.battery = Math.max(0, scooter.battery - delta);
  return scooter.battery <= 0;
}

export function canRide(scooter) {
  return scooter.battery > 0;
}

function scooterMaterial(color, roughness = 0.55) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.15 });
}

// Recognisable kick e-scooter, forward = -Z (same convention as the player).
// Deck, stem, handlebar with grips, two wheels with hubs/fenders, small
// capped-emissive headlight (no blinding glow), red tail light, kickstand.
export function createScooterModel(colour) {
  const group = new THREE.Group();
  const paint = scooterMaterial(colour, 0.4);
  const dark = scooterMaterial('#23272b', 0.8);
  const metal = scooterMaterial('#9aa5ad', 0.35);
  metal.metalness = 0.7;
  const add = (geometry, material, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };
  // Deck + grip strip.
  add(new THREE.BoxGeometry(0.17, 0.05, 0.92), paint, 0, 0.12, 0.02);
  add(new THREE.BoxGeometry(0.15, 0.015, 0.8), dark, 0, 0.152, 0.04);
  // Wheels (front -Z) with hubs and fenders.
  const wheels = [];
  for (const z of [-0.44, 0.46]) {
    const wheel = add(new THREE.CylinderGeometry(0.14, 0.14, 0.07, 20), dark, 0, 0.14, z, 0, 0, Math.PI / 2);
    wheels.push(wheel);
    add(new THREE.CylinderGeometry(0.05, 0.05, 0.085, 12), metal, 0, 0.14, z, 0, 0, Math.PI / 2);
    add(new THREE.TorusGeometry(0.155, 0.022, 8, 16, Math.PI), paint, 0, 0.15, z, 0, Math.PI / 2, 0);
  }
  // Stem raked slightly back, handlebar, grips, brake lever, display.
  add(new THREE.CylinderGeometry(0.028, 0.034, 1.02, 10), metal, 0, 0.62, -0.4, 0.13);
  add(new THREE.CylinderGeometry(0.024, 0.024, 0.46, 10), metal, 0, 1.13, -0.335, 0, 0, Math.PI / 2);
  for (const side of [-1, 1]) {
    add(new THREE.CylinderGeometry(0.032, 0.032, 0.13, 10), dark, side * 0.19, 1.13, -0.335, 0, 0, Math.PI / 2);
  }
  add(new THREE.BoxGeometry(0.1, 0.02, 0.05), dark, 0.13, 1.1, -0.37, 0.5);
  const display = add(new THREE.BoxGeometry(0.11, 0.07, 0.02),
    new THREE.MeshStandardMaterial({ color: '#10202c', roughness: 0.3, emissive: '#1d5c4d', emissiveIntensity: 0.55 }),
    0, 1.16, -0.345, -0.35);
  display.castShadow = false;
  // Headlight (small, capped emissive) + tail light.
  const headlight = add(new THREE.CylinderGeometry(0.035, 0.04, 0.05, 12),
    new THREE.MeshStandardMaterial({ color: '#fff3cf', emissive: '#ffdf9e', emissiveIntensity: 0.7, roughness: 0.4 }),
    0, 1.02, -0.45, Math.PI / 2 - 0.13);
  headlight.castShadow = false;
  const tail = add(new THREE.BoxGeometry(0.07, 0.035, 0.02),
    new THREE.MeshStandardMaterial({ color: '#7a1020', emissive: '#c1121f', emissiveIntensity: 0.6, roughness: 0.4 }),
    0, 0.2, 0.5);
  tail.castShadow = false;
  // Kickstand (visible while parked; tucked by rotation while riding).
  const kickstand = add(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 8), metal, -0.09, 0.08, 0.28, 0, 0, 0.55);
  return { group, wheels, kickstand, headlight };
}

// Distance from a point to the nearest road/path surface edge (negative =
// on the surface). Mirrors world.js roadEdgeDistance for placement checks.
export function roadEdgeDistance(roads, x, z) {
  let best = Infinity;
  for (const road of roads) {
    const half = (road.width || 4) / 2;
    const pts = road.points;
    for (let i = 1; i < pts.length; i += 1) {
      const [ax, az] = pts[i - 1];
      const [bx, bz] = pts[i];
      if (x < Math.min(ax, bx) - half - 6 || x > Math.max(ax, bx) + half + 6
        || z < Math.min(az, bz) - half - 6 || z > Math.max(az, bz) + half + 6) continue;
      const dx = bx - ax; const dz = bz - az;
      const len2 = dx * dx + dz * dz || 1;
      let t = ((x - ax) * dx + (z - az) * dz) / len2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz)) - half;
      if (d < best) best = d;
    }
  }
  return best;
}

const pointInPoly = (x, z, poly) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i]; const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};
// Ground a parked scooter does not belong on: parking asphalt (stalls/
// aisles), pitches, golf playing surfaces, water, forest floor.
const NO_PARK_LAND = new Set(['parking', 'pitch', 'stadium', 'fairway', 'green', 'tee', 'bunker', 'water', 'forest']);
const onNoParkLand = (x, z) => CAMPUS_LAND.some(
  (land) => NO_PARK_LAND.has(land.kind) && pointInPoly(x, z, land.poly),
);

// Scatter SCOOTER_COUNT scooters at deterministic-random clear spots just
// off campus paths/streets (never on a pavement, in a building, inside a
// prop, on parking/sport/golf/forest ground, or on top of a gameplay
// point). isBlocked(x, z, radius) is Game.pointBlocked.
export function placeScooters({ roads, isBlocked, heightAt, avoidPoints = [], count = SCOOTER_COUNT, seed = 20261217 }) {
  const rand = mulberry32(seed);
  // Campus paths and streets only: not the Maumee highway verge, not
  // rail, and not the far residential streets east/south of campus
  // where scooters used to spawn in the neighbourhood and forest.
  const usable = roads.filter((r) => r.points.length > 1
    && ['footway', 'residential', 'tertiary', 'unclassified', 'service'].includes(r.cls));
  const placed = [];
  let spread = 55;
  for (let attempt = 0; attempt < 20000 && placed.length < count; attempt += 1) {
    if (attempt === 8000) spread = 38;
    if (attempt === 14000) spread = 24;
    const road = usable[Math.floor(rand() * usable.length)];
    const segIndex = 1 + Math.floor(rand() * (road.points.length - 1));
    const [ax, az] = road.points[segIndex - 1];
    const [bx, bz] = road.points[segIndex];
    const segLen = Math.hypot(bx - ax, bz - az);
    if (segLen < 6) continue;
    const t = rand();
    const cx = ax + (bx - ax) * t;
    const cz = az + (bz - az) * t;
    const ux = (bx - ax) / segLen; const uz = (bz - az) / segLen;
    const side = rand() < 0.5 ? -1 : 1;
    // Just off the surface edge: beside the path, never blocking it.
    const offset = (road.width || 4) / 2 + 1.1 + rand() * 1.6;
    const x = cx + (-uz) * side * offset;
    const z = cz + ux * side * offset;
    if (x < -500 || x > 520 || z < -475 || z > 465) continue; // on campus
    if (roadEdgeDistance(roads, x, z) < 0.85) continue; // off every pavement/road
    if (onNoParkLand(x, z)) continue;
    // Parked on a kickstand: gentle ground only, both wheels down.
    const slope = Math.max(
      Math.abs(heightAt(x + 0.6, z) - heightAt(x - 0.6, z)),
      Math.abs(heightAt(x, z + 0.6) - heightAt(x, z - 0.6)),
    ) / 1.2;
    if (slope > 0.16) continue;
    if (isBlocked(x, z, 0.65)) continue; // buildings + props (cars, trees, hedges)
    if (avoidPoints.some((p) => Math.hypot(x - p.x, z - p.z) < 9)) continue;
    if (placed.some((s) => Math.hypot(x - s.x, z - s.z) < spread)) continue;
    placed.push({
      x, z,
      y: heightAt(x, z),
      heading: Math.atan2(-ux, -uz) + (rand() - 0.5) * 0.7,
      colour: SCOOTER_COLOURS[placed.length % SCOOTER_COLOURS.length],
      battery: SCOOTER_BATTERY_SECONDS,
      mountArmed: true,
    });
  }
  return placed;
}

export function createScooters(scene, options) {
  const scooters = placeScooters(options);
  for (const scooter of scooters) {
    const model = createScooterModel(scooter.colour);
    scooter.group = model.group;
    scooter.wheels = model.wheels;
    scooter.kickstand = model.kickstand;
    scooter.group.position.set(scooter.x, scooter.y, scooter.z);
    scooter.group.rotation.y = scooter.heading;
    scooter.group.rotation.z = 0.07; // parked lean on the kickstand
    scene.add(scooter.group);
  }
  return scooters;
}
