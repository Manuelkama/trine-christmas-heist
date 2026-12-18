import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KENNEY_CARS, KENNEY_COLORMAP } from './kenney-cars.js';
import { BUILDINGS, CAMPUS_FACILITIES, CAMPUS_LOCATIONS, CAMPUS_ROADS, DELIVERY_POINT, ENTRY_SIGN_POSITION, GAME_CONFIG, PARKING_AREAS, PLAYER_START, SHRINE_POSITIONS, SIGNAL_POSITIONS, TREE_SPAWNS } from './config.js';
import { CAMPUS_TREES, CAMPUS_LAND, CAMPUS_FEATURES, CAMPUS_ELEVATION } from './campus-data.js';
// Real terrain height (metres, relative to spawn) from the USGS NED grid.
export function heightAt(x, z) {
  const { step, minX, minZ, grid } = CAMPUS_ELEVATION;
  const fx = Math.max(0, Math.min(grid[0].length - 1.001, (x - minX) / step));
  const fz = Math.max(0, Math.min(grid.length - 1.001, (z - minZ) / step));
  const x0 = Math.floor(fx); const z0 = Math.floor(fz);
  const tx = fx - x0; const tz = fz - z0;
  const top = grid[z0][x0] * (1 - tx) + grid[z0][x0 + 1] * tx;
  const bottom = grid[z0 + 1][x0] * (1 - tx) + grid[z0 + 1][x0 + 1] * tx;
  return top * (1 - tz) + bottom * tz;
}


// Placement registry (actual spots used, for headless audit) + tagging.
let PLACEMENT = null;
let ENTRANCES = [];
let LAMP_POSITIONS = [];
let BANNER_LAMP_KEYS = new Set();
let CROSSINGS = [];
let HEDGE_SEGMENTS = [];
// Gameplay points no solid prop may block: the delivery ring stays fully
// clear (crossing bollards used to stand inside it), shrines/tree spawns/
// signals/player start keep a reachable clearing around them.
const GAMEPLAY_CLEAR = [
  { ...DELIVERY_POINT, r: 6.5 },
  { ...PLAYER_START, r: 3.5 },
  ...TREE_SPAWNS.map((p) => ({ ...p, r: 3.5 })),
  ...SHRINE_POSITIONS.map((p) => ({ ...p, r: 3.5 })),
  ...SIGNAL_POSITIONS.map((p) => ({ ...p, r: 3.5 })),
];
const clearOfGameplay = (x, z, extra = 0) => GAMEPLAY_CLEAR.every(
  (p) => Math.hypot(x - p.x, z - p.z) > p.r + extra,
);
const tag = (object, kind) => { object.userData.kind = kind; return object; };
// Terrain min/max sampled along a polyline of [x, z] points.
function terrainRange(points) {
  let min = Infinity; let max = -Infinity;
  const sample = (x, z) => { const h = heightAt(x, z); if (h < min) min = h; if (h > max) max = h; };
  for (let i = 0; i < points.length; i += 1) {
    sample(points[i][0], points[i][1]);
    if (i === 0) continue;
    const [ax, az] = points[i - 1]; const [bx, bz] = points[i];
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 4);
    for (let k = 1; k < steps; k += 1) sample(ax + (bx - ax) * k / steps, az + (bz - az) * k / steps);
  }
  return { min, max };
}
// Building floor level: lowest terrain on/inside the footprint, so a flat
// floor + foundation skirt meets the ground everywhere with no gap.
const buildingBaseCache = new Map();
function buildingBaseY(building) {
  if (!buildingBaseCache.has(building)) {
    let min = terrainRange([...building.poly, building.poly[0]]).min;
    const xs = building.poly.map((p) => p[0]); const zs = building.poly.map((p) => p[1]);
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += 8) {
      for (let z = Math.min(...zs); z <= Math.max(...zs); z += 8) {
        if (pointInPoly(x, z, building.poly)) min = Math.min(min, heightAt(x, z));
      }
    }
    buildingBaseCache.set(building, min);
  }
  return buildingBaseCache.get(building);
}
const polyAreaCache = new Map();
function polyArea(poly) {
  if (!polyAreaCache.has(poly)) {
    let a = 0;
    for (let i = 0; i < poly.length; i += 1) {
      const [x, z] = poly[i]; const [x2, z2] = poly[(i + 1) % poly.length];
      a += x * z2 - x2 * z;
    }
    polyAreaCache.set(poly, Math.abs(a / 2));
  }
  return polyAreaCache.get(poly);
}
// Roof/height overrides apply to the real building, not to small satellite
// fragments that share its name: a fragment qualifies only if it is at
// least 300 m2 or is the largest footprint carrying that name (Bock's
// split block is small but is the only Bock footprint).
function overrideApplies(building, namePart) {
  if (!building.name || !building.name.includes(namePart)) return false;
  if (polyArea(building.poly) >= 300) return true;
  return BUILDINGS.every((other) => other === building
    || !other.name.includes(namePart)
    || polyArea(other.poly) <= polyArea(building.poly));
}
function buildingHeight(building) {
  const override = HEIGHT_OVERRIDES.find(([n]) => overrideApplies(building, n));
  return override ? override[1] : building.h;
}
function roofOverrideFor(building) {
  return ROOF_OVERRIDES.find(([n]) => overrideApplies(building, n)) || null;
}
function buildingTopY(namePart) {
  const building = BUILDINGS.find((b) => b.name && b.name.includes(namePart));
  return building ? buildingBaseY(building) + buildingHeight(building) : heightAt(0, 0) + 12;
}
// Quaternion aligning an object's base to the terrain slope at (x, z).
function slopeQuaternion(x, z, heading) {
  const fx = Math.sin(heading); const fz = Math.cos(heading);
  const rx = Math.cos(heading); const rz = -Math.sin(heading);
  const dhF = (heightAt(x + fx * 2, z + fz * 2) - heightAt(x - fx * 2, z - fz * 2)) / 4;
  const dhR = (heightAt(x + rx * 2, z + rz * 2) - heightAt(x - rx * 2, z - rz * 2)) / 4;
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(-Math.atan(dhF), heading, Math.atan(dhR), 'YXZ'),
  );
}
// Distance beyond the nearest road/path edge (negative = on the surface).
const ROAD_SEGMENTS = [];
for (const road of CAMPUS_ROADS) {
  for (let i = 1; i < road.points.length; i += 1) {
    const ax = road.points[i - 1][0]; const az = road.points[i - 1][1];
    const bx = road.points[i][0]; const bz = road.points[i][1];
    ROAD_SEGMENTS.push({
      cls: road.cls, subtype: road.subtype, name: road.name, half: road.width / 2,
      ax, az, bx, bz,
      minX: Math.min(ax, bx), maxX: Math.max(ax, bx),
      minZ: Math.min(az, bz), maxZ: Math.max(az, bz),
    });
  }
}
function roadEdgeDistance(x, z, filter = () => true) {
  let best = Infinity;
  for (const seg of ROAD_SEGMENTS) {
    if (!filter(seg)) continue;
    if (x < seg.minX - seg.half - 8 || x > seg.maxX + seg.half + 8
      || z < seg.minZ - seg.half - 8 || z > seg.maxZ + seg.half + 8) continue;
    const dx = seg.bx - seg.ax; const dz = seg.bz - seg.az;
    const len2 = dx * dx + dz * dz || 1;
    let t = ((x - seg.ax) * dx + (z - seg.az) * dz) / len2;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (seg.ax + t * dx), z - (seg.az + t * dz)) - seg.half;
    if (d < best) best = d;
  }
  return best;
}
// Nearest road/path edge with its class, for entrance scoring (a footway
// at the door is good; a carriageway at the door is not).
function nearestRoad(x, z) {
  let best = { d: Infinity, cls: null, name: null };
  for (const seg of ROAD_SEGMENTS) {
    if (seg.subtype === 'rail') continue;
    if (x < seg.minX - seg.half - 30 || x > seg.maxX + seg.half + 30
      || z < seg.minZ - seg.half - 30 || z > seg.maxZ + seg.half + 30) continue;
    const dx = seg.bx - seg.ax; const dz = seg.bz - seg.az;
    let t = ((x - seg.ax) * dx + (z - seg.az) * dz) / ((dx * dx + dz * dz) || 1);
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (seg.ax + t * dx), z - (seg.az + t * dz)) - seg.half;
    if (d < best.d) best = { d, cls: seg.cls, name: seg.name };
  }
  return best;
}
// Treated intersections (shared nodes of differently-named streets),
// computed once and shared by dash masking, curb gaps and the detail
// pass so all three agree on where junctions are. University Avenue
// (unclassified in the data) is included since v0.35.0: its Maumee/Gale
// junctions previously got no treatment at all.
let INTERSECTIONS_CACHE = null;
function computeIntersections() {
  if (INTERSECTIONS_CACHE) return INTERSECTIONS_CACHE;
  const streets = CAMPUS_ROADS.filter(
    (r) => ['primary', 'residential', 'tertiary', 'unclassified'].includes(r.cls),
  );
  const nodes = new Map();
  for (const road of streets) {
    road.points.forEach(([x, z], i) => {
      const key = `${Math.round(x * 2)},${Math.round(z * 2)}`;
      if (!nodes.has(key)) nodes.set(key, { x, z, arms: [] });
      for (const other of [road.points[i - 1], road.points[i + 1]]) {
        if (!other) continue;
        const dx = other[0] - x; const dz = other[1] - z;
        const dl = Math.hypot(dx, dz);
        if (dl < 4) continue;
        nodes.get(key).arms.push({
          name: road.name, width: road.width, dx: dx / dl, dz: dz / dl,
        });
      }
    });
  }
  const intersections = [];
  for (const node of nodes.values()) {
    const names = new Set(node.arms.map((a) => a.name).filter(Boolean));
    if (names.size < 2 || node.arms.length < 3) continue;
    if (inAnyBuilding(node.x, node.z)) continue;
    if (intersections.some(([px, pz]) => Math.hypot(px - node.x, pz - node.z) < 30)) continue;
    const arms = [];
    for (const arm of node.arms) {
      if (!arms.some((a) => a.dx * arm.dx + a.dz * arm.dz > 0.92)) arms.push(arm);
    }
    if (arms.length < 3) continue;
    intersections.push([node.x, node.z, arms]);
    if (intersections.length >= 44) break;
  }
  INTERSECTIONS_CACHE = intersections;
  return intersections;
}
const polyBoxOf = (poly) => {
  const xs = poly.map((q) => q[0]); const zs = poly.map((q) => q[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
};
const BUILDING_BOXES = BUILDINGS.map((b) => ({ poly: b.poly, box: polyBoxOf(b.poly) }));
const inAnyBuilding = (x, z) => BUILDING_BOXES.some(({ poly, box }) => (
  x >= box[0] && x <= box[1] && z >= box[2] && z <= box[3] && pointInPoly(x, z, poly)
));
const LAND_BOXES_EARLY = CAMPUS_LAND.map((l) => ({ kind: l.kind, poly: l.poly, box: polyBoxOf(l.poly) }));
const inLandKind = (x, z, kind) => LAND_BOXES_EARLY.some(({ kind: k, poly, box }) => (
  k === kind && x >= box[0] && x <= box[1] && z >= box[2] && z <= box[3] && pointInPoly(x, z, poly)
));
// Triangulated polygon draped per-vertex onto terrain, subdivided so no
// triangle edge exceeds maxEdge (interior follows slopes, not just rim).
function drapedPolygonGeometry(poly, holes = [], offset = 0.03, maxEdge = 8) {
  const contour = poly.map(([x, z]) => new THREE.Vector2(x, -z));
  const holePts = holes.map((hole) => hole.map(([x, z]) => new THREE.Vector2(x, -z)));
  const faces = THREE.ShapeUtils.triangulateShape(contour, holePts);
  const pts = [...contour, ...holePts.flat()];
  const verts = []; const uvs = []; const index = [];
  const cache = new Map();
  const vertex = (x, z) => {
    const key = `${Math.round(x * 100)},${Math.round(z * 100)}`;
    if (!cache.has(key)) {
      cache.set(key, verts.length / 3);
      verts.push(x, heightAt(x, z) + offset, z);
      uvs.push(x, -z);
    }
    return cache.get(key);
  };
  const emit = (a, b, c) => {
    const maxD = Math.max(
      Math.hypot(a[0] - b[0], a[1] - b[1]),
      Math.hypot(b[0] - c[0], b[1] - c[1]),
      Math.hypot(a[0] - c[0], a[1] - c[1]),
    );
    if (maxD <= maxEdge) { index.push(vertex(...a), vertex(...c), vertex(...b)); return; }
    const ab = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const bc = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
    const ac = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
    emit(a, ab, ac); emit(ab, b, bc); emit(ac, bc, c); emit(ab, bc, ac);
  };
  for (const [a, b, c] of faces) {
    emit([pts[a].x, -pts[a].y], [pts[b].x, -pts[b].y], [pts[c].x, -pts[c].y]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}
// Flat plane (tennis court, allee, pitch line...) subdivided + draped.
// Mesh must be positioned at (cx, 0, cz) with rotation.y = rotY, noDrape.
function drapedPlaneGeometry(width, depth, cx, cz, offset = 0.05, rotY = 0) {
  const geo = new THREE.PlaneGeometry(
    width, depth, Math.max(1, Math.ceil(width / 4)), Math.max(1, Math.ceil(depth / 4)),
  );
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const cos = Math.cos(rotY); const sin = Math.sin(rotY);
  for (let i = 0; i < pos.count; i += 1) {
    const lx = pos.getX(i); const lz = pos.getZ(i);
    pos.setY(i, heightAt(cx + lx * cos + lz * sin, cz - lx * sin + lz * cos) + offset);
  }
  geo.computeVertexNormals();
  return geo;
}
function addDrapedPlane(scene, width, depth, cx, cz, material, offset, rotY, kind) {
  const mesh = new THREE.Mesh(drapedPlaneGeometry(width, depth, cx, cz, offset, rotY), material);
  mesh.position.set(cx, 0, cz);
  mesh.rotation.y = rotY;
  mesh.userData.noDrape = true;
  mesh.receiveShadow = true;
  tag(mesh, kind);
  scene.add(mesh);
  return mesh;
}

// Circle colliders for everything solid that is not a building: cars, trees,
// lamps, signs, hedges, posts, fountain... The player bumps into all of it.
let PROP_COLLIDERS = [];
const addCollider = (x, z, r) => PROP_COLLIDERS.push({ x, z, r });
const mat = (color, options = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.88, ...options });

// v0.5.0 "look like the real campus" pass. True scale: 1 unit = 1 metre.
// Geometry is real (footprints, roads, paths, parking, pitches, golf, water);
// appearance is modelled from Street View reference notes (May/Sep 2023 imagery
// observed as notes only — no Google imagery is used as a texture) plus common-
// sense campus decoration: street-name signs, lamps with navy banners, hedges,
// parked cars, fences, goals, wreaths and string lights.

export const PALETTES = {
  // Colours modelled from Trine's official illustrated campus map
  // (map.trine.edu, observed as reference notes): orange-red brick, sage
  // patinated-copper roofs on the historic core, taupe/charcoal/white flat
  // roofs on modern blocks, grey-brown residence roofs, white athletics roofs.
  // Roof nominals are pre-compensated for roofMat's tint (x1.32 over the
  // mid-grey shingle map): sage nominal #a7c5b5 renders as the illustrated
  // map's #8fa998; charcoal/taupe nominals render at their named values.
  Academic: { wall: '#b65a4a', roof: '#a7c5b5', style: 'brick' },
  Administrative: { wall: '#b65a4a', roof: '#a7c5b5', style: 'brick' },
  Athletics: { wall: '#d8c3a5', roof: '#f0efe8', style: 'panel' },
  'Student Life and Dining': { wall: '#b65a4a', roof: '#6a5f57', style: 'brick' },
  'Student Residences': { wall: '#bc6f52', roof: '#7d736b', style: 'residence' },
  'Guest Housing': { wall: '#c9b8a4', roof: '#7d736b', style: 'residence' },
  Engineering: { wall: '#c9bba8', roof: '#454b52', style: 'glass' },
  'Health and Services': { wall: '#b65a4a', roof: '#7d736b', style: 'brick' },
  '': { wall: '#b8a894', roof: '#7d736b', style: 'panel' },
};
// Per-building roof treatment as drawn on the illustrated map:
// [name match, roof colour, 'pitched' | 'flat']
export const ROOF_OVERRIDES = [
  ['Best Hall', '#ecdec9', 'flat'], // taupe, tint-compensated
  ['James University Center', '#f2f0e9', 'flat'],
  ['Thunder Ice Arena', '#d7ecfe', 'flat'], // renders pale blue-grey #b9cbd6
  ['Hershey Hall', '#454b52', 'flat'], // charcoal, tint-compensated
  ['Fabiani Hall', '#6a5f57', 'pitched'],
  ['MTI Center', '#edede6', 'gable'], // white gable, not hip
  ['Athletic and Recreation Center', '#f4f4f0', 'flat'], // barrel sits on cap
  ['Sponsel', '#454b52', 'pitched'],
  ['Bock Center', '#f2f0e9', 'flat'], // white
  ['Steel Dynamics Inc. Center', '#eadac8', 'flat'], // taupe, tint-compensated
  ['Pellegrino', '#eadac8', 'flat'],
  ['T. Furth Center', '#abc8ba', 'pitched'],
  ['Forman Hall', '#a7c5b5', 'pitched'], // renders sage #8fa998
];
export const HEIGHT_OVERRIDES = [
  ['James University Center', 11], ['Forman Hall', 10], ['Best Hall', 12],
  ['T. Furth Center', 12], ['Thunder Ice Arena', 15], ['MTI Center', 14],
  ['Athletic and Recreation Center', 16], ['Hershey Hall', 10], ['Fabiani Hall', 12],
  ['Reiners Hall', 8.5], ['Taylor Hall', 9.5], ['Ford Hall', 11],
];
const PITCHED = new Set(['Academic', 'Administrative', 'Student Residences', 'Guest Housing', 'Student Life and Dining', 'Health and Services']);

// ---------- procedural textures ----------
// Materials pass: higher-res PBR-ish canvas surfaces. Each surface gets a
// colour map plus bump/roughness maps derived from the same drawing (facades
// draw all four passes explicitly so glass stays smooth and recessed).
// Drawing is seeded (identical every load, passes stay aligned) and wrapped
// at the tile edges, so repeats have no seams. Anisotropy 16 is the desktop
// WebGL maximum; three clamps it to the GPU limit, keeping ground detail
// sharp at grazing angles from player height.
const rng = (seed) => () => {
  seed |= 0; seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const makeCanvas = (size) => {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  return c;
};
function texFrom(canvas, repeatX = 1, repeatY = 1, srgb = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  return tex;
}
const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
const shade = (hex, f, warm = 0) => {
  const [r, g, b] = hexRgb(hex);
  return `rgb(${clamp255(r * f + warm)},${clamp255(g * f)},${clamp255(b * f - warm)})`;
};
const mixHex = (a, b, t) => {
  const ca = hexRgb(a); const cb = hexRgb(b);
  return `rgb(${ca.map((v, i) => clamp255(v + (cb[i] - v) * t)).join(',')})`;
};
// Run a draw callback at all 9 wrap offsets so shapes crossing an edge
// reappear on the opposite side: seamless tiling.
const wrapped = (g, s, fn) => {
  for (const dx of [-s, 0, s]) {
    for (const dy of [-s, 0, s]) {
      g.save(); g.translate(dx, dy); fn(); g.restore();
    }
  }
};
// Batched speckle dots (aggregate, grain, salt) in one path per offset.
function speckle(g, s, rand, n, style, rMin, rMax) {
  const dots = [];
  for (let i = 0; i < n; i += 1) {
    dots.push([rand() * s, rand() * s, rMin + rand() * (rMax - rMin)]);
  }
  g.fillStyle = style;
  wrapped(g, s, () => {
    g.beginPath();
    for (const [x, y, r] of dots) g.rect(x, y, r, r);
    g.fill();
  });
}
// Soft tonal blotches (wear, stains, snow dusting, moss).
function blotches(g, s, rand, n, style, rMin, rMax) {
  const spots = [];
  for (let i = 0; i < n; i += 1) {
    spots.push([rand() * s, rand() * s, rMin + rand() * (rMax - rMin), rand() * 3]);
  }
  g.fillStyle = style;
  wrapped(g, s, () => {
    for (const [x, y, r, rot] of spots) {
      g.beginPath(); g.ellipse(x, y, r, r * 0.45, rot, 0, 7); g.fill();
    }
  });
}
// Jagged hairline cracks.
function cracks(g, s, rand, n, style, width) {
  const lines = [];
  for (let i = 0; i < n; i += 1) {
    let x = rand() * s; let y = rand() * s;
    const pts = [[x, y]];
    for (let k = 0; k < 6; k += 1) {
      x += (rand() - 0.5) * s * 0.14; y += (rand() - 0.5) * s * 0.14;
      pts.push([x, y]);
    }
    lines.push(pts);
  }
  g.strokeStyle = style; g.lineWidth = width;
  wrapped(g, s, () => {
    for (const pts of lines) {
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
  });
}
// Grayscale map derived from the colour canvas luminance at lower res:
// bump (dark = recessed: mortar, joints, cracks) or roughness.
function deriveCanvas(source, size, fn) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  g.drawImage(source, 0, 0, size, size);
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    const v = clamp255(fn(lum));
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}
// One surface = 1024 colour + 256 bump + 256 roughness (bump/rough are
// low-frequency, so quarter res keeps GPU memory in check).
function surfaceMaps(size, repeatX, repeatY, draw, roughFn) {
  const canvas = makeCanvas(size);
  draw(canvas.getContext('2d'), size);
  return {
    map: texFrom(canvas, repeatX, repeatY),
    bumpMap: texFrom(deriveCanvas(canvas, 256, (lum) => 36 + lum * 184), repeatX, repeatY, false),
    roughnessMap: texFrom(deriveCanvas(canvas, 256, roughFn), repeatX, repeatY, false),
  };
}
const cloneMaps = (maps, repeatX, repeatY) => Object.fromEntries(
  Object.entries(maps).map(([key, tex]) => {
    const clone = tex.clone();
    clone.repeat.set(repeatX, repeatY);
    clone.needsUpdate = true;
    return [key, clone];
  }),
);

// Grass drawing shared by the base ground (full colour) and the land-kind
// grass (pale sage map tinted per kind by material colour, so one texture
// set serves every green). Winter grass stays GREEN first: only a light
// snow dusting, never a white blanket.
function drawGrass(g, s, rand, pal, stripes) {
  g.fillStyle = pal.base; g.fillRect(0, 0, s, s);
  blotches(g, s, rand, 42, pal.darkPatch, s * 0.05, s * 0.13);
  blotches(g, s, rand, 34, pal.lightPatch, s * 0.04, s * 0.1);
  blotches(g, s, rand, 16, pal.earth, s * 0.02, s * 0.055);
  blotches(g, s, rand, 26, pal.snow, s * 0.03, s * 0.09);
  if (stripes) { // faint mow stripes; integer count tiles seamlessly
    for (let i = 0; i < 8; i += 1) {
      g.fillStyle = i % 2 ? 'rgba(255,255,240,0.04)' : 'rgba(24,44,24,0.045)';
      g.fillRect(0, i * s / 8, s, s / 8);
    }
  }
  // Individual blades, batched by tone.
  for (const style of [pal.bladeDark, pal.bladeLight]) {
    const blades = [];
    for (let i = 0; i < 3400; i += 1) {
      blades.push([rand() * s, rand() * s, (rand() - 0.5) * 4, 3 + rand() * 5]);
    }
    g.strokeStyle = style; g.lineWidth = 1.6;
    wrapped(g, s, () => {
      g.beginPath();
      for (const [x, y, lean, len] of blades) {
        g.moveTo(x, y); g.lineTo(x + lean, y - len);
      }
      g.stroke();
    });
  }
  speckle(g, s, rand, 2600, pal.grain, 1, 2.2);
}
export const GROUND_PAL = {
  // Winterised illustrated-map grass (map #7dbe5f-#8ccb6e pulled down for
  // winter light; was olive #5f7f4a at half the reference luminance).
  base: '#719c5d', darkPatch: 'rgba(44,66,34,0.16)', lightPatch: 'rgba(148,174,104,0.13)',
  earth: 'rgba(120,102,64,0.10)', snow: 'rgba(237,242,247,0.13)',
  bladeDark: 'rgba(62,92,48,0.45)', bladeLight: 'rgba(168,198,128,0.45)',
  grain: 'rgba(30,48,26,0.18)',
};
const GRASS_PAL = { // pale, for material-colour tinting per land kind
  base: '#aebc96', darkPatch: 'rgba(112,134,84,0.20)', lightPatch: 'rgba(198,212,170,0.18)',
  earth: 'rgba(170,152,112,0.12)', snow: 'rgba(234,240,226,0.14)',
  bladeDark: 'rgba(92,114,66,0.55)', bladeLight: 'rgba(208,224,178,0.5)',
  grain: 'rgba(84,104,60,0.18)',
};
// Base ground plane UVs are 0..1 over 1280x1072 m: repeat keeps one tile
// per ~14 m (1024 px => ~72 px/m at player height).
let groundSurface = null;
const groundMat = () => {
  if (!groundSurface) {
    groundSurface = surfaceMaps(1024, 90, 76,
      (g, s) => drawGrass(g, s, rng(101), GROUND_PAL, true),
      (lum) => 238 + lum * 17);
  }
  return new THREE.MeshStandardMaterial({ ...groundSurface, roughness: 1, bumpScale: 0.12 });
};
// Land polygons carry metre UVs: repeat 0.08 = one tile per 12.5 m.
let grassSurface = null;
const grassMat = (base) => {
  if (!grassSurface) {
    grassSurface = surfaceMaps(1024, 0.08, 0.08,
      (g, s) => drawGrass(g, s, rng(202), GRASS_PAL, false),
      (lum) => 238 + lum * 17);
  }
  // Tint compensates the pale map so the result lands near the kind colour.
  const color = new THREE.Color(base).multiplyScalar(2.1);
  return new THREE.MeshStandardMaterial({
    ...grassSurface, color, roughness: 1, bumpScale: 0.1, side: THREE.DoubleSide,
  });
};

// Asphalt: grey aggregate, tar patches/seams, cracks, oil stains, road salt.
// Road ribbons have UV u across the width, v = distance/9, so one tile is
// road-width x 9 m; parking polygons have metre UVs and clone the same
// canvases at repeat 1/9 for the same 9 m tile (previously parking tiled
// every 1 m). Dark tar/oil reads smoother in the roughness map.
// Roads and parking are different greys on the illustrated map (light-grey
// roads #8b949a, mid-grey parking #7e868c); one texture recipe, two bases.
const asphaltSurfaces = new Map();
const getAsphalt = (base = '#8b949a') => {
  if (!asphaltSurfaces.has(base)) {
    asphaltSurfaces.set(base, surfaceMaps(1024, 1, 1, (g, s) => {
      const rand = rng(303);
      g.fillStyle = base; g.fillRect(0, 0, s, s);
      blotches(g, s, rand, 14, 'rgba(52,58,64,0.06)', s * 0.06, s * 0.16);
      blotches(g, s, rand, 12, 'rgba(150,158,164,0.05)', s * 0.05, s * 0.12);
      blotches(g, s, rand, 4, 'rgba(34,38,42,0.05)', s * 0.03, s * 0.07); // oil
      // Faint wheel-track polishing.
      for (const fx of [0.27, 0.73]) {
        g.fillStyle = 'rgba(40,46,52,0.07)';
        g.fillRect(s * (fx - 0.09), 0, s * 0.18, s);
      }
      // Tar repair patches.
      for (let i = 0; i < 3; i += 1) {
        const x = rand() * s; const y = rand() * s;
        const w = s * (0.1 + rand() * 0.2); const h = s * (0.07 + rand() * 0.13);
        const rot = (rand() - 0.5) * 0.24;
        g.fillStyle = `rgba(38,44,48,${0.07 + rand() * 0.05})`;
        wrapped(g, s, () => {
          g.save(); g.translate(x, y); g.rotate(rot); g.fillRect(-w / 2, -h / 2, w, h); g.restore();
        });
      }
      cracks(g, s, rand, 4, 'rgba(22,26,30,0.18)', 1.2);
      // Transverse expansion seam at the tile edge (every 9 m on roads).
      g.fillStyle = 'rgba(24,28,32,0.22)'; g.fillRect(0, 0, s, 3);
      g.fillStyle = 'rgba(190,198,204,0.25)'; g.fillRect(0, 4, s, 2);
      speckle(g, s, rand, 5200, 'rgba(196,204,210,0.10)', 1, 2.6); // pale aggregate
      speckle(g, s, rand, 5200, 'rgba(30,36,42,0.10)', 1, 2.6); // dark aggregate
      speckle(g, s, rand, 900, 'rgba(232,238,240,0.16)', 1, 2); // road salt
    }, (lum) => 196 + lum * 59));
  }
  return asphaltSurfaces.get(base);
};
const asphaltMat = () => new THREE.MeshStandardMaterial({
  ...getAsphalt('#5d666d'), roughness: 0.82, bumpScale: 0.14, side: THREE.DoubleSide,
});
const parkingMat = () => new THREE.MeshStandardMaterial({
  ...cloneMaps(getAsphalt('#7e868c'), 1 / 9, 1 / 9), roughness: 1, bumpScale: 0.14, side: THREE.DoubleSide,
});

// Cream concrete paths: 2x2 slabs per tile. Path ribbons are ~2.6 m wide
// with v = distance/9, so repeatY 3.5 makes slabs ~1.3 m square.
let concreteSurface = null;
const concreteMat = () => {
  if (!concreteSurface) {
    concreteSurface = surfaceMaps(1024, 1, 3.5, (g, s) => {
      const rand = rng(404);
      g.fillStyle = '#e9e4d6'; g.fillRect(0, 0, s, s);
      for (let i = 0; i < 2; i += 1) { // per-slab tint drift
        for (let j = 0; j < 2; j += 1) {
          g.fillStyle = `rgba(${rand() > 0.5 ? '255,250,236' : '168,158,134'},${0.05 + rand() * 0.06})`;
          g.fillRect(i * s / 2, j * s / 2, s / 2, s / 2);
        }
      }
      blotches(g, s, rand, 22, 'rgba(112,104,86,0.10)', s * 0.04, s * 0.11);
      blotches(g, s, rand, 14, 'rgba(240,244,238,0.12)', s * 0.03, s * 0.08); // snow dust
      cracks(g, s, rand, 5, 'rgba(96,92,80,0.4)', 1.6);
      speckle(g, s, rand, 4200, 'rgba(120,112,94,0.16)', 1, 2.2);
      speckle(g, s, rand, 3000, 'rgba(255,252,242,0.18)', 1, 2);
      // Expansion joints: dark groove + light bevel, on slab boundaries.
      for (const v of [0, s / 2]) {
        g.fillStyle = 'rgba(92,90,80,0.55)';
        g.fillRect(v - 3, 0, 6, s); g.fillRect(0, v - 3, s, 6);
        g.fillStyle = 'rgba(255,252,240,0.45)';
        g.fillRect(v + 3, 0, 2, s); g.fillRect(0, v + 3, s, 2);
      }
    }, (lum) => 222 + lum * 33);
  }
  return new THREE.MeshStandardMaterial({
    ...concreteSurface, roughness: 1, bumpScale: 0.1, side: THREE.DoubleSide,
  });
};

// Roofs: one neutral shingle/membrane texture tinted by each roof colour
// (sage copper, charcoal, taupe, snow-white athletics). Roof UVs are in
// metres (shape/extrude caps), so repeat 0.22 = one tile per ~4.5 m and a
// shingle course reads ~0.28 m. Map is mid-grey, so even white roofs land
// near #e2e2de after tinting: bright, never blinding.
let roofSurface = null;
const roofMats = new Map();
function roofMat(color, side) {
  const key = `${color}|${side || ''}`;
  if (!roofMats.has(key)) {
    if (!roofSurface) {
      roofSurface = surfaceMaps(512, 0.22, 0.22, (g, s) => {
        const rand = rng(505);
        g.fillStyle = '#c2c2be'; g.fillRect(0, 0, s, s);
        const rowH = s / 16;
        for (let row = 0; row < 16; row += 1) {
          g.fillStyle = `rgba(${row % 2 ? '255,255,252' : '96,100,98'},${0.05 + rand() * 0.05})`;
          g.fillRect(0, row * rowH, s, rowH);
          g.fillStyle = 'rgba(58,60,58,0.38)'; // course shadow line
          g.fillRect(0, (row + 1) * rowH - 3, s, 3);
          g.fillStyle = 'rgba(255,255,250,0.20)';
          g.fillRect(0, row * rowH, s, 2);
          g.fillStyle = 'rgba(70,72,70,0.30)'; // staggered tab seams
          for (let x = (row % 2) * s / 16; x < s; x += s / 8) {
            g.fillRect(x, row * rowH, 2, rowH);
          }
        }
        blotches(g, s, rand, 18, 'rgba(240,244,242,0.20)', s * 0.05, s * 0.13); // snow
        blotches(g, s, rand, 12, 'rgba(74,82,72,0.10)', s * 0.04, s * 0.1); // grime
        speckle(g, s, rand, 4200, 'rgba(70,74,72,0.16)', 1, 2);
        speckle(g, s, rand, 2600, 'rgba(250,250,246,0.16)', 1, 2);
      }, (lum) => 200 + lum * 55);
    }
    roofMats.set(key, new THREE.MeshStandardMaterial({
      ...roofSurface,
      color: new THREE.Color(color).multiplyScalar(1.32),
      roughness: 1, bumpScale: 0.16, ...(side ? { side } : {}),
    }));
  }
  return roofMats.get(key);
}

// Facade tile = 4 windows wide, 2 floors. ExtrudeGeometry wall UVs are in
// metres, so repeat maps one tile per 13 m horizontally and 7.2 m
// vertically. Brick courses are true scale (0.217 m bricks, 0.08 m courses
// with per-brick tone variation); windows keep the established layout.
// Four passes (colour / emissive / bump / roughness) share one seeded draw
// so they align; bump+roughness+emissive depend only on style and are
// shared across wall colours, and colour maps are cached per wall+style
// (16 building material sets previously duplicated 6 unique facades).
const FACADE_SEEDS = { brick: 11, residence: 23, panel: 37, glass: 41 };
function drawFacade(g, s, base, style, mode) {
  const rand = rng(FACADE_SEEDS[style] || 7);
  const F = (color, bump, rough, emissive = '#000000') => (
    mode === 'color' ? color : mode === 'bump' ? bump : mode === 'rough' ? rough : emissive
  );
  const CLEAR = 'rgba(0,0,0,0)';
  g.fillStyle = F(base, '#828282', '#ebebeb'); g.fillRect(0, 0, s, s);
  if (style === 'brick' || style === 'residence') {
    g.fillStyle = F(mixHex(base, '#cfc4b2', 0.55), '#5c5c5c', '#f2f2f2');
    g.fillRect(0, 0, s, s); // mortar bed
    const bw = s / 60; const bh = s / 90; const gap = Math.max(1, s / 680);
    for (let row = 0; row < 90; row += 1) {
      const offset = (row % 2) * bw / 2;
      for (let col = -1; col < 61; col += 1) {
        const tone = rand(); const warm = (rand() - 0.5) * 14;
        const f = tone < 0.06 ? 0.80 : tone > 0.94 ? 1.13 : 0.88 + tone * 0.24;
        g.fillStyle = F(shade(base, f, warm), `rgb(${132 + tone * 22},${132 + tone * 22},${132 + tone * 22})`, '#e8e8e8');
        g.fillRect(col * bw + offset + gap / 2, row * bh + gap / 2, bw - gap, bh - gap);
      }
    }
  } else if (style === 'panel') {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 2; j += 1) {
        const tone = rand();
        g.fillStyle = F(shade(base, 0.95 + tone * 0.09), '#868686', '#d4d4d4');
        g.fillRect(i * s / 6, j * s / 2, s / 6, s / 2);
      }
    }
    g.fillStyle = F('rgba(70,74,76,0.55)', '#4a4a4a', '#e2e2e2');
    for (let i = 0; i <= 6; i += 1) g.fillRect(i * s / 6 - 1.5, 0, 3, s);
    g.fillRect(0, s / 2 - 1.5, s, 3);
  } else if (style === 'glass') {
    // Real curtain-wall glazing: blue-grey panes, white mullions, brick
    // piers every third bay (Best Hall / James UC / Bock / SDI). The detail
    // pass skips punched windows on glassy buildings, so the texture must
    // carry the glass itself (v0.30 audit: glass facades had no glass).
    g.fillStyle = F('#e8e6e0', '#a8a8a8', '#c8c8c8');
    g.fillRect(0, 0, s, s); // white mullion field
    for (let i = 0; i < 12; i += 1) {
      for (let j = 0; j < 8; j += 1) {
        const tone = rand();
        const lit = tone > 0.78;
        g.fillStyle = F(lit ? '#c9a86a' : ['#3d5a6b', '#46687c', '#35505f', '#52788c'][Math.floor(tone * 4) % 4],
          '#464646', '#3c3c3c', lit ? '#8a6a34' : '#0e161c');
        g.fillRect(i * s / 12 + 3, j * s / 8 + 3, s / 12 - 6, s / 8 - 6);
        if (mode === 'color' && !lit) {
          g.fillStyle = 'rgba(215,232,240,0.22)';
          g.beginPath();
          g.moveTo(i * s / 12 + 6, (j + 1) * s / 8 - 6);
          g.lineTo(i * s / 12 + s / 24, j * s / 8 + 6);
          g.lineTo(i * s / 12 + s / 24 + 14, j * s / 8 + 6);
          g.lineTo(i * s / 12 + 20, (j + 1) * s / 8 - 6);
          g.closePath(); g.fill();
        }
      }
    }
    // Red-brick piers every third bay + grey metal band at the top.
    g.fillStyle = F('#a34d3d', '#7a7a7a', '#e8e8e8');
    for (let i = 0; i <= 12; i += 3) g.fillRect(i * s / 12 - s / 48, 0, s / 24, s);
    g.fillStyle = F('#8b949a', '#8a8a8a', '#b8b8b8');
    g.fillRect(0, 0, s, s / 16);
  }
  // Windows + trim in the established 256-unit design space.
  g.save(); g.scale(s / 256, s / 256);
  if (style === 'brick' || style === 'residence') {
    g.fillStyle = F('rgba(242,236,224,0.92)', '#b4b4b4', '#c8c8c8');
    g.fillRect(0, 0, 256, 8); // cornice band
    g.fillStyle = F('rgba(70,45,35,0.55)', '#6e6e6e', '#ececec');
    g.fillRect(0, 246, 256, 10); // base band
  }
  // Windows are NOT drawn in the texture anymore (v0.26.0): texture windows
  // + instanced overlay frames were two misaligned systems = windows on
  // top of windows. The instanced overlay is the single window system.
  for (let floor = 0; floor < 0; floor += 1) {
    for (let i = 0; i < 4; i += 1) {
      const x = 18 + i * 62; const y = 34 + floor * 118;
      const seed = i * 7 + floor * 13;
      const lit = seed % 5 < 2;
      const tone = seed % 3;
      if (style === 'glass') {
        g.fillStyle = F(
          lit ? ['#8aa2ac', '#7d94a0', '#93a8ae'][tone] : ['#39545e', '#2f4854', '#435f6a'][tone],
          '#464646', '#3c3c3c',
          lit ? ['#8a6a34', '#a67c3a', '#75582c'][tone] : '#10181c',
        );
        g.fillRect(x - 13, y - 20, 60, 96);
        if (mode === 'color' && !lit) { // diagonal sky reflection
          g.fillStyle = 'rgba(210,228,236,0.28)';
          g.beginPath(); g.moveTo(x - 13, y + 40); g.lineTo(x + 20, y - 20);
          g.lineTo(x + 36, y - 20); g.lineTo(x + 3, y + 40); g.closePath(); g.fill();
        }
        g.strokeStyle = F('rgba(238,242,240,0.95)', '#b8b8b8', '#a8a8a8', CLEAR);
        g.lineWidth = 3; g.strokeRect(x - 13, y - 20, 60, 96);
        g.beginPath(); g.moveTo(x + 17, y - 20); g.lineTo(x + 17, y + 76); g.stroke();
        g.beginPath(); g.moveTo(x - 13, y + 28); g.lineTo(x + 47, y + 28); g.stroke();
      } else {
        // Recess shadow, stone surround, lintel and sill.
        g.fillStyle = F('rgba(30,22,18,0.35)', 'rgba(70,70,70,0.7)', CLEAR, CLEAR);
        g.fillRect(x - 1, y - 1, 40, 66);
        g.fillStyle = F('#ece4d4', '#acacac', '#c4c4c4', CLEAR);
        g.fillRect(x - 4, y - 4, 40, 66);
        g.fillStyle = F('#f4ecd9', '#bcbcbc', '#bebebe', CLEAR);
        g.fillRect(x - 7, y - 9, 46, 6);
        g.fillStyle = F('#d9cfb6', '#b0b0b0', '#c8c8c8', CLEAR);
        g.fillRect(x - 7, y + 62, 46, 6);
        g.fillStyle = F('rgba(60,48,38,0.18)', CLEAR, CLEAR, CLEAR); // grime under sill
        g.fillRect(x - 5, y + 68, 42, 9);
        let glassFill = F(
          lit ? ['#e3c07e', '#eec98c', '#d8b26c'][tone] : ['#2f424c', '#26363f', '#3a4f5a'][tone],
          '#3e3e3e', '#484848',
          lit ? ['#c99a4e', '#e0aa54', '#b8893e'][tone] : '#000000',
        );
        if (mode === 'color') { // vertical sky gradient on the glass
          const grad = g.createLinearGradient(x, y, x, y + 58);
          grad.addColorStop(0, lit ? '#f2d49a' : '#4d6672');
          grad.addColorStop(0.45, glassFill);
          grad.addColorStop(1, lit ? '#d9ae62' : '#22313a');
          glassFill = grad;
        }
        g.fillStyle = glassFill;
        const arched = style === 'brick' && floor === 0;
        g.beginPath();
        if (arched) {
          g.moveTo(x, y + 58); g.lineTo(x, y + 14);
          g.arc(x + 16, y + 14, 16, Math.PI, 0); g.lineTo(x + 32, y + 58);
        } else g.rect(x, y, 32, 58);
        g.closePath(); g.fill();
        g.strokeStyle = F('rgba(236,228,212,0.95)', '#a8a8a8', '#b4b4b4', CLEAR);
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(x + 16, y); g.lineTo(x + 16, y + 58); g.stroke();
        g.beginPath(); g.moveTo(x, y + 29); g.lineTo(x + 32, y + 29); g.stroke();
        if (seed % 4 === 1) { // venetian blinds, half drawn
          g.strokeStyle = F('rgba(240,238,230,0.65)', '#8a8a8a', '#c0c0c0', CLEAR);
          g.lineWidth = 1.6;
          for (let by = y + 4; by < y + 34; by += 5) {
            g.beginPath(); g.moveTo(x + 2, by); g.lineTo(x + 30, by); g.stroke();
          }
        } else if (seed % 4 === 3) { // curtain on one side
          g.fillStyle = F('rgba(238,230,214,0.8)', '#909090', '#c8c8c8', CLEAR);
          g.fillRect(x + 2, y + 2, 11, 54);
        }
        if (style === 'residence') {
          g.fillStyle = F('#f2efe6', '#a4a4a4', '#c0c0c0', CLEAR);
          g.fillRect(x - 10, y, 6, 58); g.fillRect(x + 36, y, 6, 58);
        }
      }
    }
  }
  g.restore();
  // Weathering grain over everything (same seeded sequence in every pass).
  speckle(g, s, rand, 1800,
    F('rgba(40,32,26,0.10)', 'rgba(104,104,104,0.35)', 'rgba(246,246,246,0.30)', CLEAR),
    1, 2.4);
  blotches(g, s, rand, 10,
    F('rgba(52,44,36,0.07)', 'rgba(116,116,116,0.25)', 'rgba(240,240,240,0.25)', CLEAR),
    s * 0.04, s * 0.1);
}
const facadeColorMaps = new Map();
const facadeAuxMaps = new Map();
function facadeMaps(base, style) {
  const colorKey = `${base}|${style}`;
  if (!facadeColorMaps.has(colorKey)) {
    const canvas = makeCanvas(1024);
    drawFacade(canvas.getContext('2d'), 1024, base, style, 'color');
    facadeColorMaps.set(colorKey, texFrom(canvas, 1 / 13, 1 / 7.2));
  }
  if (!facadeAuxMaps.has(style)) {
    const pass = (size, mode, srgb) => {
      const canvas = makeCanvas(size);
      drawFacade(canvas.getContext('2d'), size, base, style, mode);
      return texFrom(canvas, 1 / 13, 1 / 7.2, srgb);
    };
    facadeAuxMaps.set(style, {
      emissiveMap: pass(256, 'emissive', true),
      bumpMap: pass(512, 'bump', false),
      roughnessMap: pass(256, 'rough', false),
    });
  }
  return { map: facadeColorMaps.get(colorKey), ...facadeAuxMaps.get(style) };
}
const wallMats = new Map();
function buildingMats(building) {
  const { cat, name } = building;
  const glass = name.includes('Best Hall') || name.includes('Bock Center') || name.includes('Steel Dynamics Inc. Center') || name.includes('James University Center');
  const roofOverride = roofOverrideFor(building);
  const key = `${cat}|${glass ? 'glass' : ''}|${roofOverride ? roofOverride[1] : ''}`;
  if (!wallMats.has(key)) {
    const p = PALETTES[cat] || PALETTES[''];
    const maps = facadeMaps(p.wall, glass ? 'glass' : p.style);
    wallMats.set(key, [
      roofMat(roofOverride ? roofOverride[1] : p.roof),
      new THREE.MeshStandardMaterial({
        ...maps,
        emissive: new THREE.Color('#ffb45e'), emissiveIntensity: 0.5,
        roughness: 1, bumpScale: 0.05,
      }),
    ]);
  }
  return wallMats.get(key);
}

// ---------- geometry helpers ----------
const pointInPoly = (x, z, poly) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i]; const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};
const polyBBox = (poly) => {
  const xs = poly.map((p) => p[0]); const zs = poly.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
};
function shapeFromPoly(poly, holes = []) {
  const shape = new THREE.Shape();
  poly.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
  for (const hole of holes) {
    const path = new THREE.Path();
    hole.forEach(([x, z], i) => (i ? path.lineTo(x, -z) : path.moveTo(x, -z)));
    shape.holes.push(path);
  }
  return shape;
}

// Hip-style pitched roof following the footprint: triangulated cap whose
// vertices rise with distance from the eaves.
function pitchedRoof(building, height, color, baseY = 0, mode = 'hip') {
  // Subdivide the triangulated cap so interior vertices exist: ShapeGeometry
  // alone has only perimeter vertices, which made every hip roof flat and
  // gable roofs warped slabs floating off the walls (v0.30 audit W1).
  const shape = shapeFromPoly(building.poly, building.holes);
  let geo = new THREE.ShapeGeometry(shape, 2);
  geo.rotateX(-Math.PI / 2);
  for (let level = 0; level < 3; level += 1) {
    const pos = geo.attributes.position;
    const idx = geo.index ? geo.index.array : [...Array(pos.count).keys()];
    const verts = [];
    for (let i = 0; i < pos.count; i += 1) verts.push([pos.getX(i), pos.getZ(i)]);
    const midCache = new Map();
    const mid = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (!midCache.has(key)) {
        midCache.set(key, verts.length);
        verts.push([(verts[a][0] + verts[b][0]) / 2, (verts[a][1] + verts[b][1]) / 2]);
      }
      return midCache.get(key);
    };
    const tris = [];
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
      const ab = mid(a, b); const bc = mid(b, c); const ca = mid(c, a);
      tris.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.Float32BufferAttribute(verts.flatMap(([x, z]) => [x, 0, z]), 3));
    ng.setIndex(tris);
    geo = ng;
  }
  const pos = geo.attributes.position;
  const edges = [];
  for (let i = 0, j = building.poly.length - 1; i < building.poly.length; j = i, i += 1) {
    edges.push([building.poly[j], building.poly[i]]);
  }
  const pitch = mode === 'gable' ? 0.62 : 0.52;
  const cap = mode === 'gable' ? 6.2 : 4.6;
  // True gable (v0.35.0): rise depends on distance to the two eaves edges
  // parallel to the long axis only, so a ridge runs the length of the
  // building and the short ends are vertical gable triangles. The old
  // code used distance-to-nearest-eave for every mode, so MTI's 'gable'
  // was still a hip. Long axis = longest footprint edge direction.
  let gableAxis = null;
  if (mode === 'gable') {
    let longest = 0;
    for (const [[ax, az], [bx, bz]] of edges) {
      const len = Math.hypot(bx - ax, bz - az);
      if (len > longest) { longest = len; gableAxis = [(bx - ax) / len, (bz - az) / len]; }
    }
  }
  // Forman Hall: verified low-pitch hipped roof.
  const lowPitch = /Forman/.test(building.name || '');
  for (let v = 0; v < pos.count; v += 1) {
    const x = pos.getX(v); const z = pos.getZ(v);
    let dMin = Infinity;
    for (const [[ax, az], [bx, bz]] of edges) {
      const dx = bx - ax; const dz = bz - az;
      const len2 = dx * dx + dz * dz || 1;
      let t = ((x - ax) * dx + (z - az) * dz) / len2;
      t = Math.max(0, Math.min(1, t));
      dMin = Math.min(dMin, Math.hypot(x - (ax + t * dx), z - (az + t * dz)));
    }
    let rise;
    if (gableAxis) {
      // Distance to the nearer long eave: project onto the axis normal
      // and measure against the footprint's extent on that normal.
      const [gx, gz] = gableAxis;
      const nx = -gz; const nz = gx;
      const proj = building.poly.map(([px, pz]) => px * nx + pz * nz);
      const pHere = x * nx + z * nz;
      const dEave = Math.min(pHere - Math.min(...proj), Math.max(...proj) - pHere);
      rise = Math.min(Math.max(0, dEave) * pitch, cap);
    } else {
      rise = lowPitch ? Math.min(dMin * 0.3, 2.6) : Math.min(dMin * pitch, cap);
    }
    pos.setY(v, baseY + height + rise);
  }
  geo.computeVertexNormals();
  const roof = new THREE.Mesh(geo, roofMat(color, THREE.DoubleSide));
  roof.castShadow = true; roof.receiveShadow = true;
  roof.userData.noDrape = true;
  tag(roof, 'roofPitched');
  return roof;
}

function addFootprintBuilding(scene, building, collisions) {
  const height = buildingHeight(building);
  const baseY = buildingBaseY(building);
  const shape = shapeFromPoly(building.poly, building.holes);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, buildingMats(building));
  mesh.position.y = baseY;
  mesh.userData.noDrape = true;
  mesh.userData.baseY = baseY;
  tag(mesh, 'building');
  mesh.castShadow = true; mesh.receiveShadow = true;
  scene.add(mesh);
  // Foundation skirt: concrete plinth from below the lowest terrain point
  // to just above floor level, slightly proud of the walls, so no gap can
  // open under the building on a slope.
  const [sMinX, sMaxX, sMinZ, sMaxZ] = polyBBox(building.poly);
  const scx = (sMinX + sMaxX) / 2; const scz = (sMinZ + sMaxZ) / 2;
  const grow = 1 + 0.18 / Math.max(10, Math.hypot(sMaxX - sMinX, sMaxZ - sMinZ) / 2);
  const skirtPoly = building.poly.map(([x, z]) => [scx + (x - scx) * grow, scz + (z - scz) * grow]);
  const skirtGeo = new THREE.ExtrudeGeometry(
    shapeFromPoly(skirtPoly, building.holes), { depth: 2.0, bevelEnabled: false },
  );
  skirtGeo.rotateX(-Math.PI / 2);
  const skirt = new THREE.Mesh(skirtGeo, mat('#9a958a', { roughness: 1 }));
  skirt.position.y = baseY - 1.65;
  skirt.userData.noDrape = true;
  tag(skirt, 'foundation');
  skirt.receiveShadow = true;
  scene.add(skirt);
  const p = PALETTES[building.cat] || PALETTES[''];
  const roofOverride = roofOverrideFor(building);
  const roofColor = roofOverride ? roofOverride[1] : p.roof;
  // Unnamed small footprints are houses: pitched, not flat grey slabs.
  const pitched = roofOverride
    ? roofOverride[2] === 'pitched' || roofOverride[2] === 'gable'
    : PITCHED.has(building.cat) || (!building.cat && polyArea(building.poly) < 350);
  if (pitched) {
    scene.add(pitchedRoof(building, height, roofColor, baseY,
      roofOverride && roofOverride[2] === 'gable' ? 'gable' : 'hip'));
    addRoofDetails(scene, building, height, roofColor, baseY);
  } else {
    // Flat roof: snow-dusted cap, parapet lip and rooftop plant boxes.
    const capGeo = new THREE.ShapeGeometry(shape);
    capGeo.rotateX(-Math.PI / 2);
    const cap = new THREE.Mesh(capGeo, roofMat(roofColor));
    cap.position.y = baseY + height + 0.07;
    cap.userData.noDrape = true;
    tag(cap, 'flatRoofCap');
    cap.receiveShadow = true;
    scene.add(cap);
    const [minX, maxX, minZ, maxZ] = polyBBox(building.poly);
    const cx = (minX + maxX) / 2; const cz = (minZ + maxZ) / 2;
    // No rooftop units under the ARC/Ice Arena barrels (double roof), and
    // every unit must sit inside the footprint: bbox-fraction placement
    // floated units outside Best Hall and an unnamed block (v0.35.0).
    const underBarrel = /Athletic and Recreation|Thunder Ice Arena/.test(building.name || '');
    if (!underBarrel && maxX - minX > 24 && maxZ - minZ > 18) {
      let placedUnits = 0;
      for (const [fx, fz] of [[0.26, 0.3], [0.5, 0.62], [0.74, 0.3], [0.38, 0.5], [0.62, 0.5], [0.5, 0.34]]) {
        if (placedUnits >= 3) break;
        const ux = minX + (maxX - minX) * fx;
        const uz = minZ + (maxZ - minZ) * fz;
        // Whole unit footprint inside the polygon, not just its centre.
        const cornersIn = [[-1.7, -1.2], [1.7, -1.2], [-1.7, 1.2], [1.7, 1.2]]
          .every(([dx, dz]) => pointInPoly(ux + dx, uz + dz, building.poly));
        if (!cornersIn) continue;
        const unit = new THREE.Mesh(
          new THREE.BoxGeometry(3.4, 1.5, 2.4), mat('#8b9494', { metalness: 0.3, roughness: 0.6 }),
        );
        unit.position.set(ux, baseY + height + 0.8, uz);
        unit.userData.noDrape = true;
        tag(unit, 'roofUnit');
        unit.castShadow = true;
        scene.add(unit);
        placedUnits += 1;
      }
    }
  }
  collisions.push({ poly: building.poly, name: building.name });
}

// Entrance placement (v0.35.0 road-aware): every footprint edge >= 7.5 m
// is scored, not just the edge nearest the official point. Hard reject:
// approach point inside another building (Bock/SDI party wall). Score:
// distance to official point, approach road/path proximity (footway at
// the door is good, carriageway at the door is bad, no road within ~25 m
// is bad), parking-asphalt approach, and hand pins for the sports halls
// whose nearest edge faces away from campus (MTI/James/ARC/Hershey/Ice).
const ENTRANCE_PINS = [
  ['MTI Center', 1, 0], // east, toward campus/Lot 21
  ['James University Center', 0, 1], // south pergola/forecourt
  ['Athletic and Recreation Center', 1, 0], // east, toward Lot 23/25
  ['Hershey Hall', 1, 0], // east, toward parking/service
  ['Thunder Ice Arena', 1, 0], // east, toward Saginaw Street
  ['Bock Center', 0, 1], // south row, off the SDI party wall
  ['Steel Dynamics Inc. Center', 0, 1], // south row, off the Bock party wall
  ['Quest Hall', 0, 1], // south, toward West Maumee Street
];
function entranceCandidates(place, onlyBuilding = null) {
  const candidates = [];
  for (const b of BUILDINGS) {
    if (onlyBuilding && b !== onlyBuilding) continue;
    // Exact footprint name only (plus the slash-short form): the old
    // 12-char substring test matched University Center Apartments for the
    // James University Center entrance.
    if (!b.name || !(b.name === place.name
      || place.name.startsWith(`${b.name.split('/')[0].trim()}/`)
      || b.name.startsWith(`${place.name.split('/')[0].trim()}/`))) continue;
    const bcx = b.poly.reduce((n, q) => n + q[0], 0) / b.poly.length;
    const bcz = b.poly.reduce((n, q) => n + q[1], 0) / b.poly.length;
    for (let i = 0, j = b.poly.length - 1; i < b.poly.length; j = i, i += 1) {
      const [ax, az] = b.poly[j]; const [bx, bz] = b.poly[i];
      const mx = (ax + bx) / 2; const mz = (az + bz) / 2;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 7.5) continue;
      let nx = (bz - az) / len; let nz = -(bx - ax) / len;
      if (pointInPoly(mx + nx * 2, mz + nz * 2, b.poly)) { nx = -nx; nz = -nz; }
      const outX = mx + nx * 4; const outZ = mz + nz * 4;
      // Never into a neighbouring building (party walls, split blocks).
      if (BUILDINGS.some((o) => o !== b && pointInPoly(outX, outZ, o.poly))) continue;
      if (pointInPoly(mx + nx * 2, mz + nz * 2, b.poly)) continue;
      const dPlace = Math.hypot(mx - place.x, mz - place.z);
      const near = nearestRoad(outX, outZ);
      let score = dPlace * 0.55;
      if (near.d < 0) score += near.cls === 'footway' ? 2 : 26 + Math.abs(near.d) * 7;
      else if (near.d > 8) score += Math.min(42, (near.d - 8) * 1.25);
      if (inLandKind(outX, outZ, 'parking')) score += 5;
      if (inLandKind(outX, outZ, 'water') || inLandKind(outX, outZ, 'pitch')
        || inLandKind(outX, outZ, 'stadium')) score += 14;
      score -= Math.min(4, len * 0.05); // prefer a real facade over a notch
      const pin = ENTRANCE_PINS.find(([name]) => place.name.includes(name));
      if (pin && nx * pin[1] + nz * pin[2] > 0.8) score -= 20;
      candidates.push({
        score, mx, mz, ax, az, bx, bz, len, nx, nz, building: b,
        dPlace, roadD: near.d, roadCls: near.cls, bcx, bcz,
      });
    }
  }
  return candidates.sort((a, b) => a.score - b.score);
}
function addEntrance(scene, place, onlyBuilding = null, secondary = false) {
  const best = entranceCandidates(place, onlyBuilding)[0];
  if (!best) return null;
  if (secondary && ENTRANCES.some((e) => Math.hypot(e.x - best.mx, e.z - best.mz) < 12)) {
    return null; // split blocks sharing an edge must not double the door
  }
  const angle = Math.atan2(best.bx - best.ax, best.bz - best.az);
  const group = new THREE.Group();
  const door = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.4, 0.24),
    mat('#2c3e47', { metalness: 0.2, roughness: 0.3, emissive: '#7a5a26', emissiveIntensity: 0.35 }));
  door.position.y = 1.7;
  group.add(door);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.4, 0.3), mat('#ece3cf'));
  frame.position.y = 3.6;
  group.add(frame);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.28, 3.2), mat('#ece3cf'));
  canopy.position.set(0, 4.15, 1.5);
  canopy.castShadow = true;
  group.add(canopy);
  for (const x of [-2.9, 2.9]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 4.95, 7), mat('#ece3cf'));
    post.position.set(x, 1.67, 2.9);
    group.add(post);
  }
  for (let i = 0; i < 3; i += 1) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(5.6 - i * 0.7, 0.3, 1.0), mat('#b9b4a6'));
    step.position.set(0, 0.16 + i * 0.3, 2.6 - i * 0.72);
    group.add(step);
  }
  group.position.set(best.mx, 0, best.mz);
  tag(group, secondary ? 'entranceSecondary' : 'entrance');
  // Local +Z is the outward normal by construction.
  group.rotation.y = Math.atan2(best.nx, best.nz);
  const out = { x: best.nx, z: best.nz };
  group.position.y = Math.min(
    heightAt(best.mx, best.mz),
    heightAt(best.mx + out.x * 3.2, best.mz + out.z * 3.2),
  ) - 0.05;
  group.userData.noDrape = true;
  scene.add(group);
  const record = {
    x: best.mx, z: best.mz, outX: out.x, outZ: out.z,
    baseY: group.position.y, name: place.name, secondary,
    roadD: best.roadD, roadCls: best.roadCls, dPlace: best.dPlace,
  };
  ENTRANCES.push(record);
  if (PLACEMENT) {
    PLACEMENT.entrances.push(place.name);
    PLACEMENT.entranceDetails.push({
      name: place.name, x: +best.mx.toFixed(1), z: +best.mz.toFixed(1),
      outX: +out.x.toFixed(2), outZ: +out.z.toFixed(2), secondary,
      roadD: +best.roadD.toFixed(2), roadCls: best.roadCls,
      dPlace: +best.dPlace.toFixed(1),
    });
  }
  return record;
}
// Secondary entrances for large extra blocks of a named complex (the
// extra Ingledue/Trine Villas/Widmann/Fawick blocks were doorless).
// Conservative: block >= 500 m2, centroid > 30 m from the primary door,
// at most 2 per place, same road-aware scoring and hard rejects.
function addSecondaryEntrances(scene, place, primary) {
  if (!primary) return;
  let added = 0;
  for (const b of BUILDINGS) {
    if (added >= 2) break;
    if (b.name !== place.name || polyArea(b.poly) < 500) continue;
    const bcx = b.poly.reduce((n, q) => n + q[0], 0) / b.poly.length;
    const bcz = b.poly.reduce((n, q) => n + q[1], 0) / b.poly.length;
    if (Math.hypot(bcx - primary.x, bcz - primary.z) < 30) continue;
    if (ENTRANCES.some((e) => Math.hypot(e.x - bcx, e.z - bcz) < 18)) continue;
    if (addEntrance(scene, place, b, true)) added += 1;
  }
}

// ---------- roads ----------
function ribbonGeometry(rawPoints, width, offset = 0) {
  // Subdivide so no segment exceeds 4 m: the ribbon then follows terrain
  // between centreline points instead of bridging over slopes.
  const points = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length; i += 1) {
    const [ax, az] = rawPoints[i - 1]; const [bx, bz] = rawPoints[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4));
    for (let k = 1; k <= steps; k += 1) {
      points.push([ax + (bx - ax) * k / steps, az + (bz - az) * k / steps]);
    }
  }
  const verts = []; const uvs = []; const idx = [];
  let dist = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x, z] = points[i];
    const [px, pz] = points[Math.max(0, i - 1)];
    const [nx, nz] = points[Math.min(points.length - 1, i + 1)];
    let dx = nx - px; let dz = nz - pz;
    const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
    if (i > 0) dist += Math.hypot(x - points[i - 1][0], z - points[i - 1][1]);
    const ox = -dz; const oz = dx;
    const lx = x + ox * (offset + width / 2); const lz = z + oz * (offset + width / 2);
    const rx = x + ox * (offset - width / 2); const rz = z + oz * (offset - width / 2);
    verts.push(lx, heightAt(lx, lz), lz, rx, heightAt(rx, rz), rz);
    uvs.push(0, dist / 9, 1, dist / 9);
    if (i > 0) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
function addRoads(scene) {
  const asphalt = asphaltMat();
  const concrete = concreteMat();
  // Sidewalks (v0.35.0 hierarchy, not a 7-name list): both sides of the
  // primary/tertiary avenues and the campus-core residential streets.
  // University Avenue gets only the OUTER sidewalk of each carriageway -
  // the old both-sides rule put two ribbons inside its ~3 m median.
  const SIDEWALK_STREETS = new Set(['West Maumee Street', 'College Street',
    'Oakwood Street', 'Park Avenue', 'University Avenue', 'Thunder Drive',
    'McKinley Street', 'Summit Street', 'Moss Street', 'Saginaw Street',
    'Elliot Drive', 'West Gale Street', 'West Prospect Street',
    'South Darling Street', 'South Superior Street', 'South Kinney Street',
    'Woodard Street', 'West Pleasant Street']);
  for (const road of CAMPUS_ROADS) {
    if (!SIDEWALK_STREETS.has(road.name) || road.subtype === 'rail') continue;
    let sides = [-1, 1];
    if (road.name === 'University Avenue') {
      const mid = road.points[Math.floor(road.points.length / 2)];
      const [ax, az] = road.points[0];
      const [bx, bz] = road.points[road.points.length - 1];
      const angle = Math.atan2(bx - ax, bz - az);
      // Keep the side whose offset point is farther from the median line.
      const off = (side) => Math.abs(
        (mid[0] + Math.cos(angle) * side * (road.width / 2 + 1.15)) - 385.8,
      );
      sides = [off(1) > off(-1) ? 1 : -1];
    }
    for (const side of sides) {
      const walk = new THREE.Mesh(
        ribbonGeometry(road.points, 2.0, side * (road.width / 2 + 1.15)), concrete);
      walk.position.y = 0.05;
      walk.userData.noDrape = true;
      tag(walk, 'sidewalk');
      walk.receiveShadow = true;
      scene.add(walk);
    }
  }
  // Zebra crosswalks where footways cross real streets. OSM footways
  // usually terminate at the kerb instead of crossing the centreline, so
  // interior segment crossings alone found exactly one zebra campus-wide;
  // kerb endpoints near a street (approaching it roughly perpendicular)
  // count too, projected onto the street centreline. Computed BEFORE the
  // centre dashes so dashes can be masked at zebras/junctions (v0.35.0).
  const crossings = [];
  const streets = CAMPUS_ROADS.filter(
    (r) => ['primary', 'residential', 'tertiary', 'unclassified'].includes(r.cls),
  );
  const addCrossing = (x, z, angle, width, streetName = null) => {
    if (!crossings.some(([px, pz]) => Math.hypot(px - x, pz - z) < 16)) {
      crossings.push([x, z, angle, width, streetName]);
    }
  };
  for (const path of CAMPUS_ROADS.filter((r) => r.cls === 'footway')) {
    for (let i = 1; i < path.points.length; i += 1) {
      const [ax, az] = path.points[i - 1]; const [bx, bz] = path.points[i];
      for (const street of streets) {
        for (let j = 1; j < street.points.length; j += 1) {
          const [cx, cz] = street.points[j - 1]; const [dx, dz] = street.points[j];
          const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
          if (!den) continue;
          const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
          const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
          if (t > 0 && t < 1 && u > 0 && u < 1) {
            addCrossing(ax + t * (bx - ax), az + t * (bz - az),
              Math.atan2(dx - cx, dz - cz), street.width, street.name);
          }
        }
      }
    }
  }
  for (const path of CAMPUS_ROADS.filter((r) => r.cls === 'footway')) {
    for (const end of [0, 1]) {
      const pts = path.points;
      const [ex, ez] = end ? pts[pts.length - 1] : pts[0];
      const [nx, nz] = end ? pts[pts.length - 2] : pts[1];
      const fdx = ex - nx; const fdz = ez - nz;
      const fl = Math.hypot(fdx, fdz) || 1;
      let best = null;
      for (const street of streets) {
        for (let j = 1; j < street.points.length; j += 1) {
          const [cx, cz] = street.points[j - 1]; const [dx, dz] = street.points[j];
          const sx = dx - cx; const sz = dz - cz;
          const sl = Math.hypot(sx, sz) || 1;
          let t = ((ex - cx) * sx + (ez - cz) * sz) / (sl * sl);
          t = Math.max(0, Math.min(1, t));
          const px = cx + sx * t; const pz = cz + sz * t;
          const d = Math.hypot(ex - px, ez - pz);
          const dot = Math.abs((fdx / fl) * (sx / sl) + (fdz / fl) * (sz / sl));
          if (d < street.width / 2 + 6 && dot < 0.75 && (!best || d < best.d)) {
            best = { d, px, pz, angle: Math.atan2(sx, sz), width: street.width, name: street.name };
          }
        }
      }
      if (best) addCrossing(best.px, best.pz, best.angle, best.width, best.name);
    }
  }
  // Marked crossings of West Maumee Street (v0.35.0): the primary road
  // had none anywhere. At the real street junctions, aligned to the
  // Maumee centreline direction there.
  const maumee = CAMPUS_ROADS.filter((r) => r.name === 'West Maumee Street');
  const maumeeAngleAt = (x, z) => {
    let best = null;
    for (const road of maumee) {
      for (let j = 1; j < road.points.length; j += 1) {
        const [cx, cz] = road.points[j - 1]; const [dx, dz] = road.points[j];
        const mx = (cx + dx) / 2; const mz = (cz + dz) / 2;
        const d = Math.hypot(mx - x, mz - z);
        if (!best || d < best.d) best = { d, angle: Math.atan2(dx - cx, dz - cz) };
      }
    }
    return best ? best.angle : Math.PI / 2;
  };
  for (const [x, z] of [[378.2, -396], [-141, -428.3], [59.7, -429.6],
    [215.5, -413.7], [474.7, -388.2], [572, -387.4], [-311.6, -426.6]]) {
    crossings.push([x, z, maumeeAngleAt(x, z), 15, 'West Maumee Street']);
  }
  CROSSINGS = crossings;
  if (PLACEMENT) {
    PLACEMENT.crosswalks = crossings.map(([x, z, , , name]) => [x, z, name]);
  }
  // Junction mask for centre dashes: no dash inside a treated junction
  // box or a zebra band.
  const junctionMasks = computeIntersections().map(([x, z, arms]) => ({
    x, z, r: Math.max(...arms.map((a) => a.width)) / 2 + 3.2,
  }));
  const dashMasked = (x, z) => junctionMasks.some(
    (m) => Math.hypot(x - m.x, z - m.z) < m.r,
  ) || crossings.some(([cx, cz, , width]) => Math.hypot(x - cx, z - cz) < width / 2 + 2.4);

  const edgeMat = mat('#e8e6da', { side: THREE.DoubleSide });
  const dashTransforms = [];
  for (const road of CAMPUS_ROADS) {
    if (road.subtype === 'rail') continue;
    const isPath = road.cls === 'footway';
    const mesh = new THREE.Mesh(ribbonGeometry(road.points, road.width), isPath ? concrete : asphalt);
    mesh.position.y = isPath ? 0.055 : 0.04;
    mesh.userData.noDrape = true;
    tag(mesh, isPath ? 'path' : 'road');
    mesh.receiveShadow = true;
    scene.add(mesh);
    if (!isPath && road.width >= 8) {
      const divided = road.name === 'University Avenue';
      for (const side of [-1, 1]) {
        const edge = new THREE.Mesh(
          ribbonGeometry(road.points, 0.28, side * (road.width / 2 - 0.55)), edgeMat,
        );
        edge.position.y = 0.065;
        edge.userData.noDrape = true;
        tag(edge, 'roadEdgeLine');
        scene.add(edge);
      }
      // Yellow centre dashes every 12 m (US centreline colour; the old
      // white dashes read as a same-direction lane line), masked at
      // junctions and zebras. Not on one-way divided carriageways.
      let carry = 0;
      if (!divided) {
        for (let i = 1; i < road.points.length; i += 1) {
          const [ax, az] = road.points[i - 1]; const [bx, bz] = road.points[i];
          const segLen = Math.hypot(bx - ax, bz - az);
          for (let d = 6 - carry; d < segLen; d += 12) {
            const t = d / segLen;
            const x = ax + (bx - ax) * t; const z = az + (bz - az) * t;
            if (!dashMasked(x, z)) {
              dashTransforms.push([x, z, Math.atan2(bx - ax, bz - az)]);
            }
          }
          carry = (carry + segLen) % 12;
        }
      }
    }
  }
  const dashGeo = new THREE.PlaneGeometry(0.32, 3.2);
  dashGeo.rotateX(-Math.PI / 2);
  const dashes = new THREE.InstancedMesh(dashGeo,
    mat('#e8c33c', { side: THREE.DoubleSide }), dashTransforms.length);
  const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion();
  const v = new THREE.Vector3(); const one = new THREE.Vector3(1, 1, 1);
  dashTransforms.forEach(([x, z, angle], i) => {
    v.set(x, 0.07, z);
    m4.compose(v, slopeQuaternion(x, z, angle), one); dashes.setMatrixAt(i, m4);
  });
  tag(dashes, 'roadDashes');
  scene.add(dashes);
  if (PLACEMENT) PLACEMENT.dashes = dashTransforms.map(([x, z]) => [x, z]);

  const stripeGeo = new THREE.PlaneGeometry(0.85, 3.4);
  stripeGeo.rotateX(-Math.PI / 2);
  const stripeCount = crossings.reduce((n, [, , , width]) => n + Math.floor(width / 1.7), 0);
  const stripes = new THREE.InstancedMesh(stripeGeo, mat('#eef0e2', { side: THREE.DoubleSide }), stripeCount);
  let stripeIndex = 0;
  for (const [x, z, angle, width] of crossings) {
    const n = Math.floor(width / 1.7);
    for (let k = 0; k < n; k += 1) {
      // Symmetrically centred bars (the old start offset left visibly
      // unequal kerb gaps).
      const off = (k - (n - 1) / 2) * 1.7;
      const sx = x + Math.cos(angle) * off; const sz = z - Math.sin(angle) * off;
      v.set(sx, 0.075, sz);
      m4.compose(v, slopeQuaternion(sx, sz, angle), one);
      stripes.setMatrixAt(stripeIndex, m4);
      stripeIndex += 1;
    }
  }
  tag(stripes, 'crosswalk');
  scene.add(stripes);

  // Railway: ballast ribbon, steel rails and instanced ties.
  for (const road of CAMPUS_ROADS.filter((r) => r.subtype === 'rail')) {
    const ballast = new THREE.Mesh(ribbonGeometry(road.points, 5.2), mat('#7a7268', { side: THREE.DoubleSide }));
    ballast.position.y = 0.05; ballast.receiveShadow = true;
    ballast.userData.noDrape = true; tag(ballast, 'railBallast');
    scene.add(ballast);
    for (const side of [-0.75, 0.75]) {
      const rail = new THREE.Mesh(ribbonGeometry(road.points, 0.16, side),
        mat('#9aa2a6', { metalness: 0.7, roughness: 0.35, side: THREE.DoubleSide }));
      rail.position.y = 0.16;
      rail.userData.noDrape = true; tag(rail, 'rail');
      scene.add(rail);
    }
    const ties = [];
    for (let i = 1; i < road.points.length; i += 1) {
      const [ax, az] = road.points[i - 1]; const [bx, bz] = road.points[i];
      const segLen = Math.hypot(bx - ax, bz - az);
      for (let d = 0; d < segLen; d += 1.1) {
        const t = d / segLen;
        ties.push([ax + (bx - ax) * t, az + (bz - az) * t, Math.atan2(bx - ax, bz - az)]);
      }
    }
    const tieGeo = new THREE.BoxGeometry(2.5, 0.12, 0.42);
    const tieMesh = new THREE.InstancedMesh(tieGeo, mat('#4c3d30'), ties.length);
    ties.forEach(([x, z, angle], i) => {
      v.set(x, 0.1, z);
      m4.compose(v, slopeQuaternion(x, z, angle), one); tieMesh.setMatrixAt(i, m4);
    });
    tag(tieMesh, 'railTies');
    scene.add(tieMesh);
  }
}

// Street-name signs at named-road midpoints and named intersections.
function streetSignTexture(name, bg = '#14532d') {
  const c = document.createElement('canvas');
  c.width = 768; c.height = 96;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 768, 96);
  g.strokeStyle = '#f4f6f2'; g.lineWidth = 5; g.strokeRect(6, 6, 756, 84);
  g.fillStyle = '#ffffff';
  let fontSize = 46;
  g.font = `700 ${fontSize}px Arial`;
  while (g.measureText(name.toUpperCase()).width > 716 && fontSize > 24) {
    fontSize -= 2;
    g.font = `700 ${fontSize}px Arial`;
  }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(name.toUpperCase(), 384, 50);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  return tex;
}
function addStreetSigns(scene) {
  const byName = new Map();
  for (const road of CAMPUS_ROADS) {
    if (!road.name || road.subtype === 'rail') continue;
    if (!byName.has(road.name)) byName.set(road.name, []);
    byName.get(road.name).push(road);
  }
  const placed = [];
  // Every pole must pass the same guard: never on a carriageway/path and
  // never inside a building (the old hardcoded Thunder Avenue pole stood
  // 2.72 m inside the road edge with a collider in the carriageway).
  const signAt = (name, x, z, angle) => {
    // Never on a carriageway/path, in a building, on parking asphalt or
    // inside a parking stall (the McKinley pole stood in a stall head,
    // 2.4 m from a parked car).
    if (inAnyBuilding(x, z) || roadEdgeDistance(x, z) < 0.2) return false;
    if (inLandKind(x, z, 'parking') || inLandKind(x, z, 'water')) return false;
    if (parkingSpots(null, 1).some(([sx, sz]) => Math.hypot(sx - x, sz - z) < 2.6)) return false;
    const group = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.4, 7), mat('#5c666b', { metalness: 0.5, roughness: 0.5 }));
    pole.position.y = 1.7;
    group.add(pole);
    const tex = streetSignTexture(name);
    const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, side: THREE.DoubleSide });
    const board = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.5, 0.06),
      [mat('#14532d'), mat('#14532d'), mat('#14532d'), mat('#14532d'), boardMat, boardMat]);
    board.position.y = 3.25;
    board.castShadow = true;
    group.add(board);
    group.position.set(x, heightAt(x, z) - 0.05, z);
    group.rotation.y = angle;
    group.userData.noDrape = true;
    tag(group, 'streetSign');
    scene.add(group);
    addCollider(x, z, 0.32);
    placed.push([name, x, z]);
    if (PLACEMENT) PLACEMENT.signs.push([name, x, z]);
    return true;
  };
  // Point at arc-length fraction f along a way, with its heading/width.
  const arcPoint = (road, f) => {
    let total = 0;
    for (let i = 1; i < road.points.length; i += 1) {
      total += Math.hypot(road.points[i][0] - road.points[i - 1][0],
        road.points[i][1] - road.points[i - 1][1]);
    }
    let target = total * f;
    for (let i = 1; i < road.points.length; i += 1) {
      const [ax, az] = road.points[i - 1]; const [bx, bz] = road.points[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (target <= len || i === road.points.length - 1) {
        const t = len ? Math.min(1, target / len) : 0;
        return {
          x: ax + (bx - ax) * t, z: az + (bz - az) * t,
          angle: Math.atan2(bx - ax, bz - az), width: road.width, total,
        };
      }
      target -= len;
    }
    return null;
  };
  const tryOffsetSign = (name, pt) => {
    for (const extra of [1.6, 2.6, 3.8, 5.2]) {
      for (const side of [1, -1]) {
        const ox = Math.cos(pt.angle) * (pt.width / 2 + extra) * side;
        const oz = -Math.sin(pt.angle) * (pt.width / 2 + extra) * side;
        if (signAt(name, pt.x + ox, pt.z + oz, pt.angle + Math.PI / 2)) return true;
      }
    }
    return false;
  };
  for (const [name, roads] of byName) {
    // Longest way's arc-length midpoint (the old longest-SEGMENT rule
    // starved curved streets: Elliot Drive's longest segment is 13 m).
    const ranked = roads
      .map((road) => ({ road, mid: arcPoint(road, 0.5) }))
      .filter((entry) => entry.mid)
      .sort((a, b) => b.mid.total - a.mid.total);
    if (!ranked.length) continue;
    // Midpoint first, then other arc points / ways, so a street whose
    // midpoint verge is all parking (Elliot Drive) still gets a sign.
    let signed = tryOffsetSign(name, ranked[0].mid);
    if (!signed) {
      for (const entry of ranked) {
        for (const t of [0.25, 0.75, 0.1, 0.9]) {
          const pt = arcPoint(entry.road, t);
          if (pt && tryOffsetSign(name, pt)) { signed = true; break; }
        }
        if (signed) break;
      }
    }
    // Repeat signs by TOTAL named length (v0.35.0): the old rule keyed
    // on the longest single way, and OSM splits Maumee (1,308 m) into 17
    // ways, so the campus frontage had no Maumee sign at all. One sign
    // per ~300 m of street, candidates walked along every way and
    // greedily spaced >= 220 m from existing signs of the same name.
    const totalLen = ranked.reduce((sum, entry) => sum + entry.mid.total, 0);
    const target = Math.max(1, Math.round(totalLen / 300));
    if (target > 1) {
      const candidates = [];
      for (const entry of ranked) {
        const steps = Math.max(2, Math.round(entry.mid.total / 140));
        for (let k = 0; k <= steps; k += 1) {
          const pt = arcPoint(entry.road, k / steps);
          if (pt) candidates.push(pt);
        }
      }
      for (const pt of candidates) {
        if (placed.filter(([n]) => n === name).length >= target) break;
        if (placed.some(([n, x, z]) => n === name
          && Math.hypot(x - pt.x, z - pt.z) < 220)) continue;
        tryOffsetSign(name, pt);
      }
    }
  }
  // Campus-core intersection signs at checked, guarded positions.
  const coreSigns = [
    ['Thunder Drive', 170, -61, Math.PI / 2], // by the University Center
    ['Thunder Drive', -147, -62, Math.PI / 2], // Summit x Thunder
    ['University Avenue', 398, -240, 0], // avenue south end / roundabout
    ['College Street', 396, -62, 0], // College x Thunder/Park
    ['Oakwood Street', 290, -64, 0], // Oakwood x Thunder
    ['Moss Street', -148, -198, Math.PI / 2], // Moss x Summit
    ['Summit Street', -148, -300, 0], // Saginaw x Summit
  ];
  for (const [name, x, z, angle] of coreSigns) {
    if (!placed.some(([n, px, pz]) => n === name && Math.hypot(px - x, pz - z) < 40)) {
      signAt(name, x, z, angle);
    }
  }
}

// Ground-level lot-number signs at each official lot's road-facing edge:
// navy board on a short pole, placed on the parking polygon near the
// nearest street, clear of carriageways, buildings and parked cars.
function addLotSigns(scene) {
  const streets = CAMPUS_ROADS.filter(
    (r) => ['primary', 'residential', 'tertiary', 'unclassified'].includes(r.cls),
  );
  const streetDistance = (x, z) => {
    let best = Infinity;
    for (const street of streets) {
      for (let j = 1; j < street.points.length; j += 1) {
        const [cx, cz] = street.points[j - 1]; const [dx, dz] = street.points[j];
        const sx = dx - cx; const sz = dz - cz;
        let t = ((x - cx) * sx + (z - cz) * sz) / ((sx * sx + sz * sz) || 1);
        t = Math.max(0, Math.min(1, t));
        best = Math.min(best, Math.hypot(x - (cx + sx * t), z - (cz + sz * t)));
      }
    }
    return best;
  };
  // Every parking polygon gets a ground sign (v0.35.0): the 16 polygons
  // with no official lot number get an honest generic PARKING board
  // instead of no identity at all. Lot 23/25 share one polygon and keep
  // their two official signs, now scored toward their own anchors so
  // they no longer cluster at the same NW corner.
  const lotSignTargets = [];
  for (const land of CAMPUS_LAND.filter((l) => l.kind === 'parking')) {
    const anchors = PARKING_AREAS.filter((lot) => pointInPoly(lot.x, lot.z, land.poly));
    if (anchors.length) {
      for (const lot of anchors) lotSignTargets.push({ lot, poly: land });
    } else {
      const cx0 = land.poly.reduce((n, q) => n + q[0], 0) / land.poly.length;
      const cz0 = land.poly.reduce((n, q) => n + q[1], 0) / land.poly.length;
      lotSignTargets.push({ lot: { name: 'Parking', x: cx0, z: cz0 }, poly: land });
    }
  }
  for (const { lot, poly } of lotSignTargets) {
    const cx = poly.poly.reduce((n, q) => n + q[0], 0) / poly.poly.length;
    const cz = poly.poly.reduce((n, q) => n + q[1], 0) / poly.poly.length;
    let best = null;
    poly.poly.forEach(([vx, vz], i) => {
      const [wx, wz] = poly.poly[(i + 1) % poly.poly.length];
      for (const t of [0, 0.25, 0.5, 0.75]) {
        const ex = vx + (wx - vx) * t; const ez = vz + (wz - vz) * t;
        for (const inset of [1.5, 3, 5]) {
          const dx = cx - ex; const dz = cz - ez;
          const dl = Math.hypot(dx, dz) || 1;
          const x = ex + (dx / dl) * inset; const z = ez + (dz / dl) * inset;
          if (!pointInPoly(x, z, poly.poly) || inAnyBuilding(x, z)) continue;
          if (roadEdgeDistance(x, z) < 0.4) continue;
          if ((PLACEMENT ? PLACEMENT.cars : []).some(
            ([qx, qz]) => Math.hypot(qx - x, qz - z) < 2.4,
          )) continue;
          // Not inside a stall (a car would park into the pole) and not
          // on top of another lot's sign (Lot 23 and Lot 25 chose the
          // identical spot and overlapped exactly).
          if (parkingSpots(null, 1).some(([sx, sz]) => Math.hypot(sx - x, sz - z) < 2.8)) continue;
          if ((PLACEMENT ? PLACEMENT.lotSigns : []).some(
            ([, qx, qz]) => Math.hypot(qx - x, qz - z) < 2.6,
          )) continue;
          const score = streetDistance(x, z) * 0.7 + Math.hypot(x - lot.x, z - lot.z) * 0.9;
          if (!best || score < best.score) best = { x, z, score };
        }
      }
    });
    if (!best) continue;
    const group = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.7, 7),
      mat('#5c666b', { metalness: 0.5, roughness: 0.5 }));
    pole.position.y = 0.85;
    group.add(pole);
    const tex = streetSignTexture(lot.name, '#16294d');
    const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, side: THREE.DoubleSide });
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.52, 0.06),
      [mat('#16294d'), mat('#16294d'), mat('#16294d'), mat('#16294d'), boardMat, boardMat]);
    board.position.y = 1.62;
    board.castShadow = true;
    group.add(board);
    group.position.set(best.x, heightAt(best.x, best.z) - 0.05, best.z);
    group.rotation.y = Math.atan2(best.x - lot.x, best.z - lot.z); // readable face toward the street
    group.userData.noDrape = true;
    tag(group, 'lotSign');
    scene.add(group);
    addCollider(best.x, best.z, 0.3);
    if (PLACEMENT) PLACEMENT.lotSigns.push([lot.name, best.x, best.z]);
  }
}

// ---------- land, cars, trees, lamps ----------
// Every non-road/parking/path land surface is grass green (varied winter
// greens); water stays ice blue, bunkers stay sand, parking asphalt grey.
// Nominals pre-compensated for grassMat's tint (x2.1 over the pale map):
// rendered order forest < golf rough < fairway < tee < green, pitch and
// stadium turf at true blue-green turf hue. Bunkers winter sand, ponds
// frozen matte pale blue.
export const LAND_STYLE = {
  golf: ['#71966d', 0.012], forest: ['#618761', 0.014], fairway: ['#81a47a', 0.02],
  green: ['#8db587', 0.026], tee: ['#86ac81', 0.024], pitch: ['#62a474', 0.022],
  stadium: ['#4e9672', 0.024], parking: [null, 0.03], water: ['#b7d2e6', 0.018], bunker: ['#e8d9b0', 0.028],
};
function addLand(scene) {
  const asphalt = parkingMat();
  const grassMats = new Map();
  const order = ['golf', 'forest', 'fairway', 'tee', 'green', 'pitch', 'stadium', 'bunker', 'water', 'parking'];
  const weaver = CAMPUS_LOCATIONS.find((place) => place.name.includes('Weaver Soccer'));
  for (const kind of order) {
    for (const land of CAMPUS_LAND.filter((l) => l.kind === kind)) {
      const [bMinX, bMaxX, bMinZ, bMaxZ] = polyBBox(land.poly);
      // The six Ryan tennis courts are pitch polygons; the court/surround
      // treatment in addMapFeatures draws them, so no green slab underneath.
      if (kind === 'pitch' && bMaxX - bMinX < 20 && bMaxZ - bMinZ < 30) continue;
      const maxEdge = { golf: 16, forest: 16, fairway: 12 }[kind] || 8;
      let geo = drapedPolygonGeometry(land.poly, land.holes, LAND_STYLE[kind][1], maxEdge);
      let material;
      if (kind === 'parking') material = asphalt;
      else if (kind === 'water') {
        // Level frozen ponds (v0.35.0): one flat ice surface per pond at
        // its lowest rim height, not a sheet draped over the slope (one
        // pond's rim spans 2.46 m). Colour from LAND_STYLE (the old
        // hard-coded hex made that constant dead). A darker shoreline
        // ring and pale ice patches are added below.
        const rim = terrainRange([...land.poly, land.poly[0]]);
        const levelY = rim.min + 0.02;
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i += 1) pos.setY(i, levelY);
        geo.computeVertexNormals();
        material = mat(LAND_STYLE.water[0], { roughness: 0.28, metalness: 0.02, side: THREE.DoubleSide });
        if (PLACEMENT) {
          (PLACEMENT.ponds = PLACEMENT.ponds || []).push({
            levelY: +levelY.toFixed(3), rimRange: +(rim.max - rim.min).toFixed(2),
          });
        }
        // Shoreline ring: the same polygon scaled out 1.5% about its
        // centroid, draped, in dark wet-earth green under the ice edge.
        const pcx = land.poly.reduce((n, q) => n + q[0], 0) / land.poly.length;
        const pcz = land.poly.reduce((n, q) => n + q[1], 0) / land.poly.length;
        const ringPoly = land.poly.map(([x, z]) => [
          pcx + (x - pcx) * 1.03 + Math.sign(x - pcx) * 0.8,
          pcz + (z - pcz) * 1.03 + Math.sign(z - pcz) * 0.8,
        ]);
        const ring = new THREE.Mesh(
          drapedPolygonGeometry(ringPoly, [], 0.012, 10),
          mat('#5d6e52', { roughness: 1, side: THREE.DoubleSide }),
        );
        ring.userData.noDrape = true;
        tag(ring, 'pondShoreline');
        ring.receiveShadow = true;
        scene.add(ring);
        // Ice/snow patches on the level surface.
        for (let k = 0; k < 4; k += 1) {
          const px = pcx + (hash01(pcx, k, 7) - 0.5) * (bMaxX - bMinX) * 0.55;
          const pz = pcz + (hash01(pcz, k, 11) - 0.5) * (bMaxZ - bMinZ) * 0.55;
          if (!pointInPoly(px, pz, land.poly)) continue;
          const patch = new THREE.Mesh(
            new THREE.CircleGeometry(2.2 + hash01(px, pz) * 3.4, 14),
            mat(k % 2 ? '#d7e8f2' : '#eef4f2', { roughness: 0.6, side: THREE.DoubleSide }),
          );
          patch.rotation.x = -Math.PI / 2;
          patch.position.set(px, levelY + 0.015, pz);
          patch.userData.noDrape = true;
          tag(patch, 'pondIcePatch');
          scene.add(patch);
        }
      } else if (kind === 'bunker') material = mat('#e8d9b0', { roughness: 1, side: THREE.DoubleSide });
      else {
        if (!grassMats.has(kind)) grassMats.set(kind, grassMat(LAND_STYLE[kind][0]));
        material = grassMats.get(kind);
      }
      const mesh = new THREE.Mesh(geo, material);
      mesh.userData.noDrape = true;
      tag(mesh, `land-${kind}`);
      mesh.receiveShadow = true;
      scene.add(mesh);
      // Soccer markings only on the soccer pitch (Weaver). The stadium,
      // Jannen baseball, Parkview softball and Thunder Dome practice
      // fields are pitch polygons too and must not get soccer lines/goals.
      if (kind === 'pitch' && weaver && pointInPoly(weaver.x, weaver.z, land.poly)) {
        addPitchMarkings(scene, land.poly);
        if (PLACEMENT) PLACEMENT.pitchMarkings.push([weaver.x, weaver.z]);
      }
    }
  }
}
function addPitchMarkings(scene, poly) {
  // Oriented to the polygon's long axis (Weaver's pitch is tilted ~2 deg),
  // never to the axis-aligned bbox, which spilled lines off rotated fields.
  const verts = poly.filter((pt, i) => i === 0
    || Math.hypot(pt[0] - poly[0][0], pt[1] - poly[0][1]) > 0.01);
  const cx = verts.reduce((n, q) => n + q[0], 0) / verts.length;
  const cz = verts.reduce((n, q) => n + q[1], 0) / verts.length;
  let ux = 0; let uz = 1; let bestEdge = 0;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, az] = verts[i]; const [bx, bz] = verts[(i + 1) % verts.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len > bestEdge) { bestEdge = len; ux = (bx - ax) / len; uz = (bz - az) / len; }
  }
  const vx = -uz; const vz = ux; // across-field axis
  const projU = verts.map(([x, z]) => (x - cx) * ux + (z - cz) * uz);
  const projV = verts.map(([x, z]) => (x - cx) * vx + (z - cz) * vz);
  const halfL = (Math.max(...projU) - Math.min(...projU)) / 2 - 2.5;
  const halfW = (Math.max(...projV) - Math.min(...projV)) / 2 - 2.5;
  if (halfL < 13 || halfW < 9) return;
  const at = (a, b) => [cx + ux * a + vx * b, cz + uz * a + vz * b];
  const line = (a1, b1, a2, b2) => {
    const [x1, z1] = at(a1, b1); const [x2, z2] = at(a2, b2);
    dSegment(scene, 'pitchLines', x1, z1, x2, z2, 0.3, 0.05, '#eef0e2', 'paint', 0.06);
  };
  line(-halfL, -halfW, halfL, -halfW);
  line(-halfL, halfW, halfL, halfW);
  line(-halfL, -halfW, -halfL, halfW);
  line(halfL, -halfW, halfL, halfW);
  line(0, -halfW, 0, halfW);
  const circleGeo = new THREE.RingGeometry(8.85, 9.15, 48);
  circleGeo.rotateX(-Math.PI / 2);
  {
    const pos = circleGeo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      pos.setY(i, heightAt(cx + pos.getX(i), cz + pos.getZ(i)) + 0.06);
    }
    circleGeo.computeVertexNormals();
  }
  const circle = new THREE.Mesh(circleGeo,
    mat('#eef0e2', { side: THREE.DoubleSide, roughness: 0.95 }));
  circle.position.set(cx, 0, cz);
  circle.userData.noDrape = true;
  tag(circle, 'pitchLine');
  scene.add(circle);
  const boxW = Math.min(40.32, halfW * 2 - 7);
  for (const side of [-1, 1]) {
    // Regulation penalty box: 16.5 m deep, spot at 11 m (was 11 / 7.5).
    const gx = side * halfL; const bx = gx - side * 16.5;
    line(bx, -boxW / 2, bx, boxW / 2);
    line(bx, -boxW / 2, gx, -boxW / 2);
    line(bx, boxW / 2, gx, boxW / 2);
    // Six-yard box 5.5 m deep, 18.32 m wide.
    const sx6 = gx - side * 5.5;
    line(sx6, -9.16, sx6, 9.16);
    line(sx6, -9.16, gx, -9.16);
    line(sx6, 9.16, gx, 9.16);
    const [spotX, spotZ] = at(gx - side * 11, 0);
    dGroundBox(scene, 'pitchDetailLines', spotX, spotZ, 0.55, 0.05, 0.55, 0, '#eef0e2', 'paint', 0.07);
  }
  dGroundBox(scene, 'pitchDetailLines', cx, cz, 0.55, 0.05, 0.55, 0, '#eef0e2', 'paint', 0.07);
  const goalMat = mat('#f2f3ee');
  const netMat = mat('#e8ecea', { transparent: true, opacity: 0.32, side: THREE.DoubleSide, roughness: 0.9 });
  for (const side of [-1, 1]) {
    const goal = new THREE.Group();
    for (const x of [-3.66, 3.66]) { // 7.32 m regulation width
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3.1, 7), goalMat);
      post.position.set(x, 0.85, 0);
      goal.add(post);
      // Back stanchion + side net.
      const stanchion = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.9, 6), goalMat);
      stanchion.position.set(x, 1.15, -side * 1.15);
      stanchion.rotation.x = -side * 0.42;
      goal.add(stanchion);
      const sideNet = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 2.44), netMat);
      sideNet.position.set(x, 1.22, -side * 1.15);
      sideNet.rotation.y = Math.PI / 2;
      goal.add(sideNet);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 7.5, 7), goalMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.y = 2.44;
    goal.add(bar);
    const backNet = new THREE.Mesh(new THREE.PlaneGeometry(7.32, 2.44), netMat);
    backNet.position.set(0, 1.22, -side * 2.3); // outward, behind the goal line
    goal.add(backNet);
    const topNet = new THREE.Mesh(new THREE.PlaneGeometry(7.32, 2.3), netMat);
    topNet.rotation.x = Math.PI / 2;
    topNet.position.set(0, 2.44, -side * 1.15);
    goal.add(topNet);
    const [gx, gz] = at(side * halfL, 0); // posts on the goal line
    goal.position.set(gx, heightAt(gx, gz) - 0.05, gz);
    goal.rotation.y = Math.atan2(-vz, vx); // local X across the field
    goal.userData.noDrape = true;
    tag(goal, 'goal');
    scene.add(goal);
  }
}

// Vehicle fleet: many makes/styles from supercars to tractors, parked in the
// actual stall grid of the real parking polygons. Brand-inspired silhouettes
// and colours only — no badges or logos. Parts are instanced by geometry so
// hundreds of varied vehicles stay cheap.
// Twenty hand-modelled vehicles. Each body is an extruded side profile
// (hood, windshield, roofline, trunk drawn as one silhouette) with bevelled
// edges, a separate glasshouse, detailed wheels, lights, grille, mirrors
// and snow on the roof. Online CC0 kits (Kenney Car Kit) were checked first;
// their download was unreachable from here and the models need a shared
// texture atlas, so these are modelled in code to match the game's style
// and stay instanced/fast. Brand-inspired silhouettes only, no logos.
//
// Profile points are [z, y] from rear (-z) to front (+z), ground at y=0.
const CAR_MODELS = [
  { name: 'hypercar', weight: 2, width: 2.05, wheelR: 0.37, wheelbase: 1.62,
    palette: ['#b3232a', '#d97a36', '#6a4c93', '#3a8ea5'],
    body: [[-2.4, 0.28], [-2.42, 0.78], [-1.7, 0.92], [-0.7, 1.12], [0.55, 1.08], [1.55, 0.72], [2.42, 0.5], [2.45, 0.3]],
    glass: [[-1.15, 0.94], [-0.62, 1.1], [0.42, 1.06], [1.05, 0.8]],
    extras: ['bigWing', 'diffuser'] },
  { name: 'supercar', weight: 3, width: 2.0, wheelR: 0.37, wheelbase: 1.58,
    palette: ['#e8c766', '#2a9d8f', '#c65d74', '#3586a3', '#f8f9fa'],
    body: [[-2.35, 0.3], [-2.36, 0.82], [-1.55, 0.9], [-0.55, 1.16], [0.7, 1.12], [1.7, 0.68], [2.38, 0.52], [2.4, 0.3]],
    glass: [[-1.0, 0.92], [-0.48, 1.14], [0.58, 1.1], [1.18, 0.78]],
    extras: ['wing'] },
  { name: 'sports coupe', weight: 5, width: 1.9, wheelR: 0.37, wheelbase: 1.52,
    palette: ['#c1121f', '#003049', '#f77f00', '#e8e8e6', '#2c2c30'],
    body: [[-2.3, 0.32], [-2.32, 0.92], [-1.35, 1.0], [-0.45, 1.34], [0.75, 1.3], [1.55, 0.92], [2.32, 0.78], [2.34, 0.34]],
    glass: [[-0.95, 1.02], [-0.4, 1.32], [0.66, 1.28], [1.15, 0.96]],
    extras: ['lipSpoiler'] },
  { name: 'convertible', weight: 3, width: 1.88, wheelR: 0.37, wheelbase: 1.5,
    palette: ['#b3232a', '#d9a441', '#8ecae6', '#e8e8e6'],
    body: [[-2.28, 0.32], [-2.3, 0.9], [-1.2, 0.96], [0.9, 0.96], [1.6, 0.9], [2.3, 0.76], [2.32, 0.34]],
    glass: [[0.55, 0.96], [0.95, 1.32], [1.12, 0.96]],
    extras: ['openTop'] },
  { name: 'muscle car', weight: 4, width: 1.96, wheelR: 0.4, wheelbase: 1.62,
    palette: ['#9d0208', '#370617', '#faa307', '#386641', '#6a4c93'],
    body: [[-2.45, 0.34], [-2.47, 0.98], [-1.3, 1.04], [-0.75, 1.42], [0.45, 1.42], [0.95, 1.04], [2.45, 1.0], [2.47, 0.36]],
    glass: [[-0.95, 1.06], [-0.68, 1.4], [0.38, 1.4], [0.72, 1.06]],
    extras: ['hoodScoop', 'chromeBumpers'] },
  { name: 'classic car', weight: 2, width: 1.92, wheelR: 0.39, wheelbase: 1.58,
    palette: ['#588157', '#bc6c25', '#606c38', '#9d0208', '#e8e8e6'],
    body: [[-2.42, 0.36], [-2.44, 0.94], [-1.5, 1.0], [-0.85, 1.48], [0.5, 1.48], [1.0, 1.02], [2.42, 0.98], [2.44, 0.38]],
    glass: [[-1.05, 1.02], [-0.78, 1.45], [0.42, 1.45], [0.78, 1.04]],
    extras: ['chromeBumpers', 'whitewalls'] },
  { name: 'luxury sedan', weight: 6, width: 1.92, wheelR: 0.38, wheelbase: 1.62,
    palette: ['#14181d', '#e8e8e6', '#343a40', '#1f3a5f'],
    body: [[-2.5, 0.34], [-2.52, 0.98], [-1.45, 1.06], [-0.65, 1.46], [0.85, 1.46], [1.55, 1.0], [2.5, 0.92], [2.52, 0.36]],
    glass: [[-1.1, 1.08], [-0.58, 1.44], [0.78, 1.44], [1.28, 1.04]],
    extras: ['chromeTrim'] },
  { name: 'sedan', weight: 16, width: 1.86, wheelR: 0.37, wheelbase: 1.55,
    palette: ['#b8bcc0', '#3c4a56', '#e8e8e6', '#1f3a5f', '#7a1f1f', '#5d6e5a'],
    body: [[-2.4, 0.34], [-2.42, 0.96], [-1.35, 1.04], [-0.55, 1.44], [0.8, 1.44], [1.5, 1.0], [2.4, 0.9], [2.42, 0.36]],
    glass: [[-1.0, 1.06], [-0.48, 1.42], [0.72, 1.42], [1.22, 1.04]],
    extras: [] },
  { name: 'hatchback', weight: 10, width: 1.82, wheelR: 0.35, wheelbase: 1.38,
    palette: ['#c65d74', '#457b9d', '#d97a36', '#a8dadc', '#e8e8e6'],
    body: [[-2.05, 0.34], [-2.08, 1.28], [-1.15, 1.46], [0.65, 1.46], [1.35, 1.02], [2.08, 0.88], [2.1, 0.36]],
    glass: [[-1.72, 1.08], [-1.08, 1.44], [0.58, 1.44], [1.1, 1.06]],
    extras: [] },
  { name: 'wagon', weight: 5, width: 1.88, wheelR: 0.37, wheelbase: 1.58,
    palette: ['#495057', '#6b705c', '#7f5539', '#274156'],
    body: [[-2.48, 0.34], [-2.5, 1.34], [-1.3, 1.48], [0.7, 1.48], [1.5, 1.02], [2.48, 0.9], [2.5, 0.36]],
    glass: [[-2.18, 1.06], [-1.24, 1.46], [0.62, 1.46], [1.22, 1.06]],
    extras: ['roofRails'] },
  { name: 'crossover', weight: 12, width: 1.92, wheelR: 0.4, wheelbase: 1.52,
    palette: ['#e8e8e6', '#adb5bd', '#457b9d', '#bc6c25', '#2c2c30'],
    body: [[-2.3, 0.4], [-2.32, 1.24], [-1.25, 1.58], [0.7, 1.58], [1.5, 1.12], [2.3, 0.98], [2.32, 0.42]],
    glass: [[-1.85, 1.1], [-1.18, 1.55], [0.62, 1.55], [1.24, 1.12]],
    extras: ['roofRails'] },
  { name: 'SUV', weight: 14, width: 1.98, wheelR: 0.43, wheelbase: 1.58,
    palette: ['#2c2c30', '#e8e8e6', '#274156', '#6b705c', '#7f5539', '#495057'],
    body: [[-2.42, 0.44], [-2.44, 1.52], [-1.3, 1.72], [0.75, 1.72], [1.55, 1.18], [2.42, 1.06], [2.44, 0.46]],
    glass: [[-2.05, 1.16], [-1.22, 1.69], [0.68, 1.69], [1.3, 1.18]],
    extras: ['roofRails'] },
  { name: 'luxury SUV', weight: 5, width: 2.02, wheelR: 0.44, wheelbase: 1.62,
    palette: ['#14181d', '#e8e8e6', '#343a40', '#5d4a7a'],
    body: [[-2.5, 0.46], [-2.52, 1.58], [-1.35, 1.78], [0.8, 1.78], [1.62, 1.22], [2.5, 1.1], [2.52, 0.48]],
    glass: [[-2.12, 1.2], [-1.28, 1.75], [0.72, 1.75], [1.36, 1.22]],
    extras: ['chromeTrim', 'roofRails'] },
  { name: 'pickup', weight: 11, width: 2.02, wheelR: 0.45, wheelbase: 1.78,
    palette: ['#1f3a5f', '#9d0208', '#e8e8e6', '#2c2c30', '#606c38'],
    body: [[-2.65, 0.46], [-2.67, 1.18], [-0.55, 1.18], [-0.35, 1.78], [1.05, 1.78], [1.45, 1.22], [2.65, 1.14], [2.67, 0.48]],
    glass: [[-0.28, 1.24], [-0.18, 1.74], [0.96, 1.74], [1.26, 1.26]],
    extras: ['bed'] },
  { name: 'lifted truck', weight: 4, width: 2.1, wheelR: 0.56, wheelbase: 1.82,
    palette: ['#370617', '#606c38', '#2c2c30', '#bc6c25'],
    body: [[-2.7, 0.72], [-2.72, 1.5], [-0.6, 1.5], [-0.4, 2.08], [1.05, 2.08], [1.5, 1.54], [2.7, 1.46], [2.72, 0.74]],
    glass: [[-0.32, 1.56], [-0.22, 2.04], [0.96, 2.04], [1.3, 1.58]],
    extras: ['bed', 'lightBar'] },
  { name: 'minivan', weight: 6, width: 1.96, wheelR: 0.38, wheelbase: 1.66,
    palette: ['#adb5bd', '#495057', '#7f5539', '#e8e8e6'],
    body: [[-2.52, 0.38], [-2.54, 1.62], [-1.2, 1.76], [0.9, 1.76], [1.8, 1.14], [2.52, 0.98], [2.54, 0.4]],
    glass: [[-2.2, 1.12], [-1.12, 1.73], [0.82, 1.73], [1.52, 1.14]],
    extras: [] },
  { name: 'delivery van', weight: 4, width: 2.06, wheelR: 0.43, wheelbase: 1.86,
    palette: ['#e8e8e6', '#ced4da', '#16294d'],
    body: [[-2.7, 0.44], [-2.72, 2.02], [1.15, 2.02], [1.95, 1.3], [2.7, 1.12], [2.72, 0.46]],
    glass: [[1.28, 1.34], [1.62, 1.86], [2.05, 1.34]],
    extras: [] },
  { name: 'box truck', weight: 2, width: 2.3, wheelR: 0.49, wheelbase: 2.05,
    palette: ['#e8e8e6', '#dee2e6'],
    body: [[-3.1, 0.55], [-3.12, 2.75], [0.85, 2.75], [0.95, 1.7], [1.85, 1.62], [2.55, 1.1], [3.1, 1.02], [3.12, 0.57]],
    glass: [[1.05, 1.18], [1.5, 1.58], [2.25, 1.18]],
    extras: [] },
  { name: 'security SUV', weight: 2, width: 1.98, wheelR: 0.43, wheelbase: 1.58,
    palette: ['#f2f3ee'],
    body: [[-2.42, 0.44], [-2.44, 1.52], [-1.3, 1.72], [0.75, 1.72], [1.55, 1.18], [2.42, 1.06], [2.44, 0.46]],
    glass: [[-2.05, 1.16], [-1.22, 1.69], [0.68, 1.69], [1.3, 1.18]],
    extras: ['securityStripe', 'lightBar'] },
  { name: 'snowplow pickup', weight: 2, width: 2.02, wheelR: 0.45, wheelbase: 1.78,
    palette: ['#e07b2a', '#e8e8e6'],
    body: [[-2.65, 0.46], [-2.67, 1.18], [-0.55, 1.18], [-0.35, 1.78], [1.05, 1.78], [1.45, 1.22], [2.65, 1.14], [2.67, 0.48]],
    glass: [[-0.28, 1.24], [-0.18, 1.74], [0.96, 1.74], [1.26, 1.26]],
    extras: ['bed', 'plow'] },
];
const SPECIAL_VEHICLES = ['tractor', 'golf cart'];

function profileGeometry(points, width, bevel = 0.055) {
  const shape = new THREE.Shape();
  points.forEach(([z, y], i) => (i ? shape.lineTo(z, y) : shape.moveTo(z, y)));
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelEnabled: true,
    bevelThickness: bevel, bevelSize: bevel * 0.85, bevelSegments: 2, steps: 1,
  });
  geo.translate(0, 0, -(width - bevel * 2) / 2);
  geo.rotateY(-Math.PI / 2); // shape x (length) -> world -z... flip below
  geo.scale(-1, 1, 1);
  geo.computeVertexNormals();
  return geo;
}

const carGeoCache = new Map();
function carPartGeometries(model) {
  if (carGeoCache.has(model.name)) return carGeoCache.get(model.name);
  const parts = [];
  const add = (geo, role, x = 0, y = 0, z = 0, rotX = 0, rotY = 0, rotZ = 0) => {
    parts.push({ geo, role, x, y, z, rotX, rotY, rotZ });
  };
  const front = Math.max(...model.body.map(([z]) => z));
  const rear = Math.min(...model.body.map(([z]) => z));
  const roofY = Math.max(...model.body.map(([, y]) => y));
  add(profileGeometry(model.body, model.width), 'body');
  add(profileGeometry(model.glass, model.width - 0.14, 0.04), 'glass');
  // Snow on the roof.
  const glassTop = Math.max(...model.glass.map(([, y]) => y));
  const glassZ = model.glass.map(([z]) => z);
  add(new RoundedBoxGeometry(model.width - 0.34, 0.09, Math.max(...glassZ) - Math.min(...glassZ) - 0.25, 2, 0.04),
    'snow', 0, glassTop + 0.045, (Math.max(...glassZ) + Math.min(...glassZ)) / 2);
  // Wheels: tire, hub, five spokes.
  const wheelX = model.width / 2 - 0.13;
  for (const side of [-1, 1]) {
    for (const z of [model.wheelbase, -model.wheelbase]) {
      add(new THREE.CylinderGeometry(model.wheelR, model.wheelR, 0.3, 22), 'tire',
        side * wheelX, model.wheelR, z, 0, 0, Math.PI / 2);
      add(new THREE.CylinderGeometry(model.wheelR * 0.56, model.wheelR * 0.56, 0.32, 18), 'chrome',
        side * wheelX, model.wheelR, z, 0, 0, Math.PI / 2);
      // Wheel arch shadow.
      add(new THREE.CylinderGeometry(model.wheelR + 0.09, model.wheelR + 0.09, 0.1, 22), 'dark',
        side * (model.width / 2 - 0.04), model.wheelR, z, 0, 0, Math.PI / 2);
    }
  }
  // Lights, grille, mirrors, handles.
  for (const side of [-1, 1]) {
    add(new RoundedBoxGeometry(0.44, 0.16, 0.1, 2, 0.05), 'light', side * model.width * 0.32, 0.78, front + 0.01);
    add(new RoundedBoxGeometry(0.44, 0.14, 0.1, 2, 0.05), 'tail', side * model.width * 0.32, 0.84, rear - 0.01);
    add(new RoundedBoxGeometry(0.1, 0.2, 0.3, 2, 0.04), 'body', side * (model.width / 2 + 0.09), roofY - 0.42, model.wheelbase * 0.72);
    add(new RoundedBoxGeometry(0.05, 0.06, 0.34, 1, 0.02), 'chrome', side * (model.width / 2 + 0.02), 1.02, -0.15);
  }
  add(new RoundedBoxGeometry(model.width * 0.52, 0.26, 0.09, 2, 0.04), 'dark', 0, 0.58, front + 0.01);
  add(new RoundedBoxGeometry(model.width * 0.9, 0.16, 0.12, 2, 0.05), 'dark', 0, 0.34, front - 0.02);
  add(new RoundedBoxGeometry(model.width * 0.9, 0.16, 0.12, 2, 0.05), 'dark', 0, 0.36, rear + 0.02);
  const extras = model.extras || [];
  if (extras.includes('wing') || extras.includes('bigWing')) {
    const h = extras.includes('bigWing') ? 1.32 : 1.14;
    add(new RoundedBoxGeometry(model.width - 0.08, 0.09, 0.52, 2, 0.04), 'dark', 0, h, rear + 0.12, -0.12);
    for (const side of [-1, 1]) {
      add(new RoundedBoxGeometry(0.1, h - 0.78, 0.3, 1, 0.03), 'dark', side * model.width * 0.36, (h + 0.78) / 2, rear + 0.16);
    }
  }
  if (extras.includes('lipSpoiler')) {
    add(new RoundedBoxGeometry(model.width - 0.24, 0.1, 0.34, 2, 0.04), 'body', 0, 1.02, rear + 0.08, -0.18);
  }
  if (extras.includes('hoodScoop')) {
    add(new RoundedBoxGeometry(0.66, 0.2, 1.05, 2, 0.07), 'dark', 0, 1.12, 1.55);
  }
  if (extras.includes('chromeBumpers')) {
    add(new RoundedBoxGeometry(model.width - 0.06, 0.2, 0.22, 2, 0.07), 'chrome', 0, 0.5, front + 0.05);
    add(new RoundedBoxGeometry(model.width - 0.06, 0.2, 0.22, 2, 0.07), 'chrome', 0, 0.52, rear - 0.05);
  }
  if (extras.includes('chromeTrim')) {
    add(new RoundedBoxGeometry(model.width + 0.03, 0.09, front - rear - 0.5, 1, 0.03), 'chrome', 0, 0.92, 0);
  }
  if (extras.includes('roofRails')) {
    for (const side of [-1, 1]) {
      add(new RoundedBoxGeometry(0.09, 0.09, 2.3, 2, 0.04), 'dark', side * (model.width / 2 - 0.28), roofY + 0.06, -0.45);
    }
  }
  if (extras.includes('bed')) {
    add(new RoundedBoxGeometry(model.width - 0.3, 0.1, 1.95, 1, 0.04), 'dark', 0, 1.2, -1.62);
    add(new RoundedBoxGeometry(model.width - 0.34, 0.34, 0.1, 1, 0.04), 'dark', 0, 1.34, -0.62);
  }
  if (extras.includes('openTop')) {
    add(new RoundedBoxGeometry(model.width - 0.42, 0.16, 1.9, 2, 0.06), 'dark', 0, 0.98, -0.55);
    for (const side of [-1, 1]) {
      add(new RoundedBoxGeometry(0.52, 0.55, 0.18, 2, 0.07), 'dark', side * 0.42, 1.08, -1.25, -0.16);
    }
  }
  if (extras.includes('securityStripe')) {
    add(new RoundedBoxGeometry(model.width + 0.04, 0.36, front - rear - 0.4, 1, 0.03), 'dark', 0, 0.78, 0);
  }
  if (extras.includes('lightBar')) {
    add(new RoundedBoxGeometry(1.25, 0.18, 0.42, 2, 0.06), 'light', 0, roofY + 0.12, 0.1);
  }
  if (extras.includes('plow')) {
    add(new RoundedBoxGeometry(2.55, 0.88, 0.16, 2, 0.06), 'light', 0, 0.52, front + 0.55, -0.14);
  }
  if (extras.includes('diffuser')) {
    add(new RoundedBoxGeometry(model.width - 0.3, 0.3, 0.3, 1, 0.05), 'dark', 0, 0.36, rear - 0.08);
  }
  carGeoCache.set(model.name, parts);
  return parts;
}

const specialCache = new Map();
function specialVehicleParts(type) {
  if (specialCache.has(type)) return specialCache.get(type);
  // Tractor and golf cart keep bespoke part-built bodies.
  const parts = [];
  const add = (geo, role, x = 0, y = 0, z = 0, rotX = 0, rotY = 0, rotZ = 0) => {
    parts.push({ geo, role, x, y, z, rotX, rotY, rotZ });
  };
  const box = (w, h, d) => new RoundedBoxGeometry(w, h, d, 2, Math.min(0.1, h * 0.3));
  if (type === 'tractor') {
    add(box(1.5, 0.95, 2.2), 'body', 0, 1.25, 0.95);
    add(box(1.7, 1.65, 1.7), 'glass', 0, 2.05, -0.95);
    add(box(1.85, 0.22, 1.85), 'body', 0, 2.98, -0.95);
    add(box(1.7, 0.09, 1.7), 'snow', 0, 3.14, -0.95);
    add(new THREE.CylinderGeometry(0.09, 0.09, 1.5, 10), 'dark', 0.62, 2.2, 0.55);
    add(box(1.1, 0.5, 0.8), 'dark', 0, 0.75, 2.15);
    for (const side of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.88, 0.88, 0.55, 22), 'tire', side * 0.95, 0.88, -0.95, 0, 0, Math.PI / 2);
      add(new THREE.CylinderGeometry(0.46, 0.46, 0.58, 18), 'chrome', side * 0.95, 0.88, -0.95, 0, 0, Math.PI / 2);
      add(new THREE.CylinderGeometry(0.46, 0.46, 0.36, 18), 'tire', side * 0.78, 0.46, 1.55, 0, 0, Math.PI / 2);
      add(new THREE.CylinderGeometry(0.24, 0.24, 0.38, 14), 'chrome', side * 0.78, 0.46, 1.55, 0, 0, Math.PI / 2);
      add(new RoundedBoxGeometry(0.42, 0.16, 0.1, 2, 0.05), 'light', side * 0.5, 1.45, 2.06);
    }
  } else {
    add(box(1.25, 0.42, 2.5), 'body', 0, 0.55, 0);
    add(box(1.3, 0.12, 1.9), 'body', 0, 1.85, -0.1);
    add(box(1.2, 0.08, 1.8), 'snow', 0, 1.95, -0.1);
    add(box(1.05, 0.4, 0.5), 'dark', 0, 0.95, -0.45);
    for (const side of [-1, 1]) {
      add(box(0.1, 1.1, 0.1), 'dark', side * 0.58, 1.3, 0.75);
      add(box(0.1, 1.1, 0.1), 'dark', side * 0.58, 1.3, -0.95);
      for (const z of [0.85, -0.85]) {
        add(new THREE.CylinderGeometry(0.27, 0.27, 0.22, 16), 'tire', side * 0.56, 0.27, z, 0, 0, Math.PI / 2);
        add(new THREE.CylinderGeometry(0.14, 0.14, 0.24, 12), 'chrome', side * 0.56, 0.27, z, 0, 0, Math.PI / 2);
      }
    }
  }
  specialCache.set(type, parts);
  return parts;
}

// Parking stalls (v0.35.0 aisle-derived layout): stalls flank the real
// service-drive aisles in the data, nose toward the aisle, instead of a
// PCA grid that painted 40% of stalls (and 555 cars) on the driving
// aisles. Every stall centre + corners validate inside the polygon, off
// public roads/footways/buildings, and off service ribbons. Polygons
// with no/few aisles (Lot 19, Lot 7, one unnamed) get a supplementary
// grid whose axis is searched (longest edge / PCA / edge directions /
// cardinal, row phase searched) instead of trusting vertex PCA, which
// was 81 degrees wrong on Lot 19 and 42 degrees on Lot 11 / Lot 23+25.
let PARKING_LAYOUT = null;
function parkingLayout() {
  if (PARKING_LAYOUT) return PARKING_LAYOUT;
  const spots = []; // [x, z, heading, polyIdx]
  const perPoly = [];
  const buildingPoints = CAMPUS_LOCATIONS.filter((l) => l.kind === 'building');
  CAMPUS_LAND.filter((l) => l.kind === 'parking').forEach((land, polyIdx) => {
    const poly = land.poly;
    const [mnx, mxx, mnz, mxz] = polyBBox(poly);
    const segs = ROAD_SEGMENTS.filter((seg) => seg.subtype !== 'rail'
      && seg.maxX > mnx - 16 && seg.minX < mxx + 16
      && seg.maxZ > mnz - 16 && seg.minZ < mxz + 16);
    const blds = BUILDING_BOXES.filter(({ box }) => box[1] > mnx - 6
      && box[0] < mxx + 6 && box[3] > mnz - 6 && box[2] < mxz + 6);
    const validStall = (x, z, fx, fz, ux, uz) => {
      const pts = [[x, z], ...[[2.45, 1.25], [2.45, -1.25], [-2.45, 1.25], [-2.45, -1.25]]
        .map(([a, b]) => [x + fx * a + ux * b, z + fz * a + uz * b])];
      for (const [px, pz] of pts) {
        if (!pointInPoly(px, pz, poly)) return false;
        if (blds.some(({ poly: bp, box }) => px >= box[0] && px <= box[1]
          && pz >= box[2] && pz <= box[3] && pointInPoly(px, pz, bp))) return false;
        for (const seg of segs) {
          const m = seg.half + 1;
          if (px < seg.minX - m || px > seg.maxX + m
            || pz < seg.minZ - m || pz > seg.maxZ + m) continue;
          const dx = seg.bx - seg.ax; const dz = seg.bz - seg.az;
          let t = ((px - seg.ax) * dx + (pz - seg.az) * dz) / ((dx * dx + dz * dz) || 1);
          t = Math.max(0, Math.min(1, t));
          const d = Math.hypot(px - (seg.ax + t * dx), pz - (seg.az + t * dz)) - seg.half;
          if (seg.cls === 'service' ? d < -0.05 : d < 0) return false;
        }
      }
      return true;
    };
    // Aisle-flank stalls.
    const aisle = [];
    for (const seg of segs) {
      if (seg.cls !== 'service') continue;
      const dx = seg.bx - seg.ax; const dz = seg.bz - seg.az;
      const len = Math.hypot(dx, dz);
      if (len < 3) continue;
      const ux = dx / len; const uz = dz / len;
      const vx = -uz; const vz = ux;
      for (const side of [-1, 1]) {
        const fx = -vx * side; const fz = -vz * side; // nose to aisle
        const heading = Math.atan2(fx, fz);
        for (let d = 1.6; d <= len - 1.6; d += 2.7) {
          const x = seg.ax + ux * d + vx * side * (seg.half + 2.55);
          const z = seg.az + uz * d + vz * side * (seg.half + 2.55);
          if (pointInPoly(x, z, poly) && validStall(x, z, fx, fz, ux, uz)) {
            aisle.push([x, z, heading]);
          }
        }
      }
    }
    const kept = [];
    for (const sp of aisle) {
      if (!kept.some((k) => Math.hypot(k[0] - sp[0], k[1] - sp[1]) < 2.3)) kept.push(sp);
    }
    // Supplementary grid only where aisles leave the polygon sparse.
    const area = polyArea(poly);
    let supplement = [];
    let supplementAxisDeg = null;
    if (kept.length < area / 55) {
      const cx = poly.reduce((n, q) => n + q[0], 0) / poly.length;
      const cz = poly.reduce((n, q) => n + q[1], 0) / poly.length;
      let sxx = 0; let szz = 0; let sxz = 0;
      for (const [x, z] of poly) { sxx += (x - cx) ** 2; szz += (z - cz) ** 2; sxz += (x - cx) * (z - cz); }
      const pca = 0.5 * Math.atan2(2 * sxz, sxx - szz);
      const edgeList = [];
      for (let i = 0; i < poly.length; i += 1) {
        const a = poly[i]; const b = poly[(i + 1) % poly.length];
        edgeList.push({
          len: Math.hypot(b[0] - a[0], b[1] - a[1]),
          ang: Math.atan2(b[1] - a[1], b[0] - a[0]),
        });
      }
      edgeList.sort((a, b) => b.len - a.len);
      const candidates = [];
      const addCandidate = (ang) => {
        const a = ((ang % Math.PI) + Math.PI) % Math.PI;
        if (!candidates.some((c) => Math.min(Math.abs(c - a), Math.PI - Math.abs(c - a)) < 0.05)) {
          candidates.push(a);
        }
      };
      addCandidate(edgeList[0].ang); addCandidate(pca);
      for (const e of edgeList.slice(0, 4)) addCandidate(e.ang);
      addCandidate(0); addCandidate(Math.PI / 2);
      const gridSpots = (theta, phase, uPhase) => {
        const ux = Math.cos(theta); const uz = Math.sin(theta);
        const vx = -Math.sin(theta); const vz = Math.cos(theta);
        const us = poly.map(([x, z]) => (x - cx) * ux + (z - cz) * uz);
        const vs = poly.map(([x, z]) => (x - cx) * vx + (z - cz) * vz);
        const uMin = Math.min(...us); const uMax = Math.max(...us);
        const vMin = Math.min(...vs); const vMax = Math.max(...vs);
        if (uMax - uMin < 12 || vMax - vMin < 11) return [];
        const rows = [];
        for (let head = vMin + 0.6 + phase; head + 5 <= vMax - 0.4; head += 16) {
          rows.push({ centre: head + 2.5, nose: 1 });
          if (head + 16 <= vMax - 0.4) rows.push({ centre: head + 13.5, nose: -1 });
        }
        const out = [];
        for (const row of rows) {
          const fx = vx * row.nose; const fz = vz * row.nose;
          const heading = Math.atan2(fx, fz);
          for (let u = uMin + 2.2 + uPhase; u <= uMax - 2.2; u += 2.7) {
            const x = cx + ux * u + vx * row.centre;
            const z = cz + uz * u + vz * row.centre;
            if (validStall(x, z, fx, fz, ux, uz)) out.push([x, z, heading]);
          }
        }
        return out;
      };
      let best = [];
      for (const theta of candidates) {
        for (let phase = -14; phase <= 0; phase += 2) {
          for (const uPhase of [0, 1.35]) {
            const extra = gridSpots(theta, phase, uPhase)
              .filter((sp) => !kept.some((k) => Math.hypot(k[0] - sp[0], k[1] - sp[1]) < 2.3));
            if (extra.length > best.length) {
              best = extra;
              supplementAxisDeg = +(theta * 180 / Math.PI).toFixed(1);
            }
          }
        }
      }
      supplement = best.slice(0, Math.max(0, Math.floor(area / 22) - kept.length));
    }
    const polySpots = [...kept, ...supplement];
    for (const [x, z, heading] of polySpots) spots.push([x, z, heading, polyIdx]);
    const anchors = PARKING_AREAS.filter((lot) => pointInPoly(lot.x, lot.z, poly));
    perPoly.push({
      idx: polyIdx,
      anchor: anchors.map((a) => a.name).join('+') || 'UNNAMED',
      area: Math.round(area),
      aisleStalls: kept.length,
      supplementStalls: supplement.length,
      supplementAxisDeg,
      stalls: polySpots.length,
      accessible: 0,
    });
  });
  // Accessible stalls per polygon (ADA-style scoping, capped): chosen
  // nearest to building points, spread along the lot, every 6th van.
  // The neighbouring stall becomes the hatched access aisle and both are
  // reserved from fleet/hero parking. Sign position is guaranteed by
  // falling back to the stall head itself.
  const adaCount = (n) => (n < 8 ? 0 : n <= 25 ? 1 : n <= 50 ? 2 : n <= 75 ? 3
    : n <= 100 ? 4 : n <= 150 ? 5 : n <= 200 ? 6 : n <= 300 ? 7 : 8);
  const accessible = [];
  const reservedKeys = new Set();
  const keyOf = (x, z) => `${x.toFixed(2)},${z.toFixed(2)}`;
  for (const info of perPoly) {
    const polySpots = spots.filter((sp) => sp[3] === info.idx);
    const want = adaCount(polySpots.length);
    if (!want) continue;
    const ranked = [...polySpots].sort((a, b) => {
      const da = Math.min(...buildingPoints.map((bp) => Math.hypot(a[0] - bp.x, a[1] - bp.z)));
      const db = Math.min(...buildingPoints.map((bp) => Math.hypot(b[0] - bp.x, b[1] - bp.z)));
      return da - db;
    });
    const picked = [];
    for (const minSep of [16, 8, 0]) {
      for (const sp of ranked) {
        if (picked.length >= want) break;
        if (picked.some((k) => Math.hypot(k[0] - sp[0], k[1] - sp[1]) < Math.max(minSep, 3))) continue;
        if (reservedKeys.has(keyOf(sp[0], sp[1]))) continue;
        picked.push(sp);
      }
      if (picked.length >= want) break;
    }
    picked.forEach(([x, z, heading], i) => {
      const fx = Math.sin(heading); const fz = Math.cos(heading);
      const rx = Math.cos(heading); const rz = -Math.sin(heading);
      // Neighbouring stall as access aisle where one exists.
      let aisleStall = null;
      for (const sp of polySpots) {
        const dx = sp[0] - x; const dz = sp[1] - z;
        const lateral = dx * rx + dz * rz;
        const forward = dx * fx + dz * fz;
        if (Math.abs(lateral) > 2.0 && Math.abs(lateral) < 3.4 && Math.abs(forward) < 1.2
          && !reservedKeys.has(keyOf(sp[0], sp[1]))) {
          aisleStall = { x: sp[0], z: sp[1], heading: sp[2] };
          break;
        }
      }
      let aisleSide = aisleStall
        ? Math.sign((aisleStall.x - x) * rx + (aisleStall.z - z) * rz) : 1;
      if (!aisleStall) {
        const land = CAMPUS_LAND.filter((l) => l.kind === 'parking')[info.idx];
        if (!pointInPoly(x + rx * 2.1, z + rz * 2.1, land.poly)) aisleSide = -1;
      }
      // Guaranteed sign: head corners first, stall head as fallback.
      let sign = null;
      for (const lateral of [1.2, -1.2, 0]) {
        const sx = x - fx * 2.45 + rx * lateral;
        const sz = z - fz * 2.45 + rz * lateral;
        if (!inAnyBuilding(sx, sz) && roadEdgeDistance(sx, sz) > -0.1) {
          sign = { x: sx, z: sz };
          break;
        }
      }
      if (!sign) sign = { x: x - fx * 2.45, z: z - fz * 2.45 };
      const entry = {
        x, z, heading, van: i % 6 === 5, polyIdx: info.idx,
        anchor: info.anchor, aisleStall, aisleSide, sign,
      };
      accessible.push(entry);
      reservedKeys.add(keyOf(x, z));
      if (aisleStall) reservedKeys.add(keyOf(aisleStall.x, aisleStall.z));
      info.accessible += 1;
    });
  }
  PARKING_LAYOUT = { spots, perPoly, accessible, reservedKeys };
  if (PLACEMENT) {
    PLACEMENT.accessible = accessible.map((a) => ({
      x: +a.x.toFixed(1), z: +a.z.toFixed(1), van: a.van, anchor: a.anchor,
      hasAisle: Boolean(a.aisleStall), sign: [ +a.sign.x.toFixed(1), +a.sign.z.toFixed(1) ],
    }));
    PLACEMENT.parkingPolys = perPoly;
  }
  return PARKING_LAYOUT;
}
function parkingSpots(rand, keepProbability = 0.52) {
  const layout = parkingLayout();
  if (!rand) return layout.spots;
  // Fleet sampling from the validated layout, accessible stalls and
  // their access aisles always kept empty.
  const keyOf = (x, z) => `${x.toFixed(2)},${z.toFixed(2)}`;
  return layout.spots.filter(([x, z]) => !layout.reservedKeys.has(keyOf(x, z))
    && rand() < keepProbability);
}
function accessibleStalls() {
  return parkingLayout().accessible;
}

// Hero showcase cars snap to validated stalls (see addHeroVehicles); the
// fleet must not also park in those stalls. Replace any fleet spot that
// lands on a hero stall with an unused validated stall, in place, so the
// fleet count and assignment order do not regress.
function reserveHeroStalls(spots) {
  const reserved = resolveHeroSpots().flat();
  if (!reserved.length) return spots;
  const layout = parkingLayout();
  const keyOf = (x, z) => `${x.toFixed(2)},${z.toFixed(2)}`;
  const nearHero = (x, z) => reserved.some(([hx, hz]) => Math.hypot(x - hx, z - hz) < 1.7);
  const taken = new Set(spots.map(([x, z]) => `${x},${z}`));
  const spare = layout.spots.filter(([x, z]) => !taken.has(`${x},${z}`)
    && !nearHero(x, z) && !layout.reservedKeys.has(keyOf(x, z)));
  const needed = spots.filter(([x, z]) => nearHero(x, z)).length;
  const usedSpare = new Set();
  let spareIndex = 0;
  for (let i = 0; i < spots.length; i += 1) {
    if (!nearHero(spots[i][0], spots[i][1])) continue;
    if (!spare.length) break;
    // Spread replacements across lots instead of clustering in the first.
    let pickAt = Math.floor((spareIndex + 0.5) * spare.length / Math.max(1, needed)) % spare.length;
    while (usedSpare.has(pickAt)) pickAt = (pickAt + 1) % spare.length;
    usedSpare.add(pickAt);
    spareIndex += 1;
    spots[i] = spare[pickAt];
  }
  return spots;
}

function addCars(scene) {
  let seed = 20261216;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const spots = reserveHeroStalls(parkingSpots(rand));
  if (!spots.length) return;
  const totalWeight = CAR_MODELS.reduce((n, m) => n + m.weight, 0);
  const pickModel = (x, z) => {
    const r = rand();
    if (Math.hypot(x - 140, z + 60) < 150 && r < 0.18) return CAR_MODELS[Math.floor(rand() * 2)];
    if (x < -180 && z > 0 && r < 0.13) return { name: 'tractor', palette: ['#2d6a4f', '#40916c', '#bc6c25', '#9d0208'] };
    if (x < -260 && r < 0.11) return { name: 'golf cart', palette: ['#e8e8e6', '#16294d', '#2d6a4f'] };
    let roll = rand() * totalWeight;
    for (const model of CAR_MODELS) { roll -= model.weight; if (roll <= 0) return model; }
    return CAR_MODELS[7];
  };
  const buckets = new Map();
  const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion();
  const e = new THREE.Euler(); const v = new THREE.Vector3(); const one = new THREE.Vector3(1, 1, 1);
  const local = new THREE.Matrix4(); const localQ = new THREE.Quaternion();
  const localE = new THREE.Euler(); const localV = new THREE.Vector3();
  for (const [x, z, angle] of spots) {
    const model = pickModel(x, z);
    const color = model.palette[Math.floor(rand() * model.palette.length)];
    const heading = angle; // exactly aligned with stall lines
    const cx = x; const cz = z; // centred in stall
    if (PLACEMENT) PLACEMENT.cars.push([cx, cz, heading, `procedural:${model.name}`]);
    v.set(cx, 0.02, cz);
    m4.compose(v, slopeQuaternion(cx, cz, heading), one);
    const big = ['box truck', 'delivery van', 'tractor', 'minivan', 'pickup', 'snowplow pickup', 'lifted truck'].includes(model.name);
    const reach = model.name === 'golf cart' ? 0.7 : big ? 1.85 : 1.5;
    const cr = model.name === 'golf cart' ? 0.85 : 1.3;
    for (const s of [-reach, 0, reach]) {
      addCollider(cx + Math.sin(heading) * s, cz + Math.cos(heading) * s, cr);
    }
    const parts = SPECIAL_VEHICLES.includes(model.name)
      ? specialVehicleParts(model.name) : carPartGeometries(model);
    for (const part of parts) {
      const key = `${model.name}|${part.role}|${part.geo.uuid}`;
      if (!buckets.has(key)) buckets.set(key, { geo: part.geo, role: part.role, items: [] });
      localE.set(part.rotX, part.rotY, part.rotZ);
      localQ.setFromEuler(localE);
      localV.set(part.x, part.y, part.z);
      local.compose(localV, localQ, one);
      buckets.get(key).items.push({ matrix: m4.clone().multiply(local), color });
    }
  }
  const roleMats = {
    body: new THREE.MeshPhysicalMaterial({ roughness: 0.28, metalness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.25 }),
    glass: new THREE.MeshPhysicalMaterial({ color: '#1c2b36', roughness: 0.12, metalness: 0.4, clearcoat: 0.8 }),
    dark: mat('#23272b', { roughness: 0.7 }),
    chrome: mat('#c8ced2', { roughness: 0.22, metalness: 0.85 }),
    tire: mat('#14161a', { roughness: 0.96 }),
    light: mat('#fff3cf', { emissive: '#d9a441', emissiveIntensity: 0.15 }),
    tail: mat('#c1121f', { emissive: '#7f1d1d', emissiveIntensity: 0.25 }),
    snow: mat('#f2f6f6', { roughness: 0.95 }),
  };
  const colorObj = new THREE.Color();
  for (const { geo, role, items } of buckets.values()) {
    const mesh = new THREE.InstancedMesh(geo, roleMats[role], items.length);
    items.forEach((item, i) => {
      mesh.setMatrixAt(i, item.matrix);
      if (role === 'body') mesh.setColorAt(i, colorObj.set(item.color));
    });
    mesh.castShadow = role === 'body';
    mesh.receiveShadow = role === 'body';
    tag(mesh, 'proceduralCarPart');
    scene.add(mesh);
  }
}


// Kenney Car Kit fleet (CC0): real vehicle models instanced into the
// actual parking stalls, replacing the procedural cars.
// Fleet mix a campus lot actually holds: mostly student/staff cars, a few
// vans/trucks/delivery vehicles, rare taxi/police. No race cars, fire
// trucks, ambulances or garbage trucks parked at random in student lots
// (the hero showcase cars cover the exotic end), and tractors only by
// the MTI/golf maintenance side, not in every south-west lot.
const KENNEY_WEIGHTS = [
  ['sedan', 24], ['suv', 22], ['hatchback-sports', 12], ['sedan-sports', 9],
  ['suv-luxury', 9], ['van', 8], ['truck', 9], ['delivery', 3], ['taxi', 1],
  ['police', 1],
];
// Per-model detail anchors measured from the GLB bounding boxes at scale
// (1.25, 1.15, 1.75), rescaled below to the applied fleet scale
// (1.15, 1.05, 1.55) - they were previously used unscaled, ~13% too long.
// Front is +z (wheel-front parts sit at +z).
// [roofY, roofSnowLength, roofSnowZ, halfWidth, mirrorY, mirrorZ, rearZ]
// Wheels are separate modelled parts in every Kenney vehicle, so the added
// detail is snow on the roof, mirror housings and a rear plate.
const KENNEY_DETAIL = {
  sedan: [1.46, 1.9, -0.2, 0.94, 1.12, 1.05, -2.23],
  'sedan-sports': [1.23, 1.7, -0.25, 0.81, 0.95, 1.0, -2.23],
  'hatchback-sports': [1.23, 2.2, -0.35, 0.81, 0.95, 1.25, -2.5],
  suv: [1.47, 2.6, -0.3, 0.94, 1.14, 1.15, -2.36],
  'suv-luxury': [1.46, 2.7, -0.3, 0.94, 1.13, 1.25, -2.5],
  taxi: [1.4, 1.9, -0.2, 0.94, 1.12, 1.15, -2.45],
  police: [1.4, 1.9, -0.2, 0.94, 1.12, 1.35, -2.71],
  van: [1.52, 3.4, -0.35, 0.94, 1.18, 1.2, -2.41],
  truck: [1.46, 1.5, 0.75, 0.94, 1.14, 1.35, -2.58],
  delivery: [1.87, 4.2, -0.4, 0.94, 1.35, 1.65, -2.85],
  tractor: [1.8, 1.25, -0.55, 0.84, 1.35, 0.15, -1.93],
  race: [0.81, 1.1, -0.1, 0.81, 0.68, 0.95, -2.24],
  ambulance: [2.04, 4.4, -0.45, 0.94, 1.45, 1.65, -2.85],
  firetruck: [1.93, 4.6, -0.4, 0.94, 1.45, 1.8, -2.98],
  'garbage-truck': [1.8, 3.6, -0.7, 1.0, 1.4, 1.95, -3.02],
};
for (const key of Object.keys(KENNEY_DETAIL)) {
  const [roofY, roofLen, roofZ, halfW, mirrorY, mirrorZ, rearZ] = KENNEY_DETAIL[key];
  KENNEY_DETAIL[key] = [
    roofY * (1.05 / 1.15), roofLen * (1.55 / 1.75), roofZ * (1.55 / 1.75),
    halfW * (1.15 / 1.25), mirrorY * (1.05 / 1.15), mirrorZ * (1.55 / 1.75),
    rearZ * (1.55 / 1.75),
  ];
}
function addKenneyFleet(scene) {
  let seed = 20261216;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const spots = reserveHeroStalls(parkingSpots(rand));
  if (!spots.length) { addCars(scene); return; }
  const totalWeight = KENNEY_WEIGHTS.reduce((n, [, weight]) => n + weight, 0);
  const assignments = new Map();
  for (const [x, z, angle] of spots) {
    let roll = rand() * totalWeight;
    let name = 'sedan';
    if (x < -300 && rand() < 0.07) name = 'tractor';
    else {
      for (const [model, weight] of KENNEY_WEIGHTS) { roll -= weight; if (roll <= 0) { name = model; break; } }
    }
    const heading = angle; // exactly aligned with stall lines
    // Long vehicles (delivery van rear at -2.85 m in a 5 m stall) used
    // to poke through the stall head into the row/grass behind; nudge
    // them toward the aisle so the rear stays inside the stall and the
    // nose overhangs the aisle instead, like a real long vehicle.
    const rearZ = KENNEY_DETAIL[name] ? KENNEY_DETAIL[name][6] : -2.3;
    const shift = Math.min(0.6, Math.max(0, -2.35 - rearZ));
    const cx = x + Math.sin(heading) * shift;
    const cz = z + Math.cos(heading) * shift;
    if (PLACEMENT) PLACEMENT.cars.push([cx, cz, heading, name]);
    for (const s of [-1.35, 0, 1.35]) addCollider(cx + Math.sin(heading) * s, cz + Math.cos(heading) * s, 1.15);
    if (!assignments.has(name)) assignments.set(name, []);
    assignments.get(name).push([cx, cz, heading]);
  }
  let texture = null;
  try {
    texture = new THREE.TextureLoader().load(KENNEY_COLORMAP);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = false;
  } catch { texture = null; }
  const loader = new GLTFLoader();
  for (const [name, places] of assignments) {
    const binary = atob(KENNEY_CARS[name]);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    loader.parse(buffer, '', (gltf) => {
      gltf.scene.updateMatrixWorld(true);
      const parts = [];
      gltf.scene.traverse((object) => {
        if (object.isMesh) {
          const material = object.material.clone();
          if (texture) material.map = texture;
          // Desaturate toward realistic fleet colours: grey multiply +
          // higher roughness kills the toy-like saturation.
          if (material.color) material.color.set('#c9cdd1');
          material.roughness = Math.max(material.roughness ?? 0.6, 0.55);
          if ('envMapIntensity' in material) material.envMapIntensity = 0.45;
          material.needsUpdate = true;
          parts.push({ geo: object.geometry, material, matrix: object.matrixWorld.clone() });
        }
      });
      const scale = new THREE.Matrix4().makeScale(1.15, 1.05, 1.55); // fits 2.7x5.0 stall
      // Ground the model by its real lowest point, not its origin.
      let modelMinY = Infinity;
      for (const part of parts) {
        part.geo.computeBoundingBox();
        const bb = part.geo.boundingBox.clone().applyMatrix4(part.matrix);
        modelMinY = Math.min(modelMinY, bb.min.y);
      }
      const baseLift = -modelMinY * 1.15 + 0.02;
      for (const part of parts) {
        const mesh = new THREE.InstancedMesh(part.geo, part.material, places.length);
        const m4 = new THREE.Matrix4();
        places.forEach(([x, z, heading], i) => {
          m4.compose(
            new THREE.Vector3(x, heightAt(x, z) + baseLift, z),
            slopeQuaternion(x, z, heading), new THREE.Vector3(1, 1, 1),
          );
          mesh.setMatrixAt(i, m4.multiply(scale).multiply(part.matrix));
        });
        // Per-car tint variety (multiplies the shared colormap).
        const tints = ['#ffffff', '#f2e8e8', '#e8eef2', '#eef2e4', '#f7ecd4', '#e4e0f2', '#dfe9e2', '#f2dfd8'];
        const tint = new THREE.Color();
        places.forEach((place, i) => {
          const seedTint = Math.abs(Math.sin(place[0] * 12.9898 + place[1] * 78.233) * 43758.5453) % 1;
          mesh.setColorAt(i, tint.set(tints[Math.floor(seedTint * tints.length)]));
        });
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.noDrape = true;
        tag(mesh, 'kenneyCarPart');
        scene.add(mesh);
      }
    }, () => { /* keep hero/procedural vehicles */ });
  }
}

function addTrees(scene) {
  const trees = CAMPUS_TREES.filter(([x, z]) => !inAnyBuilding(x, z)
    && roadEdgeDistance(x, z) >= 0.4
    && !inLandKind(x, z, 'parking') && !inLandKind(x, z, 'water')
    && !inLandKind(x, z, 'pitch') && !inLandKind(x, z, 'stadium')
    // Fairways/greens/tees/bunkers are open on the map; trees sit in rough.
    && !inLandKind(x, z, 'fairway') && !inLandKind(x, z, 'green')
    && !inLandKind(x, z, 'tee') && !inLandKind(x, z, 'bunker'));
  if (PLACEMENT) PLACEMENT.trees.push(...trees.map(([x, z]) => [x, z]));
  for (const [x, z] of trees) addCollider(x, z, 0.6);
  // Species/size variety at the same surveyed positions: broad pines,
  // narrow spruces, bare deciduous and round winter crowns, each tree with
  // its own size factor (shared by trunk/crown/limbs so parts stay joined).
  const tagged = trees.map(([x, z, scale], i) => [x, z, scale, i]);
  const pines = tagged.filter(([, , , i]) => i % 5 < 3);
  const bare = tagged.filter(([, , , i]) => i % 5 >= 3);
  const round = bare.filter(([, , , i]) => hash01(i, 37) < 0.4);
  const bareOnly = bare.filter(([, , , i]) => hash01(i, 37) >= 0.4);
  const sizeVar = (i) => 0.88 + hash01(i, 41) * 0.3;
  const spruce = (i) => hash01(i, 31) < 0.35;
  const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion();
  const v = new THREE.Vector3(); const s = new THREE.Vector3();
  const instanced = (geo, material, list, scaleMul, colors = null, shapeFn = null) => {
    const mesh = new THREE.InstancedMesh(geo, material, list.length);
    const col = new THREE.Color();
    list.forEach(([x, z, scale, idx], i) => {
      const base = scale * scaleMul * sizeVar(idx ?? i);
      const [fx, fy, fz] = shapeFn ? shapeFn(idx ?? i) : [1, 1, 1];
      v.set(x, 0, z); s.set(base * fx, base * fy, base * fz);
      m4.compose(v, q, s); mesh.setMatrixAt(i, m4);
      if (colors) mesh.setColorAt(i, col.set(colors[i % colors.length]));
    });
    mesh.castShadow = true;
    scene.add(mesh);
    return mesh;
  };
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 2.4, 6); trunkGeo.translate(0, 1.2, 0);
  tag(instanced(trunkGeo, mat('#ffffff'), tagged, 1.7,
    ['#5d4632', '#6e5540', '#4e3a2a', '#7a6248'],
    (i) => (spruce(i) && i % 5 < 3 ? [0.85, 1.15, 0.85] : [1, 1, 1])), 'treeTrunks');
  const crownGeo = new THREE.ConeGeometry(2.1, 6.4, 8); crownGeo.translate(0, 5.4, 0);
  tag(instanced(crownGeo, mat('#ffffff', { flatShading: true }), pines, 1.55,
    ['#1f5c3a', '#276b42', '#1a4f33', '#2e7a4a', '#245e46'],
    (i) => (spruce(i) ? [0.72, 1.22, 0.72]
      : [0.94 + hash01(i, 43) * 0.16, 0.95 + hash01(i, 47) * 0.14, 0.94 + hash01(i, 53) * 0.16])), 'treeCrowns');
  // Second, narrower pine tier for a layered silhouette.
  const tierGeo = new THREE.ConeGeometry(1.45, 4.2, 8); tierGeo.translate(0, 8.3, 0);
  tag(instanced(tierGeo, mat('#ffffff', { flatShading: true }), pines, 1.55,
    ['#276b42', '#1f5c3a', '#2e7a4a', '#1a4f33'],
    (i) => (spruce(i) ? [0.7, 1.18, 0.7] : [1, 1, 1])), 'treeCrownTiers');
  const snowGeo = new THREE.ConeGeometry(1.35, 3.6, 8); snowGeo.translate(0, 7.4, 0);
  tag(instanced(snowGeo, mat('#ffffff', { flatShading: true }), pines, 1.55,
    ['#e8f0ec', '#dfe9e4', '#f2f6f2'],
    (i) => (spruce(i) ? [0.72, 1.12, 0.72] : [1, 1, 1])), 'treeSnow');
  // Bare winter deciduous trees: sparse branch cone plus real branch limbs.
  const branchGeo = new THREE.ConeGeometry(2.5, 5.6, 7); branchGeo.translate(0, 5.6, 0);
  tag(instanced(branchGeo, mat('#ffffff', { flatShading: true, transparent: true, opacity: 0.5 }), bareOnly, 1.5,
    ['#6b5a4a', '#7a6752', '#5c4c3e']), 'treeBranches');
  // Round winter crowns (dense ornamental/oak silhouettes) for the rest.
  const roundGeo = new THREE.SphereGeometry(2.35, 10, 7); roundGeo.translate(0, 5.9, 0);
  tag(instanced(roundGeo, mat('#ffffff', { flatShading: true }), round, 1.45,
    ['#5c6e46', '#6b7a4e', '#54663f', '#71684a'],
    (i) => [0.95 + hash01(i, 59) * 0.2, 0.8, 0.95 + hash01(i, 61) * 0.2]), 'treeRoundCrowns');
  const roundSnowGeo = new THREE.SphereGeometry(1.7, 9, 6); roundSnowGeo.translate(0, 7.35, 0);
  tag(instanced(roundSnowGeo, mat('#ffffff', { flatShading: true }), round, 1.45,
    ['#e8f0ec', '#f2f6f2'], () => [1, 0.42, 1]), 'treeRoundSnow');
  const limbGeo = new THREE.CylinderGeometry(0.035, 0.09, 1, 5); limbGeo.translate(0, 0.5, 0);
  const limbs = new THREE.InstancedMesh(limbGeo, mat('#5c4a38'), bare.length * 4);
  {
    const e = new THREE.Euler(); const qq = new THREE.Quaternion();
    let li = 0;
    bare.forEach(([x, z, scale, idx]) => {
      const grown = scale * sizeVar(idx);
      for (let k = 0; k < 4; k += 1) {
        const yaw = idx * 1.7 + k * (Math.PI / 2) + 0.4;
        e.set(0.55 + (k % 2) * 0.22, yaw, 0, 'YXZ'); qq.setFromEuler(e);
        v.set(x, 3.1 * grown, z);
        s.set(grown, (3.6 + (k % 3)) * grown, grown);
        m4.compose(v, qq, s); limbs.setMatrixAt(li, m4); li += 1;
      }
    });
  }
  limbs.castShadow = true;
  tag(limbs, 'treeLimbs');
  scene.add(limbs);
}

function addLampsAndBanners(scene) {
  const positions = [];
  for (const road of CAMPUS_ROADS) {
    // University Avenue is 'unclassified' in the data; the main entrance
    // avenue must have lamps/banners like the other named avenues.
    if (!['primary', 'residential', 'tertiary'].includes(road.cls)
      && road.name !== 'University Avenue') continue;
    let carry = 0;
    for (let i = 1; i < road.points.length; i += 1) {
      const [ax, az] = road.points[i - 1]; const [bx, bz] = road.points[i];
      const segLen = Math.hypot(bx - ax, bz - az);
      for (let d = 16 - carry; d < segLen; d += 34) {
        const t = d / segLen;
        const angle = Math.atan2(bx - ax, bz - az);
        const sideSign = positions.length % 2 ? 1 : -1;
        const side = sideSign * (road.width / 2 + 1.4);
        positions.push([
          ax + (bx - ax) * t + Math.cos(angle) * side,
          az + (bz - az) * t - Math.sin(angle) * side,
          angle, road.name, sideSign,
        ]);
      }
      carry = (carry + segLen) % 34;
    }
  }
  const kept = [];
  for (const p of positions) {
    if (inAnyBuilding(p[0], p[1]) || roadEdgeDistance(p[0], p[1]) < 0.25) continue;
    // A verge pole may sit on lot-edge asphalt, but never inside a
    // parking stall where a car would park into it.
    if (parkingSpots(null, 1).some(([sx, sz]) => Math.hypot(sx - p[0], sz - p[1]) < 2.6)) continue;
    if (kept.some(([x, z]) => Math.hypot(x - p[0], z - p[1]) < 18)) continue;
    kept.push(p);
  }
  positions.length = 0; positions.push(...kept);
  LAMP_POSITIONS = positions;
  if (PLACEMENT) PLACEMENT.lamps.push(...positions.map(([x, z]) => [x, z]));
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 6.2, 7); poleGeo.translate(0, 3.1, 0);
  const poles = new THREE.InstancedMesh(poleGeo, mat('#28343a', { metalness: 0.45, roughness: 0.6 }), positions.length);
  // One head design only: the detail pass adds twin arms/heads; the old
  // centre sphere made every lamp read as three heads in daytime glare.
  const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.01, 4, 3),
    mat('#ffe4aa'), 0);
  const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion();
  const v = new THREE.Vector3(); const one = new THREE.Vector3(1, 1, 1);
  positions.forEach(([x, z], i) => {
    v.set(x, 0, z); m4.compose(v, q, one);
    poles.setMatrixAt(i, m4); heads.setMatrixAt(i, m4);
    addCollider(x, z, 0.38);
  });
  tag(poles, 'lampPoles'); tag(heads, 'lampHeads');
  scene.add(poles, heads);
  // Navy TRINE banners + Christmas wreaths on the named avenues.
  const bannerTex = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 320;
    const g = c.getContext('2d');
    g.fillStyle = '#16294d'; g.fillRect(0, 0, 128, 320);
    g.fillStyle = '#e8c766'; g.font = '700 84px Georgia, serif'; g.textAlign = 'center';
    g.fillText('T', 64, 92);
    g.fillStyle = '#ffffff'; g.font = '700 54px Arial';
    'TRINE'.split('').forEach((ch, i) => g.fillText(ch, 64, 168 + i * 42));
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; return tex;
  })();
  const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, side: THREE.DoubleSide, roughness: 0.8 });
  const wreathGeo = new THREE.TorusGeometry(0.55, 0.18, 8, 18);
  const wreathMat = mat('#2c5c40', { flatShading: true });
  // Per-street quotas with even stride selection: the old first-come cap
  // starved eastern Maumee/Thunder and gave University Avenue none.
  const BANNER_STREETS = ['West Maumee Street', 'University Avenue',
    'Thunder Drive', 'Park Avenue', 'College Street'];
  const eligible = positions.filter(([, , , name]) => BANNER_STREETS.includes(name));
  const bannerLamps = [];
  for (const street of BANNER_STREETS) {
    const onStreet = eligible.filter(([, , , name]) => name === street)
      .sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));
    if (!onStreet.length) continue;
    const quota = Math.max(2, Math.round(72 * onStreet.length / Math.max(1, eligible.length)));
    const stride = Math.max(1, Math.floor(onStreet.length / quota));
    for (let i = 0; i < onStreet.length && bannerLamps.filter(
      ([, , , n]) => n === street,
    ).length < quota; i += stride) bannerLamps.push(onStreet[i]);
  }
  BANNER_LAMP_KEYS = new Set(bannerLamps.map(([x, z]) => `${x.toFixed(1)},${z.toFixed(1)}`));
  if (PLACEMENT) PLACEMENT.banners = bannerLamps.map(([x, z, , name]) => [name, x, z]);
  for (const [x, z, angle, , sideSign] of bannerLamps) {
    const lampGroup = new THREE.Group();
    // Bracket/banner/wreath hang toward the road on every lamp; the old
    // fixed +perp offset hung them over the grass behind half the poles.
    const perpX = Math.cos(angle) * -(sideSign || 1);
    const perpZ = -Math.sin(angle) * -(sideSign || 1);
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.07, 0.07),
      mat('#28343a', { metalness: 0.45, roughness: 0.6 }));
    bracket.position.set(perpX * 0.28, 5.95, perpZ * 0.28);
    bracket.rotation.y = angle + Math.PI / 2;
    lampGroup.add(bracket);
    // Shorter banner + lower wreath: spans no longer overlap.
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 2.4), bannerMat);
    banner.position.set(perpX * 0.55, 4.65, perpZ * 0.55);
    banner.rotation.y = angle;
    lampGroup.add(banner);
    const wreath = new THREE.Mesh(wreathGeo, wreathMat);
    wreath.position.set(perpX * 0.55, 2.65, perpZ * 0.55);
    wreath.rotation.y = angle;
    lampGroup.add(wreath);
    const bow = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), mat('#b3232a'));
    bow.position.set(perpX * 0.55, 2.15, perpZ * 0.55);
    lampGroup.add(bow);
    lampGroup.position.set(x, heightAt(x, z), z);
    lampGroup.userData.noDrape = true;
    tag(lampGroup, 'lampBanner');
    scene.add(lampGroup);
  }
}


// Dormers + brick chimneys on the historic sage-roof buildings, as drawn on
// the illustrated map.
function addRoofDetails(scene, building, height, roofColor, baseY = 0) {
  const isFabiani = building.name.includes('Fabiani Hall');
  if (!['Academic', 'Administrative'].includes(building.cat) && !isFabiani) return;
  // Verified: Forman low-pitch roof, Sponsel charcoal roof and Furth cross
  // roof carry no generic dormers/chimneys.
  if (/Forman|Sponsel|Furth/.test(building.name)) return;
  const [minX, maxX, minZ, maxZ] = polyBBox(building.poly);
  const cx = (minX + maxX) / 2; const cz = (minZ + maxZ) / 2;
  if (maxX - minX < 18 || maxZ - minZ < 12) return;
  const dormerMat = mat(roofColor, { roughness: 0.92 });
  const faceMat = mat('#ece3cf');
  const alongX = (maxX - minX) >= (maxZ - minZ);
  const longLen = alongX ? maxX - minX : maxZ - minZ;
  const n = isFabiani ? 4 : Math.min(7, Math.max(1, Math.floor(longLen / 11)));
  for (let i = 0; i < n; i += 1) {
    const along = (i - (n - 1) / 2) * 10;
    for (const side of (isFabiani ? [1] : [-1, 1])) {
      const x = alongX ? cx + along : cx + side * (maxX - minX) * 0.3;
      const z = alongX ? cz + side * (maxZ - minZ) * 0.3 : cz + along;
      if (!pointInPoly(x, z, building.poly)) continue;
      const dormer = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.9, 1.5), faceMat);
      body.position.y = 0.95;
      dormer.add(body);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(1.45, 1.1, 4), dormerMat);
      cap.rotation.y = Math.PI / 4;
      cap.position.y = 2.45;
      dormer.add(cap);
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.25, 0.12),
        mat('#39545e', { emissive: '#7a5a26', emissiveIntensity: 0.3 }));
      win.position.set(0, 1.0, side * 0.78);
      dormer.add(win);
      dormer.position.set(x, baseY + height + 1.15, z);
      if (!alongX) dormer.rotation.y = Math.PI / 2;
      dormer.userData.noDrape = true;
      tag(dormer, 'dormer');
      scene.add(dormer);
    }
  }
  for (const dx of (isFabiani ? [] : [-0.32, 0.32])) {
    const x = alongX ? cx + dx * (maxX - minX) : cx;
    const chimZ = alongX ? cz : cz + dx * (maxZ - minZ);
    if (!pointInPoly(x, chimZ, building.poly)) continue;
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.3, 3.4, 1.3), mat('#9e5843'));
    chimney.position.set(x, baseY + height + 3.4, chimZ);
    chimney.userData.noDrape = true;
    tag(chimney, 'chimney');
    chimney.castShadow = true;
    scene.add(chimney);
    const snowCap = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.32, 1.55), mat('#edf2f7'));
    snowCap.position.set(x, baseY + height + 5.25, chimZ);
    snowCap.userData.noDrape = true;
    scene.add(snowCap);
  }
}

// Stall lines: thin faded paint, drawn from the exact spot transform
// cars park in (same centre + heading), side lines + head line only.
function addParkingLines(scene) {
  const spots = parkingSpots(null, 1);
  if (!spots.length) return;
  const sideGeo = new THREE.PlaneGeometry(0.11, 5.0);
  sideGeo.rotateX(-Math.PI / 2);
  const headGeo = new THREE.PlaneGeometry(2.7, 0.11);
  headGeo.rotateX(-Math.PI / 2);
  const paint = mat('#d6ba6d', { side: THREE.DoubleSide, roughness: 0.95 }); // faded gold, per map
  const sides = new THREE.InstancedMesh(sideGeo, paint, spots.length * 2);
  const heads = new THREE.InstancedMesh(headGeo, paint, spots.length);
  const m4 = new THREE.Matrix4(); const v = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  let idx = 0;
  const drawnSides = new Set();
  spots.forEach(([x, z, angle], i) => {
    const rx = Math.cos(angle); const rz = -Math.sin(angle); // right
    const fx = Math.sin(angle); const fz = Math.cos(angle); // nose/aisle
    for (const side of [-1.35, 1.35]) {
      const lx = x + rx * side; const lz = z + rz * side;
      // Shared boundary between adjacent stalls drawn once (coincident
      // quads z-fought).
      const key = `${lx.toFixed(1)},${lz.toFixed(1)},${angle.toFixed(2)}`;
      if (drawnSides.has(key)) continue;
      drawnSides.add(key);
      v.set(lx, heightAt(lx, lz) + 0.045, lz);
      m4.compose(v, slopeQuaternion(lx, lz, angle), one);
      sides.setMatrixAt(idx, m4); idx += 1;
    }
    const hx = x - fx * 2.5; const hz = z - fz * 2.5; // head, opposite aisle
    v.set(hx, heightAt(hx, hz) + 0.045, hz);
    m4.compose(v, slopeQuaternion(hx, hz, angle), one);
    heads.setMatrixAt(i, m4);
  });
  sides.count = idx;
  sides.userData.noDrape = true; heads.userData.noDrape = true;
  tag(sides, 'parkingLines'); tag(heads, 'parkingLineHeads');
  scene.add(sides); scene.add(heads);
}

// Ryan Tennis Center courts, Jannen/softball diamonds, quad brick walk
// with flag poles, Taylor Hall cupola, James Center teal roof section and a
// navy stadium scoreboard — features drawn on the illustrated map, placed
// from the real polygons (v0.27.0 map-verification pass).

// Open-front dugout: back wall, roof on posts, bench. Faces +Z locally.
function addDugout(scene, x, z, yaw, length = 11) {
  const group = new THREE.Group();
  const navy = mat('#1b3a6b');
  const back = new THREE.Mesh(new THREE.BoxGeometry(length, 2.6, 0.35), navy);
  back.position.set(0, 1.3, -1.5);
  back.castShadow = true;
  group.add(back);
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.6, 3.2), navy);
    wall.position.set(side * (length / 2 - 0.18), 1.3, 0);
    group.add(wall);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.9, 7),
      mat('#39444a', { metalness: 0.5, roughness: 0.5 }));
    post.position.set(side * (length / 2 - 0.4), 1.45, 1.5);
    group.add(post);
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(length + 0.6, 0.22, 3.9), navy);
  roof.position.set(0, 2.85, 0);
  roof.castShadow = true;
  group.add(roof);
  const snow = new THREE.Mesh(new THREE.BoxGeometry(length + 0.6, 0.14, 3.9), mat('#edf2f7'));
  snow.position.set(0, 3.03, 0);
  group.add(snow);
  const bench = new THREE.Mesh(new THREE.BoxGeometry(length - 1.6, 0.14, 0.5),
    mat('#7a5c40'));
  bench.position.set(0, 0.55, -0.9);
  group.add(bench);
  group.position.set(x, heightAt(x, z) - 0.04, z);
  group.rotation.y = yaw;
  group.userData.noDrape = true;
  tag(group, 'dugout');
  scene.add(group);
  // Collider chain along the back wall (one central circle blocked the
  // open front and left both ends walk-through).
  for (let lx = -length / 2 + 0.6; lx <= length / 2 - 0.6; lx += 2.0) {
    const wx = x + lx * Math.cos(yaw) - 1.5 * Math.sin(yaw);
    const wz = z - lx * Math.sin(yaw) - 1.5 * Math.cos(yaw);
    addCollider(wx, wz, 1.05);
  }
}

// Baseball/softball diamond with home at the NW corner, foul lines east
// and south, outfield to the SE — the orientation of both real field
// polygons. Grass infield with dirt cutouts only (home circle, mound,
// base cutouts, basepaths), not a full dirt square.
function addDiamond(scene, centre, basepath, foulEastX, foulSouthZ, label) {
  const dirt = mat('#d9b380', { roughness: 1, side: THREE.DoubleSide });
  const home = [centre.x - basepath / 2, centre.z - basepath / 2];
  const first = [home[0] + basepath, home[1]];
  const second = [home[0] + basepath, home[1] + basepath];
  const third = [home[0], home[1] + basepath];
  const disc = (x, z, r, kind) => {
    const geo = new THREE.CircleGeometry(r, 20);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      pos.setY(i, heightAt(x + pos.getX(i), z + pos.getZ(i)) + 0.055);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, dirt);
    mesh.position.set(x, 0, z);
    mesh.userData.noDrape = true;
    tag(mesh, kind);
    mesh.receiveShadow = true;
    scene.add(mesh);
  };
  disc(home[0], home[1], 3.2, 'homePlate');
  disc(first[0], first[1], 1.9, 'baseCutout');
  disc(second[0], second[1], 1.9, 'baseCutout');
  disc(third[0], third[1], 1.9, 'baseCutout');
  // Dirt basepaths between the cutouts.
  const pathPairs = [[home, first], [first, second], [second, third], [third, home]];
  for (const [[ax, az], [bx, bz]] of pathPairs) {
    dSegment(scene, 'basepaths', ax, az, bx, bz, 1.15, 0.04, '#d9b380', 'paint', 0.045);
  }
  // Warning-track arc of dirt inside the outfield fence line.
  const trackR = Math.min(foulEastX - home[0], foulSouthZ - home[1]) - 3;
  for (let a = 0; a < Math.PI / 2; a += Math.PI / 36) {
    const a2 = a + Math.PI / 36;
    dSegment(scene, 'warningTrack',
      home[0] + Math.cos(a) * trackR, home[1] + Math.sin(a) * trackR,
      home[0] + Math.cos(a2) * trackR, home[1] + Math.sin(a2) * trackR,
      3.0, 0.04, '#c9a06a', 'paint', 0.045);
  }
  const isSoftball = basepath < 20;
  // Regulation pitching distance on the home-2B axis (Jannen mound was
  // at the square centre, 19.4 m; regulation 18.44 m. Softball 13.11 m).
  const pitchDist = isSoftball ? 13.11 : 18.44;
  const moundX = home[0] + pitchDist / Math.SQRT2;
  const moundZ = home[1] + pitchDist / Math.SQRT2;
  const mound = new THREE.Mesh(
    new THREE.CylinderGeometry(isSoftball ? 2.44 : 2.7, isSoftball ? 2.44 : 3.4, isSoftball ? 0.06 : 0.5, 16), dirt);
  mound.position.set(moundX, heightAt(moundX, moundZ) + (isSoftball ? 0.04 : 0.1), moundZ);
  mound.userData.noDrape = true;
  tag(mound, 'mound');
  scene.add(mound);
  const rubber = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.1, 0.2), mat('#f2f3ee'));
  rubber.position.set(moundX, heightAt(moundX, moundZ) + (isSoftball ? 0.1 : 0.38), moundZ);
  rubber.rotation.y = Math.PI / 4;
  rubber.userData.noDrape = true;
  tag(rubber, 'pitchingRubber');
  scene.add(rubber);
  // Backstop: mesh arc behind home (NW) with posts, top rail, colliders.
  const backstopMat = mat('#39444a', { transparent: true, opacity: 0.45, side: THREE.DoubleSide });
  for (let i = 0; i < 6; i += 1) {
    const a1 = Math.PI + (i / 6) * Math.PI / 2;
    const a2 = Math.PI + ((i + 1) / 6) * Math.PI / 2;
    const x1 = home[0] + Math.cos(a1) * 7.5; const z1 = home[1] + Math.sin(a1) * 7.5;
    const x2 = home[0] + Math.cos(a2) * 7.5; const z2 = home[1] + Math.sin(a2) * 7.5;
    const segLen = Math.hypot(x2 - x1, z2 - z1);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(segLen, 4.6), backstopMat);
    mesh.position.set((x1 + x2) / 2, heightAt((x1 + x2) / 2, (z1 + z2) / 2) + 2.3, (z1 + z2) / 2);
    mesh.rotation.y = Math.atan2(x2 - x1, z2 - z1) + Math.PI / 2;
    mesh.userData.noDrape = true;
    tag(mesh, 'backstopMesh');
    scene.add(mesh);
    addCollider((x1 + x2) / 2, (z1 + z2) / 2, segLen / 2);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 4.8, 7), mat('#39444a'));
    post.position.set(x1, heightAt(x1, z1) + 2.4, z1);
    post.userData.noDrape = true;
    tag(post, 'backstopPost');
    scene.add(post);
  }
  // Foul poles at the outfield fence corners.
  for (const [fx, fz] of [[foulEastX, home[1]], [home[0], foulSouthZ]]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 9, 8), mat('#e8c33c'));
    pole.position.set(fx, heightAt(fx, fz) + 4.5, fz);
    pole.userData.noDrape = true;
    tag(pole, 'foulPole');
    scene.add(pole);
    addCollider(fx, fz, 0.4);
  }
  if (PLACEMENT) {
    PLACEMENT.diamonds.push({
      label, home, first, second, third,
      mound: [moundX, moundZ], pitchDist, foulEastX, foulSouthZ,
    });
  }
  return { home, first, second, third };
}

function addMapFeatures(scene) {
  const place = (name) => CAMPUS_LOCATIONS.find((placeItem) => placeItem.name.includes(name));
  // Ryan Tennis Center: 6 courts in two groups (2 west + 4 east) on the
  // real court-polygon centres, spanning x -253.7..-149.0 at z ~-73.6.
  const tennisPolys = CAMPUS_LAND
    .filter((land) => land.kind === 'pitch')
    .map((land) => ({ land, box: polyBBox(land.poly) }))
    .filter(({ box }) => box[1] - box[0] < 20 && box[3] - box[2] < 30)
    .sort((a, b) => a.box[0] - b.box[0]);
  if (tennisPolys.length) {
    const centres = tennisPolys.map(({ box }) => [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2]);
    const surroundMat = mat('#2e5fa3', { roughness: 1, side: THREE.DoubleSide });
    // Two surround slabs, one per group, with the central walkway gap open.
    for (const group of [centres.slice(0, 2), centres.slice(2)]) {
      if (!group.length) continue;
      const minX = Math.min(...group.map(([x]) => x)) - 9;
      const maxX = Math.max(...group.map(([x]) => x)) + 9;
      addDrapedPlane(scene, maxX - minX, 31, (minX + maxX) / 2, -73.6,
        surroundMat, 0.045, 0, 'tennisSurround');
    }
    const courtMat = mat('#2fa39a', { roughness: 0.95, side: THREE.DoubleSide });
    const lineMat = mat('#eef0e2', { side: THREE.DoubleSide });
    for (const [x, z] of centres) {
      addDrapedPlane(scene, 11, 23.8, x, z, courtMat, 0.06, 0, 'tennisCourt');
      for (const dz of [-11.9, 11.9]) {
        addDrapedPlane(scene, 10.2, 0.28, x, z + dz, lineMat, 0.075, 0, 'tennisLine');
      }
      const net = new THREE.Mesh(new THREE.BoxGeometry(11.4, 1.07, 0.08),
        mat('#20303a', { transparent: true, opacity: 0.55 }));
      net.position.set(x, heightAt(x, z) + 0.535, z);
      net.userData.noDrape = true;
      tag(net, 'netTennis');
      scene.add(net);
    }
    if (PLACEMENT) PLACEMENT.tennisCourts = centres;
    const fenceMat = mat('#2c5c40', { transparent: true, opacity: 0.5, side: THREE.DoubleSide });
    const fenceRun = (x, z, wdt, rot, gate = false) => {
      const cos = Math.cos(rot); const sin = Math.sin(rot);
      if (gate && wdt > 10) {
        // 2.4 m gate gap at the centre of the south fence.
        const half = (wdt - 2.4) / 2;
        const off = 1.2 + half / 2;
        fenceRun(x - cos * off, z + sin * off, half, rot);
        fenceRun(x + cos * off, z - sin * off, half, rot);
        return;
      }
      const fenceGeo = new THREE.PlaneGeometry(wdt, 3.2, Math.ceil(wdt / 4), 1);
      const pos = fenceGeo.attributes.position;
      for (let i = 0; i < pos.count; i += 1) {
        const lx = pos.getX(i);
        pos.setY(i, pos.getY(i) + heightAt(x + lx * cos, z - lx * sin) - heightAt(x, z));
      }
      fenceGeo.computeVertexNormals();
      const fence = new THREE.Mesh(fenceGeo, fenceMat);
      fence.position.set(x, heightAt(x, z) + 1.6, z);
      fence.rotation.y = rot;
      fence.userData.noDrape = true;
      tag(fence, 'fenceTennis');
      scene.add(fence);
      // Posts + collider chain (fences were walk-through).
      for (let lx = -wdt / 2; lx <= wdt / 2 + 0.1; lx += 5) {
        const px = x + lx * cos; const pz = z - lx * sin;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.3, 6), mat('#2c5c40'));
        post.position.set(px, heightAt(px, pz) + 1.65, pz);
        post.userData.noDrape = true;
        tag(post, 'fenceTennisPost');
        scene.add(post);
        addCollider(px, pz, 2.6);
      }
    };
    for (const group of [centres.slice(0, 2), centres.slice(2)]) {
      if (!group.length) continue;
      const minX = Math.min(...group.map(([x]) => x)) - 9;
      const maxX = Math.max(...group.map(([x]) => x)) + 9;
      const midX = (minX + maxX) / 2;
      fenceRun(midX, -89.1, maxX - minX, 0);
      fenceRun(midX, -58.1, maxX - minX, 0, true); // south gate
      fenceRun(minX, -73.6, 31, Math.PI / 2);
      fenceRun(maxX, -73.6, 31, Math.PI / 2);
    }
  }
  const jannen = place('Jannen Field');
  if (jannen) {
    // 90 ft basepaths; mound/diamond centre at the official place point.
    addDiamond(scene, jannen, 27.43, 80, 270, 'Jannen Field');
    addDugout(scene, 18, 168, 0, 11); // north dugout, faces south
    addDugout(scene, -30, 205, Math.PI / 2, 11); // west dugout, faces east
  }
  const softball = place('Softball Field');
  if (softball) {
    // 60 ft basepaths, same NW-home orientation as Jannen.
    addDiamond(scene, softball, 18.29, 38, 355, 'SportONE/Parkview Softball Field');
    addDugout(scene, 8, 296, 0, 9);
    addDugout(scene, -32, 320, Math.PI / 2, 9);
  }
  const fountain = CAMPUS_FEATURES.find((f) => f.kind === 'fountain');
  if (fountain) {
    // Brick quad walk on the real north-south footway past the fountain
    // (x ~389), in two runs clear of the basin. The old 150 m east-west
    // allée ran through Forman Hall (32% of it inside the building).
    const brickMat = mat('#b06a5a', { roughness: 1, side: THREE.DoubleSide });
    addDrapedPlane(scene, 4, 28, fountain.x + 0.3, fountain.z - 21.6,
      brickMat, 0.035, 0, 'allee');
    addDrapedPlane(scene, 4, 11, fountain.x + 0.3, fountain.z + 12.9,
      brickMat, 0.035, 0, 'allee');
    const flagColors = ['#16294d', '#e8c766', '#ffffff'];
    flagColors.forEach((color, i) => {
      // Row west of the quad brick walk (x ~389): each pole steps west
      // until it stands clear of the walk surface.
      let x = fountain.x - 16.5 + i * 6.5;
      const z = fountain.z - 9;
      while (roadEdgeDistance(x, z) < 0.8 && x > fountain.x - 30) x -= 1.5;
      const flagGroup = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 11.6, 7),
        mat('#8b979c', { metalness: 0.5, roughness: 0.45 }));
      pole.position.y = 5.2;
      flagGroup.add(pole);
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8),
        mat('#e8c766', { metalness: 0.6, roughness: 0.35 }));
      finial.position.y = 11.15;
      flagGroup.add(finial);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 0.5, 10),
        mat('#9aa5a2'));
      base.position.y = 0.25;
      flagGroup.add(base);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.85, 6, 1),
        mat(color, { side: THREE.DoubleSide, roughness: 0.85 }));
      {
        const pos = flag.geometry.attributes.position;
        for (let v = 0; v < pos.count; v += 1) {
          pos.setZ(v, Math.sin((pos.getX(v) + 1.55) * 1.6) * 0.14);
        }
        flag.geometry.computeVertexNormals();
      }
      flag.position.set(1.6, 9.9, 0);
      flagGroup.add(flag);
      flagGroup.position.set(x, heightAt(x, z), z);
      flagGroup.userData.noDrape = true;
      tag(flagGroup, 'flagPole');
      scene.add(flagGroup);
      addCollider(x, z, 0.45);
    });
  }
  const taylor = place('Taylor Hall');
  if (taylor) {
    const tower = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(4.6, 7.5, 4.6), mat('#b65a4a'));
    shaft.position.y = 3.75;
    shaft.castShadow = true;
    tower.add(shaft);
    const belfry = new THREE.Mesh(new THREE.BoxGeometry(3.7, 2.6, 3.7), mat('#ece3cf'));
    belfry.position.y = 8.7;
    tower.add(belfry);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(3.1, 5.4, 4), mat('#8fa998', { flatShading: true }));
    spire.rotation.y = Math.PI / 4;
    spire.position.y = 12.7;
    spire.castShadow = true;
    tower.add(spire);
    const towerY = buildingTopY('Taylor Hall') - 0.3;
    tower.position.set(taylor.x, towerY, taylor.z);
    tower.userData.noDrape = true;
    tag(tower, 'taylorTower');
    scene.add(tower);
    stringLights(scene,
      new THREE.Vector3(taylor.x - 2.4, towerY + 11, taylor.z),
      new THREE.Vector3(taylor.x + 2.4, towerY + 11, taylor.z), 1.0, 9);
  }
  const uc = place('James University Center');
  if (uc) {
    // Teal roof section on the west side, kept inside the footprint
    // (x 78-112; footprint west wall x 76.5; the old slab overhung 11.5 m).
    const teal = new THREE.Mesh(new THREE.BoxGeometry(30, 1.1, 56), mat('#2f6b5e', { roughness: 0.8 }));
    teal.position.set(uc.x - 19, buildingTopY('James University Center') + 0.75, uc.z);
    teal.rotation.z = 0.04;
    teal.userData.noDrape = true;
    tag(teal, 'tealRoof');
    teal.castShadow = true;
    scene.add(teal);
  }
  const stadium = place('Fred Zollner Athletic Stadium');
  if (stadium) {
    // Scoreboard beyond the SE end zone on the field's NW-SE axis
    // (centre 55.05,37.13 + axis*72), facing back NW over the field.
    const board = new THREE.Group();
    for (const dx of [-3.4, 3.4]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 9.8, 8), mat('#39444a'));
      post.position.set(dx, 4.1, 0);
      board.add(post);
    }
    const panel = new THREE.Mesh(new THREE.BoxGeometry(11.5, 5.6, 0.5), mat('#16294d'));
    panel.position.y = 11.5;
    panel.castShadow = true;
    board.add(panel);
    // Fixed scoreboard face: lettering + score/clock blocks (was a
    // floating billboard sprite on a blank panel).
    const sbCanvas = document.createElement('canvas');
    sbCanvas.width = 1024; sbCanvas.height = 512;
    const sg = sbCanvas.getContext('2d');
    sg.fillStyle = '#16294d'; sg.fillRect(0, 0, 1024, 512);
    sg.strokeStyle = '#e8c766'; sg.lineWidth = 10;
    sg.strokeRect(16, 16, 992, 480);
    sg.fillStyle = '#e8c766';
    sg.textAlign = 'center'; sg.textBaseline = 'middle';
    sg.font = 'bold 118px Georgia, serif';
    sg.fillText('TRINE THUNDER', 512, 118);
    sg.font = 'bold 92px Arial';
    sg.fillStyle = '#f2f3ee';
    sg.fillText('HOME  28', 280, 300);
    sg.fillText('GUEST  21', 744, 300);
    sg.font = 'bold 84px Arial';
    sg.fillStyle = '#e8c766';
    sg.fillText('4TH  1:24', 512, 428);
    const sbTex = new THREE.CanvasTexture(sbCanvas);
    sbTex.colorSpace = THREE.SRGBColorSpace;
    sbTex.anisotropy = 4;
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(11.3, 5.4),
      new THREE.MeshStandardMaterial({ map: sbTex, roughness: 0.7 }),
    );
    face.position.set(0, 11.5, 0.28);
    board.add(face);
    board.position.set(106, 0, 88);
    board.rotation.y = -Math.PI * 0.75;
    board.position.y = terrainRange([[102, 92], [110, 84]]).min - 0.05;
    board.userData.noDrape = true;
    tag(board, 'scoreboard');
    scene.add(board);
    for (let lx = -5; lx <= 5; lx += 2.5) {
      addCollider(106 - lx * Math.SQRT1_2, 88 + lx * Math.SQRT1_2, 1.0);
    }
  }
}

// ---------- landmarks & decoration ----------
function stringLights(scene, from, to, sag = 1.6, bulbs = 14) {
  const points = [];
  for (let i = 0; i <= bulbs; i += 1) {
    const t = i / bulbs;
    points.push(new THREE.Vector3(
      from.x + (to.x - from.x) * t,
      from.y + (to.y - from.y) * t - Math.sin(t * Math.PI) * sag,
      from.z + (to.z - from.z) * t,
    ));
  }
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color: '#2c3a34' }),
  );
  line.userData.noDrape = true;
  tag(line, 'stringLights');
  scene.add(line);
  const bulbGeo = new THREE.SphereGeometry(0.14, 8, 8);
  const colors = ['#f2d98c', '#ec6e62', '#7bbbd0', '#7fb069'];
  points.slice(1, -1).forEach((p, i) => {
    const bulb = new THREE.Mesh(bulbGeo,
      mat(colors[i % 4], { emissive: colors[i % 4], emissiveIntensity: 0.55 }));
    bulb.position.copy(p).y -= 0.22;
    bulb.userData.noDrape = true;
    tag(bulb, 'stringLightBulb');
    scene.add(bulb);
  });
}

// Fixed lettering plane on a wall/facade (v0.35.0): replaces floating
// billboard sprites for building signage.
function fixedSignPlane(scene, {
  text, w, h, x, y, z, rotY = 0, bg = '#17365d', fg = '#f2c94c', tagName = 'fixedSign',
}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = Math.max(64, Math.round(1024 * h / w));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = fg; ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let size = canvas.height * 0.52;
  ctx.font = `bold ${size}px Georgia, serif`;
  while (ctx.measureText(text).width > canvas.width - 90 && size > 18) {
    size -= 4;
    ctx.font = `bold ${size}px Georgia, serif`;
  }
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 }),
  );
  mesh.position.set(x, y, z);
  mesh.rotation.y = rotY;
  mesh.userData.noDrape = true;
  tag(mesh, tagName);
  scene.add(mesh);
  return mesh;
}
// Shallow segment-of-circle end cap for a barrel roof: only the part of
// the disc above the eave chord, never the sector down to the axis
// (capped cylinder sectors hung fins far below the eaves).
function barrelEndCap(radius, halfSpan, material) {
  const halfAngle = Math.asin(Math.min(1, halfSpan / radius));
  const shape = new THREE.Shape();
  shape.absarc(0, 0, radius, Math.PI / 2 - halfAngle, Math.PI / 2 + halfAngle, false);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape, 24);
  geo.translate(0, -radius * Math.cos(halfAngle), 0); // chord at y=0
  const mesh = new THREE.Mesh(geo, material);
  mesh.userData.noDrape = true;
  return mesh;
}
function addLandmarks(scene) {
  const place = (name) => CAMPUS_LOCATIONS.find((p) => p.name.includes(name));
  const white = mat('#f2f3ee', { roughness: 0.55 });
  const navy = mat('#16294d');

  // White cable-stayed pedestrian bridge (Ryan Skywalk) over Thunder Drive
  // at the James University Center, circular T signs and string lights.
  const uc = place('James University Center');
  if (uc) {
    const bridge = new THREE.Group();
    const deck = new THREE.Mesh(new THREE.BoxGeometry(5, 0.6, 88), white);
    deck.position.y = 7.2;
    deck.castShadow = true;
    bridge.add(deck);
    for (const x of [-2.4, 2.4]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.1, 88), white);
      rail.position.set(x, 8.05, 0);
      bridge.add(rail);
    }
    // White truss diagonals along both deck sides.
    for (const x of [-2.4, 2.4]) {
      for (let i = 0; i < 11; i += 1) {
        const diag = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 8.6), white);
        diag.position.set(x, 8.05, -40 + i * 8);
        diag.rotation.x = (i % 2 ? 1 : -1) * 0.14;
        bridge.add(diag);
      }
    }
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, 31, 10), white);
    mast.position.set(0, 14.5, -14);
    mast.castShadow = true;
    bridge.add(mast);
    const cableMat = new THREE.LineBasicMaterial({ color: '#eef2f0' });
    for (let i = 0; i < 9; i += 1) {
      const z = -40 + i * 10;
      for (const x of [-2.4, 2.4]) { // paired stays to both deck edges
        const geo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 29.4, -14), new THREE.Vector3(x, 7.6, z),
        ]);
        bridge.add(new THREE.Line(geo, cableMat));
      }
    }
    // Circular white T signs on both faces of the mast.
    const tCanvas = document.createElement('canvas');
    tCanvas.width = 256; tCanvas.height = 256;
    const tg = tCanvas.getContext('2d');
    tg.fillStyle = '#f2f3ee';
    tg.beginPath(); tg.arc(128, 128, 124, 0, Math.PI * 2); tg.fill();
    tg.strokeStyle = '#16294d'; tg.lineWidth = 10;
    tg.beginPath(); tg.arc(128, 128, 116, 0, Math.PI * 2); tg.stroke();
    tg.fillStyle = '#16294d';
    tg.font = '700 150px Arial'; tg.textAlign = 'center'; tg.textBaseline = 'middle';
    tg.fillText('T', 128, 136);
    const tTex = new THREE.CanvasTexture(tCanvas);
    tTex.colorSpace = THREE.SRGBColorSpace;
    for (const side of [-1, 1]) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(1.6, 28),
        new THREE.MeshStandardMaterial({ map: tTex, transparent: true, side: THREE.DoubleSide, roughness: 0.6 }));
      disc.position.set(side * 0.85, 10.5, -14);
      disc.rotation.y = side * Math.PI / 2;
      bridge.add(disc);
    }
    // Landing towers where the deck meets the buildings at both ends.
    for (const z of [-40, 40]) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(6.4, 7.4, 6), white);
      tower.position.set(0, 3.6, z);
      tower.castShadow = true;
      bridge.add(tower);
      const door = new THREE.Mesh(new THREE.BoxGeometry(2.2, 3.2, 0.25), mat('#2c3e47'));
      door.position.set(0, 1.6, z + (z < 0 ? 3.05 : -3.05));
      bridge.add(door);
    }
    const bridgeY = heightAt(uc.x + 8, uc.z + 58) - 0.1;
    bridge.position.set(uc.x + 8, bridgeY, uc.z + 72);
    bridge.userData.noDrape = true;
    tag(bridge, 'bridge');
    scene.add(bridge);
    addCollider(uc.x + 8, uc.z + 58, 0.8); // mast in the Thunder Drive median
    stringLights(scene,
      new THREE.Vector3(uc.x + 5.6, bridgeY + 8.6, uc.z + 32),
      new THREE.Vector3(uc.x + 5.6, bridgeY + 8.6, uc.z + 112), 2.2, 22);
    stringLights(scene,
      new THREE.Vector3(uc.x + 10.4, bridgeY + 8.6, uc.z + 32),
      new THREE.Vector3(uc.x + 10.4, bridgeY + 8.6, uc.z + 112), 2.2, 22);
    // White steel pergola over the south entrance.
    const pergola = new THREE.Group();
    for (let i = 0; i < 7; i += 1) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 10), white);
      beam.position.set(-9 + i * 3, 5.2, 0);
      pergola.add(beam);
    }
    for (const x of [-9, 9]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6.0, 0.4), white);
      post.position.set(x, 2.2, 4.6);
      pergola.add(post);
    }
    pergola.position.set(uc.x, Math.min(
      heightAt(uc.x - 9, uc.z + 46.6), heightAt(uc.x + 9, uc.z + 46.6),
    ) - 0.05, uc.z + 34);
    pergola.userData.noDrape = true;
    tag(pergola, 'pergola');
    scene.add(pergola);
    // Forecourt: concrete pad + round tables south of the entrance.
    const forecourt = new THREE.Mesh(new THREE.BoxGeometry(30, 0.14, 12), mat('#cfc9ba', { roughness: 1 }));
    forecourt.position.set(uc.x, heightAt(uc.x, uc.z + 40) + 0.05, uc.z + 40);
    forecourt.userData.noDrape = true; tag(forecourt, 'jamesForecourt');
    scene.add(forecourt);
    for (const [tx, tz] of [[-11, 40], [-5, 43], [5, 43], [11, 40]]) {
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.1, 14), white);
      table.position.set(uc.x + tx, heightAt(uc.x + tx, uc.z + tz) + 0.85, uc.z + tz);
      table.userData.noDrape = true; scene.add(table);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.85, 6), white);
      leg.position.set(uc.x + tx, heightAt(uc.x + tx, uc.z + tz) + 0.42, uc.z + tz);
      leg.userData.noDrape = true; scene.add(leg);
    }
    // Foliage cone radius is ~1.25x scale from 0.5x scale up, so the
    // trunk must clear paths/roads by more than the cone radius.
    if (roadEdgeDistance(uc.x - 34, uc.z + 38) > 2.8) {
      addTree(scene, uc.x - 34, uc.z + 38, 2.1, true);
      if (PLACEMENT) PLACEMENT.festiveTrees = (PLACEMENT.festiveTrees || 0) + 1;
    }
    // East pair member: the intended spot sits 0.3 m inside the road
    // ribbon, so walk fallback candidates until one clears (v0.35.0).
    for (const [dx, dz] of [[38, 38], [42, 34], [36, 30], [44, 42], [34, 44], [46, 30]]) {
      if (roadEdgeDistance(uc.x + dx, uc.z + dz) > 2.6
        && !inAnyBuilding(uc.x + dx, uc.z + dz)) {
        addTree(scene, uc.x + dx, uc.z + dz, 1.9, true);
        if (PLACEMENT) PLACEMENT.festiveTrees = (PLACEMENT.festiveTrees || 0) + 1;
        break;
      }
    }
  }

  // T. Furth Center neoclassical portico: 4 cream columns, pediment, steps,
  // garland swags between the columns.
  const furth = place('T. Furth Center');
  if (furth) {
    const portico = new THREE.Group();
    const cream = mat('#ece3cf');
    for (let i = 0; i < 4; i += 1) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 10.5, 12), cream);
      col.position.set(-8.4 + i * 5.6, 6.1, 0);
      col.castShadow = true;
      portico.add(col);
      const capital = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.55, 1.7), cream);
      capital.position.set(-8.4 + i * 5.6, 11.6, 0);
      portico.add(capital);
    }
    const entablature = new THREE.Mesh(new THREE.BoxGeometry(23, 1.3, 3.2), cream);
    entablature.position.y = 12.5;
    portico.add(entablature);
    const pedimentShape = new THREE.Shape();
    pedimentShape.moveTo(-11.5, 0); pedimentShape.lineTo(11.5, 0); pedimentShape.lineTo(0, 4.2); pedimentShape.closePath();
    const pediment = new THREE.Mesh(
      new THREE.ExtrudeGeometry(pedimentShape, { depth: 2.8, bevelEnabled: false }), cream,
    );
    pediment.position.set(0, 13.15, -1.4);
    pediment.castShadow = true;
    portico.add(pediment);
    // Steps/cheeks/urns pulled north of the Maumee ribbon (v0.35.0):
    // the old flight ended 1.6 m inside the carriageway, urns on asphalt.
    for (let i = 0; i < 12; i += 1) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(20 - i * 0.45, 0.18, 0.62), mat('#b9b4a6'));
      step.position.set(0, 0.1 + i * 0.18, 3.2 - i * 0.38);
      portico.add(step);
    }
    for (const sx of [-10.4, 10.4]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.5, 4.4), cream);
      cheek.position.set(sx, 0.75, 1.4);
      portico.add(cheek);
      const urn = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.38, 1.0, 10), cream);
      urn.position.set(sx, 2.0, 3.2);
      portico.add(urn);
      addCollider(furth.x + sx, furth.z + 18.4, 0.9);
    }
    for (let i = 0; i < 4; i += 1) {
      addCollider(furth.x - 8.4 + i * 5.6, furth.z + 17, 0.95);
    }
    // Three dark double doors ON the south wall plane (local z -4.3 =
    // world z -408.2, the footprint edge; they floated 2.6 m south of
    // the wall) + inscription lettering added below.
    for (const dx of [-5.6, 0, 5.6]) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(2.4, 4.2, 0.24), mat('#2a2f33'));
      door.position.set(dx, 2.6, -4.3);
      portico.add(door);
    }
    const porticoY = terrainRange([
      [furth.x - 11, furth.z + 17], [furth.x + 11, furth.z + 17],
      [furth.x - 11, furth.z + 21.6], [furth.x + 11, furth.z + 21.6],
    ]).min - 0.05;
    portico.position.set(furth.x, porticoY, furth.z + 17);
    portico.userData.noDrape = true;
    tag(portico, 'portico');
    scene.add(portico);
    fixedSignPlane(scene, {
      text: 'T. FURTH CENTER FOR PERFORMING ARTS', w: 20, h: 1.15,
      x: furth.x, y: porticoY + 12.5, z: furth.z + 18.68, rotY: 0,
      bg: '#ece3cf', fg: '#4a4238', tagName: 'furthInscription',
    });
    for (let i = 0; i < 3; i += 1) {
      stringLights(scene,
        new THREE.Vector3(furth.x - 8.4 + i * 5.6, porticoY + 10.8, furth.z + 17.8),
        new THREE.Vector3(furth.x - 2.8 + i * 5.6, porticoY + 10.8, furth.z + 17.8), 1.1, 9);
    }
    // Statue on a stone plinth east of the portico steps (the centreline
    // lawn is only ~4 m deep before the Maumee carriageway edge).
    const statue = new THREE.Group();
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.15, 1.3), mat('#9aa5a2'));
    plinth.position.y = 0.57;
    plinth.castShadow = true;
    statue.add(plinth);
    const bronze = mat('#f2efe8', { metalness: 0.02, roughness: 0.65 }); // white stone statue
    const robe = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.62, 1.9, 10), bronze);
    robe.position.y = 2.1;
    robe.castShadow = true;
    statue.add(robe);
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.85, 10), bronze);
    torso.position.y = 3.35;
    statue.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 12, 10), bronze);
    head.position.y = 4.05;
    statue.add(head);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 1.15, 8), bronze);
    arm.position.set(0.55, 3.35, 0.15);
    arm.rotation.z = -0.85;
    statue.add(arm);
    const statueSnow = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 6), mat('#edf2f7'));
    statueSnow.scale.set(1, 0.35, 1);
    statueSnow.position.y = 4.3;
    statue.add(statueSnow);
    statue.position.set(furth.x + 13.8, heightAt(furth.x + 13.8, furth.z + 17.9) - 0.03, furth.z + 17.9);
    statue.userData.noDrape = true;
    tag(statue, 'furthStatue');
    scene.add(statue);
    addCollider(furth.x + 13.8, furth.z + 17.9, 0.85);
  }

  // Zollner Stadium on its real NW-SE axis. Verified from the pitch
  // polygon [[76.9,92.6],[111.2,58.2],[33.2,-18.4],[-1.1,16.1]]: centre
  // (55.05, 37.13), long axis U=(0.707,0.707) toward the SE end (end-edge
  // centres (94.1,75.4) SE and (16.1,-1.2) NW, 109.3 m apart), sideline
  // axis V=(0.707,-0.707) toward the NE main-stand side, width 48.5 m.
  // The old frame was transposed: end zones on the sidelines, stands
  // beyond the end zones.
  const stadium = place('Fred Zollner Athletic Stadium');
  if (stadium) {
    const C = [55.05, 37.13];
    const U = [Math.SQRT1_2, Math.SQRT1_2];
    const V = [Math.SQRT1_2, -Math.SQRT1_2];
    const at = (a, b) => [C[0] + U[0] * a + V[0] * b, C[1] + U[1] * a + V[1] * b];
    const endZoneMat = mat('#1b3a6b', { roughness: 0.95, side: THREE.DoubleSide });
    const wordCanvas = document.createElement('canvas');
    wordCanvas.width = 1024; wordCanvas.height = 192;
    const wg = wordCanvas.getContext('2d');
    wg.clearRect(0, 0, 1024, 192);
    wg.fillStyle = '#ffffff';
    wg.font = '700 132px Arial';
    wg.textAlign = 'center'; wg.textBaseline = 'middle';
    wg.fillText('T H U N D E R', 512, 100);
    const wordTex = new THREE.CanvasTexture(wordCanvas);
    wordTex.colorSpace = THREE.SRGBColorSpace;
    wordTex.anisotropy = 8;
    const endZones = [];
    for (const side of [-1, 1]) {
      // 10-yard end zones: centres 50.1 m from midfield along U.
      const [ex, ez] = at(side * 50.1, 0);
      endZones.push([ex, ez]);
      addDrapedPlane(scene, 44, 9.14, ex, ez, endZoneMat, 0.07, Math.PI / 4, 'endzone');
      // THUNDER painted on the turf (draped plane, readable from midfield).
      const wordMat = new THREE.MeshStandardMaterial({
        map: wordTex, transparent: true, roughness: 0.95, side: THREE.DoubleSide,
      });
      addDrapedPlane(scene, 36, 6.8, ex, ez, wordMat, 0.085,
        side > 0 ? Math.PI / 4 + Math.PI : Math.PI / 4, 'endzoneWord');
    }
    if (PLACEMENT) {
      PLACEMENT.stadium = { centre: C, axisU: U, axisV: V, endZones };
    }
    for (const side of [-1, 1]) {
      // Sideline stands: NE main stand (side +1) taller than SW.
      const [standCx, standCz] = at(0, side * 32);
      const [ax1, az1] = at(-39, side * 32);
      const [ax2, az2] = at(39, side * 32);
      const standRange = terrainRange([[ax1, az1], [ax2, az2]]);
      const standH = (side > 0 ? 6.5 : 4) + (standRange.max - standRange.min);
      // Stepped terrace (v0.35.0): five risers climbing away from the
      // field, each bench row on its own tread. The old solid stand box
      // (b 29..35) swallowed bench rows 4-5 (b 30.1/31.4) whole.
      for (let row = 0; row < 5; row += 1) {
        const treadTop = standRange.min - 0.1 + 0.8 + row * 1.05;
        const [tx, tz] = at(0, side * (26.55 + row * 1.3));
        const tread = new THREE.Mesh(
          new THREE.BoxGeometry(78, treadTop - (standRange.min - 0.6), 1.7),
          mat('#33597f'),
        );
        tread.rotation.y = -Math.PI / 4; // local X along U
        tread.position.set(tx, (treadTop + standRange.min - 0.6) / 2, tz);
        tread.userData.noDrape = true;
        tag(tread, 'stadiumTerrace');
        tread.castShadow = true;
        scene.add(tread);
        for (const segT of [-28.5, -9.5, 9.5, 28.5]) { // aisle gaps
          const [bx, bz] = at(segT, side * (26.2 + row * 1.3));
          const bench = new THREE.Mesh(new THREE.BoxGeometry(17, 0.35, 1.1), mat('#aeb8ba'));
          bench.rotation.y = -Math.PI / 4;
          bench.position.set(bx, treadTop + 0.18, bz);
          bench.userData.noDrape = true;
          tag(bench, 'stadiumBench');
          scene.add(bench);
        }
      }
      const [wallX, wallZ] = at(0, side * 33.6);
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(78, standH, 0.7), mat('#2d4d73'));
      backWall.rotation.y = -Math.PI / 4;
      backWall.position.set(wallX, standRange.min - 0.1 + standH / 2, wallZ);
      backWall.userData.noDrape = true;
      tag(backWall, 'stadiumStand');
      backWall.castShadow = true;
      scene.add(backWall);
      // Collider chain along the stand (one r3.2 circle guarded 78 m).
      for (let a = -36; a <= 36; a += 6) {
        const [cx2, cz2] = at(a, side * 30.5);
        addCollider(cx2, cz2, 3.1);
      }
      if (PLACEMENT && PLACEMENT.stadium) {
        PLACEMENT.stadium[side > 0 ? 'neTerraceTopRow' : 'swTerraceTopRow'] =
          +(standRange.min - 0.1 + 0.8 + 4 * 1.05).toFixed(2);
      }
    }
    // Press box on the NE main stand, on legs (it floated ~0.6 m above
    // the stand with no supports), glazed front + fixed lettering.
    {
      const [px, pz] = at(0, 33.5);
      const groundY = heightAt(px, pz);
      const pressBottom = groundY + 6.0;
      for (const aOff of [-7, -2.4, 2.4, 7]) {
        const [lx, lz] = at(aOff, 33.5);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.45, 6.4, 0.45), mat('#39444a'));
        leg.position.set(lx, heightAt(lx, lz) + 3.0, lz);
        leg.userData.noDrape = true;
        tag(leg, 'pressBoxLeg');
        scene.add(leg);
      }
      const press = new THREE.Mesh(new THREE.BoxGeometry(16, 3.2, 4.5),
        mat('#39444a', { roughness: 0.6 }));
      press.rotation.y = -Math.PI / 4;
      press.position.set(px, pressBottom + 1.6, pz);
      press.userData.noDrape = true;
      tag(press, 'pressBox');
      press.castShadow = true;
      scene.add(press);
      const [glassX, glassZ] = at(0, 31.15);
      const pressGlass = new THREE.Mesh(
        new THREE.BoxGeometry(14.6, 1.7, 0.18),
        mat('#b9d4e2', { metalness: 0.25, roughness: 0.18, emissive: '#5a6d2a', emissiveIntensity: 0.18 }),
      );
      pressGlass.rotation.y = -Math.PI / 4;
      pressGlass.position.set(glassX, pressBottom + 1.95, glassZ);
      pressGlass.userData.noDrape = true;
      tag(pressGlass, 'pressBoxGlass');
      scene.add(pressGlass);
      const [signX, signZ] = at(0, 31.05);
      fixedSignPlane(scene, {
        text: 'ZOLLNER STADIUM', w: 11, h: 1.1,
        x: signX, y: pressBottom + 0.55, z: signZ, rotY: -Math.PI / 4,
        tagName: 'pressBoxSign',
      });
      if (PLACEMENT && PLACEMENT.stadium) {
        PLACEMENT.stadium.pressBoxBottomAboveTerrain = 6.0;
        PLACEMENT.stadium.pressBoxLegs = 4;
      }
    }
    // Floodlights at the four field corners, grounded, toned emissive.
    for (const a of [-58, 58]) {
      for (const b of [-30, 30]) {
        const [fx, fz] = at(a, b);
        const gy = heightAt(fx, fz);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 24, 8), mat('#39444a'));
        pole.position.set(fx, gy + 12, fz);
        pole.userData.noDrape = true;
        tag(pole, 'floodlightPole');
        scene.add(pole);
        const head = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.9, 0.5),
          mat('#fff3cf', { emissive: '#c9a24d', emissiveIntensity: 0.35 }));
        head.position.set(fx, gy + 24.6, fz);
        head.lookAt(C[0], gy + 18, C[1]);
        head.userData.noDrape = true;
        tag(head, 'floodlightHead');
        scene.add(head);
        // Lamp grid on the head face (soft emissive, no blinding light).
        const toCentre = Math.atan2(C[0] - fx, C[1] - fz);
        for (let r = 0; r < 3; r += 1) {
          for (let c = 0; c < 6; c += 1) {
            const lx = fx + Math.cos(toCentre) * (c - 2.5) * 0.72 + Math.sin(toCentre) * 0.3;
            const lz = fz - Math.sin(toCentre) * (c - 2.5) * 0.72 + Math.cos(toCentre) * 0.3;
            const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.27, 10),
              mat('#eef2e4', { emissive: '#d8e2cc', emissiveIntensity: 0.35, side: THREE.DoubleSide }));
            lamp.position.set(lx, gy + 24.05 + r * 0.58, lz);
            lamp.lookAt(C[0], gy + 18, C[1]);
            lamp.userData.noDrape = true;
            tag(lamp, 'floodlightLamp');
            scene.add(lamp);
          }
        }
        addCollider(fx, fz, 0.6);
      }
    }
  }

  // Barrel roofs: Thunder Ice Arena pale blue-grey (matching its flat cap
  // override; the old beige barrel contradicted it) and ARC white, sized
  // from the split ARC footprint so it no longer overhangs 16 m south.
  for (const [name, color] of [['Thunder Ice Arena', '#b9cbd6'], ['Athletic and Recreation Center', '#f4f4f0']]) {
    const p = place(name);
    if (!p) continue;
    // Shallow barrel segment clamped inside the footprint bbox, axis
    // along its long extent, OPEN-ENDED shell + shallow segment end
    // caps (v0.35.0): capped cylinder sectors hung triangular fins
    // 55-116 m below the eaves, through the walls and ground.
    const footprint = BUILDINGS.find((b) => b.name && p.name.startsWith(b.name.split('/')[0].trim()))
      || BUILDINGS.find((b) => b.name === p.name);
    const [bMinX, bMaxX, bMinZ, bMaxZ] = footprint
      ? polyBBox(footprint.poly) : [p.x - p.w / 2, p.x + p.w / 2, p.z - p.d / 2, p.z + p.d / 2];
    const axisZ = (bMaxZ - bMinZ) >= (bMaxX - bMinX);
    const span = Math.min(Math.min(p.w, p.d) * 0.92,
      (axisZ ? bMaxX - bMinX : bMaxZ - bMinZ) - 2);
    const length = Math.min(Math.min(110, Math.max(p.w, p.d) * 0.94),
      (axisZ ? bMaxZ - bMinZ : bMaxX - bMinX) - 2);
    const cx = (bMinX + bMaxX) / 2; const cz = (bMinZ + bMaxZ) / 2;
    const rise = 5;
    const radius = (span * span / 4 + rise * rise) / (2 * rise);
    const theta = 2 * Math.asin((span / 2) / radius);
    const shellMat = mat(color, { roughness: 0.65, side: THREE.DoubleSide });
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, length, 26, 1, true, Math.PI / 2 - theta / 2, theta),
      shellMat,
    );
    barrel.rotation.z = Math.PI / 2;
    barrel.rotation.y = axisZ ? Math.PI / 2 : 0;
    const eavesY = buildingTopY(name);
    barrel.position.set(cx, eavesY + rise - radius, cz);
    barrel.userData.noDrape = true;
    tag(barrel, 'barrelRoof');
    barrel.castShadow = true;
    scene.add(barrel);
    for (const end of [-1, 1]) {
      const capMesh = barrelEndCap(radius, span / 2, shellMat);
      if (axisZ) {
        capMesh.position.set(cx, eavesY, cz + end * length / 2);
      } else {
        capMesh.rotation.y = Math.PI / 2;
        capMesh.position.set(cx + end * length / 2, eavesY, cz);
      }
      tag(capMesh, 'barrelEndCap');
      scene.add(capMesh);
    }
    if (PLACEMENT) {
      (PLACEMENT.barrels = PLACEMENT.barrels || []).push({
        name, span: +span.toFixed(1), length: +length.toFixed(1),
        axis: axisZ ? 'z' : 'x', bottomAtEaves: true,
        bbox: [bMinX, bMaxX, bMinZ, bMaxZ].map((v) => +v.toFixed(1)),
      });
    }
  }
  // Thunder Dome: open-sided barrel shell on posts over the practice
  // pitch (a structure at last, without walling off the field or the
  // guard patrol that crosses its north side).
  const dome = place('Thunder Dome');
  if (dome) {
    const gy = heightAt(dome.x, dome.z);
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(26, 26, 64, 24, 1, true, 0, Math.PI),
      mat('#e3ddcb', { roughness: 0.7, side: THREE.DoubleSide }),
    );
    shell.rotation.z = Math.PI / 2;
    shell.position.set(dome.x, gy + 1.5, dome.z);
    shell.userData.noDrape = true;
    tag(shell, 'thunderDome');
    shell.castShadow = true;
    scene.add(shell);
    // Hollow navy base band (v0.35.0): four perimeter walls + interior
    // turf, not a solid block filling the footprint.
    const domeWallMat = mat('#1b3a6b', { roughness: 0.8 });
    for (const side of [-1, 1]) {
      const longWall = new THREE.Mesh(new THREE.BoxGeometry(64, 2.2, 1.2), domeWallMat);
      longWall.position.set(dome.x, gy + 1.1, dome.z + side * 25.4);
      longWall.userData.noDrape = true; tag(longWall, 'thunderDomeBase');
      scene.add(longWall);
      const endWall = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.2, 52), domeWallMat);
      endWall.position.set(dome.x + side * 31.4, gy + 1.1, dome.z);
      endWall.userData.noDrape = true; tag(endWall, 'thunderDomeBase');
      scene.add(endWall);
    }
    const domeTurf = new THREE.Mesh(new THREE.BoxGeometry(62, 0.18, 50), mat('#3f7d4a'));
    domeTurf.position.set(dome.x, gy + 0.12, dome.z);
    domeTurf.userData.noDrape = true; tag(domeTurf, 'thunderDomeTurf');
    scene.add(domeTurf);
    const domeLine = new THREE.Mesh(new THREE.BoxGeometry(56, 0.06, 0.5), mat('#eef0e2'));
    domeLine.position.set(dome.x, gy + 0.24, dome.z);
    domeLine.userData.noDrape = true; tag(domeLine, 'thunderDomeLine');
    scene.add(domeLine);
    for (const dx of [-31.8, 31.8]) {
      const end = new THREE.Mesh(new THREE.CircleGeometry(26, 24, 0, Math.PI),
        mat('#efe9da', { roughness: 0.75, side: THREE.DoubleSide }));
      end.rotation.y = Math.PI / 2;
      end.position.set(dome.x + dx, gy + 1.5, dome.z);
      end.userData.noDrape = true; tag(end, 'thunderDomeEnd');
      scene.add(end);
    }
    // Colliders on ALL FOUR sides (east/west ends were walk-through
    // into the solid base). The old internal posts are gone.
    for (let dx = -30; dx <= 30; dx += 5) {
      addCollider(dome.x + dx, dome.z - 25.5, 2.6);
      addCollider(dome.x + dx, dome.z + 25.5, 2.6);
    }
    for (const side of [-1, 1]) {
      for (let dz = -24; dz <= 24; dz += 5) {
        addCollider(dome.x + side * 31.5, dome.z + dz, 2.6);
      }
    }
    fixedSignPlane(scene, {
      text: 'THUNDER DOME', w: 20, h: 2.6,
      x: dome.x + 32.15, y: gy + 9, z: dome.z, rotY: Math.PI / 2,
      tagName: 'thunderDomeSign',
    });
  }

  // Quad fountain, water tower, decorated quad trees.
  for (const feature of CAMPUS_FEATURES) {
    if (feature.kind === 'fountain') {
      // Frozen for Christmas: ice disc + snow in the basin, no liquid jet
      // (the ponds are frozen; the fountain was the only open water).
      const fgy = heightAt(feature.x, feature.z);
      const basin = new THREE.Mesh(new THREE.CylinderGeometry(6, 6.6, 1.9, 22), mat('#9aa5a2'));
      basin.position.set(feature.x, fgy + 0.15, feature.z);
      basin.userData.noDrape = true;
      tag(basin, 'fountainBasin');
      scene.add(basin);
      addCollider(feature.x, feature.z, 7.0);
      const ice = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.5, 0.3, 22),
        mat('#cfe6ee', { roughness: 0.35, metalness: 0.02 }));
      ice.position.set(feature.x, fgy + 1.15, feature.z);
      ice.userData.noDrape = true;
      tag(ice, 'fountainIce');
      scene.add(ice);
      for (let k = 0; k < 5; k += 1) {
        const a = k * 1.35 + 0.4;
        const snowPatch = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.7, 0.16, 12),
          mat('#edf2f7', { roughness: 0.95 }));
        snowPatch.position.set(
          feature.x + Math.cos(a) * 3.1, fgy + 1.34, feature.z + Math.sin(a) * 3.1,
        );
        snowPatch.userData.noDrape = true;
        tag(snowPatch, 'fountainSnow');
        scene.add(snowPatch);
      }
      const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 1.1, 3.4, 10),
        mat('#d8ecf4', { roughness: 0.3, metalness: 0.02 }));
      jet.position.set(feature.x, fgy + 2.8, feature.z);
      jet.userData.noDrape = true; tag(jet, 'fountainJet');
      scene.add(jet);
      // West tree's cone used to overhang the quad walk at head height
      // (trunk 0.53 m from the path edge, cone radius ~2.5 m): step
      // outward until the whole cone clears paths/roads/buildings.
      // Both pair members with fallback offsets (the west tree never
      // placed: every candidate failed clearance at z+12).
      for (const [sign, scale] of [[-1, 2.0], [1, 1.8]]) {
        let placedTree = false;
        for (const [dist, dz] of [[25, 12], [22, 12], [19, 12], [16, 12],
          [19, 4], [16, 20], [28, 2], [14, 6], [30, 16]]) {
          const tx = feature.x + sign * dist; const tz = feature.z + dz;
          if (roadEdgeDistance(tx, tz) > scale * 1.35 && !inAnyBuilding(tx, tz)
            && !inLandKind(tx, tz, 'parking')) {
            addTree(scene, tx, tz, scale, true);
            if (PLACEMENT) PLACEMENT.festiveTrees = (PLACEMENT.festiveTrees || 0) + 1;
            placedTree = true;
            break;
          }
        }
        if (!placedTree && PLACEMENT) PLACEMENT.festiveMissing = (PLACEMENT.festiveMissing || 0) + 1;
      }
    }
    if (feature.kind === 'water_tower') {
      const tower = new THREE.Group();
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        // White tapered legs: +-5.2 m at the base, +-3.2 m at the tank.
        const from = new THREE.Vector3(dx * 5.2, -1.5, dz * 5.2);
        const to = new THREE.Vector3(dx * 3.2, 34, dz * 3.2);
        const dir = to.clone().sub(from);
        const leg = new THREE.Mesh(
          new THREE.CylinderGeometry(0.4, 0.45, dir.length(), 7), mat('#eef0ea'),
        );
        leg.position.copy(from).add(to).multiplyScalar(0.5);
        leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        tower.add(leg);
      }
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(9, 7.4, 11, 20), white);
      tank.position.y = 39.5;
      tank.castShadow = true;
      tower.add(tank);
      const capTop = new THREE.Mesh(new THREE.ConeGeometry(9.3, 3.6, 20), white);
      capTop.position.y = 46.8;
      tower.add(capTop);
      // Tank lettering on all four faces (TRINE south/east, ANGOLA
      // north/west), replacing the single south T plaque.
      const lettering = (word) => {
        const c = document.createElement('canvas');
        c.width = 1024; c.height = 256;
        const g = c.getContext('2d');
        g.clearRect(0, 0, 1024, 256);
        g.fillStyle = '#16294d';
        g.font = '700 170px Arial';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(word.split('').join(' '), 512, 134);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        return new THREE.MeshStandardMaterial({
          map: tex, transparent: true, roughness: 0.7, side: THREE.DoubleSide,
        });
      };
      const angolaMat = lettering('ANGOLA');
      const trineMat = lettering('TRINE');
      for (const [matWord, x, z, rotY] of [
        [trineMat, 0, 8.35, 0], [trineMat, 8.35, 0, Math.PI / 2],
        [angolaMat, 0, -8.35, Math.PI], [angolaMat, -8.35, 0, -Math.PI / 2],
      ]) {
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(13, 3.25), matWord);
        sign.position.set(x, 40.2, z);
        sign.rotation.y = rotY;
        tower.add(sign);
      }
      tower.position.set(feature.x, terrainRange([
        [feature.x - 4.5, feature.z - 4.5], [feature.x + 4.5, feature.z - 4.5],
        [feature.x - 4.5, feature.z + 4.5], [feature.x + 4.5, feature.z + 4.5],
      ]).min - 0.05, feature.z);
      // Taper-following brace rings between the legs.
      const legHalfAt = (y) => 5.2 - ((y + 1.5) / 35.5) * 2.0;
      for (const level of [9, 18, 27]) {
        const half = legHalfAt(level);
        for (const [x1, z1, x2, z2] of [[-half, -half, half, -half], [half, -half, half, half],
          [half, half, -half, half], [-half, half, -half, -half]]) {
          const braceLen = Math.hypot(x2 - x1, z2 - z1);
          const brace = new THREE.Mesh(
            new THREE.CylinderGeometry(0.13, 0.13, braceLen, 6), mat('#8b979c'),
          );
          brace.position.set((x1 + x2) / 2, level, (z1 + z2) / 2);
          brace.rotation.z = Math.PI / 2;
          brace.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
          tower.add(brace);
        }
      }
      tower.userData.noDrape = true;
      tag(tower, 'waterTower');
      scene.add(tower);
      addCollider(feature.x, feature.z, 5.6); // main tower was walk-through
      // Separate white T tower southeast of the quad (was conflated with
      // the ANGOLA tower into one tank carrying both names). The clone
      // must not keep the main tower's lettering planes, and the old
      // spot (462, -52) centred the tower in Park Avenue: step south
      // until all four legs stand clear of the carriageway.
      const tTower = tower.clone();
      tTower.children = tTower.children.filter(
        (child) => child.geometry?.type !== 'PlaneGeometry',
      );
      tTower.scale.setScalar(0.82);
      let tX = 462; let tZ = -52;
      for (let dz = 0; dz <= 40; dz += 2) {
        const tx = 462; const tz = -52 + dz;
        const legsClear = [[-4.3, -4.3], [4.3, -4.3], [-4.3, 4.3], [4.3, 4.3]]
          .every(([dx, dzz]) => roadEdgeDistance(tx + dx, tz + dzz) > 0.6
            && !inAnyBuilding(tx + dx, tz + dzz)
            && !inLandKind(tx + dx, tz + dzz, 'parking'));
        if (legsClear && roadEdgeDistance(tx, tz) > 5) { tX = tx; tZ = tz; break; }
      }
      tTower.position.set(tX, heightAt(tX, tZ) - 0.05, tZ);
      tag(tTower, 'waterTowerT');
      scene.add(tTower);
      addCollider(tX, tZ, 5);
      // Fixed T lettering planes on the clone tank (was a billboard).
      for (const [dx, dz, rotY] of [[0, 7.55, 0], [7.55, 0, Math.PI / 2],
        [0, -7.55, Math.PI], [-7.55, 0, -Math.PI / 2]]) {
        fixedSignPlane(scene, {
          text: 'T', w: 7.5, h: 7.5,
          x: tX + dx, y: heightAt(tX, tZ) + 32.4, z: tZ + dz, rotY,
          bg: '#d9e2e6', fg: '#16294d', tagName: 'waterTowerTSign',
        });
      }
    }
  }

  // Hedges along the academic-core footways and a snowman by the quad.
  const hedgeMat = mat('#33523c', { flatShading: true });
  let hedgeCount = 0;
  for (const road of CAMPUS_ROADS) {
    if (road.cls !== 'footway' || hedgeCount > 64) continue;
    const [ax, az] = road.points[0];
    if (Math.hypot(ax - 330, az + 190) > 190) continue;
    for (let i = 1; i < road.points.length && hedgeCount <= 64; i += 1) {
      const [x0, z0] = road.points[i - 1]; const [x1, z1] = road.points[i];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 14) continue;
      const angle = Math.atan2(x1 - x0, z1 - z0);
      // Both sides of the path where clearance allows (was one-sided).
      for (const sideSign of [1, -1]) {
      const hx = (x0 + x1) / 2 + Math.cos(angle) * 3.6 * sideSign;
      const hz = (z0 + z1) / 2 - Math.sin(angle) * 3.6 * sideSign;
      // Whole hedge must clear every road/pavement/building/parking,
      // sampled every <=0.8 m INCLUDING the end-blob overhang (coarse
      // length/8 sampling let end blobs sit inside buildings and on
      // parking). Shrink to fit instead of dropping the hedge.
      const hedgeFits = (tryLen) => {
        const extent = tryLen / 2 + 0.9;
        const steps = Math.max(2, Math.ceil((extent * 2) / 0.8));
        for (let i = 0; i <= steps; i += 1) {
          const t = -extent + (i / steps) * extent * 2;
          const px = hx + Math.sin(angle) * t;
          const pz = hz + Math.cos(angle) * t;
          if (inAnyBuilding(px, pz) || roadEdgeDistance(px, pz) < 1.2) return false;
          if (inLandKind(px, pz, 'parking') || inLandKind(px, pz, 'pitch')
            || inLandKind(px, pz, 'stadium') || inLandKind(px, pz, 'water')
            || inLandKind(px, pz, 'fairway') || inLandKind(px, pz, 'green')
            || inLandKind(px, pz, 'tee')) return false;
          if (!clearOfGameplay(px, pz)) return false;
          if (ENTRANCES.some((e) => Math.hypot(e.x + e.outX * 4 - px, e.z + e.outZ * 4 - pz) < 3)) return false;
        }
        return true;
      };
      let hedgeLen = 0;
      for (const scale of [1, 0.82, 0.66, 0.52]) {
        const tryLen = Math.min(len, 26) * scale;
        if (tryLen < 6) break;
        if (hedgeFits(tryLen)) { hedgeLen = tryLen; break; }
      }
      if (!hedgeLen) continue;
      const hedgeRange = terrainRange([
        [hx - Math.sin(angle) * hedgeLen / 2, hz - Math.cos(angle) * hedgeLen / 2],
        [hx + Math.sin(angle) * hedgeLen / 2, hz + Math.cos(angle) * hedgeLen / 2],
      ]);
      const hedgeH = 0.72 + (hedgeRange.max - hedgeRange.min);
      const hedge = new THREE.Group();
      const blobs = Math.max(3, Math.round(hedgeLen / 1.6));
      for (let b = 0; b < blobs; b += 1) {
        const t = blobs === 1 ? 0 : b / (blobs - 1) - 0.5;
        // Per-blob terrain height (group at min height sank uphill blobs).
        const blobY = heightAt(hx + Math.sin(angle) * t * hedgeLen,
          hz + Math.cos(angle) * t * hedgeLen) - hedgeRange.min;
        const blob = new THREE.Mesh(new THREE.SphereGeometry(0.62, 10, 8), hedgeMat);
        blob.scale.set(1, 0.72, 1.35);
        blob.position.set(0, blobY, t * hedgeLen);
        blob.castShadow = true;
        hedge.add(blob);
        const snow = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 6), mat('#edf2f7'));
        snow.scale.set(0.9, 0.28, 1.2);
        snow.position.set(0, blobY + 0.42, t * hedgeLen);
        hedge.add(snow);
      }
      hedge.position.set(hx, hedgeRange.min + 0.38, hz);
      hedge.rotation.y = angle;
      hedge.userData.noDrape = true;
      tag(hedge, 'hedge');
      hedge.castShadow = true;
      scene.add(hedge);
      // Collider chain every ~1.6 m (5 colliders over 26 m let the
      // player walk straight through).
      const colliderSteps = Math.max(1, Math.round(hedgeLen / 1.6));
      for (let i = 0; i <= colliderSteps; i += 1) {
        const t = -hedgeLen / 2 + (i / colliderSteps) * hedgeLen;
        addCollider(hx + Math.sin(angle) * t, hz + Math.cos(angle) * t, 0.75);
      }
      HEDGE_SEGMENTS.push({ x: hx, z: hz, angle, len: hedgeLen });
      hedgeCount += 1;
      }
    }
  }
  const quad = place('Forman Hall');
  if (quad) {
    const snowman = new THREE.Group();
    const snowMat = mat('#f4f8f8', { roughness: 0.95 });
    [[1.05, 0.95], [0.78, 2.35], [0.52, 3.5]].forEach(([r, y]) => {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), snowMat);
      ball.position.y = y;
      ball.castShadow = true;
      snowman.add(ball);
    });
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.85, 8), mat('#e07b2a'));
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 3.55, 0.72);
    snowman.add(nose);
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.16, 8, 18), mat('#b3232a'));
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 3.02;
    snowman.add(scarf);
    // The old offset landed inside Fawick Hall's footprint; search
    // outward from it until the snowman stands on clear quad grass.
    let snowX = quad.x - 24; let snowZ = quad.z + 34;
    outer: for (let r = 0; r <= 30; r += 2) {
      for (let a = 0; a < 8; a += 1) {
        const tx = quad.x - 24 + Math.cos(a * Math.PI / 4) * r;
        const tz = quad.z + 34 + Math.sin(a * Math.PI / 4) * r;
        if (!inAnyBuilding(tx, tz) && roadEdgeDistance(tx, tz) > 2.5
          && !inLandKind(tx, tz, 'parking')) { snowX = tx; snowZ = tz; break outer; }
      }
    }
    snowman.position.set(snowX, heightAt(snowX, snowZ) - 0.02, snowZ);
    snowman.userData.noDrape = true;
    tag(snowman, 'snowman');
    scene.add(snowman);
    addCollider(snowX, snowZ, 1.3);
  }

  // Railway level crossings: deck panels flush with the road, crossbucks
  // and flashing-light posts on both approaches (guarded off carriageway).
  const railCrossings = [
    { x: 190.3, z: -49.3, roadWidth: 9, gates: false }, // Thunder Drive
    { x: 275.5, z: -407.1, roadWidth: 15, gates: true }, // West Maumee
    { x: 189.1, z: -43.8, roadWidth: 2.6, gates: false }, // footway
    { x: 216.5, z: -158.5, roadWidth: 2.6, gates: false }, // footway
  ];
  for (const crossing of railCrossings) {
    let railAngle = 0; let railBest = Infinity;
    for (const road of CAMPUS_ROADS.filter((r) => r.subtype === 'rail')) {
      for (let i = 1; i < road.points.length; i += 1) {
        const [ax, az] = road.points[i - 1]; const [bx, bz] = road.points[i];
        const mx = (ax + bx) / 2; const mz = (az + bz) / 2;
        const d = Math.hypot(mx - crossing.x, mz - crossing.z);
        if (d < railBest) { railBest = d; railAngle = Math.atan2(bx - ax, bz - az); }
      }
    }
    const gy = heightAt(crossing.x, crossing.z);
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(5.4, 0.14, crossing.roadWidth + 2.5), mat('#6b5a48'),
    );
    deck.position.set(crossing.x, gy + 0.1, crossing.z);
    deck.rotation.y = railAngle;
    deck.userData.noDrape = true;
    tag(deck, 'railCrossingDeck');
    scene.add(deck);
    const railDir = [Math.sin(railAngle), Math.cos(railAngle)];
    const railPerp = [Math.cos(railAngle), -Math.sin(railAngle)];
    for (const along of [-1, 1]) {
      for (const side of [-1, 1]) {
        const px = crossing.x + railDir[0] * along * (crossing.roadWidth / 2 + 2.2)
          + railPerp[0] * side * 3.4;
        const pz = crossing.z + railDir[1] * along * (crossing.roadWidth / 2 + 2.2)
          + railPerp[1] * side * 3.4;
        if (inAnyBuilding(px, pz) || roadEdgeDistance(px, pz) < 0.25) continue;
        const post = new THREE.Group();
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 3.6, 7),
          mat('#5c666b', { metalness: 0.5, roughness: 0.5 }));
        pole.position.y = 1.8;
        post.add(pole);
        for (const tilt of [-0.62, 0.62]) {
          const blade = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.26, 0.05),
            mat('#f2f3ee'));
          blade.position.y = 3.35;
          blade.rotation.z = tilt;
          post.add(blade);
        }
        // Flashing-light pair on both faces (both road approaches).
        for (const fz of [-0.12, 0.12]) {
          for (const lx of [-0.32, 0.32]) {
            const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 8),
              mat('#c23b47', { emissive: '#7f1d1d', emissiveIntensity: 0.35 }));
            lamp.position.set(lx, 2.72, fz);
            post.add(lamp);
          }
        }
        if (crossing.gates && along > 0 && side > 0) {
          // Gate arm across the approach lane (local Z runs along the
          // road after the post rotation below), raised.
          const arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 6.5),
            mat('#e8e6da'));
          arm.position.set(0, 2.5, -side * 3.1);
          arm.rotation.x = side * 0.5; // raised
          post.add(arm);
        }
        post.position.set(px, heightAt(px, pz) - 0.04, pz);
        // Crossbuck blades face road traffic approaching the crossing
        // (face normal across the rails), not edge-on along the rails.
        post.rotation.y = railAngle + Math.PI / 2;
        post.userData.noDrape = true;
        tag(post, 'railCrossbuck');
        scene.add(post);
        addCollider(px, pz, 0.35);
        if (PLACEMENT) PLACEMENT.railCrossings.push([px, pz]);
      }
    }
  }

  // Reiners courtyard flag pole (courtyard centre, clear of the service
  // drive by 3.4 m) with base ring and navy flag.
  {
    const fx = -74; const fz = 32;
    const group = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 11.6, 7),
      mat('#8b979c', { metalness: 0.5, roughness: 0.45 }));
    pole.position.y = 5.2;
    group.add(pole);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8),
      mat('#e8c766', { metalness: 0.6, roughness: 0.35 }));
    finial.position.y = 11.15;
    group.add(finial);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.05, 0.45, 12),
      mat('#9aa5a2'));
    base.position.y = 0.22;
    group.add(base);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.85, 6, 1),
      mat('#16294d', { side: THREE.DoubleSide, roughness: 0.85 }));
    {
      const pos = flag.geometry.attributes.position;
      for (let v = 0; v < pos.count; v += 1) {
        pos.setZ(v, Math.sin((pos.getX(v) + 1.55) * 1.6) * 0.14);
      }
      flag.geometry.computeVertexNormals();
    }
    flag.position.set(1.6, 9.9, 0);
    group.add(flag);
    group.position.set(fx, heightAt(fx, fz) - 0.03, fz);
    group.userData.noDrape = true;
    tag(group, 'reinersFlag');
    scene.add(group);
    addCollider(fx, fz, 0.6);
  }

  // University Avenue loop island: low planting + flag pole on the median
  // sliver between the carriageways (each shrub guarded off pavement).
  {
    for (let z = -240; z >= -282; z -= 7) {
      const x = 385.8;
      if (roadEdgeDistance(x, z) < 0.55 || inAnyBuilding(x, z)) continue;
      const shrub = new THREE.Mesh(new THREE.SphereGeometry(0.62, 9, 7),
        mat('#33523c', { flatShading: true }));
      shrub.scale.set(1, 0.72, 1.3);
      shrub.position.set(x, heightAt(x, z) + 0.42, z);
      shrub.userData.noDrape = true;
      tag(shrub, 'roundaboutShrub');
      scene.add(shrub);
      const snow = new THREE.Mesh(new THREE.SphereGeometry(0.5, 9, 6), mat('#edf2f7'));
      snow.scale.set(0.9, 0.28, 1.15);
      snow.position.set(x, heightAt(x, z) + 0.82, z);
      snow.userData.noDrape = true;
      scene.add(snow);
    }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 11.6, 7),
      mat('#8b979c', { metalness: 0.5, roughness: 0.45 }));
    pole.position.set(385.5, heightAt(385.5, -258) + 5.2, -258);
    pole.userData.noDrape = true;
    tag(pole, 'roundaboutFlagPole');
    scene.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.85),
      mat('#16294d', { side: THREE.DoubleSide, roughness: 0.85 }));
    flag.position.set(387.1, heightAt(385.5, -258) + 9.9, -258);
    flag.userData.noDrape = true;
    scene.add(flag);
    addCollider(385.5, -258, 0.45);
  }
}



// ---------- instanced campus detail ----------
// One collector for thousands of small detail elements (trim, windows,
// curbs, markings, shrubs, signs...): buckets share a handful of unit
// geometries/materials, instance colour carries the variety, and every
// ground-contact element records its base height for the grounding audit.
// All positions are world-space with terrain height baked in (noDrape).
let DETAIL = null;
const hash01 = (a, b = 0, c = 0) => {
  const n = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return n - Math.floor(n);
};
function detailState(scene) {
  if (!DETAIL) DETAIL = { scene, buckets: new Map(), counts: {}, ground: [] };
  return DETAIL;
}
const DETAIL_GEO = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  cyl: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
  sphere: () => new THREE.SphereGeometry(0.5, 9, 7),
  cone: () => new THREE.ConeGeometry(0.5, 1, 9),
  torus: () => new THREE.TorusGeometry(0.5, 0.16, 8, 20),
  disc: () => { const g = new THREE.CircleGeometry(0.5, 20); g.rotateX(-Math.PI / 2); return g; },
  oct: () => { const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 8); g.rotateZ(Math.PI / 8); g.rotateX(Math.PI / 2); return g; },
};
const DETAIL_MAT = {
  std: () => mat('#ffffff', { roughness: 0.92 }),
  metal: () => mat('#ffffff', { roughness: 0.45, metalness: 0.55 }),
  glass: () => mat('#ffffff', { roughness: 0.22, metalness: 0.25 }),
  paint: () => mat('#ffffff', { roughness: 0.95, side: THREE.DoubleSide }),
  glow: () => new THREE.MeshBasicMaterial({ color: '#ffffff' }),
};
function dAdd(scene, cls, kind, matKey, x, y, z, sx, sy, sz, quat, color, groundBaseY = null) {
  const st = detailState(scene);
  const key = `${kind}|${matKey}`;
  if (!st.buckets.has(key)) st.buckets.set(key, { kind, matKey, items: [] });
  const m4 = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), quat || new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz),
  );
  st.buckets.get(key).items.push({ m4, color });
  st.counts[cls] = (st.counts[cls] || 0) + 1;
  if (groundBaseY !== null) st.ground.push({ kind: cls, x, z, baseY: groundBaseY });
}
const yawQuat = (yaw) => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
function dBox(scene, cls, x, y, z, sx, sy, sz, yaw, color, matKey = 'std') {
  dAdd(scene, cls, 'box', matKey, x, y, z, sx, sy, sz, yawQuat(yaw), color);
}
// Box sitting on the terrain: base at heightAt + baseOffset, slope-aligned.
function dGroundBox(scene, cls, x, z, sx, sy, sz, yaw, color, matKey = 'std', baseOffset = -0.02) {
  const baseY = heightAt(x, z) + baseOffset;
  dAdd(scene, cls, 'box', matKey, x, baseY + sy / 2, z, sx, sy, sz,
    slopeQuaternion(x, z, yaw), color, baseOffset <= 0.1 ? baseY : null);
}
// Ground line/marking split into short draped segments so it follows slopes.
function dSegment(scene, cls, x1, z1, x2, z2, width, height, color, matKey = 'paint', baseOffset = 0.05) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  if (len < 0.2) return;
  const n = Math.max(1, Math.ceil(len / 4.5));
  const yaw = Math.atan2(x2 - x1, z2 - z1);
  for (let i = 0; i < n; i += 1) {
    const t = (i + 0.5) / n;
    dGroundBox(scene, cls, x1 + (x2 - x1) * t, z1 + (z2 - z1) * t,
      width, height, len / n + 0.05, yaw, color, matKey, baseOffset);
  }
}
// Cylinder beam between two world points (braces, rails, goal posts).
function dBeam(scene, cls, ax, ay, az, bx, by, bz, r, color, matKey = 'metal') {
  const dir = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const len = dir.length();
  if (len < 0.05) return;
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), dir.normalize(),
  );
  dAdd(scene, cls, 'cyl', matKey, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2,
    r * 2, len, r * 2, quat, color);
}
function finalizeDetail(scene) {
  const st = detailState(scene);
  const col = new THREE.Color();
  for (const { kind, matKey, items } of st.buckets.values()) {
    if (!items.length) continue;
    const mesh = new THREE.InstancedMesh(DETAIL_GEO[kind](), DETAIL_MAT[matKey](), items.length);
    items.forEach((item, i) => {
      mesh.setMatrixAt(i, item.m4);
      mesh.setColorAt(i, col.set(item.color));
    });
    mesh.castShadow = ['std', 'metal', 'glass'].includes(matKey) && kind !== 'disc';
    mesh.receiveShadow = matKey !== 'glow';
    mesh.userData.noDrape = true;
    tag(mesh, `detail-${kind}-${matKey}`);
    scene.add(mesh);
  }
  scene.userData.detailCounts = st.counts;
  scene.userData.detailGround = st.ground;
}
// Walk a polyline every `step` metres at a perpendicular offset.
function walkRoad(points, step, offset, cb) {
  let carry = 0;
  for (let i = 1; i < points.length; i += 1) {
    const [ax, az] = points[i - 1]; const [bx, bz] = points[i];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.1) continue;
    const angle = Math.atan2(bx - ax, bz - az);
    for (let d = step / 2 - carry; d < len; d += step) {
      const t = d / len;
      cb(ax + (bx - ax) * t + Math.cos(angle) * offset,
        az + (bz - az) * t - Math.sin(angle) * offset, angle);
    }
    carry = (carry + len) % step;
  }
}
const LAND_BOXES = CAMPUS_LAND.map((l) => ({ kind: l.kind, poly: l.poly, box: polyBBox(l.poly) }));
const clearOfLand = (x, z, kinds) => !LAND_BOXES.some(({ kind, poly, box }) => (
  kinds.includes(kind) && x >= box[0] && x <= box[1] && z >= box[2] && z <= box[3]
  && pointInPoly(x, z, poly)
));
const inBuildingFast = inAnyBuilding;

function addCampusDetail(scene) {
  const place = (name) => CAMPUS_LOCATIONS.find((p) => p.name.includes(name));
  const GREENS = ['#2e5c3e', '#38684a', '#274f36', '#417552', '#315f43'];
  const CREAM = '#ece3cf';
  // One instanced textured plane set per sign legend (STOP, speed
  // limit, pedestrian diamond, ISA glyph) instead of blank boards.
  const pedSignFaces = [];
  const isaGroundFaces = [];
  const isaSignFaces = [];
  const signFaceMesh = (faces, draw, w, h, tagName, ground = false) => {
    if (!faces.length) return;
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = Math.round(256 * h / w);
    draw(canvas.getContext('2d'), canvas.width, canvas.height);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, roughness: 0.7 }),
      faces.length,
    );
    const m4 = new THREE.Matrix4(); const v = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    faces.forEach((f, i) => {
      v.set(f.x, f.y, f.z);
      const quat = ground
        ? slopeQuaternion(f.x, f.z, f.face).multiply(
          new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)))
        : yawQuat(f.face);
      m4.compose(v, quat, one);
      mesh.setMatrixAt(i, m4);
    });
    mesh.userData.noDrape = true;
    tag(mesh, tagName);
    scene.add(mesh);
  };

  // ----- building facades, trim, roofs, foundation shrubs -----
  const spoutSeen = new Set();
  BUILDINGS.forEach((building, bi) => {
    const baseY = buildingBaseY(building);
    const height = buildingHeight(building);
    const p = PALETTES[building.cat] || PALETTES[''];
    const roofOverride = roofOverrideFor(building);
    const roofColor = roofOverride ? roofOverride[1] : p.roof;
    const pitched = roofOverride
      ? roofOverride[2] === 'pitched' || roofOverride[2] === 'gable'
      : PITCHED.has(building.cat) || (!building.cat && polyArea(building.poly) < 350);
    const glassy = building.name.includes('Best Hall') || building.name.includes('Bock Center')
      || building.name.includes('Steel Dynamics Inc. Center')
      || building.name.includes('James University Center');
    // Sports halls: sparse high windows only, not residential floors.
    const sportsHall = /Athletic and Recreation|Hershey|MTI Center|Thunder Ice Arena|Zollner Athletic Stadium|Trine Family Training Center/.test(building.name);
    const cx = building.poly.reduce((n, q) => n + q[0], 0) / building.poly.length;
    const cz = building.poly.reduce((n, q) => n + q[1], 0) / building.poly.length;
    for (let i = 0, j = building.poly.length - 1; i < building.poly.length; j = i, i += 1) {
      const [ax, az] = building.poly[j]; const [bx, bz] = building.poly[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 3) continue;
      const yaw = Math.atan2(bx - ax, bz - az);
      let nx = Math.cos(yaw); let nz = -Math.sin(yaw);
      const mx = (ax + bx) / 2; const mz = (az + bz) / 2;
      if (pointInPoly(mx + nx * 1.6, mz + nz * 1.6, building.poly)) { nx = -nx; nz = -nz; }
      // Cornice at the eaves + stone band between floors.
      dBox(scene, 'facadeCornice', mx + nx * 0.1, baseY + height - 0.2, mz + nz * 0.1,
        0.38, 0.4, len, yaw, glassy ? '#cfd4d2' : CREAM);
      if (height > 6.4) {
        dBox(scene, 'facadeStoneBand', mx + nx * 0.05, baseY + 3.62, mz + nz * 0.05,
          0.24, 0.3, len, yaw, '#e2d7bd');
      }
      if (pitched) {
        dBox(scene, 'roofGutters', mx + nx * 0.34, baseY + height + 0.04, mz + nz * 0.34,
          0.24, 0.24, len, yaw, '#4c5458', 'metal');
        // Snow resting on the cornice behind the gutter.
        dBox(scene, 'corniceSnow', mx + nx * 0.02, baseY + height + 0.06, mz + nz * 0.02,
          0.5, 0.1, len, yaw, '#edf2f7');
      } else {
        dBox(scene, 'roofParapet', mx, baseY + height + 0.3, mz,
          0.34, 0.62, len, yaw, roofColor);
        dBox(scene, 'parapetSnowCaps', mx, baseY + height + 0.66, mz,
          0.44, 0.1, len, yaw, '#edf2f7');
      }
      // Glass facades get vertical mullion fins and floor spandrel bands so
      // the curtain wall has real depth at player height.
      if (glassy && len >= 11) {
        const fins = Math.floor(len / 3.3);
        for (let k = 1; k < fins; k += 1) {
          const t = k / fins;
          dBox(scene, 'glassMullionFins', ax + (bx - ax) * t + nx * 0.16,
            baseY + height / 2, az + (bz - az) * t + nz * 0.16,
            0.3, height - 0.8, 0.16, yaw, '#d8dcda', 'metal');
        }
        for (let fy = 3.6; fy < height - 0.6; fy += 3.6) {
          dBox(scene, 'glassSpandrelBands', mx + nx * 0.1, baseY + fy, mz + nz * 0.1,
            0.18, 0.24, len, yaw, '#c9cfcc', 'metal');
        }
      }
      // Raised window units with frames, mullions and sills (lit/unlit mix),
      // deepened with a dark reveal, a proud lintel and ground-floor jambs
      // so each opening reads recessed into the wall, not printed on it.
      let winN = 0;
      if (!glassy && height >= 4.2 && len >= 6) {
        const n = Math.max(1, Math.floor((len - 2.4) / 3.4));
        winN = n;
        for (let k = 0; k < n; k += 1) {
          const t = (k + 0.5) / n;
          const wx = ax + (bx - ax) * t; const wz = az + (bz - az) * t;
          // Storey rows from height tiers (11 m halls previously read
          // as 8.5 m blocks; Ford's 3 levels rendered 2 rows).
          const rowCount = sportsHall ? 3 : height >= 10.5 ? 3 : height >= 6.8 ? 2 : 1;
          const rowSpacing = rowCount > 1 ? (height - 4.6) / (rowCount - 1) : 3.6;
          for (let floor = 0; floor < rowCount; floor += 1) {
            const fy = 3.15 + floor * rowSpacing;
            const px = wx + nx * 0.09; const pz = wz + nz * 0.09;
            if (heightAt(px, pz) > baseY + fy - 1.25) continue; // buried on uphill side
            if (sportsHall && fy < height - 4.6) continue;
            const lit = hash01(Math.round(wx), Math.round(wz), floor) < 0.25;
            if (floor < 2) {
              dBox(scene, 'windowReveals', wx + nx * 0.035, baseY + fy, wz + nz * 0.035,
                0.07, 2.34, 1.74, yaw, '#3a3430');
            }
            dBox(scene, 'windowFrames', px, baseY + fy, pz, 0.12, 2.16, 1.56, yaw, CREAM);
            dBox(scene, 'windowLintels', wx + nx * 0.17, baseY + fy + 1.24, wz + nz * 0.17,
              0.36, 0.24, 1.92, yaw, '#e2d7bd');
            if (floor === 0) {
              for (const s of [-0.86, 0.86]) {
                dBox(scene, 'windowJambs',
                  wx + Math.sin(yaw) * s + nx * 0.13, baseY + fy,
                  wz + Math.cos(yaw) * s + nz * 0.13,
                  0.26, 2.34, 0.18, yaw, CREAM);
              }
            }
            dBox(scene, lit ? 'windowsLit' : 'windowsUnlit',
              wx + nx * 0.17, baseY + fy, wz + nz * 0.17, 0.1, 1.92, 1.32, yaw,
              lit ? ['#e8c98f', '#dfb978', '#f0dcb2'][Math.floor(hash01(wx, wz, 9) * 3)]
                : ['#2e4552', '#3a5566', '#24363f'][Math.floor(hash01(wx, wz, 7) * 3)],
              'glass');
            dBox(scene, 'windowMullions', wx + nx * 0.23, baseY + fy, wz + nz * 0.23,
              0.05, 1.92, 0.09, yaw, '#e8e0cc');
            dBox(scene, 'windowMullions', wx + nx * 0.23, baseY + fy, wz + nz * 0.23,
              0.05, 0.09, 1.32, yaw, '#e8e0cc');
            dBox(scene, 'windowSills', wx + nx * 0.16, baseY + fy - 1.16, wz + nz * 0.16,
              0.3, 0.15, 1.78, yaw, '#d9cfb6');
          }
        }
      }
      // Pilaster strips breaking up long facades, kept clear of window
      // centres so they never cover an opening.
      if (!glassy && len >= 14 && height >= 5.4) {
        const bays = Math.floor(len / 13);
        for (let k = 1; k <= bays; k += 1) {
          const t = k / (bays + 1);
          if (winN && Math.abs(((t * winN) % 1) - 0.5) * (len / winN) < 1.7) continue;
          const px2 = ax + (bx - ax) * t + nx * 0.09;
          const pz2 = az + (bz - az) * t + nz * 0.09;
          dBox(scene, 'facadePilasters', px2, baseY + (height - 0.7) / 2, pz2,
            0.3, height - 0.7, 0.58, yaw, '#e2d7bd');
          dBox(scene, 'pilasterCapitals', px2 + nx * 0.04, baseY + height - 0.95, pz2 + nz * 0.04,
            0.38, 0.32, 0.78, yaw, CREAM);
        }
      }
      // Foundation shrubs along longer walls.
      if (len >= 14) {
        const n = Math.floor(len / 9.5);
        for (let k = 0; k < n; k += 1) {
          const t = (k + 0.5) / n;
          const sx = ax + (bx - ax) * t + nx * 2.15;
          const sz = az + (bz - az) * t + nz * 2.15;
          const r = 1.05 + hash01(sx, sz) * 0.75;
          if (inBuildingFast(sx, sz) || roadEdgeDistance(sx, sz) < r * 1.25 + 0.3) continue;
          if (ENTRANCES.some((e) => Math.hypot(e.x - sx, e.z - sz) < 4)) continue;
          if (!clearOfLand(sx, sz, ['parking', 'water', 'pitch', 'stadium', 'fairway', 'green', 'tee', 'bunker', 'golf'])) continue;
          const gy = heightAt(sx, sz);
          dAdd(scene, 'foundationShrubs', 'sphere', 'std', sx, gy + r * 0.32, sz,
            r * 1.25, r * 0.85, r * 1.25, yawQuat(hash01(sz, sx) * 3),
            GREENS[Math.floor(hash01(sx, sz, 3) * GREENS.length)], gy - 0.06);
          if (hash01(sx, sz, 5) < 0.65) {
            dAdd(scene, 'shrubSnowCaps', 'sphere', 'std', sx, gy + r * 0.62, sz,
              r * 0.95, r * 0.34, r * 0.95, yawQuat(0), '#edf2f7');
          }
        }
        // Conical evergreens staggered between the round shrubs, a second
        // row closer to the wall, so foundations read planted, not dotted.
        for (let k = 0; k <= n; k += 1) {
          const t = k / n;
          if (t < 0.04 || t > 0.96) continue;
          const sx = ax + (bx - ax) * t + nx * 1.7;
          const sz = az + (bz - az) * t + nz * 1.7;
          if (inBuildingFast(sx, sz) || roadEdgeDistance(sx, sz) < 1.1) continue;
          if (ENTRANCES.some((e) => Math.hypot(e.x - sx, e.z - sz) < 4)) continue;
          if (!clearOfLand(sx, sz, ['parking', 'water', 'pitch', 'stadium', 'fairway', 'green', 'tee', 'bunker', 'golf'])) continue;
          const h = 1.35 + hash01(sx, sz, 11) * 0.8;
          const gy = heightAt(sx, sz);
          dAdd(scene, 'foundationConeShrubs', 'cone', 'std', sx, gy + h / 2 - 0.05, sz,
            1.55, h, 1.55, yawQuat(hash01(sz, sx, 12) * 3),
            GREENS[Math.floor(hash01(sx, sz, 13) * GREENS.length)], gy - 0.05);
          if (hash01(sx, sz, 14) < 0.55) {
            dAdd(scene, 'coneShrubSnow', 'cone', 'std', sx, gy + h * 0.82, sz,
              0.72, h * 0.42, 0.72, yawQuat(0), '#edf2f7');
          }
        }
        // Utility / HVAC cabinets against long walls, clear of entrances.
        const units = Math.floor(len / 26);
        for (let k = 0; k < units; k += 1) {
          const t = (k + 0.5) / units;
          const ux = ax + (bx - ax) * t + nx * 1.2;
          const uz = az + (bz - az) * t + nz * 1.2;
          if (hash01(ux, uz, 17) > 0.55) continue;
          if (inBuildingFast(ux, uz) || roadEdgeDistance(ux, uz) < 0.9) continue;
          if (!clearOfLand(ux, uz, ['parking', 'water', 'pitch', 'stadium', 'fairway', 'green', 'tee', 'bunker', 'golf'])) continue;
          if (ENTRANCES.some((e) => Math.hypot(e.x - ux, e.z - uz) < 7)) continue;
          const gy = heightAt(ux, uz);
          dGroundBox(scene, 'utilityCabinets', ux, uz, 0.78, 0.98, 1.3, yaw,
            '#8b9494', 'metal', -0.03);
          dAdd(scene, 'utilityFans', 'disc', 'paint', ux, gy + 0.99, uz,
            0.92, 1, 0.92, slopeQuaternion(ux, uz, yaw), '#4a5054');
          dAdd(scene, 'utilityConduits', 'cyl', 'metal',
            ux - nx * 0.62, gy + 1.15, uz - nz * 0.62,
            0.13, 2.4, 0.13, yawQuat(0), '#6a7276', gy - 0.03);
          addCollider(ux, uz, 0.72);
        }
      }
    }
    // Downspouts at footprint corners.
    for (const [vx, vz] of building.poly) {
      const key = `${Math.round(vx)},${Math.round(vz)}`;
      if (spoutSeen.has(key) || height < 4) continue;
      spoutSeen.add(key);
      const dx = vx - cx; const dz = vz - cz;
      const dl = Math.hypot(dx, dz) || 1;
      const px = vx + (dx / dl) * 0.22; const pz = vz + (dz / dl) * 0.22;
      if (inBuildingFast(px, pz)) continue;
      if (roadEdgeDistance(px, pz) < 0.12) continue; // pipe in the carriageway/path
      const gy = heightAt(px, pz);
      const top = baseY + height - 0.1;
      if (top - gy < 3) continue;
      dAdd(scene, 'downspouts', 'cyl', 'metal', px, (top + gy) / 2, pz,
        0.18, top - gy, 0.18, yawQuat(0), '#6a7276', gy - 0.02);
    }
    // Roof vents + snow patches.
    const [minX, maxX, minZ, maxZ] = polyBBox(building.poly);
    const area = (maxX - minX) * (maxZ - minZ);
    if (!pitched && area > 220) {
      for (const [fx, fz] of [[0.3, 0.35], [0.7, 0.65], [0.55, 0.3], [0.38, 0.72]]) {
        const vx = minX + (maxX - minX) * fx; const vz = minZ + (maxZ - minZ) * fz;
        if (!pointInPoly(vx, vz, building.poly)) continue;
        if (hash01(vx, vz, bi) < 0.35) continue;
        const ry = baseY + height;
        dAdd(scene, 'roofVents', 'cyl', 'metal', vx, ry + 0.55, vz, 0.72, 1.1, 0.72, yawQuat(0), '#9aa2a4');
        dAdd(scene, 'roofVentCaps', 'cone', 'metal', vx, ry + 1.32, vz, 1.15, 0.5, 1.15, yawQuat(0), '#7d868a');
      }
      if (hash01(bi, 4) < 0.6) {
        dAdd(scene, 'roofSnowPatches', 'disc', 'paint', cx, baseY + height + 0.16, cz,
          Math.min(11, (maxX - minX) * 0.45), 1, Math.min(8, (maxZ - minZ) * 0.45),
          yawQuat(hash01(bi, 8) * 3), '#edf2f7');
      }
    } else if (pitched && area > 300) {
      for (const s of [-0.18, 0.18]) {
        const vx = cx + s * (maxX - minX); const vz = cz;
        if (!pointInPoly(vx, vz, building.poly)) continue;
        // Vent base at the actual roof surface there (fixed +4.3 floated
        // ~1.7 m over Forman's 2.6 m low-pitch ridge).
        let dMin = Infinity;
        for (let i = 0, j = building.poly.length - 1; i < building.poly.length; j = i, i += 1) {
          const [ax, az] = building.poly[j]; const [bx, bz] = building.poly[i];
          const dx = bx - ax; const dz = bz - az;
          let t = ((vx - ax) * dx + (vz - az) * dz) / ((dx * dx + dz * dz) || 1);
          t = Math.max(0, Math.min(1, t));
          dMin = Math.min(dMin, Math.hypot(vx - (ax + t * dx), vz - (az + t * dz)));
        }
        const lowPitch = /Forman/.test(building.name);
        const rise = lowPitch ? Math.min(dMin * 0.3, 2.6) : Math.min(dMin * 0.52, 4.6);
        dAdd(scene, 'roofVents', 'cyl', 'metal', vx, baseY + height + rise + 0.55, vz,
          0.4, 2.1, 0.4, yawQuat(0), '#8b9494');
      }
    }
  });

  // ----- entrances: wreaths, sconces, planters, racks, signs, benches -----
  ENTRANCES.forEach((e, ei) => {
    const yaw = Math.atan2(e.outX, e.outZ);
    const sideX = e.outZ; const sideZ = -e.outX;
    const at = (side, out) => [e.x + sideX * side + e.outX * out, e.z + sideZ * side + e.outZ * out];
    // Recessed entry surround: pilasters, lintel, lit transom and side
    // lights framing the door, a threshold slab and flanking bollards.
    for (const s of [-1, 1]) {
      const [px, pz] = at(s * 2.9, 0.3);
      dBox(scene, 'entrancePilasters', px, e.baseY + 1.95, pz, 0.55, 3.9, 0.62, yaw, CREAM);
      const [lx, lz] = at(s * 2.28, 0.16);
      dBox(scene, 'entranceSideLights', lx, e.baseY + 1.7, lz, 0.52, 3.1, 0.12, yaw,
        '#e8c98f', 'glass');
      const [bx2, bz2] = at(s * 2.7, 4.45);
      if (!inBuildingFast(bx2, bz2) && roadEdgeDistance(bx2, bz2) > 0.25) {
        const gy = heightAt(bx2, bz2);
        dAdd(scene, 'entranceBollards', 'cyl', 'metal', bx2, gy + 0.42, bz2,
          0.27, 0.9, 0.27, yawQuat(0), '#39444a', gy - 0.03);
        dAdd(scene, 'entranceBollardBands', 'cyl', 'std', bx2, gy + 0.7, bz2,
          0.3, 0.15, 0.3, yawQuat(0), '#e8c766');
        addCollider(bx2, bz2, 0.3);
      }
    }
    dBox(scene, 'entranceLintels', e.x + e.outX * 0.34, e.baseY + 3.92, e.z + e.outZ * 0.34,
      6.5, 0.42, 0.62, yaw, CREAM);
    dBox(scene, 'entranceTransoms', e.x + e.outX * 0.18, e.baseY + 3.42, e.z + e.outZ * 0.18,
      3.6, 0.5, 0.12, yaw, '#f0dcb2', 'glass');
    {
      const [tx, tz] = at(0, 3.65);
      if (!inBuildingFast(tx, tz)) {
        dGroundBox(scene, 'entranceThresholds', tx, tz, 4.8, 0.1, 1.0, yaw,
          '#b9b4a6', 'std', 0.01);
      }
    }
    dAdd(scene, 'entranceWreaths', 'torus', 'std', e.x + e.outX * 0.34, e.baseY + 2.4,
      e.z + e.outZ * 0.34, 1.15, 1.15, 1, yawQuat(yaw), '#2c5c40');
    dAdd(scene, 'entranceWreathBows', 'sphere', 'std', e.x + e.outX * 0.46, e.baseY + 1.82,
      e.z + e.outZ * 0.46, 0.34, 0.34, 0.34, yawQuat(0), '#b3232a');
    for (const s of [-1, 1]) {
      const [sx, sz] = at(s * 2.45, 0.32);
      dBox(scene, 'entranceSconceMounts', sx, e.baseY + 2.95, sz, 0.16, 0.5, 0.16, yaw, '#39444a', 'metal');
      dAdd(scene, 'entranceSconces', 'sphere', 'glow', sx + e.outX * 0.14, e.baseY + 2.95,
        sz + e.outZ * 0.14, 0.36, 0.36, 0.36, yawQuat(0), '#ffd88a');
      const [px, pz] = at(s * 3.2, 2.5);
      if (!inBuildingFast(px, pz) && roadEdgeDistance(px, pz) > 0.9
        && clearOfLand(px, pz, ['parking', 'water', 'pitch', 'stadium'])) {
        dGroundBox(scene, 'planters', px, pz, 1.55, 0.62, 0.85, yaw, '#8a4f3d', 'std', -0.03);
        const gy = heightAt(px, pz);
        dAdd(scene, 'planterShrubs', 'sphere', 'std', px, gy + 0.82, pz,
          1.35, 0.85, 0.8, yawQuat(yaw), GREENS[ei % GREENS.length]);
        for (let f = 0; f < 3; f += 1) {
          dAdd(scene, 'planterFlowers', 'sphere', 'std',
            px + sideX * (f - 1) * 0.45, gy + 1.12, pz + sideZ * (f - 1) * 0.45,
            0.2, 0.2, 0.2, yawQuat(0), f % 2 ? '#e8c766' : '#c23b47');
        }
      }
    }
    const [rx, rz] = at(5.6, 2.8);
    if (!inBuildingFast(rx, rz) && roadEdgeDistance(rx, rz) > 0.2) {
      // Every hoop checked individually: the old first three were
      // unchecked and landed inside a building, on parking asphalt and
      // on the stadium turf at three entrances.
      const hoops = [];
      for (let k = 0; k < 5; k += 1) {
        const bx = rx + sideX * k * 0.95; const bz = rz + sideZ * k * 0.95;
        if (inBuildingFast(bx, bz) || roadEdgeDistance(bx, bz) < 0.35) continue;
        if (!clearOfLand(bx, bz, ['parking', 'water', 'pitch', 'stadium'])) continue;
        hoops.push([bx, bz]);
        dAdd(scene, 'bikeRacks', 'torus', 'metal', bx, heightAt(bx, bz) + 0.42, bz,
          0.95, 0.95, 0.55, yawQuat(yaw + Math.PI / 2), '#8b979c', heightAt(bx, bz) - 0.05);
      }
      if (hoops.length) {
        const hx = hoops.reduce((n, h) => n + h[0], 0) / hoops.length;
        const hz = hoops.reduce((n, h) => n + h[1], 0) / hoops.length;
        addCollider(hx, hz, 0.8);
      }
    }
    // Trash can on the rack side of every entrance; picnic table on the
    // lawn side of every third, both clear of paths.
    {
      const [tx, tz] = at(4.1, 5.0);
      if (!inBuildingFast(tx, tz) && roadEdgeDistance(tx, tz) > 0.35
        && clearOfLand(tx, tz, ['parking', 'water'])) {
        const gy = heightAt(tx, tz);
        dAdd(scene, 'trashBins', 'cyl', 'metal', tx, gy + 0.42, tz,
          0.62, 0.9, 0.62, yawQuat(0), '#2e4a3a', gy - 0.03);
        dAdd(scene, 'trashBinRims', 'cyl', 'metal', tx, gy + 0.9, tz,
          0.7, 0.1, 0.7, yawQuat(0), '#39444a');
        dAdd(scene, 'trashBinLids', 'disc', 'paint', tx, gy + 0.96, tz,
          0.58, 1, 0.58, slopeQuaternion(tx, tz, 0), '#20262b');
        addCollider(tx, tz, 0.42);
      }
    }
    if (ei % 3 === 0) {
      const [px, pz] = at(-8.2, 7.2);
      // Whole table footprint clear, not just its centre (one leg used
      // to stand inside the building wall).
      const picnicClear = [[0, 0], [1.1, 0.9], [-1.1, 0.9], [1.1, -0.9], [-1.1, -0.9]]
        .every(([ds, dout]) => {
          const qx = px + sideX * ds + e.outX * dout;
          const qz = pz + sideZ * ds + e.outZ * dout;
          return !inBuildingFast(qx, qz) && roadEdgeDistance(qx, qz) > 0.6
            && clearOfLand(qx, qz, ['parking', 'water', 'pitch', 'stadium']);
        });
      if (picnicClear) {
        dGroundBox(scene, 'picnicTables', px, pz, 2.1, 0.1, 1.05, yaw, '#7a5c40', 'std', 0.74);
        for (const s of [-1, 1]) {
          const [sx2, sz2] = [px + e.outX * s * 0.82, pz + e.outZ * s * 0.82];
          dGroundBox(scene, 'picnicBenches', sx2, sz2, 2.1, 0.09, 0.34, yaw, '#8a6a4a', 'std', 0.44);
          const [lx2, lz2] = [px + sideX * s * 0.8, pz + sideZ * s * 0.8];
          dGroundBox(scene, 'picnicLegs', lx2, lz2, 0.12, 0.76, 1.5, yaw, '#5d4632', 'std', -0.02);
        }
        dGroundBox(scene, 'picnicSnow', px, pz, 1.9, 0.07, 0.9, yaw, '#edf2f7', 'std', 0.85);
        addCollider(px, pz, 0.82);
      }
    }
    const [gx, gz] = at(-5.8, 3.4);
    if (!inBuildingFast(gx, gz) && roadEdgeDistance(gx, gz) > 0.3
      && [-0.85, 0.85].every((s) => {
        const px = gx + sideX * s; const pz = gz + sideZ * s;
        return !inBuildingFast(px, pz) && roadEdgeDistance(px, pz) > 0.2
          && clearOfLand(px, pz, ['parking', 'water', 'pitch', 'stadium']);
      })) {
      const gy = heightAt(gx, gz);
      for (const s of [-0.85, 0.85]) {
        const px = gx + sideX * s; const pz = gz + sideZ * s;
        dAdd(scene, 'wayfindingPosts', 'cyl', 'metal', px, gy + 0.85, pz,
          0.14, 1.8, 0.14, yawQuat(0), '#39444a', gy - 0.04);
      }
      dBox(scene, 'wayfindingSigns', gx, gy + 1.55, gz, 2.3, 1.05, 0.1, yaw, '#16294d');
      dBox(scene, 'wayfindingSignStripes', gx + e.outX * 0.07, gy + 1.86, gz + e.outZ * 0.07,
        2.3, 0.22, 0.05, yaw, '#e8c766');
      addCollider(gx, gz, 0.7);
    }
    if (ei % 2 === 0) {
      const [bx, bz] = at(-4.4, 5.2);
      if (!inBuildingFast(bx, bz) && roadEdgeDistance(bx, bz) > 0.4) {
        dGroundBox(scene, 'benches', bx, bz, 2.0, 0.14, 0.58, yaw, '#7a5c40', 'std', 0.42);
        dGroundBox(scene, 'benchBacks', bx - e.outX * 0.3, bz - e.outZ * 0.3,
          2.0, 0.55, 0.1, yaw, '#7a5c40', 'std', 0.62);
        for (const s of [-0.8, 0.8]) {
          dGroundBox(scene, 'benchLegs', bx + sideX * s, bz + sideZ * s,
            0.12, 0.45, 0.5, yaw, '#39444a', 'metal', -0.02);
        }
        addCollider(bx, bz, 0.9);
        const [tx, tz] = at(-2.9, 5.2);
        if (!inBuildingFast(tx, tz) && roadEdgeDistance(tx, tz) > 0.35
          && clearOfLand(tx, tz, ['parking', 'water', 'pitch', 'stadium'])) {
          dAdd(scene, 'trashBins', 'cyl', 'metal', tx, heightAt(tx, tz) + 0.42, tz,
            0.62, 0.9, 0.62, yawQuat(0), '#2e4a3a', heightAt(tx, tz) - 0.03);
          addCollider(tx, tz, 0.42);
        }
      }
    }
  });

  // ----- roads: curbs, path edges, drains, manholes, reflectors, signs -----
  const streets = CAMPUS_ROADS.filter((r) => ['primary', 'residential', 'tertiary', 'unclassified'].includes(r.cls));
  const speedSignPts = [];
  const speedSignFaces = [];
  for (const road of CAMPUS_ROADS) {
    if (road.subtype === 'rail') continue;
    if (road.cls === 'footway') {
      if (road.width < 1.6) continue;
      for (const side of [-1, 1]) {
        walkRoad(road.points, 6, side * (road.width / 2 + 0.1), (x, z, angle) => {
          if (inBuildingFast(x, z) || roadEdgeDistance(x, z) < -0.25) return;
          if (!clearOfLand(x, z, ['parking', 'pitch', 'stadium', 'water'])) return;
          dGroundBox(scene, 'pathEdges', x, z, 0.2, 0.08, 6.1, angle,
            hash01(x, z) > 0.5 ? '#a89f8d' : '#9c937f', 'std', -0.015);
        });
      }
      continue;
    }
    if (road.width < 6 || road.cls === 'service') continue;
    for (const side of [-1, 1]) {
      walkRoad(road.points, 6, side * (road.width / 2 + 0.24), (x, z, angle) => {
        if (inBuildingFast(x, z) || roadEdgeDistance(x, z) < 0.1) return;
        // Dropped-kerb gaps at zebras and junction mouths.
        if (CROSSINGS.some(([cx2, cz2]) => Math.hypot(x - cx2, z - cz2) < 4.5)) return;
        if (computeIntersections().some(([jx, jz, arms]) => Math.hypot(x - jx, z - jz)
          < Math.max(...arms.map((a) => a.width)) / 2 + 1.6)) return;
        if (!clearOfLand(x, z, ['parking', 'pitch', 'stadium', 'water', 'fairway', 'green', 'tee'])) return;
        dGroundBox(scene, 'curbs', x, z, 0.36, 0.18, 6.1, angle,
          hash01(x, z) > 0.5 ? '#b9bcb4' : '#a9aca4', 'std', -0.03);
      });
    }
    if (road.width >= 8) {
      walkRoad(road.points, 57, 1.7, (x, z) => {
        dAdd(scene, 'manholeCovers', 'disc', 'paint', x, heightAt(x, z) + 0.058, z,
          0.95, 1, 0.95, slopeQuaternion(x, z, 0), '#4a5054', heightAt(x, z) + 0.058);
      });
      walkRoad(road.points, 73, road.width / 2 - 0.5, (x, z, angle) => {
        dGroundBox(scene, 'drainGrates', x, z, 0.55, 0.05, 1.15, angle, '#3c4247', 'metal', 0.05);
      });
    }
    if (road.cls === 'primary') {
      walkRoad(road.points, 24, 0, (x, z, angle) => {
        dGroundBox(scene, 'roadReflectors', x, z, 0.24, 0.09, 0.24, angle, '#ffb84d', 'glow', 0.06);
      });
    }
    if (road.name) {
      walkRoad(road.points, 190, road.width / 2 + 1.8, (x, z, angle) => {
        if (inBuildingFast(x, z) || roadEdgeDistance(x, z) < 0.35) return;
        // Split OSM ways used to stack duplicate signs within metres
        // of each other (65 signs, 5 exact-overlap pairs, some on
        // parking asphalt and one on the tennis pitch): one sign per
        // ~90 m of street, on the verge only.
        if (!clearOfLand(x, z, ['parking', 'water', 'pitch', 'stadium', 'fairway', 'green', 'tee'])) return;
        if (speedSignPts.some(([px, pz]) => Math.hypot(px - x, pz - z) < 90)) return;
        speedSignPts.push([x, z]);
        const gy = heightAt(x, z);
        dAdd(scene, 'speedSignPosts', 'cyl', 'metal', x, gy + 1.5, z,
          0.13, 3.1, 0.13, yawQuat(0), '#5c666b', gy - 0.04);
        // Numeral face collected for one instanced textured mesh.
        // Limit values are assumed (25 campus / 35 Maumee), not surveyed.
        speedSignFaces.push({
          x, y: gy + 2.85, z, angle, limit: road.cls === 'primary' ? 35 : 25,
        });
        addCollider(x, z, 0.32);
      });
    }
  }
  // Stop bars at the footway crossings found by addRoads.
  for (const [x, z, angle, width] of CROSSINGS) {
    for (const s of [-1, 1]) {
      // In advance of the zebra in the approach lane (was beyond the
      // road edge on the sidewalk for most widths).
      const bx = x + Math.sin(angle) * s * 3.6 + Math.cos(angle) * s * width * 0.22;
      const bz = z + Math.cos(angle) * s * 3.6 - Math.sin(angle) * s * width * 0.22;
      dGroundBox(scene, 'stopBars', bx, bz, width * 0.42, 0.05, 0.55, angle, '#eef0e2', 'paint', 0.065);
    }
  }
  // Street intersections from the shared helper (same set the dash
  // masking and curb gaps use; University Avenue now included).
  const intersections = computeIntersections();
  const stopSignFaces = [];
  for (const [x, z, arms] of intersections) {
    const maxOther = Math.max(...arms.map((a) => a.width));
    const cornerProps = []; // stop sign / planters / bollards never overlap
    const cornerFree = (px, pz) => cornerProps.every(
      ([qx, qz]) => Math.hypot(px - qx, pz - qz) > 1.6,
    );
    for (const arm of arms) {
      const angle = Math.atan2(arm.dx, arm.dz);
      // Zebra set by the CROSS street width for this arm, not the widest
      // arm overall (Maumee side-street zebras sat 10 m from centre).
      const crossMax = Math.max(...arms
        .filter((a) => Math.abs(a.dx * arm.dx + a.dz * arm.dz) < 0.7)
        .map((a) => a.width), 6);
      const cxp = x + arm.dx * (crossMax / 2 + 2.6);
      const czp = z + arm.dz * (crossMax / 2 + 2.6);
      const n = Math.floor(arm.width / 1.7);
      for (let k = 0; k < n; k += 1) {
        const off = (k - (n - 1) / 2) * 1.7;
        const sx = cxp + Math.cos(angle) * off;
        const sz = czp - Math.sin(angle) * off;
        if (inBuildingFast(sx, sz)) continue;
        dGroundBox(scene, 'intersectionCrosswalkStripes', sx, sz,
          0.85, 0.05, 3.1, angle, '#eef0e2', 'paint', 0.07);
      }
      const bx = x + arm.dx * (crossMax / 2 + 5.4) + Math.cos(angle) * arm.width * 0.22;
      const bz = z + arm.dz * (crossMax / 2 + 5.4) - Math.sin(angle) * arm.width * 0.22;
      dGroundBox(scene, 'stopBars', bx, bz, arm.width * 0.42, 0.05, 0.55, angle, '#eef0e2', 'paint', 0.065);
    }
    // One stop sign on the right-hand corner of an approach arm,
    // facing the traffic that must stop (the old arbitrary-corner
    // sign faced the intersection centre, back to its own approach).
    // Minor approach first: never stop Maumee traffic if a side street
    // corner works.
    const armsByPriority = [...arms].sort((a, b) => a.width - b.width);
    for (const arm of armsByPriority) {
      const rightX = arm.dz; const rightZ = -arm.dx;
      const px = x + arm.dx * (maxOther / 2 + 2.4) + rightX * (arm.width / 2 + 1.1);
      const pz = z + arm.dz * (maxOther / 2 + 2.4) + rightZ * (arm.width / 2 + 1.1);
      if (inBuildingFast(px, pz) || roadEdgeDistance(px, pz) < 0.35) continue;
      if (!clearOfLand(px, pz, ['parking', 'water', 'pitch', 'stadium'])) continue;
      if (PROP_COLLIDERS.some((c) => Math.hypot(px - c.x, pz - c.z) < 1.1)) continue;
      const gy = heightAt(px, pz);
      const face = Math.atan2(arm.dx, arm.dz);
      dAdd(scene, 'stopSignPosts', 'cyl', 'metal', px, gy + 1.55, pz,
        0.13, 3.2, 0.13, yawQuat(0), '#5c666b', gy - 0.04);
      dAdd(scene, 'stopSigns', 'oct', 'std', px, gy + 3.0, pz,
        0.92, 0.92, 0.07, yawQuat(face), '#b3232a');
      stopSignFaces.push({
        x: px + Math.sin(face) * 0.055, y: gy + 3.0,
        z: pz + Math.cos(face) * 0.055, face,
      });
      addCollider(px, pz, 0.32);
      cornerProps.push([px, pz]);
      break;
    }
    // Planters on up to two clear corners of the intersection.
    let plantersPlaced = 0;
    for (let k = 0; k < 8 && plantersPlaced < 2; k += 1) {
      const a = (k / 8) * Math.PI * 2 + 0.85;
      const px = x + Math.cos(a) * (maxOther / 2 + 3.1);
      const pz = z + Math.sin(a) * (maxOther / 2 + 3.1);
      if (inBuildingFast(px, pz) || roadEdgeDistance(px, pz) < 1.05) continue;
      if (!cornerFree(px, pz)) continue;
      if (!clearOfLand(px, pz, ['parking', 'water', 'pitch', 'stadium'])) continue;
      const gy = heightAt(px, pz);
      dGroundBox(scene, 'cornerPlanters', px, pz, 1.6, 0.58, 0.85, a, '#8a4f3d', 'std', -0.03);
      dAdd(scene, 'cornerPlanterShrubs', 'sphere', 'std', px, gy + 0.85, pz,
        1.45, 0.9, 0.85, yawQuat(a), GREENS[plantersPlaced % GREENS.length]);
      for (const s of [-0.45, 0.45]) {
        dAdd(scene, 'cornerPlanterFlowers', 'sphere', 'std',
          px + Math.cos(a) * s, gy + 1.18, pz - Math.sin(a) * s,
          0.22, 0.22, 0.22, yawQuat(0), s < 0 ? '#c23b47' : '#e8c766');
      }
      addCollider(px, pz, 0.75);
      cornerProps.push([px, pz]);
      plantersPlaced += 1;
    }
    // Bollards guarding two clear corners (the campus data has only one
    // footway/street crossing, so intersections carry the bollards).
    let bollardsPlaced = 0;
    for (let k = 0; k < 8 && bollardsPlaced < 2; k += 1) {
      const a = (k / 8) * Math.PI * 2 + 0.15;
      const px = x + Math.cos(a) * (maxOther / 2 + 2.0);
      const pz = z + Math.sin(a) * (maxOther / 2 + 2.0);
      if (inBuildingFast(px, pz) || roadEdgeDistance(px, pz) < 0.42) continue;
      if (!cornerFree(px, pz)) continue;
      if (!clearOfLand(px, pz, ['parking', 'water'])) continue;
      const gy = heightAt(px, pz);
      dAdd(scene, 'cornerBollards', 'cyl', 'metal', px, gy + 0.43, pz,
        0.27, 0.9, 0.27, yawQuat(0), '#39444a', gy - 0.03);
      dAdd(scene, 'cornerBollardBands', 'cyl', 'std', px, gy + 0.7, pz,
        0.3, 0.16, 0.3, yawQuat(0), '#f2f3ee');
      dAdd(scene, 'cornerBollardCaps', 'sphere', 'std', px, gy + 0.92, pz,
        0.27, 0.22, 0.27, yawQuat(0), '#39444a');
      addCollider(px, pz, 0.29);
      cornerProps.push([px, pz]);
      bollardsPlaced += 1;
    }
  }

  // ----- parking: wheel stops, accessible stalls, lot lights, curbs -----
  const spots = parkingSpots(null, 1);
  for (const [x, z, heading] of spots) {
    // Head of stall is opposite the aisle (nose points at aisle).
    const wx = x - Math.sin(heading) * 2.15; const wz = z - Math.cos(heading) * 2.15;
    dGroundBox(scene, 'parkingWheelStops', wx, wz, 1.7, 0.15, 0.15, heading, '#a8a499', 'std', 0.0);
  }
  // Accessible stalls allocated per lot in the parking layout (ADA-style
  // counts, van stalls, reserved from fleet/hero), painted blue with an
  // ISA glyph, hatched access aisle and a guaranteed sign.
  for (const a of accessibleStalls()) {
    dGroundBox(scene, 'accessibleStalls', a.x, a.z, a.van ? 3.4 : 2.7, 0.05, 4.9,
      a.heading, '#2e5fa3', 'paint', 0.045);
    isaGroundFaces.push({
      x: a.x, y: heightAt(a.x, a.z) + 0.085, z: a.z, face: a.heading,
    });
    // Access aisle: neighbouring reserved stall, or a painted strip.
    const aisleX = a.aisleStall ? a.aisleStall.x
      : a.x + Math.cos(a.heading) * a.aisleSide * 2.1;
    const aisleZ = a.aisleStall ? a.aisleStall.z
      : a.z - Math.sin(a.heading) * a.aisleSide * 2.1;
    dGroundBox(scene, 'accessibleAisles', aisleX, aisleZ,
      a.aisleStall ? 2.7 : 1.5, 0.045, 4.9, a.heading, '#7fa6c9', 'paint', 0.04);
    for (let k = -2; k <= 2; k += 1) {
      const hx = aisleX + Math.sin(a.heading) * k * 1.05;
      const hz = aisleZ + Math.cos(a.heading) * k * 1.05;
      dGroundBox(scene, 'accessibleAisleHatch', hx, hz, 2.2, 0.05, 0.28,
        a.heading + 0.65, '#eef0e2', 'paint', 0.065);
    }
    const sgy = heightAt(a.sign.x, a.sign.z);
    dAdd(scene, 'accessibleSignPosts', 'cyl', 'metal', a.sign.x, sgy + 1.05, a.sign.z,
      0.11, 2.15, 0.11, yawQuat(0), '#5c666b', sgy - 0.04);
    dBox(scene, 'accessibleSigns', a.sign.x, sgy + 1.95, a.sign.z,
      0.72, 0.72, 0.06, a.heading, '#2e5fa3');
    isaSignFaces.push({
      x: a.sign.x + Math.sin(a.heading) * 0.045, y: sgy + 1.95,
      z: a.sign.z + Math.cos(a.heading) * 0.045, face: a.heading,
    });
    addCollider(a.sign.x, a.sign.z, 0.3);
  }
  for (const land of CAMPUS_LAND.filter((l) => l.kind === 'parking')) {
    for (let i = 0, j = land.poly.length - 1; i < land.poly.length; j = i, i += 1) {
      const [ax, az] = land.poly[j]; const [bx, bz] = land.poly[i];
      // Perimeter curb only in short runs that clear every road surface;
      // lot entrances / aisle crossings stay open, nothing crosses a lot.
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(len / 4));
      for (let k = 0; k < n; k += 1) {
        const t0 = k / n; const t1 = (k + 1) / n;
        const mx = ax + (bx - ax) * (t0 + t1) / 2;
        const mz = az + (bz - az) * (t0 + t1) / 2;
        if (roadEdgeDistance(mx, mz) < 0.35 || inBuildingFast(mx, mz)) continue;
        dSegment(scene, 'parkingCurbs',
          ax + (bx - ax) * t0, az + (bz - az) * t0,
          ax + (bx - ax) * t1, az + (bz - az) * t1,
          0.28, 0.14, '#a9aca4', 'std', -0.02);
      }
    }
    const [minX, maxX, minZ, maxZ] = polyBBox(land.poly);
    for (let x = minX + 23; x < maxX; x += 46) {
      for (let z = minZ + 23; z < maxZ; z += 46) {
        if (!pointInPoly(x, z, land.poly) || inBuildingFast(x, z)) continue;
        if (roadEdgeDistance(x, z) < 0.5) continue;
        if (spots.some(([sx, sz]) => Math.hypot(sx - x, sz - z) < 3.4)) continue;
        const gy = heightAt(x, z);
        dAdd(scene, 'parkingLightPoles', 'cyl', 'metal', x, gy + 3.7, z,
          0.22, 7.5, 0.22, yawQuat(0), '#39444a', gy - 0.04);
        const armYaw = hash01(x, z) * 3;
        dBox(scene, 'parkingLightArms', x, gy + 7.45, z, 2.6, 0.14, 0.14, armYaw, '#39444a', 'metal');
        for (const s of [-1.15, 1.15]) {
          // Heads on the arm ends (they used to sit east-west of the
          // pole whatever direction the arm pointed, floating free).
          dAdd(scene, 'parkingLightHeads', 'sphere', 'glow',
            x + Math.cos(armYaw) * s, gy + 7.35, z - Math.sin(armYaw) * s,
            0.5, 0.36, 0.5, yawQuat(0), '#ffe4aa');
        }
        addCollider(x, z, 0.42);
      }
    }
  }

  // ----- street furniture: benches, racks, hydrants, bus stops, bollards --
  // Everything here is instanced through the detail buckets (no new draw
  // calls), placed clear of paths/roads, with colliders on solid pieces.
  const offsetPt = (cx, cz, angle, lx, lz) => [
    cx + Math.cos(angle) * lx + Math.sin(angle) * lz,
    cz - Math.sin(angle) * lx + Math.cos(angle) * lz,
  ];
  const nearHedge = (x, z, d) => HEDGE_SEGMENTS.some((h) => {
    const dx = Math.sin(h.angle); const dz = Math.cos(h.angle);
    let t = (x - h.x) * dx + (z - h.z) * dz;
    t = Math.max(-h.len / 2, Math.min(h.len / 2, t));
    return Math.hypot(x - (h.x + dx * t), z - (h.z + dz * t)) < d;
  });
  const clearSpot = (x, z, minRoad) => !inBuildingFast(x, z)
    && roadEdgeDistance(x, z) >= minRoad
    && clearOfLand(x, z, ['parking', 'water', 'pitch', 'stadium', 'bunker', 'fairway', 'green', 'tee', 'golf'])
    // Benches/racks/hydrants/shelters/bollards/snow/shrubs never inside
    // a hedge row (9 benches sat in hedges) or a gameplay clearing
    // (crossing bollards stood inside the delivery ring).
    && !nearHedge(x, z, 1.35)
    && clearOfGameplay(x, z)
    // Never on top of an already-placed prop (a crossing bollard
    // shared its exact spot with a stop-sign post).
    && !PROP_COLLIDERS.some((c) => Math.hypot(x - c.x, z - c.z) < 0.75);
  const farFrom = (list, x, z, d) => list.every(([px, pz]) => Math.hypot(px - x, pz - z) >= d);

  const benchPts = [];
  for (const road of CAMPUS_ROADS.filter((r) => r.cls === 'footway')) {
    for (const side of [-1, 1]) {
      walkRoad(road.points, 58, side * (road.width / 2 + 1.75), (x, z, angle) => {
        if (benchPts.length >= 72 || hash01(x, z, 211) > 0.55 || !clearSpot(x, z, 0.95)) return;
        if (!farFrom(benchPts, x, z, 20)) return;
        if (ENTRANCES.some((e) => Math.hypot(e.x - x, e.z - z) < 9)) return;
        benchPts.push([x, z]);
        for (const lx of [-0.19, 0, 0.19]) {
          const [sx, sz] = offsetPt(x, z, angle, lx, 0);
          dGroundBox(scene, 'pathBenches', sx, sz, 0.16, 0.07, 2.05, angle, '#7a5c40', 'std', 0.45);
        }
        for (const base of [0.72, 0.97]) {
          const [sx, sz] = offsetPt(x, z, angle, side * 0.35, 0);
          dGroundBox(scene, 'pathBenchBacks', sx, sz, 0.07, 0.17, 2.05, angle, '#7a5c40', 'std', base);
        }
        for (const lz of [-0.86, 0.86]) {
          const [sx, sz] = offsetPt(x, z, angle, 0, lz);
          dGroundBox(scene, 'pathBenchLegs', sx, sz, 0.58, 0.46, 0.1, angle, '#39444a', 'metal', -0.02);
        }
        for (const lz of [-0.96, 0.96]) {
          const [sx, sz] = offsetPt(x, z, angle, side * 0.04, lz);
          dGroundBox(scene, 'pathBenchArms', sx, sz, 0.62, 0.06, 0.09, angle, '#39444a', 'metal', 0.65);
          const [ux, uz] = offsetPt(x, z, angle, side * 0.28, lz);
          dGroundBox(scene, 'pathBenchArmPosts', ux, uz, 0.08, 0.24, 0.08, angle, '#39444a', 'metal', 0.44);
        }
        addCollider(x, z, 0.9);
        if (benchPts.length % 2 === 0) {
          const [tx, tz] = offsetPt(x, z, angle, side * 0.15, 1.6);
          if (clearSpot(tx, tz, 0.6)) {
            const gy = heightAt(tx, tz);
            dAdd(scene, 'trashBins', 'cyl', 'metal', tx, gy + 0.42, tz,
              0.62, 0.9, 0.62, yawQuat(0), '#2e4a3a', gy - 0.03);
            dAdd(scene, 'trashBinRims', 'cyl', 'metal', tx, gy + 0.9, tz,
              0.7, 0.1, 0.7, yawQuat(0), '#39444a');
            dAdd(scene, 'trashBinLids', 'disc', 'paint', tx, gy + 0.96, tz,
              0.58, 1, 0.58, slopeQuaternion(tx, tz, 0), '#20262b');
            addCollider(tx, tz, 0.42);
          }
        }
      });
    }
  }

  const rackPts = [];
  for (const road of CAMPUS_ROADS.filter((r) => r.cls === 'footway')) {
    for (const side of [-1, 1]) {
      walkRoad(road.points, 64, side * (road.width / 2 + 1.9), (x, z, angle) => {
        if (rackPts.length >= 26 || hash01(x, z, 223) > 0.3 || !clearSpot(x, z, 1.0)) return;
        if (!farFrom(rackPts, x, z, 55) || !farFrom(benchPts, x, z, 7)) return;
        rackPts.push([x, z]);
        for (const hoopZ of [-0.95, 0, 0.95]) {
          const tops = [];
          for (const lx of [-0.42, 0.42]) {
            const [px, pz] = offsetPt(x, z, angle, lx, hoopZ);
            const gy = heightAt(px, pz);
            dBeam(scene, 'pathBikeRacks', px, gy - 0.03, pz, px, gy + 0.84, pz, 0.045, '#8b979c');
            tops.push([px, gy + 0.84, pz]);
          }
          dBeam(scene, 'pathBikeRacks', tops[0][0], tops[0][1], tops[0][2],
            tops[1][0], tops[1][1], tops[1][2], 0.045, '#8b979c');
        }
        addCollider(x, z, 0.8);
      });
    }
  }

  const hydrantPts = [];
  for (const road of streets) {
    for (const side of [-1, 1]) {
      walkRoad(road.points, 58, side * (road.width / 2 + 2.1), (x, z, angle) => {
        if (hydrantPts.length >= 48 || hash01(x, z, 227) > 0.2 || !clearSpot(x, z, 0.85)) return;
        if (!farFrom(hydrantPts, x, z, 70)) return;
        hydrantPts.push([x, z]);
        const gy = heightAt(x, z);
        dAdd(scene, 'hydrantBases', 'cyl', 'std', x, gy + 0.05, z,
          0.58, 0.14, 0.58, yawQuat(0), '#8c2b2e', gy - 0.03);
        dAdd(scene, 'hydrants', 'cyl', 'std', x, gy + 0.42, z,
          0.38, 0.72, 0.38, yawQuat(0), '#b3232a', gy - 0.03);
        dAdd(scene, 'hydrantBonnets', 'cone', 'std', x, gy + 0.92, z,
          0.46, 0.32, 0.46, yawQuat(0), '#c9ced2');
        const capQuat = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(0, angle, Math.PI / 2, 'YXZ'),
        );
        for (const s of [-1, 1]) {
          const [px, pz] = offsetPt(x, z, angle, s * 0.24, 0);
          dAdd(scene, 'hydrantCaps', 'cyl', 'metal', px, gy + 0.55, pz,
            0.2, 0.22, 0.2, capQuat, '#c9ced2');
        }
        addCollider(x, z, 0.36);
      });
    }
  }

  const busPts = [];
  for (const road of streets.filter((r) => r.cls !== 'tertiary')) {
    for (const side of [-1, 1]) {
      walkRoad(road.points, 64, side * (road.width / 2 + 2.85), (x, z, angle) => {
        if (busPts.length >= 16 || hash01(x, z, 229) > 0.22 || !clearSpot(x, z, 1.5)) return;
        if (!farFrom(busPts, x, z, 150) || !farFrom(benchPts, x, z, 10)) return;
        // All four shelter posts must also clear roads/parking/buildings.
        const postsClear = [-0.82, 0.82].every((lx) => [-1.95, 1.95].every((lz) => {
          const [px, pz] = offsetPt(x, z, angle, lx, lz);
          return clearSpot(px, pz, 0.35);
        }));
        if (!postsClear) return;
        busPts.push([x, z]);
        for (const lx of [-0.82, 0.82]) {
          for (const lz of [-1.95, 1.95]) {
            const [px, pz] = offsetPt(x, z, angle, lx, lz);
            const gy = heightAt(px, pz);
            dAdd(scene, 'busStopPosts', 'cyl', 'metal', px, gy + 1.25, pz,
              0.15, 2.55, 0.15, yawQuat(0), '#39444a', gy - 0.03);
          }
        }
        dGroundBox(scene, 'busStopRoofs', x, z, 2.15, 0.14, 4.55, angle, '#16294d', 'std', 2.54);
        dGroundBox(scene, 'busStopRoofSnow', x, z, 2.0, 0.08, 4.4, angle, '#edf2f7', 'std', 2.7);
        {
          const [px, pz] = offsetPt(x, z, angle, side * 0.82, 0);
          dGroundBox(scene, 'busStopGlass', px, pz, 0.06, 1.55, 4.0, angle, '#9fc4d4', 'glass', 0.5);
          const [qx, qz] = offsetPt(x, z, angle, 0, -1.95);
          dGroundBox(scene, 'busStopGlass', qx, qz, 1.65, 1.55, 0.06, angle, '#9fc4d4', 'glass', 0.5);
          const [sx, sz] = offsetPt(x, z, angle, side * 0.45, 0);
          dGroundBox(scene, 'busStopBenches', sx, sz, 0.45, 0.08, 3.4, angle, '#7a5c40', 'std', 0.46);
          for (const lz of [-1.4, 1.4]) {
            const [lx2, lz2] = offsetPt(x, z, angle, side * 0.45, lz);
            dGroundBox(scene, 'busStopBenchLegs', lx2, lz2, 0.4, 0.46, 0.09, angle, '#39444a', 'metal', -0.02);
          }
          const [gx, gz] = offsetPt(x, z, angle, -side * 0.7, 2.85);
          if (clearSpot(gx, gz, 0.7)) {
            const gy = heightAt(gx, gz);
            dAdd(scene, 'busStopSignPosts', 'cyl', 'metal', gx, gy + 1.5, gz,
              0.12, 3.05, 0.12, yawQuat(0), '#5c666b', gy - 0.03);
            dBox(scene, 'busStopSigns', gx, gy + 2.62, gz, 0.07, 0.92, 0.68, angle, '#16294d');
            dBox(scene, 'busStopSignStripes', gx, gy + 2.9, gz, 0.09, 0.24, 0.68, angle, '#e8c766');
            addCollider(gx, gz, 0.3);
          }
        }
        for (const lz of [-1.95, 1.95]) {
          const [px, pz] = offsetPt(x, z, angle, side * 0.82, lz);
          addCollider(px, pz, 0.32);
        }
      });
    }
  }

  // Crossing bollards and pedestrian signs at the footway/street crossings.
  for (const [x, z, angle, width] of CROSSINGS) {
    for (const ns of [-1, 1]) {
      for (const ts of [-1, 1]) {
        const [px, pz] = offsetPt(x, z, angle, ns * (width / 2 + 1.3), ts * 3.6);
        if (!clearSpot(px, pz, 0.3)) continue;
        const gy = heightAt(px, pz);
        dAdd(scene, 'crossingBollards', 'cyl', 'metal', px, gy + 0.43, pz,
          0.27, 0.9, 0.27, yawQuat(0), '#39444a', gy - 0.03);
        dAdd(scene, 'crossingBollardBands', 'cyl', 'std', px, gy + 0.7, pz,
          0.3, 0.16, 0.3, yawQuat(0), '#f2f3ee');
        dAdd(scene, 'crossingBollardCaps', 'sphere', 'std', px, gy + 0.92, pz,
          0.27, 0.22, 0.27, yawQuat(0), '#39444a');
        addCollider(px, pz, 0.29);
      }
      let placedSign = false;
      for (const ts of [2.9, -2.9, 4.2, -4.2]) {
        const [px, pz] = offsetPt(x, z, angle, ns * (width / 2 + 1.35), ts);
        if (inBuildingFast(px, pz) || roadEdgeDistance(px, pz) < 0.22) continue;
        if (!clearOfLand(px, pz, ['parking', 'water', 'pitch', 'stadium'])) continue;
        const gy = heightAt(px, pz);
        dAdd(scene, 'crossingSignPosts', 'cyl', 'metal', px, gy + 1.45, pz,
          0.12, 2.95, 0.12, yawQuat(0), '#5c666b', gy - 0.03);
        // Fluorescent yellow-green diamond (was a yellow octagon).
        pedSignFaces.push({ x: px, y: gy + 2.68, z: pz, face: angle });
        addCollider(px, pz, 0.3);
        placedSign = true;
        break;
      }
      if (!placedSign && PLACEMENT) {
        PLACEMENT.pedSignsMissing = (PLACEMENT.pedSignsMissing || 0) + 1;
      }
    }
  }

  // Ploughed snow mounds along street verges and in parking-lot corners
  // (corner piles kept clear of every parked and hero car).
  let snowMounds = 0;
  for (const road of streets) {
    for (const side of [-1, 1]) {
      walkRoad(road.points, 23, side * (road.width / 2 + 1.05), (x, z, angle) => {
        if (snowMounds >= 330 || hash01(x, z, 71) > 0.38) return;
        if (!clearSpot(x, z, 0.95)) return;
        snowMounds += 1;
        const gy = heightAt(x, z);
        const h = 0.65 + hash01(x, z, 73) * 0.5;
        // Lateral radius stays on the verge (was up to 1.45 m, spilling
        // across the kerb into the carriageway/path).
        dAdd(scene, 'snowMounds', 'cone', 'std', x, gy + h / 2 - 0.06, z,
          1.25 + hash01(x, z, 79) * 0.65, h, 2.6 + hash01(x, z, 83) * 1.6,
          yawQuat(angle), hash01(x, z, 89) > 0.5 ? '#edf2f7' : '#e2eae6', gy - 0.06);
      });
    }
  }
  {
    const heroPts = resolveHeroSpots().flat();
    let cornerPiles = 0;
    for (const land of CAMPUS_LAND.filter((l) => l.kind === 'parking')) {
      const cx = land.poly.reduce((n, q) => n + q[0], 0) / land.poly.length;
      const cz = land.poly.reduce((n, q) => n + q[1], 0) / land.poly.length;
      for (const [vx, vz] of land.poly) {
        if (cornerPiles >= 90 || hash01(vx, vz, 97) > 0.55) continue;
        const dx = cx - vx; const dz = cz - vz;
        const dl = Math.hypot(dx, dz) || 1;
        const px = vx + (dx / dl) * 2.6; const pz = vz + (dz / dl) * 2.6;
        if (!pointInPoly(px, pz, land.poly) || inBuildingFast(px, pz)) continue;
        if (roadEdgeDistance(px, pz) < 1.7) continue; // pile radius 1.55, off the street/path
        if ((PLACEMENT ? PLACEMENT.cars : []).some(([qx, qz]) => Math.hypot(qx - px, qz - pz) < 3.6)) continue;
        if (heroPts.some(([qx, qz]) => Math.hypot(qx - px, qz - pz) < 3.6)) continue;
        cornerPiles += 1;
        const gy = heightAt(px, pz);
        const h = 0.9 + hash01(px, pz, 101) * 0.7;
        dAdd(scene, 'parkingSnowPiles', 'cone', 'std', px, gy + h / 2 - 0.06, pz,
          3.1, h, 3.1, yawQuat(hash01(px, pz, 103) * 3), '#edf2f7', gy - 0.06);
      }
    }
  }

  // Low evergreen shrubs edging the footways.
  let pathShrubs = 0;
  for (const road of CAMPUS_ROADS.filter((r) => r.cls === 'footway')) {
    for (const side of [-1, 1]) {
      walkRoad(road.points, 27, side * (road.width / 2 + 2.1), (x, z) => {
        if (pathShrubs >= 260 || hash01(x, z, 107) > 0.52) return;
        if (!clearSpot(x, z, 1.15) || !farFrom(benchPts, x, z, 3.2)) return;
        pathShrubs += 1;
        const gy = heightAt(x, z);
        const h = 0.62 + hash01(x, z, 109) * 0.4;
        const green = GREENS[Math.floor(hash01(x, z, 127) * GREENS.length)];
        dAdd(scene, 'pathShrubs', 'sphere', 'std', x, gy + h * 0.52, z,
          1.15, h, 1.15, yawQuat(hash01(x, z, 113) * 3), green, gy - 0.05);
        // Companion blobs checked too (they used to land inside
        // buildings and on parking asphalt).
        for (const [ox, oz, s, hf, seed] of [[0.34, 0.2, 0.8, 0.78, 139], [-0.32, -0.18, 0.85, 0.82, 149]]) {
          if (!clearSpot(x + ox, z + oz, 0.6)) continue;
          dAdd(scene, 'pathShrubs', 'sphere', 'std', x + ox, gy + h * (hf * 0.54), z + oz,
            s, h * hf, s, yawQuat(hash01(x, z, seed) * 3), green, gy - 0.05);
        }
        if (hash01(x, z, 131) < 0.6) {
          dAdd(scene, 'pathShrubSnow', 'sphere', 'std', x, gy + h * 0.92, z,
            0.82, h * 0.3, 0.82, yawQuat(0), '#edf2f7');
        }
      });
    }
  }

  // ----- parked-car detail: roof snow, mirrors, rear plates -----
  // Anchored per Kenney model (KENNEY_DETAIL); procedural fallback cars
  // already carry modelled mirrors/snow, so they are skipped here.
  for (const [x, z, heading, model] of (PLACEMENT ? PLACEMENT.cars : [])) {
    const spec = KENNEY_DETAIL[model];
    if (!spec) continue;
    const [roofY, roofLen, roofZ, halfW, mirrorY, mirrorZ, rearZ] = spec;
    const gy = heightAt(x, z) + 0.02;
    const quat = slopeQuaternion(x, z, heading);
    const atCar = (lx, lz) => offsetPt(x, z, heading, lx, lz);
    if (hash01(x, z, 137) < 0.82) {
      const [px, pz] = atCar(0, roofZ);
      dAdd(scene, 'carRoofSnow', 'box', 'std', px, gy + roofY, pz,
        halfW * 2 - 0.36, 0.1, roofLen, quat, '#f2f6f6');
      if (model === 'truck') {
        const [bx, bz] = atCar(0, -1.5);
        dAdd(scene, 'carBedSnow', 'box', 'std', bx, gy + 1.02, bz,
          1.5, 0.09, 1.9, quat, '#f2f6f6');
      }
    }
    for (const s of [-1, 1]) {
      const [px, pz] = atCar(s * (halfW + 0.05), mirrorZ);
      dAdd(scene, 'carMirrors', 'box', 'metal', px, gy + mirrorY, pz,
        0.24, 0.16, 0.1, quat, '#23272b');
    }
    if (model !== 'tractor' && hash01(x, z, 139) < 0.9) {
      const [px, pz] = atCar(0, rearZ - 0.03);
      dAdd(scene, 'carPlates', 'box', 'std', px, gy + 0.58, pz,
        0.54, 0.17, 0.05, quat, '#eef0e2');
    }
  }

  // ----- vegetation & ground variation -----
  // Additional planted trees on open grass: mixed species and sizes
  // (young staked saplings to near-mature), never in buildings, on
  // roads/paths, in parking, on pitches/fairways or in water.
  {
    let treeSeed = 20261217;
    const treeRand = () => {
      treeSeed = (treeSeed * 1103515245 + 12345) % 2147483648;
      return treeSeed / 2147483648;
    };
    const treeGrid = new Map();
    const gridKey = (x, z) => `${Math.floor(x / 9)},${Math.floor(z / 9)}`;
    const gridAdd = (x, z) => {
      const key = gridKey(x, z);
      if (!treeGrid.has(key)) treeGrid.set(key, []);
      treeGrid.get(key).push([x, z]);
    };
    const gridNear = (x, z, d) => {
      for (let gx = -1; gx <= 1; gx += 1) {
        for (let gz = -1; gz <= 1; gz += 1) {
          const cell = treeGrid.get(`${Math.floor(x / 9) + gx},${Math.floor(z / 9) + gz}`);
          if (cell && cell.some(([px, pz]) => Math.hypot(px - x, pz - z) < d)) return true;
        }
      }
      return false;
    };
    for (const [x, z] of (PLACEMENT ? PLACEMENT.trees : [])) gridAdd(x, z);
    const fountainPt = CAMPUS_FEATURES.find((f) => f.kind === 'fountain');
    let planted = 0;
    for (let attempt = 0; attempt < 9000 && planted < 130; attempt += 1) {
      const x = (treeRand() * 2 - 1) * (GAME_CONFIG.world.boundary - 16);
      const z = (treeRand() * 2 - 1) * (GAME_CONFIG.world.depthBoundary - 16);
      if (roadEdgeDistance(x, z) < 3.4 || gridNear(x, z, 8.5)) continue;
      if (!clearOfLand(x, z, ['parking', 'water', 'pitch', 'stadium', 'bunker',
        'fairway', 'green', 'tee', 'golf'])) continue;
      // Open quad and south athletics lawns stay open; planting favours
      // the wooded SE and forest polygons (the map's density pattern).
      if (x > 300 && x < 470 && z > -230 && z < -50) continue;
      if (x > -150 && x < 100 && z > 150 && z < 450) continue;
      const wooded = !clearOfLand(x, z, ['forest']) || (x > 180 && z > 60);
      if (!wooded && treeRand() < 0.55) continue;
      const nearBuilding = [[0, 0], [3.5, 0], [-3.5, 0], [0, 3.5], [0, -3.5]]
        .some(([dx, dz]) => inBuildingFast(x + dx, z + dz));
      if (nearBuilding) continue;
      if (ENTRANCES.some((e) => Math.hypot(e.x - x, e.z - z) < 10)) continue;
      if (LAMP_POSITIONS.some(([lx, lz]) => Math.hypot(lx - x, lz - z) < 5)) continue;
      if (CROSSINGS.some(([cx2, cz2]) => Math.hypot(cx2 - x, cz2 - z) < 7)) continue;
      if (fountainPt && Math.hypot(fountainPt.x - x, fountainPt.z - z) < 17) continue;
      // Not through a bench/rack/hydrant/shelter or a gameplay clearing.
      if (!farFrom(benchPts, x, z, 3.5) || !farFrom(rackPts, x, z, 3.5)
        || !farFrom(hydrantPts, x, z, 3) || !farFrom(busPts, x, z, 5)) continue;
      if (!clearOfGameplay(x, z, 2.5)) continue;
      if (nearHedge(x, z, 2.2)) continue;
      planted += 1;
      gridAdd(x, z);
      if (PLACEMENT) PLACEMENT.trees.push([x, z]);
      addCollider(x, z, 0.55);
      const gy = heightAt(x, z);
      const s = 0.72 + hash01(x, z, 149) * 0.78; // young to near-mature
      const species = hash01(x, z, 151);
      const green = GREENS[Math.floor(hash01(x, z, 157) * GREENS.length)];
      dAdd(scene, 'plantedTreeTrunks', 'cyl', 'std', x, gy + 1.05 * s, z,
        0.34 * s, 2.3 * s, 0.34 * s, yawQuat(0), '#5d4632', gy - 0.04);
      if (species < 0.38) {
        // Pine (broad) or spruce (narrow, taller). Bare deciduous is the
        // winter default outside the golf course, not a pine plantation.
        const narrow = species >= 0.24;
        const w = (narrow ? 2.7 : 3.8) * s;
        const hMul = narrow ? 1.2 : 1;
        dAdd(scene, 'plantedPines', 'cone', 'std', x, gy + 4.1 * s * hMul, z,
          w, 4.7 * s * hMul, w, yawQuat(hash01(x, z, 163) * 3), green);
        dAdd(scene, 'plantedPineTiers', 'cone', 'std', x, gy + 6.5 * s * hMul, z,
          w * 0.68, 3.7 * s * hMul, w * 0.68, yawQuat(hash01(z, x, 167) * 3), green);
        dAdd(scene, 'plantedPineSnow', 'cone', 'std', x, gy + 7.5 * s * hMul, z,
          w * 0.44, 2.1 * s * hMul, w * 0.44, yawQuat(0), '#e8f0ec');
      } else if (species < 0.88) {
        // Bare deciduous: trunk limbs only, winter silhouette.
        for (let k = 0; k < 5; k += 1) {
          const a = hash01(x, z, 173 + k) * Math.PI * 2;
          const reach = (1.7 + hash01(z, x, 179 + k) * 1.1) * s;
          dBeam(scene, 'plantedBareLimbs', x, gy + 2.0 * s, z,
            x + Math.cos(a) * reach, gy + (4.6 + hash01(x, z, 181 + k) * 1.6) * s,
            z + Math.sin(a) * reach, 0.055 * s, '#5c4a38', 'std');
        }
      } else {
        // Round ornamental crown with a snow cap.
        dAdd(scene, 'plantedRoundCrowns', 'sphere', 'std', x, gy + 4.3 * s, z,
          4.1 * s, 3.4 * s, 4.1 * s, yawQuat(hash01(x, z, 191) * 3),
          ['#5c6e46', '#6b7a4e', '#54663f'][Math.floor(hash01(x, z, 193) * 3)]);
        dAdd(scene, 'plantedRoundSnow', 'sphere', 'std', x, gy + 5.75 * s, z,
          2.9 * s, 1.15 * s, 2.9 * s, yawQuat(0), '#e8f0ec');
      }
      if (s < 0.98) {
        // Stakes and strap on the young trees.
        for (const a of [0.6, 0.6 + Math.PI]) {
          dBeam(scene, 'plantedTreeStakes',
            x + Math.cos(a) * 0.85, gy - 0.03, z + Math.sin(a) * 0.85,
            x + Math.cos(a) * 0.14, gy + 1.25 * s, z + Math.sin(a) * 0.14,
            0.04, '#8a6a4a', 'std');
        }
      }
    }
  }
  for (const [x, z] of (PLACEMENT ? PLACEMENT.trees : [])) {
    if (!clearOfLand(x, z, ['forest', 'fairway', 'green', 'tee'])) continue;
    // Mulch disc shrinks to the verge instead of painting over the
    // path/road beside street trees.
    let mulchD = Math.min(4.4, roadEdgeDistance(x, z) * 2 - 0.25);
    // Shrink off excluded land too (rims spilled onto fairways/parking).
    for (let shrink = 0; shrink < 3 && mulchD >= 1.4; shrink += 1) {
      const rimBad = [0, 1, 2, 3, 4, 5, 6, 7].some((k) => {
        const a = (k / 8) * Math.PI * 2;
        return !clearOfLand(x + Math.cos(a) * mulchD / 2, z + Math.sin(a) * mulchD / 2,
          ['parking', 'pitch', 'stadium', 'fairway', 'green', 'tee', 'water']);
      });
      if (!rimBad) break;
      mulchD *= 0.62;
    }
    if (mulchD < 1.4) continue;
    dAdd(scene, 'treeMulchRings', 'disc', 'paint', x, heightAt(x, z) + 0.025, z,
      mulchD, 1, mulchD, slopeQuaternion(x, z, 0), '#6b5138', heightAt(x, z) + 0.025);
  }
  (PLACEMENT ? PLACEMENT.trees : []).forEach(([x, z], i) => {
    if (hash01(i, 21) > 0.45) return;
    const a = hash01(i, 22) * Math.PI * 2;
    const sx = x + Math.cos(a) * 2.9; const sz = z + Math.sin(a) * 2.9;
    if (inBuildingFast(sx, sz) || roadEdgeDistance(sx, sz) < 0.5) return;
    if (!clearOfLand(sx, sz, ['parking', 'water', 'pitch', 'stadium', 'fairway', 'green', 'tee', 'bunker'])) return;
    const r = 1.1 + hash01(i, 23) * 0.9;
    const gy = heightAt(sx, sz);
    dAdd(scene, 'treeShrubs', 'sphere', 'std', sx, gy + r * 0.34, sz,
      r * 1.3, r * 0.9, r * 1.3, yawQuat(a), GREENS[i % GREENS.length], gy - 0.06);
  });
  // Grass-tone patches: green variation only, never bare/snow ground.
  const landBoxes = CAMPUS_LAND.map((l) => ({ kind: l.kind, poly: l.poly, box: polyBBox(l.poly) }));
  const onExcludedLand = (x, z) => landBoxes.some(({ kind, poly, box }) => (
    ['parking', 'water', 'pitch', 'stadium', 'bunker', 'fairway', 'green', 'tee'].includes(kind)
    && x >= box[0] && x <= box[1] && z >= box[2] && z <= box[3] && pointInPoly(x, z, poly)
  ));
  let seed = 987654321;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let patches = 0;
  for (let attempt = 0; attempt < 3200 && patches < 950; attempt += 1) {
    const x = (rand() * 2 - 1) * (GAME_CONFIG.world.boundary - 12);
    const z = (rand() * 2 - 1) * (GAME_CONFIG.world.depthBoundary - 12);
    const r = 3.5 + rand() * 6;
    const squash = 0.55 + rand() * 0.5;
    const rot = rand() * 3;
    // Whole rotated ellipse on grass: 8 rim samples clear of buildings,
    // excluded land and road surfaces.
    if (inBuildingFast(x, z) || roadEdgeDistance(x, z) < r / 2 + 0.25 || onExcludedLand(x, z)) continue;
    const rimBad = [0, 1, 2, 3, 4, 5, 6, 7].some((k) => {
      const a = (k / 8) * Math.PI * 2;
      const lx = Math.cos(a) * r / 2; const lz = Math.sin(a) * r * squash / 2;
      const px = x + lx * Math.cos(rot) + lz * Math.sin(rot);
      const pz = z - lx * Math.sin(rot) + lz * Math.cos(rot);
      return inBuildingFast(px, pz) || onExcludedLand(px, pz)
        || roadEdgeDistance(px, pz) < 0;
    });
    if (rimBad) continue;
    // +0.032 sits above forest (+0.014) and golf (+0.012) land tints;
    // at +0.012 most patches were buried under those slabs.
    dAdd(scene, 'grassPatches', 'disc', 'paint', x, heightAt(x, z) + 0.032, z,
      r, 1, r * squash, slopeQuaternion(x, z, rot),
      ['#6b9a58', '#7fae66', '#5f8a4e', '#719c5d', '#86b96e'][Math.floor(rand() * 5)],
      heightAt(x, z) + 0.032);
    patches += 1;
  }
  if (PLACEMENT) PLACEMENT.grassPatches = patches;
  // Ornamental pines flanking the north-south quad brick walk.
  const fountain = CAMPUS_FEATURES.find((f) => f.kind === 'fountain');
  if (fountain) {
    for (let dz = -28; dz <= 22; dz += 9.5) {
      for (const side of [-1, 1]) {
        let x = fountain.x + 0.3 + side * 5.4; const z = fountain.z + dz;
        if (Math.hypot(x - fountain.x, z - fountain.z) < 11) continue;
        // Cone radius 1.25 m at body height: trunk must clear the
        // footway by >1.45 m (east row hung 0.4-0.5 m over the walk).
        for (const shift of [0, 1.0, 2.0]) {
          x = fountain.x + 0.3 + side * (5.4 + shift);
          if (roadEdgeDistance(x, z) > 1.45) break;
        }
        if (inBuildingFast(x, z) || roadEdgeDistance(x, z) <= 1.45) continue;
        const gy = heightAt(x, z);
        dAdd(scene, 'ornamentalPineTrunks', 'cyl', 'std', x, gy + 0.55, z,
          0.34, 1.2, 0.34, yawQuat(0), '#5d4632', gy - 0.04);
        dAdd(scene, 'ornamentalPines', 'cone', 'std', x, gy + 2.9, z,
          2.5, 4.4, 2.5, yawQuat(hash01(x, z) * 3), GREENS[Math.floor(hash01(x, z, 2) * GREENS.length)]);
        dAdd(scene, 'ornamentalPineSnow', 'cone', 'std', x, gy + 4.35, z,
          1.25, 1.9, 1.25, yawQuat(0), '#e8f0ec');
        addCollider(x, z, 0.55);
        if (PLACEMENT) PLACEMENT.ornamentalPines.push([x, z]);
      }
    }
    // Fountain benches, rim lights and upper tier.
    for (let k = 0; k < 6; k += 1) {
      const a = (k / 6) * Math.PI * 2 + 0.3;
      const bx = fountain.x + Math.cos(a) * 10; const bz = fountain.z + Math.sin(a) * 10;
      // The quad brick walk passes east of the basin; benches whose
      // legs would stand on it are skipped, not blocking the walk.
      if (roadEdgeDistance(bx, bz) < 0.85) continue;
      const yaw = Math.atan2(Math.cos(a), Math.sin(a));
      dGroundBox(scene, 'fountainBenches', bx, bz, 2.1, 0.14, 0.58, yaw, '#7a5c40', 'std', 0.42);
      for (const s of [-0.85, 0.85]) {
        dGroundBox(scene, 'benchLegs', bx - Math.sin(a) * s, bz + Math.cos(a) * s,
          0.12, 0.45, 0.5, yaw, '#39444a', 'metal', -0.02);
      }
      addCollider(bx, bz, 0.9);
    }
    const fgy = heightAt(fountain.x, fountain.z);
    for (let k = 0; k < 12; k += 1) {
      const a = (k / 12) * Math.PI * 2;
      dAdd(scene, 'fountainRimLights', 'sphere', 'std',
        fountain.x + Math.cos(a) * 6.1, fgy + 1.35, fountain.z + Math.sin(a) * 6.1,
        0.3, 0.3, 0.3, yawQuat(0), '#e8c98f');
    }
    dAdd(scene, 'fountainTierStem', 'cyl', 'std', fountain.x, fgy + 1.9, fountain.z,
      0.85, 2.2, 0.85, yawQuat(0), '#9aa5a2');
    dAdd(scene, 'fountainTierBowl', 'cyl', 'std', fountain.x, fgy + 3.05, fountain.z,
      4.4, 0.42, 4.4, yawQuat(0), '#aab5b2');
    dAdd(scene, 'fountainTierIce', 'disc', 'paint', fountain.x, fgy + 3.3, fountain.z,
      3.9, 1, 3.9, yawQuat(0), '#cfe6ee');
  }

  // ----- lamps: twin heads, base collars, wreath berries, string lights -----
  LAMP_POSITIONS.forEach(([x, z, angle, name, sideSign]) => {
    const gy = heightAt(x, z);
    dAdd(scene, 'lampBaseCollars', 'cyl', 'metal', x, gy + 0.24, z,
      0.64, 0.56, 0.64, yawQuat(0), '#28343a', gy - 0.04);
    dBox(scene, 'lampArms', x, gy + 6.08, z, 2.7, 0.13, 0.13, angle, '#28343a', 'metal');
    for (const s of [-1.3, 1.3]) {
      dAdd(scene, 'lampTwinHeads', 'sphere', 'std',
        x + Math.cos(angle) * s, gy + 6.02, z - Math.sin(angle) * s,
        0.44, 0.44, 0.44, yawQuat(0), '#ffe4aa');
    }
    if (name && BANNER_LAMP_KEYS.has(`${x.toFixed(1)},${z.toFixed(1)}`)) {
      for (let k = 0; k < 7; k += 1) {
        const t = (k / 7) * Math.PI * 2;
        // Berries on the wreath ring itself (centre offset toward the
        // road like the wreath), not in a floating ring beside it.
        const lx = -(sideSign || 1) * 0.55 + Math.cos(t) * 0.55; const lz = 0;
        dAdd(scene, 'wreathBerries', 'sphere', 'std',
          x + lx * Math.cos(angle) + lz * Math.sin(angle), gy + 2.65 + Math.sin(t) * 0.55,
          z - lx * Math.sin(angle) + lz * Math.cos(angle),
          0.15, 0.15, 0.15, yawQuat(0), '#c23b47');
      }
    }
  });
  const bulbColors = ['#f2d98c', '#ec6e62', '#7bbbd0', '#7fb069'];
  let spans = 0;
  for (let i = 1; i < LAMP_POSITIONS.length && spans < 70; i += 1) {
    const [ax, az, , aName] = LAMP_POSITIONS[i - 1];
    const [bx, bz, , bName] = LAMP_POSITIONS[i];
    if (!aName || aName !== bName) continue;
    const dist = Math.hypot(bx - ax, bz - az);
    if (dist < 20 || dist > 48) continue;
    if ([0.25, 0.5, 0.75].some((t) => inBuildingFast(ax + (bx - ax) * t, az + (bz - az) * t))) continue;
    if (CROSSINGS.some(([cx2, cz2]) => Math.hypot((ax + bx) / 2 - cx2, (az + bz) / 2 - cz2) < 7)) continue;
    if (computeIntersections().some(([jx, jz]) => Math.hypot((ax + bx) / 2 - jx, (az + bz) / 2 - jz) < 9)) continue;
    spans += 1;
    for (let k = 1; k < 10; k += 1) {
      const t = k / 10;
      const x = ax + (bx - ax) * t; const z = az + (bz - az) * t;
      const y = (heightAt(ax, az) + (heightAt(bx, bz) - heightAt(ax, az)) * t)
        + 6.0 - Math.sin(t * Math.PI) * 1.25;
      dAdd(scene, 'lampStringBulbs', 'sphere', 'std', x, y, z,
        0.26, 0.26, 0.26, yawQuat(0), bulbColors[k % 4]);
    }
  }

  // ----- landmarks: bridge, stadium, water tower, courts, baseball -----
  const uc = place('James University Center');
  if (uc) {
    const bridgeY = heightAt(uc.x + 8, uc.z + 58) - 0.1;
    for (let dz = -42; dz <= 42; dz += 4.4) {
      for (const side of [-2.4, 2.4]) {
        dAdd(scene, 'bridgeRailPosts', 'cyl', 'metal', uc.x + 8 + side, bridgeY + 8.05,
          uc.z + 72 + dz, 0.15, 1.2, 0.15, yawQuat(0), '#f2f3ee');
      }
    }
    for (let dz = -36; dz <= 36; dz += 16) {
      for (const side of [-2.62, 2.62]) {
        dAdd(scene, 'bridgeWreaths', 'torus', 'std', uc.x + 8 + side, bridgeY + 8.35,
          uc.z + 72 + dz, 1.05, 1.05, 1, yawQuat(Math.PI / 2), '#2c5c40');
      }
      const side = (dz / 16) % 2 ? -2.1 : 2.1;
      dAdd(scene, 'bridgeLampPoles', 'cyl', 'metal', uc.x + 8 + side, bridgeY + 9.1,
        uc.z + 72 + dz, 0.14, 3.3, 0.14, yawQuat(0), '#39444a');
      dAdd(scene, 'bridgeLampHeads', 'sphere', 'std', uc.x + 8 + side, bridgeY + 10.85,
        uc.z + 72 + dz, 0.42, 0.42, 0.42, yawQuat(0), '#ffe4aa');
    }
    for (let dz = -40; dz <= 40; dz += 8) {
      for (const side of [-2.28, 2.28]) {
        dBox(scene, 'bridgeBanners', uc.x + 8 + side, bridgeY + 7.35, uc.z + 72 + dz,
          0.07, 1.35, 0.95, 0, (dz / 8) % 2 ? '#16294d' : '#e8c766');
      }
    }
  }
  const stadium = place('Fred Zollner Athletic Stadium');
  if (stadium) {
    // Same verified NW-SE frame as addLandmarks: A along the field toward
    // the SE end, B across toward the NE sideline.
    const C = [55.05, 37.13];
    const A = [Math.SQRT1_2, Math.SQRT1_2];
    const B = [Math.SQRT1_2, -Math.SQRT1_2];
    const at = (a, b) => [C[0] + A[0] * a + B[0] * b, C[1] + A[1] * a + B[1] * b];
    for (let t = -45.72; t <= 45.73; t += 9.144) { // every 10 yards
      const [x1, z1] = at(t, -21); const [x2, z2] = at(t, 21);
      dSegment(scene, 'stadiumYardLines', x1, z1, x2, z2,
        0.3, 0.05, '#eef0e2', 'paint', 0.075);
    }
    for (let t = -41.15; t <= 41.16; t += 4.572) { // hash marks every 5 yards
      for (const sOff of [-5.5, 5.5]) {
        const [x1, z1] = at(t - 0.8, sOff); const [x2, z2] = at(t + 0.8, sOff);
        dSegment(scene, 'stadiumHashMarks', x1, z1, x2, z2,
          0.26, 0.05, '#eef0e2', 'paint', 0.075);
      }
    }
    for (const side of [-1, 1]) { // goalposts on the end lines
      const [gx, gz] = at(side * 54.65, 0);
      const gy = heightAt(gx, gz);
      dBeam(scene, 'goalPosts', gx, gy, gz, gx, gy + 3.1, gz, 0.14, '#e8c766');
      const [cx1, cz1] = at(side * 54.65, -2.9);
      const [cx2, cz2] = at(side * 54.65, 2.9);
      dBeam(scene, 'goalPosts', cx1, gy + 3.1, cz1, cx2, gy + 3.1, cz2, 0.11, '#e8c766');
      for (const u of [-2.9, 2.9]) {
        const [ux, uz] = at(side * 54.65, u);
        dBeam(scene, 'goalPosts', ux, gy + 3.1, uz, ux, gy + 6.4, uz, 0.1, '#e8c766');
      }
    }
  }
  for (const feature of CAMPUS_FEATURES) {
    if (feature.kind !== 'water_tower') continue;
    const baseY = terrainRange([
      [feature.x - 4.5, feature.z - 4.5], [feature.x + 4.5, feature.z - 4.5],
      [feature.x - 4.5, feature.z + 4.5], [feature.x + 4.5, feature.z + 4.5],
    ]).min - 0.05;
    // Braces/ladder follow the leg taper (+/-5.2 base to +/-3.2 tank);
    // the old fixed +/-4.5 square floated off the legs at both ends.
    const legHalfAt = (y) => 5.2 - ((y + 1.5) / 35.5) * 2.0;
    const legSigns = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let f = 0; f < 4; f += 1) {
      const [sax, saz] = legSigns[f]; const [sbx, sbz] = legSigns[(f + 1) % 4];
      for (const [y0, y1] of [[0.6, 17], [17, 33.5]]) {
        dBeam(scene, 'waterTowerBraces',
          feature.x + sax * legHalfAt(y0), baseY + y0, feature.z + saz * legHalfAt(y0),
          feature.x + sbx * legHalfAt(y1), baseY + y1, feature.z + sbz * legHalfAt(y1),
          0.09, '#8b979c');
        dBeam(scene, 'waterTowerBraces',
          feature.x + sbx * legHalfAt(y0), baseY + y0, feature.z + sbz * legHalfAt(y0),
          feature.x + sax * legHalfAt(y1), baseY + y1, feature.z + saz * legHalfAt(y1),
          0.09, '#8b979c');
      }
    }
    for (const s of [-0.45, 0.45]) {
      dBeam(scene, 'waterTowerLadder', feature.x + s, baseY + 0.4, feature.z + legHalfAt(0.4) + 0.35,
        feature.x + s, baseY + 34, feature.z + legHalfAt(34) + 0.35, 0.06, '#6a7276');
    }
    for (let y = 1.6; y < 34; y += 2.2) {
      dBox(scene, 'waterTowerLadderRungs', feature.x, baseY + y,
        feature.z + legHalfAt(y) + 0.35, 0.95, 0.09, 0.09, 0, '#6a7276', 'metal');
    }
    for (let k = 0; k < 18; k += 1) {
      const a0 = (k / 18) * Math.PI * 2; const a1 = ((k + 1) / 18) * Math.PI * 2;
      dBeam(scene, 'waterTowerRailing',
        feature.x + Math.cos(a0) * 8.7, baseY + 35.1, feature.z + Math.sin(a0) * 8.7,
        feature.x + Math.cos(a1) * 8.7, baseY + 35.1, feature.z + Math.sin(a1) * 8.7,
        0.06, '#8b979c');
      if (k % 2 === 0) {
        dBeam(scene, 'waterTowerRailing',
          feature.x + Math.cos(a0) * 8.7, baseY + 34.1, feature.z + Math.sin(a0) * 8.7,
          feature.x + Math.cos(a0) * 8.7, baseY + 35.1, feature.z + Math.sin(a0) * 8.7,
          0.05, '#8b979c');
      }
    }
    dAdd(scene, 'waterTowerBeacon', 'sphere', 'glow', feature.x, baseY + 49.1, feature.z,
      0.55, 0.55, 0.55, yawQuat(0), '#ec6e62');
  }
  const tennisCentres = CAMPUS_LAND
    .filter((land) => land.kind === 'pitch')
    .map((land) => polyBBox(land.poly))
    .filter((box) => box[1] - box[0] < 20 && box[3] - box[2] < 30)
    .map((box) => [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2]);
  for (const [x, z] of tennisCentres) {
    for (const sOff of [-5.485, 5.485]) { // doubles sidelines (regulation)
      dSegment(scene, 'tennisDetailLines', x + sOff, z - 11.9, x + sOff, z + 11.9,
        0.22, 0.05, '#eef0e2', 'paint', 0.078);
    }
    for (const sOff of [-4.1, 4.1]) { // singles sidelines
      dSegment(scene, 'tennisDetailLines', x + sOff, z - 11.9, x + sOff, z + 11.9,
        0.18, 0.05, '#eef0e2', 'paint', 0.078);
    }
    for (const sOff of [-6.4, 6.4]) { // service lines
      dSegment(scene, 'tennisDetailLines', x - 4.1, z + sOff, x + 4.1, z + sOff,
        0.22, 0.05, '#eef0e2', 'paint', 0.078);
    }
    dSegment(scene, 'tennisDetailLines', x, z - 6.4, x, z + 6.4,
      0.2, 0.05, '#eef0e2', 'paint', 0.078);
    for (const sOff of [-5.7, 5.7]) {
      const gy = heightAt(x + sOff, z);
      dAdd(scene, 'tennisNetPosts', 'cyl', 'metal', x + sOff, gy + 0.55, z,
        0.16, 1.25, 0.16, yawQuat(0), '#20303a', gy - 0.04);
    }
    dBox(scene, 'tennisNetTapes', x, heightAt(x, z) + 1.07, z,
      11.4, 0.1, 0.15, 0, '#f2f3ee');
  }
  // Diamond furniture for both fields, from the same NW-home geometry as
  // addDiamond: foul lines east/south, bases, NW backstop, outfield fence
  // along the real polygon arc, small bleachers and light masts.
  const diamondDetail = (centre, basepath, foulEastX, foulSouthZ, bleacherAt) => {
    const home = [centre.x - basepath / 2, centre.z - basepath / 2];
    dSegment(scene, 'baseballFoulLines', home[0], home[1], foulEastX, home[1],
      0.3, 0.05, '#eef0e2', 'paint', 0.07);
    dSegment(scene, 'baseballFoulLines', home[0], home[1], home[0], foulSouthZ,
      0.3, 0.05, '#eef0e2', 'paint', 0.07);
    for (const [bx, bz] of [
      home, [home[0] + basepath, home[1]],
      [home[0] + basepath, home[1] + basepath], [home[0], home[1] + basepath],
    ]) {
      dGroundBox(scene, 'baseballBases', bx, bz, 0.62, 0.14, 0.62, 0.78, '#f2f3ee', 'std', 0.055);
    }
    // Backstop mesh arc is built in addDiamond (posts + mesh + colliders).
    // Outfield fence along the SE arc of the real field polygon.
    const field = CAMPUS_LAND.find(
      (land) => land.kind === 'pitch' && pointInPoly(centre.x, centre.z, land.poly),
    );
    if (field) {
      for (let i = 0; i < field.poly.length; i += 1) {
        const [ax, az] = field.poly[i];
        const [bx, bz] = field.poly[(i + 1) % field.poly.length];
        const mx = (ax + bx) / 2; const mz = (az + bz) / 2;
        if (Math.hypot(mx - home[0], mz - home[1]) < basepath * 2.4) continue;
        if (mx < home[0] + 4 && mz < home[1] + basepath) continue;
        dSegment(scene, 'outfieldFence', ax, az, bx, bz,
          0.16, 1.15, '#2c5c40', 'std', 0.02);
        const segLen = Math.hypot(bx - ax, bz - az);
        for (let d = 0; d <= segLen; d += 6) {
          const px = ax + (bx - ax) * (segLen ? d / segLen : 0);
          const pz = az + (bz - az) * (segLen ? d / segLen : 0);
          const gy = heightAt(px, pz);
          dAdd(scene, 'outfieldFencePosts', 'cyl', 'metal', px, gy + 0.62, pz,
            0.13, 1.3, 0.13, yawQuat(0), '#2c5c40', gy - 0.03);
          addCollider(px, pz, 3.0);
        }
      }
    }
    // Three-row bleacher behind home, facing the diamond.
    const [blx, blz] = bleacherAt;
    for (let row = 0; row < 3; row += 1) {
      dGroundBox(scene, 'fieldBleachers', blx, blz - row * 1.05,
        12, 0.32 + row * 0.42, 0.95, 0, '#aeb8ba', 'std', 0.02);
    }
    for (let dx = -5; dx <= 5; dx += 2.5) addCollider(blx + dx, blz - 1.05, 1.25);
  };
  const jannen = place('Jannen Field');
  if (jannen) diamondDetail(jannen, 27.43, 80, 270, [2, 164]);
  const softball = place('Softball Field');
  if (softball) diamondDetail(softball, 18.29, 38, 355, [-8, 292]);
  // Field light masts (toned heads, colliders) + Weaver bleacher.
  const mastAt = (mx, mz, h = 18) => {
    // Step off parking asphalt / carriageway to the field edge (the
    // Jannen SE mast stood in the lot corner by the road).
    let x = mx; let z = mz; let placed = false;
    for (const [dx, dz] of [[0, 0], [-6, 0], [6, 0], [0, -6], [0, 6], [-12, 0], [0, -12]]) {
      const tx = mx + dx; const tz = mz + dz;
      if (inBuildingFast(tx, tz) || roadEdgeDistance(tx, tz) < 0.6) continue;
      if (!clearOfLand(tx, tz, ['parking', 'water'])) continue;
      x = tx; z = tz; placed = true; break;
    }
    if (!placed) return;
    const gy = heightAt(x, z);
    dAdd(scene, 'fieldLightMasts', 'cyl', 'metal', x, gy + h / 2, z,
      0.5, h, 0.5, yawQuat(0), '#39444a', gy - 0.04);
    dBox(scene, 'fieldLightHeads', x, gy + h + 0.4, z, 2.6, 1.1, 0.4, 0, '#fff3cf');
    addCollider(x, z, 0.55);
  };
  for (const [x, z] of [[-28, 172], [78, 176], [84, 252], [-24, 262]]) mastAt(x, z);
  for (const [x, z] of [[-34, 296], [34, 300], [30, 348], [-34, 350]]) mastAt(x, z, 15);
  for (const [x, z] of [[-142, 338], [-60, 338], [-142, 432], [-60, 432]]) mastAt(x, z);
  for (const [x, z] of [[-146, 214], [-58, 214], [-146, 302], [-58, 302]]) mastAt(x, z);
  for (const x of [-248, -200, -155]) mastAt(x, -92, 12);
  for (const x of [-248, -200, -155]) mastAt(x, -53, 12); // south tennis masts
  // Weaver west-side bleacher at the pitch edge on a concrete pad
  // (was 5 m west of the polygon on bare grass, no colliders).
  dGroundBox(scene, 'fieldBleacherPad', -137.6, 386, 4.6, 0.12, 13.5, 0, '#b9b4a6', 'std', 0.0);
  for (let row = 0; row < 3; row += 1) {
    dGroundBox(scene, 'fieldBleachers', -136.5 - row * 1.05, 386,
      0.95, 0.32 + row * 0.42, 12, 0, '#aeb8ba', 'std', 0.1);
  }
  for (let dz = -5; dz <= 5; dz += 2.5) addCollider(-137.6, 386 + dz, 1.25);
  // Golf furniture: flagstick + cup on every green, markers on every tee.
  for (const land of CAMPUS_LAND.filter((l) => l.kind === 'green')) {
    const [minX, maxX, minZ, maxZ] = polyBBox(land.poly);
    let gx = (minX + maxX) / 2; let gz = (minZ + maxZ) / 2;
    if (!pointInPoly(gx, gz, land.poly)) {
      gx = land.poly[0][0]; gz = land.poly[0][1];
    }
    const gy = heightAt(gx, gz);
    dAdd(scene, 'golfFlagsticks', 'cyl', 'metal', gx, gy + 1.05, gz,
      0.07, 2.2, 0.07, yawQuat(0), '#f2f3ee', gy - 0.03);
    dBox(scene, 'golfFlags', gx + 0.42, gy + 1.95, gz, 0.85, 0.5, 0.05, 0, '#c23b47');
    dAdd(scene, 'golfCups', 'disc', 'paint', gx, gy + 0.045, gz,
      0.42, 1, 0.42, slopeQuaternion(gx, gz, 0), '#2c3a2e', gy + 0.045);
  }
  for (const land of CAMPUS_LAND.filter((l) => l.kind === 'tee')) {
    const [minX, maxX, minZ, maxZ] = polyBBox(land.poly);
    const tx = (minX + maxX) / 2; const tz = (minZ + maxZ) / 2;
    if (!pointInPoly(tx, tz, land.poly)) continue;
    for (const [dx, color] of [[-2.2, '#f2f3ee'], [2.2, '#3586a3']]) {
      if (!pointInPoly(tx + dx, tz, land.poly)) continue; // marker on its tee
      const gy = heightAt(tx + dx, tz);
      dAdd(scene, 'golfTeeMarkers', 'sphere', 'std', tx + dx, gy + 0.22, tz,
        0.45, 0.45, 0.45, yawQuat(0), color, gy - 0.03);
    }
  }

  // Textured sign legends.
  signFaceMesh(stopSignFaces, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#f2f3ee'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold ${h * 0.34}px Arial`;
    g.fillText('STOP', w / 2, h / 2);
  }, 0.92, 0.92, 'stopSignFaces');
  for (const limit of [25, 35]) {
    signFaceMesh(speedSignFaces.filter((f) => f.limit === limit), (g, w, h) => {
      g.fillStyle = '#f2f3ee'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#20262b'; g.lineWidth = 8; g.strokeRect(8, 8, w - 16, h - 16);
      g.fillStyle = '#20262b'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `bold ${h * 0.17}px Arial`;
      g.fillText('SPEED', w / 2, h * 0.2);
      g.fillText('LIMIT', w / 2, h * 0.4);
      g.font = `bold ${h * 0.42}px Arial`;
      g.fillText(String(limit), w / 2, h * 0.74);
    }, 0.95, 1.2, `speedLimitSignFaces${limit}`);
  }
  signFaceMesh(pedSignFaces, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.save();
    g.translate(w / 2, h / 2); g.rotate(Math.PI / 4);
    g.fillStyle = '#c6e86c';
    const d = w * 0.68;
    g.fillRect(-d / 2, -d / 2, d, d);
    g.strokeStyle = '#20262b'; g.lineWidth = 7; g.strokeRect(-d / 2, -d / 2, d, d);
    g.restore();
    // Pedestrian glyph.
    g.fillStyle = '#20262b'; g.strokeStyle = '#20262b'; g.lineWidth = w * 0.055;
    g.beginPath(); g.arc(w * 0.52, h * 0.3, w * 0.07, 0, Math.PI * 2); g.fill();
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.38); g.lineTo(w * 0.46, h * 0.56);
    g.lineTo(w * 0.36, h * 0.74); g.moveTo(w * 0.46, h * 0.56);
    g.lineTo(w * 0.58, h * 0.68); g.lineTo(w * 0.6, h * 0.82);
    g.moveTo(w * 0.49, h * 0.44); g.lineTo(w * 0.38, h * 0.56);
    g.moveTo(w * 0.49, h * 0.44); g.lineTo(w * 0.62, h * 0.52);
    g.stroke();
  }, 0.95, 0.95, 'crossingSignFaces');
  const drawIsa = (g, w, h, fg) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = fg; g.strokeStyle = fg; g.lineWidth = w * 0.07;
    g.beginPath(); g.arc(w * 0.46, h * 0.2, w * 0.09, 0, Math.PI * 2); g.fill();
    g.beginPath();
    g.moveTo(w * 0.44, h * 0.3); g.lineTo(w * 0.42, h * 0.52);
    g.lineTo(w * 0.66, h * 0.55); g.lineTo(w * 0.72, h * 0.76);
    g.moveTo(w * 0.43, h * 0.38); g.lineTo(w * 0.6, h * 0.5);
    g.stroke();
    g.lineWidth = w * 0.06;
    g.beginPath(); g.arc(w * 0.42, h * 0.68, w * 0.24, Math.PI * 0.15, Math.PI * 1.75); g.stroke();
  };
  signFaceMesh(isaGroundFaces, (g, w, h) => drawIsa(g, w, h, '#f2f3ee'),
    1.5, 1.9, 'accessibleStallSymbols', true);
  signFaceMesh(isaSignFaces, (g, w, h) => drawIsa(g, w, h, '#f2f3ee'),
    0.62, 0.62, 'accessibleSignFaces');
  if (PLACEMENT) {
    PLACEMENT.signFaces = {
      stop: stopSignFaces.length,
      speed: speedSignFaces.length,
      ped: pedSignFaces.length,
      isaGround: isaGroundFaces.length,
      isaSign: isaSignFaces.length,
    };
  }
}

// Drape everything built on the flat plane onto the real terrain:
// world-space geometry gets its vertices lifted, instanced meshes get each
// instance lifted, and positioned groups/meshes shift as a whole.
function drapeOnTerrain(scene) {
  const drapedGeometries = new Set();
  const m4 = new THREE.Matrix4(); const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion(); const scale = new THREE.Vector3();
  const visit = (object) => {
    if (object.userData.noDrape) return;
    if (object.isInstancedMesh) {
      for (let i = 0; i < object.count; i += 1) {
        object.getMatrixAt(i, m4);
        m4.decompose(pos, quat, scale);
        pos.y += heightAt(pos.x, pos.z);
        m4.compose(pos, quat, scale);
        object.setMatrixAt(i, m4);
      }
      object.instanceMatrix.needsUpdate = true;
      return;
    }
    if (object.isMesh && object.geometry) {
      object.geometry.computeBoundingBox();
      const centre = new THREE.Vector3();
      object.geometry.boundingBox.getCenter(centre);
      // Geometry baked in world coordinates (mesh at origin, vertices far
      // from it) drapes per-vertex whatever its size. The old >50 m size
      // gate left small buildings, short paths and small land polygons
      // floating at y=0.
      const worldGeometry = Math.abs(object.position.x) < 2 && Math.abs(object.position.z) < 2
        && Math.abs(centre.x) + Math.abs(centre.z) > 10;
      if (worldGeometry) {
        if (!drapedGeometries.has(object.geometry.uuid)) {
          drapedGeometries.add(object.geometry.uuid);
          const attr = object.geometry.attributes.position;
          for (let i = 0; i < attr.count; i += 1) {
            attr.setY(i, attr.getY(i) + heightAt(attr.getX(i), attr.getZ(i)));
          }
          attr.needsUpdate = true;
          object.geometry.computeVertexNormals();
        }
        return;
      }
    }
    if (Math.abs(object.position.x) + Math.abs(object.position.z) > 1) {
      object.position.y += heightAt(object.position.x, object.position.z);
      return;
    }
    for (const child of [...object.children]) visit(child);
  };
  for (const child of [...scene.children]) visit(child);
}


// Hero vehicle models: real GLB cars streamed in and parked at showcase
// spots (supercars by the University Center and Best Hall, trucks and
// motorcycles around campus). Procedural fleet remains everywhere else
// and as the offline fallback.
const HERO_VEHICLES = [
  { url: 'https://threejs.org/examples/models/gltf/ferrari.glb', scale: 1, spots: [[150, -18, 0.4], [330, -196, -0.3], [118, -30, 1.2]] },
  { url: 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CarConcept/glTF-Binary/CarConcept.glb', scale: 1, spots: [[168, -12, 0.9], [312, -188, 2.4]] },
  { url: 'https://cdn.jsdelivr.net/gh/KenneyNL/Starter-Kit-Racing@main/models/vehicle-truck-red.glb', scale: 2.2, spots: [[-230, 30, 0.2], [90, 120, -0.5]] },
  { url: 'https://cdn.jsdelivr.net/gh/KenneyNL/Starter-Kit-Racing@main/models/vehicle-truck-yellow.glb', scale: 2.2, spots: [[-320, -40, 0.9]] },
  { url: 'https://cdn.jsdelivr.net/gh/KenneyNL/Starter-Kit-Racing@main/models/vehicle-motorcycle.glb', scale: 2.0, spots: [[356, -150, 0.3], [140, -44, -0.8]] },
];
// Showcase targets snap to the nearest validated parking stall so hero
// cars never sit on grass, a road, or inside a building. Resolved once
// (static data) and shared with the fleet, which reserves these stalls.
let HERO_SPOTS_CACHE = null;
function resolveHeroSpots() {
  if (HERO_SPOTS_CACHE) return HERO_SPOTS_CACHE;
  const layout = parkingLayout();
  const keyOf = (x, z) => `${x.toFixed(2)},${z.toFixed(2)}`;
  const candidates = layout.spots.filter(
    ([x, z]) => !layout.reservedKeys.has(keyOf(x, z)),
  );
  const used = new Set();
  const resolve = ([tx, tz, yaw]) => {
    let best = null;
    for (const [x, z, heading] of candidates) {
      const key = `${x},${z}`;
      if (used.has(key)) continue;
      const d = Math.hypot(x - tx, z - tz);
      if (!best || d < best.d) best = { d, x, z, heading };
    }
    if (!best) return [tx, tz, yaw];
    used.add(`${best.x},${best.z}`);
    const flip = Math.abs(((yaw - best.heading) % Math.PI + Math.PI) % Math.PI) > Math.PI / 2;
    return [best.x, best.z, best.heading + (flip ? Math.PI : 0)];
  };
  HERO_SPOTS_CACHE = HERO_VEHICLES.map((vehicle) => vehicle.spots.map(resolve));
  return HERO_SPOTS_CACHE;
}
function addHeroVehicles(scene) {
  const resolved = resolveHeroSpots();
  HERO_VEHICLES.forEach((vehicle, vi) => {
    const spots = resolved[vi];
    for (const [x, z, yaw] of spots) {
      addCollider(x, z, 2.0);
      if (PLACEMENT) PLACEMENT.hero.push([x, z, yaw]);
    }
    new GLTFLoader().load(vehicle.url, (gltf) => {
      for (const [x, z, yaw] of spots) {
        const model = gltf.scene.clone(true);
        model.scale.setScalar(vehicle.scale);
        model.rotation.order = 'YXZ';
        model.rotation.y = yaw;
        model.updateMatrixWorld(true);
        const bbox = new THREE.Box3().setFromObject(model);
        const slope = slopeQuaternion(x, z, yaw);
        const e = new THREE.Euler().setFromQuaternion(slope, 'YXZ');
        model.rotation.x = e.x; model.rotation.z = e.z;
        model.position.set(x, heightAt(x, z) - bbox.min.y + 0.02, z);
        model.userData.noDrape = true;
        tag(model, 'heroCar');
        model.traverse((object) => { if (object.isMesh) object.castShadow = true; });
        scene.add(model);
      }
    }, undefined, () => { /* offline: procedural fleet only */ });
  });
}

export function createWorld(scene) {
  PROP_COLLIDERS = [];
  DETAIL = null;
  ENTRANCES = []; LAMP_POSITIONS = []; CROSSINGS = []; BANNER_LAMP_KEYS = new Set();
  HEDGE_SEGMENTS = [];
  PLACEMENT = {
    cars: [], hero: [], trees: [], lamps: [], signs: [], labels: [],
    entrances: [], crosswalks: [], lotSigns: [], pitchMarkings: [],
    diamonds: [], tennisCourts: [], banners: [], ornamentalPines: [],
    entranceDetails: [], accessible: [], facilities: [], dashes: [],
    railCrossings: [], stadium: null,
  };
  scene.userData.placement = PLACEMENT;
  const collisions = [];
  const locationLabels = [];

  // Winter sky dome with a low warm horizon.
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(2400, 24, 14),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        top: { value: new THREE.Color('#7fb0d8') },
        mid: { value: new THREE.Color('#c3d9e8') },
        low: { value: new THREE.Color('#f2ddba') },
      },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 mid; uniform vec3 low;
        void main(){ float h = normalize(vP).y;
          vec3 c = h > 0.22 ? mix(mid, top, smoothstep(0.22, 0.75, h)) : mix(low, mid, smoothstep(-0.04, 0.22, h));
          gl_FragColor = vec4(c, 1.0); }`,
    }),
  );
  sky.userData.noDrape = true;
  tag(sky, 'sky');
  scene.add(sky);

  const groundGeo = new THREE.PlaneGeometry(GAME_CONFIG.world.width, GAME_CONFIG.world.depth, 200, 168);
  groundGeo.rotateX(-Math.PI / 2);
  {
    const attr = groundGeo.attributes.position;
    for (let i = 0; i < attr.count; i += 1) {
      attr.setY(i, heightAt(attr.getX(i), attr.getZ(i)) - 0.04);
    }
    groundGeo.computeVertexNormals();
  }
  // Base ground: winter grass green everywhere that is not road, parking,
  // path or a marked sport surface.
  const ground = new THREE.Mesh(
    groundGeo,
    groundMat(),
  );
  ground.userData.noDrape = true;
  tag(ground, 'baseGround');
  ground.receiveShadow = true;
  scene.add(ground);

  addLand(scene);
  addRoads(scene);
  addStreetSigns(scene);
  for (const building of BUILDINGS) addFootprintBuilding(scene, building, collisions);
  for (const place of CAMPUS_LOCATIONS) {
    if (place.kind === 'building' || place.kind === 'parking') continue;
    // fields etc. get labels below with everything else
  }
  for (const place of CAMPUS_LOCATIONS) {
    if (place.kind !== 'building') continue;
    const primary = addEntrance(scene, place);
    addSecondaryEntrances(scene, place, primary);
  }
  addLandmarks(scene);
  addMapFeatures(scene);
  addParkingLines(scene);
  addKenneyFleet(scene);
  addHeroVehicles(scene);
  addLotSigns(scene); // after cars, so signs keep clear of parked vehicles
  addTrees(scene);
  addLampsAndBanners(scene);
  addCampusDetail(scene);
  finalizeDetail(scene);

  for (const lot of PARKING_AREAS) {
    const label = makeLabel(lot.name.toUpperCase(), '#dfe8ea', 11);
    label.position.set(lot.x, heightAt(lot.x, lot.z) + 5.5, lot.z);
    label.visible = false;
    scene.add(label);
    locationLabels.push({
      sprite: label, x: lot.x, z: lot.z, name: lot.name, isLot: true,
    });
  }
  for (const place of CAMPUS_LOCATIONS) {
    if (place.kind === 'parking') continue;
    let lx = place.x; let lz = place.z;
    if (place.kind === 'building') {
      const matches = BUILDINGS.filter((b) => b.name && (b.name === place.name
        || place.name.startsWith(`${b.name.split('/')[0].trim()}/`)));
      if (matches.length && !matches.some((b) => pointInPoly(lx, lz, b.poly))) {
        const nearest = matches.reduce((best, b) => {
          const cx = b.poly.reduce((n, p) => n + p[0], 0) / b.poly.length;
          const cz = b.poly.reduce((n, p) => n + p[1], 0) / b.poly.length;
          const d = Math.hypot(cx - lx, cz - lz);
          return !best || d < best.d ? { d, b, cx, cz } : best;
        }, null);
        if (nearest) {
          const [minX, maxX, minZ, maxZ] = polyBBox(nearest.b.poly);
          const candidates = [
            [nearest.cx, nearest.cz], [(minX + maxX) / 2, (minZ + maxZ) / 2],
            ...nearest.b.poly.map(([x, z]) => [(x + nearest.cx) / 2, (z + nearest.cz) / 2]),
          ];
          const inside = candidates.find(([x, z]) => pointInPoly(x, z, nearest.b.poly));
          // Cap relocation at 15 m: Best Hall's label used to jump 67.7 m
          // and Quest's 23.7 m onto somebody else's building.
          if (inside && Math.hypot(inside[0] - lx, inside[1] - lz) <= 15) {
            [lx, lz] = inside;
          }
        }
      }
    }
    const label = makeLabel(place.label, '#f7dfb2', Math.max(15, Math.min(30, place.w * 0.55)));
    // Label height from real terrain + roof ridge, not absolute place.h:
    // Moss/Quest/Furth labels sat below their ridges, James/Best floated
    // 10-12 m above theirs.
    let labelY;
    if (place.kind === 'building') {
      const matches = BUILDINGS.filter((b) => b.name === place.name);
      if (matches.length) {
        labelY = Math.max(...matches.map((b) => {
          const override = roofOverrideFor(b);
          const pitchedRoofTop = override
            ? override[2] === 'pitched' || override[2] === 'gable'
            : PITCHED.has(b.cat);
          return buildingBaseY(b) + buildingHeight(b) + (pitchedRoofTop ? 4.6 : 0);
        })) + 3.5;
      } else {
        labelY = heightAt(lx, lz) + (place.h || 8) + 3.5;
      }
    } else {
      labelY = heightAt(lx, lz) + 6;
    }
    label.position.set(lx, labelY, lz);
    label.visible = false;
    tag(label, 'locationLabel');
    scene.add(label);
    locationLabels.push({ sprite: label, x: lx, z: lz, name: place.name });
    PLACEMENT.labels.push({ name: place.name, x: lx, z: lz, y: labelY });
  }
  // Nested FAC facilities as child POIs inside their host buildings
  // (19 official facilities previously missing entirely). Small labels,
  // shown only very close (Game.js caps them separately).
  for (const fac of CAMPUS_FACILITIES) {
    const label = makeLabel(fac.name, '#bfe3d8', 9);
    label.position.set(fac.x, heightAt(fac.x, fac.z) + 8.5, fac.z);
    label.visible = false;
    tag(label, 'facilityLabel');
    scene.add(label);
    locationLabels.push({
      sprite: label, x: fac.x, z: fac.z, name: fac.name,
      isFacility: true, parent: fac.parent,
    });
    PLACEMENT.facilities.push({ name: fac.name, parent: fac.parent, x: fac.x, z: fac.z });
  }

  // Brick entrance sign with gold letters and red flower bed, at the
  // University Avenue entrance facing north toward Maumee traffic.
  const entrySign = new THREE.Group();
  const signBase = new THREE.Mesh(new THREE.BoxGeometry(17, 3.6, 0.9),
    new THREE.MeshStandardMaterial({
      ...facadeMaps('#b65a4a', 'brick'), roughness: 0.95, bumpScale: 0.05,
    }));
  signBase.position.y = 1.82;
  signBase.castShadow = true;
  entrySign.add(signBase);
  const stoneCap = new THREE.Mesh(new THREE.BoxGeometry(17.4, 0.28, 1.25), mat('#cfc9ba'));
  stoneCap.position.y = 3.72;
  entrySign.add(stoneCap);
  const flowers = new THREE.Mesh(new THREE.BoxGeometry(17, 0.55, 1.7), mat('#a52a30'));
  flowers.position.set(0, 0.32, 1.5);
  entrySign.add(flowers);
  const signSnow = new THREE.Mesh(new THREE.BoxGeometry(17.4, 0.35, 1.2), mat('#edf2f7'));
  signSnow.position.y = 3.98;
  entrySign.add(signSnow);
  const entryY = terrainRange([
    [ENTRY_SIGN_POSITION.x - 8.5, ENTRY_SIGN_POSITION.z],
    [ENTRY_SIGN_POSITION.x + 8.5, ENTRY_SIGN_POSITION.z],
  ]).min - 0.03;
  entrySign.position.set(ENTRY_SIGN_POSITION.x, entryY, ENTRY_SIGN_POSITION.z);
  entrySign.rotation.y = Math.PI; // flower bed + face toward Maumee (north)
  entrySign.userData.noDrape = true;
  tag(entrySign, 'entrySign');
  scene.add(entrySign);
  // Fixed lettering on both slab faces (was a floating billboard).
  for (const [dz, rotY] of [[-0.48, Math.PI], [0.48, 0]]) {
    fixedSignPlane(scene, {
      text: 'TRINE UNIVERSITY', w: 15, h: 2.1,
      x: ENTRY_SIGN_POSITION.x, y: entryY + 1.95,
      z: ENTRY_SIGN_POSITION.z + dz, rotY,
      bg: '#8a4b38', fg: '#f4d489', tagName: 'entrySignText',
    });
  }
  for (const dx of [-6, 0, 6]) addCollider(ENTRY_SIGN_POSITION.x + dx, ENTRY_SIGN_POSITION.z, 1.6);
  stringLights(scene,
    new THREE.Vector3(ENTRY_SIGN_POSITION.x - 8.5, entryY + 4.05, ENTRY_SIGN_POSITION.z - 0.8),
    new THREE.Vector3(ENTRY_SIGN_POSITION.x + 8.5, entryY + 4.05, ENTRY_SIGN_POSITION.z - 0.8), 0.9, 16);

  const ringGeo = new THREE.RingGeometry(6.4, 7.5, 48);
  ringGeo.rotateX(-Math.PI / 2);
  {
    const pos = ringGeo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      pos.setY(i, heightAt(DELIVERY_POINT.x + pos.getX(i), DELIVERY_POINT.z + pos.getZ(i)) + 0.12);
    }
    ringGeo.computeVertexNormals();
  }
  const ring = new THREE.Mesh(
    ringGeo,
    new THREE.MeshBasicMaterial({ color: '#e8c766', side: THREE.DoubleSide, transparent: true, opacity: 0.75 }),
  );
  ring.position.set(DELIVERY_POINT.x, 0, DELIVERY_POINT.z);
  ring.userData.noDrape = true;
  tag(ring, 'deliveryRing');
  scene.add(ring);
  const goalMarker = makeLabel('DELIVERY ZONE - JAMES UNIVERSITY CENTER', '#ffdc93', 24);
  goalMarker.position.set(DELIVERY_POINT.x, 7.5, DELIVERY_POINT.z);
  scene.add(goalMarker);
  // Festive tree beside the ring on clear grass (the old spot stood
  // 2.78 m inside the service-road surface east of the ring).
  for (const [dx, dz] of [[11, -9], [14, -6], [9, -12], [-11, -8], [16, -10]]) {
    const tx = DELIVERY_POINT.x + dx; const tz = DELIVERY_POINT.z + dz;
    if (roadEdgeDistance(tx, tz) > 2.5 && !inAnyBuilding(tx, tz)
      && !inLandKind(tx, tz, 'parking')) {
      addTree(scene, tx, tz, 1.7, true);
      break;
    }
  }

  // Real-campus signage/details (v0.30 verification): arena fascia, ARC
  // gable lettering, Ketner identity, Hershey wing zoning, blue
  // directional signs at the avenue entrance, median tree row.
  // Fixed lettering planes on the entrance-facing (east) walls of the
  // sports halls, sized/placed from the footprint bbox. Elevations are
  // sensible placements, not surveyed sign positions.
  const eastWallSign = (placeName, text, w, h, yOff, bg, fg) => {
    const placeItem = CAMPUS_LOCATIONS.find((p) => p.name.includes(placeName));
    if (!placeItem) return;
    const footprint = BUILDINGS.find((b) => b.name === placeItem.name)
      || BUILDINGS.find((b) => b.name && placeItem.name.startsWith(b.name.split('/')[0].trim()));
    if (!footprint) return;
    const [bMinX, bMaxX, bMinZ, bMaxZ] = polyBBox(footprint.poly);
    fixedSignPlane(scene, {
      text, w, h,
      x: bMaxX + 0.35, y: buildingBaseY(footprint) + yOff,
      z: (bMinZ + bMaxZ) / 2, rotY: Math.PI / 2, bg, fg,
      tagName: 'sportsSign',
    });
  };
  const arena = CAMPUS_LOCATIONS.find((p) => p.name.includes('Thunder Ice Arena'));
  if (arena) {
    eastWallSign('Thunder Ice Arena', 'THUNDER ICE ARENA', 30, 3, 11.5, '#17365d', '#ffffff');
    // Brick plinth shrunk inside the notched footprint (corners of the
    // old 50x88 box stood outside the walls).
    const brickBase = new THREE.Mesh(new THREE.BoxGeometry(44, 3.6, 80), mat('#a34d3d', { roughness: 0.95 }));
    brickBase.position.set(arena.x, heightAt(arena.x, arena.z) + 1.6, arena.z - 4);
    brickBase.userData.noDrape = true; tag(brickBase, 'arenaBrickBase');
    scene.add(brickBase);
  }
  eastWallSign('Athletic and Recreation', 'TRINE', 24, 4.5, 12.5, '#f4f4f0', '#16294d');
  eastWallSign('Hershey Hall', 'KETNER SPORTS CENTER', 26, 3, 8.2, '#17365d', '#e8c766');
  eastWallSign('MTI Center', 'MTI CENTER', 24, 3.5, 10.5, '#17365d', '#f2c94c');
  const hershey = CAMPUS_LOCATIONS.find((p) => p.name.includes('Hershey Hall'));
  if (hershey) {
    const southWing = new THREE.Mesh(new THREE.BoxGeometry(72, 4.2, 3), mat('#a34d3d', { roughness: 0.95 }));
    southWing.position.set(hershey.x, heightAt(hershey.x, hershey.z) + 2, hershey.z + 58);
    southWing.userData.noDrape = true; tag(southWing, 'hersheyBrickWing');
    scene.add(southWing);
  }
  for (const [sx, sz, label] of [[372, -372, 'ADMISSIONS ->'], [400, -372, '<- ATHLETICS'], [386, -330, 'WELCOME CENTER ->']]) {
    if (roadEdgeDistance(sx, sz) < 0.4) continue;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.4, 6), mat('#39444a'));
    pole.position.set(sx, heightAt(sx, sz) + 1.2, sz);
    pole.userData.noDrape = true; scene.add(pole);
    // Fixed double-faced board (was a billboard sprite on a pole).
    for (const rotY of [0, Math.PI]) {
      fixedSignPlane(scene, {
        text: label, w: 5.2, h: 1.0,
        x: sx, y: heightAt(sx, sz) + 2.7, z: sz + (rotY ? -0.05 : 0.05),
        rotY, bg: '#17365d', fg: '#9fd0ff', tagName: 'directionalSign',
      });
    }
    addCollider(sx, sz, 0.3);
  }
  // No trees in the University Avenue median sliver: it is ~2.8 m wide,
  // so a 1.5-scale cone (radius ~1.9 m from 0.7 m up) hung over both
  // carriageways at car height. The median shrubs + flag pole stay.
  const boundaryMat = mat('#5c8a4e', { transparent: true, opacity: 0.55 });
  const boundarySegments = [];
  // Whole segment sampled: hedge never crosses a road exit, a building
  // or the west pond (centre-only checks let 6 segments do exactly that).
  const boundaryClear = (x, z, w, d) => {
    for (let t = -0.5; t <= 0.51; t += 0.125) {
      const px = x + w * t; const pz = z + d * t;
      if (roadEdgeDistance(px, pz) < 1.2 || inAnyBuilding(px, pz)
        || inLandKind(px, pz, 'water') || inLandKind(px, pz, 'fairway')
        || inLandKind(px, pz, 'green') || inLandKind(px, pz, 'tee')
        || inLandKind(px, pz, 'parking') || inLandKind(px, pz, 'pitch')) return false;
    }
    return true;
  };
  for (const x of [-GAME_CONFIG.world.boundary, GAME_CONFIG.world.boundary]) {
    for (let z = -GAME_CONFIG.world.depthBoundary; z < GAME_CONFIG.world.depthBoundary; z += 16) {
      if (boundaryClear(x, z + 8, 0, 16.2)) boundarySegments.push([x, z + 8, 1.4, 16.2]);
    }
  }
  for (const z of [-GAME_CONFIG.world.depthBoundary, GAME_CONFIG.world.depthBoundary]) {
    for (let x = -GAME_CONFIG.world.boundary; x < GAME_CONFIG.world.boundary; x += 16) {
      if (boundaryClear(x + 8, z, 16.2, 0)) boundarySegments.push([x + 8, z, 16.2, 1.4]);
    }
  }
  const boundary = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1), boundaryMat, boundarySegments.length,
  );
  {
    const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion();
    boundarySegments.forEach(([x, z, w, d], i) => {
      const range = terrainRange([[x - w / 2, z - d / 2], [x + w / 2, z + d / 2]]);
      const h = 1.6 + (range.max - range.min);
      m4.compose(
        new THREE.Vector3(x, range.min - 0.05 + h / 2, z), q,
        new THREE.Vector3(w, h, d),
      );
      boundary.setMatrixAt(i, m4);
    });
  }
  boundary.userData.noDrape = true;
  tag(boundary, 'boundaryHedge');
  scene.add(boundary);

  drapeOnTerrain(scene);
  return { collisions, propColliders: PROP_COLLIDERS, locationLabels, campusLocations: CAMPUS_LOCATIONS, heightAt };
}

function makeLabel(text, color = '#f8f7f2', width = 9.6) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(5, 15, 22, 0.84)';
  ctx.roundRect(8, 8, 496, 80, 15);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.18)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.font = '700 25px Arial';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.toUpperCase(), 256, 48, 470);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set(width, width * 0.19, 1);
  return sprite;
}

function addTree(scene, x, z, scale = 1, festive = false) {
  const group = new THREE.Group();
  group.position.set(x, heightAt(x, z) - 0.03, z);
  group.userData.noDrape = true;
  tag(group, 'decorativeTree');
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22 * scale, 0.32 * scale, 1.2 * scale, 7), mat('#74503a'));
  trunk.position.y = 0.6 * scale;
  group.add(trunk);
  for (let i = 0; i < 3; i += 1) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry((1.25 - i * 0.19) * scale, (2.15 - i * 0.12) * scale, 8), mat(i === 2 ? '#35634c' : '#28543f'));
    cone.position.y = (1.55 + i * 0.9) * scale;
    group.add(cone);
  }
  if (festive) {
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.42 * scale), mat('#f2d98c', { emissive: '#8a5c12', emissiveIntensity: 0.5 }));
    star.position.y = 4.0 * scale;
    group.add(star);
    for (let i = 0; i < 8; i += 1) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12 * scale, 8, 8), mat(i % 2 ? '#ec6e62' : '#f2d98c', { emissive: i % 2 ? '#8c1d18' : '#9b7418', emissiveIntensity: 0.45 }));
      const angle = i * Math.PI * 0.78;
      bulb.position.set(Math.cos(angle) * (0.85 - (i % 3) * 0.12) * scale, (1.4 + (i % 4) * 0.55) * scale, Math.sin(angle) * (0.85 - (i % 3) * 0.12) * scale);
      group.add(bulb);
    }
  }
  scene.add(group);
  addCollider(x, z, 0.45 * scale); // solid trunk, like every other tree
  return group;
}


export function createChristmasTree(scene, x, z) {
  const tree = new THREE.Group();
  tree.position.set(x, heightAt(x, z), z);
  tag(tree, 'christmasTree');
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.32, 1.15, 8), mat('#79543b'));
  trunk.position.y = 0.58;
  tree.add(trunk);
  for (let i = 0; i < 3; i += 1) {
    const layer = new THREE.Mesh(new THREE.ConeGeometry(1.22 - i * 0.2, 1.85, 9), mat(['#236145', '#2d7652', '#34855a'][i]));
    layer.position.y = 1.55 + i * 0.78;
    tree.add(layer);
  }
  const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.36), mat('#f8cf70', { emissive: '#a16b19', emissiveIntensity: 0.9 }));
  star.position.y = 4.18;
  tree.add(star);
  for (let i = 0; i < 12; i += 1) {
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.105, 8, 8), mat(i % 3 === 0 ? '#f2c75c' : i % 3 === 1 ? '#e46e62' : '#7bbbd0', { emissive: i % 3 === 0 ? '#996b11' : '#521a22', emissiveIntensity: 0.55 }));
    const angle = i * 2.3;
    bulb.position.set(Math.cos(angle) * (0.85 - (i % 3) * 0.11), 1.05 + (i % 5) * 0.55, Math.sin(angle) * (0.85 - (i % 3) * 0.11));
    tree.add(bulb);
  }
  const halo = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.055, 7, 36), new THREE.MeshBasicMaterial({ color: '#f5cc79', transparent: true, opacity: 0.8 }));
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 0.1;
  tree.add(halo);
  scene.add(tree);
  return tree;
}

export function createKiskoShrine(scene, x, z, index) {
  const group = new THREE.Group();
  group.position.set(x, heightAt(x, z), z);
  tag(group, 'kiskoShrine');
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.05, 0.5, 7), mat('#36424b', { metalness: 0.45, roughness: 0.45 }));
  base.position.y = 0.25;
  group.add(base);
  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.85, 0), mat(index % 2 ? '#7bbbd0' : '#a58bc2', { emissive: index % 2 ? '#1d777b' : '#50237d', emissiveIntensity: 0.65, metalness: 0.1, roughness: 0.25 }));
  crystal.position.y = 1.8;
  group.add(crystal);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.05, 8, 32), new THREE.MeshBasicMaterial({ color: '#7bbbd0', transparent: true, opacity: 0.45 }));
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 0.08;
  group.add(halo);
  scene.add(group);
  return { group, crystal };
}
