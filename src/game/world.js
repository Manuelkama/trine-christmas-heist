import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KENNEY_CARS, KENNEY_COLORMAP } from './kenney-cars.js';
import { BUILDINGS, CAMPUS_LOCATIONS, CAMPUS_ROADS, DELIVERY_POINT, ENTRY_SIGN_POSITION, GAME_CONFIG, PARKING_AREAS } from './config.js';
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
let CROSSINGS = [];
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
function buildingHeight(building) {
  return (HEIGHT_OVERRIDES.find(([n]) => building.name.includes(n)) || [null, building.h])[1];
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

const PALETTES = {
  // Colours modelled from Trine's official illustrated campus map
  // (map.trine.edu, observed as reference notes): orange-red brick, sage
  // patinated-copper roofs on the historic core, taupe/charcoal/white flat
  // roofs on modern blocks, grey-brown residence roofs, white athletics roofs.
  Academic: { wall: '#b65a4a', roof: '#7a9a8a', style: 'brick' },
  Administrative: { wall: '#b65a4a', roof: '#7a9a8a', style: 'brick' },
  Athletics: { wall: '#d8c3a5', roof: '#f0efe8', style: 'panel' },
  'Student Life and Dining': { wall: '#b65a4a', roof: '#5a5148', style: 'brick' },
  'Student Residences': { wall: '#b06a52', roof: '#6b6259', style: 'residence' },
  'Guest Housing': { wall: '#c9b8a4', roof: '#6b6259', style: 'residence' },
  Engineering: { wall: '#c9bba8', roof: '#3a3f44', style: 'glass' },
  '': { wall: '#b8a894', roof: '#6b6259', style: 'panel' },
};
// Per-building roof treatment as drawn on the illustrated map:
// [name match, roof colour, 'pitched' | 'flat']
const ROOF_OVERRIDES = [
  ['Best Hall', '#cbbfa9', 'flat'],
  ['James University Center', '#f2f0e9', 'flat'],
  ['Thunder Ice Arena', '#b9cbd6', 'flat'],
  ['Hershey Hall', '#3a3f44', 'flat'],
  ['Fabiani Hall', '#5a5148', 'pitched'],
  ['MTI Center', '#edede6', 'pitched'],
  ['Athletic and Recreation Center', '#f4f4f0', 'pitched'],
  ['Sponsel', '#3a3f44', 'pitched'],
  ['Bock Center', '#f2f0e9', 'flat'],
  ['Steel Dynamics Inc. Center', '#c9bba8', 'flat'],
  ['T. Furth Center', '#93ac9c', 'pitched'],
  ['Forman Hall', '#8fa998', 'pitched'],
];
const HEIGHT_OVERRIDES = [
  ['James University Center', 11], ['Forman Hall', 10], ['Best Hall', 12],
  ['T. Furth Center', 12], ['Thunder Ice Arena', 15], ['MTI Center', 14],
  ['Athletic and Recreation Center', 16], ['Hershey Hall', 10], ['Fabiani Hall', 12],
];
const PITCHED = new Set(['Academic', 'Administrative', 'Student Residences', 'Guest Housing', 'Student Life and Dining']);

// ---------- procedural textures ----------
function canvasTexture(size, draw, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  return tex;
}
const noiseOn = (g, size, alpha, n = 2600) => {
  for (let i = 0; i < n; i += 1) {
    const v = Math.random();
    g.fillStyle = v > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(30,40,50,${alpha})`;
    g.fillRect(Math.random() * size, Math.random() * size, 2, 2);
  }
};
// Base ground is winter grass: green first, only a light snow dusting.
const groundTexture = () => canvasTexture(512, (g, s) => {
  g.fillStyle = '#67854f'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 46; i += 1) {
    g.fillStyle = i % 2
      ? `rgba(52,74,40,${0.08 + Math.random() * 0.12})`
      : `rgba(226,236,214,${0.04 + Math.random() * 0.07})`;
    g.beginPath(); g.ellipse(Math.random() * s, Math.random() * s, 18 + Math.random() * 42, 8 + Math.random() * 18, Math.random() * 3, 0, 7); g.fill();
  }
  // Mow stripes + worn patches + individual blade speckle.
  for (let i = 0; i < 8; i += 1) {
    g.fillStyle = i % 2 ? 'rgba(255,255,240,0.045)' : 'rgba(24,44,24,0.05)';
    g.fillRect(0, i * s / 8, s, s / 8);
  }
  for (let i = 0; i < 26; i += 1) {
    g.fillStyle = `rgba(122,104,66,${0.05 + Math.random() * 0.08})`;
    g.beginPath(); g.ellipse(Math.random() * s, Math.random() * s, 6 + Math.random() * 20, 4 + Math.random() * 9, Math.random() * 3, 0, 7); g.fill();
  }
  for (let i = 0; i < 5200; i += 1) {
    g.strokeStyle = Math.random() > 0.5 ? 'rgba(140,170,96,0.5)' : 'rgba(46,70,38,0.5)';
    const x = Math.random() * s; const y = Math.random() * s;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 3, y - 2 - Math.random() * 3); g.stroke();
  }
  noiseOn(g, s, 0.07, 4200);
}, 90, 76);
const asphaltTexture = () => canvasTexture(512, (g, s) => {
  g.fillStyle = '#767e85'; g.fillRect(0, 0, s, s);
  noiseOn(g, s, 0.14, 5200);
  g.strokeStyle = 'rgba(20,26,30,0.35)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, 128); g.lineTo(s, 128); g.stroke();
  // Tar patches, cracks and aggregate speckle.
  for (let i = 0; i < 7; i += 1) {
    g.fillStyle = `rgba(38,44,48,${0.16 + Math.random() * 0.16})`;
    g.fillRect(Math.random() * s, Math.random() * s, 40 + Math.random() * 110, 26 + Math.random() * 60);
  }
  g.strokeStyle = 'rgba(24,28,30,0.55)'; g.lineWidth = 1.4;
  for (let i = 0; i < 9; i += 1) {
    let x = Math.random() * s; let y = Math.random() * s;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 6; k += 1) { x += (Math.random() - 0.5) * 70; y += (Math.random() - 0.5) * 70; g.lineTo(x, y); }
    g.stroke();
  }
  noiseOn(g, s, 0.1, 3000);
}, 1, 1);
const concreteTexture = () => canvasTexture(512, (g, s) => {
  g.fillStyle = '#e9e4d6'; g.fillRect(0, 0, s, s);
  noiseOn(g, s, 0.07);
  g.strokeStyle = 'rgba(90,95,90,0.55)'; g.lineWidth = 3;
  g.strokeRect(0, 0, s, s);
  g.beginPath(); g.moveTo(0, 128); g.lineTo(s, 128); g.stroke();
  // Expansion joints both ways, stains and edge wear.
  g.lineWidth = 2;
  for (const v of [256, 384]) {
    g.beginPath(); g.moveTo(0, v); g.lineTo(s, v); g.stroke();
    g.beginPath(); g.moveTo(v, 0); g.lineTo(v, s); g.stroke();
  }
  for (let i = 0; i < 18; i += 1) {
    g.fillStyle = `rgba(110,104,88,${0.05 + Math.random() * 0.09})`;
    g.beginPath(); g.ellipse(Math.random() * s, Math.random() * s, 12 + Math.random() * 40, 6 + Math.random() * 16, Math.random() * 3, 0, 7); g.fill();
  }
}, 1, 1);
const grassTexture = (base) => canvasTexture(512, (g, s) => {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 60; i += 1) {
    g.fillStyle = `rgba(232,240,225,${0.03 + Math.random() * 0.07})`;
    g.beginPath(); g.ellipse(Math.random() * s, Math.random() * s, 14 + Math.random() * 36, 6 + Math.random() * 14, Math.random() * 3, 0, 7); g.fill();
  }
  for (let i = 0; i < 6; i += 1) {
    g.fillStyle = i % 2 ? 'rgba(255,255,240,0.05)' : 'rgba(20,40,20,0.055)';
    g.fillRect(i * s / 6, 0, s / 6, s);
  }
  for (let i = 0; i < 3800; i += 1) {
    g.strokeStyle = Math.random() > 0.5 ? 'rgba(150,180,104,0.45)' : 'rgba(40,64,34,0.45)';
    const x = Math.random() * s; const y = Math.random() * s;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 3, y - 2 - Math.random() * 3); g.stroke();
  }
  noiseOn(g, s, 0.08, 3400);
}, 0.06, 0.06);

// Facade tile = 4 windows wide, 2 floors. ExtrudeGeometry wall UVs are in metres,
// so repeat maps one tile per 13 m horizontally and 7.2 m vertically.
function facadeMaps(base, style) {
  const draw = (emissive) => (g, s) => {
    g.fillStyle = emissive ? '#000000' : base; g.fillRect(0, 0, s, s);
    if (!emissive && (style === 'brick' || style === 'residence')) {
      g.strokeStyle = 'rgba(60,30,22,0.38)'; g.lineWidth = 1;
      for (let y = 0; y <= s; y += 7) { g.beginPath(); g.moveTo(0, y); g.lineTo(s, y); g.stroke(); }
      for (let y = 0, row = 0; y < s; y += 7, row += 1) {
        for (let x = (row % 2) * 15; x < s; x += 30) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 7); g.stroke(); }
      }
      g.fillStyle = 'rgba(242,236,224,0.92)'; g.fillRect(0, 0, s, 8);
      g.fillStyle = 'rgba(70,45,35,0.55)'; g.fillRect(0, s - 10, s, 10);
    } else if (!emissive && style === 'panel') {
      g.strokeStyle = 'rgba(70,74,76,0.5)'; g.lineWidth = 2;
      for (let x = 0; x <= s; x += 42) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, s); g.stroke(); }
      g.beginPath(); g.moveTo(0, 128); g.lineTo(s, 128); g.stroke();
    }
    for (let floor = 0; floor < 2; floor += 1) {
      for (let i = 0; i < 4; i += 1) {
        const x = 18 + i * 62; const y = 34 + floor * 118;
        const seed = i * 7 + floor * 13;
        const lit = seed % 5 < 2;
        const shade = seed % 3;
        if (style === 'glass') {
          g.fillStyle = emissive
            ? (lit ? ['#8a6a34', '#a67c3a', '#75582c'][shade] : '#10181c')
            : (lit ? ['#8aa2ac', '#7d94a0', '#93a8ae'][shade] : ['#39545e', '#2f4854', '#435f6a'][shade]);
          g.fillRect(x - 13, y - 20, 60, 96);
          if (!emissive && !lit) { // diagonal sky reflection on dark glass
            g.fillStyle = 'rgba(210,228,236,0.28)';
            g.beginPath(); g.moveTo(x - 13, y + 40); g.lineTo(x + 20, y - 20);
            g.lineTo(x + 36, y - 20); g.lineTo(x + 3, y + 40); g.closePath(); g.fill();
          }
          if (!emissive) {
            g.strokeStyle = 'rgba(238,242,240,0.95)'; g.lineWidth = 3; g.strokeRect(x - 13, y - 20, 60, 96);
            g.beginPath(); g.moveTo(x + 17, y - 20); g.lineTo(x + 17, y + 76); g.stroke();
            g.beginPath(); g.moveTo(x - 13, y + 28); g.lineTo(x + 47, y + 28); g.stroke();
          }
        } else {
          if (!emissive) {
            g.fillStyle = '#ece4d4'; g.fillRect(x - 4, y - 4, 40, 66);
            g.fillStyle = '#f4ecd9'; g.fillRect(x - 7, y - 9, 46, 6); // stone lintel
            g.fillStyle = '#d9cfb6'; g.fillRect(x - 7, y + 62, 46, 6); // stone sill
          }
          g.fillStyle = emissive
            ? (lit ? ['#c99a4e', '#e0aa54', '#b8893e'][shade] : '#000000')
            : (lit ? ['#e3c07e', '#eec98c', '#d8b26c'][shade] : ['#2f424c', '#26363f', '#3a4f5a'][shade]);
          const arched = style === 'brick' && floor === 0;
          g.beginPath();
          if (arched) { g.moveTo(x, y + 58); g.lineTo(x, y + 14); g.arc(x + 16, y + 14, 16, Math.PI, 0); g.lineTo(x + 32, y + 58); }
          else g.rect(x, y, 32, 58);
          g.closePath(); g.fill();
          if (!emissive) {
            g.strokeStyle = 'rgba(236,228,212,0.95)'; g.lineWidth = 2;
            g.beginPath(); g.moveTo(x + 16, y); g.lineTo(x + 16, y + 58); g.stroke();
            g.beginPath(); g.moveTo(x, y + 29); g.lineTo(x + 32, y + 29); g.stroke();
            if (seed % 4 === 1) { // venetian blinds, half drawn
              g.strokeStyle = 'rgba(240,238,230,0.65)'; g.lineWidth = 1.6;
              for (let by = y + 4; by < y + 34; by += 5) {
                g.beginPath(); g.moveTo(x + 2, by); g.lineTo(x + 30, by); g.stroke();
              }
            } else if (seed % 4 === 3) { // curtain on one side
              g.fillStyle = 'rgba(238,230,214,0.8)'; g.fillRect(x + 2, y + 2, 11, 54);
            }
            if (style === 'residence') { g.fillStyle = '#f2efe6'; g.fillRect(x - 10, y, 6, 58); g.fillRect(x + 36, y, 6, 58); }
          }
        }
      }
    }
  };
  const scaled = (emissive) => (g, s) => { g.save(); g.scale(s / 256, s / 256); draw(emissive)(g, 256); g.restore(); };
  const map = canvasTexture(512, scaled(false), 1 / 13, 1 / 7.2);
  const emissiveMap = canvasTexture(512, scaled(true), 1 / 13, 1 / 7.2);
  return { map, emissiveMap };
}
const wallMats = new Map();
function buildingMats(cat, name = '') {
  const glass = name.includes('Best Hall') || name.includes('Bock Center') || name.includes('Steel Dynamics Inc. Center');
  const roofOverride = ROOF_OVERRIDES.find(([n]) => name.includes(n));
  const key = `${cat}|${glass ? 'glass' : ''}|${roofOverride ? roofOverride[1] : ''}`;
  if (!wallMats.has(key)) {
    const p = PALETTES[cat] || PALETTES[''];
    const { map, emissiveMap } = facadeMaps(p.wall, glass ? 'glass' : p.style);
    wallMats.set(key, [
      mat(roofOverride ? roofOverride[1] : p.roof, { roughness: 0.95 }),
      new THREE.MeshStandardMaterial({
        map, emissiveMap, emissive: new THREE.Color('#ffb45e'), emissiveIntensity: 0.5, roughness: 0.9,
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
function pitchedRoof(building, height, color, baseY = 0) {
  const shape = shapeFromPoly(building.poly, building.holes);
  const geo = new THREE.ShapeGeometry(shape, 2);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const edges = [];
  for (let i = 0, j = building.poly.length - 1; i < building.poly.length; j = i, i += 1) {
    edges.push([building.poly[j], building.poly[i]]);
  }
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
    pos.setY(v, baseY + height + Math.min(dMin * 0.52, 4.6));
  }
  geo.computeVertexNormals();
  const roof = new THREE.Mesh(geo, mat(color, { roughness: 0.92, side: THREE.DoubleSide }));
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
  const mesh = new THREE.Mesh(geo, buildingMats(building.cat, building.name));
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
  const roofOverride = ROOF_OVERRIDES.find(([n]) => building.name.includes(n));
  const roofColor = roofOverride ? roofOverride[1] : p.roof;
  const pitched = roofOverride ? roofOverride[2] === 'pitched' : PITCHED.has(building.cat);
  if (pitched) {
    scene.add(pitchedRoof(building, height, roofColor, baseY));
    addRoofDetails(scene, building, height, roofColor, baseY);
  } else {
    // Flat roof: snow-dusted cap, parapet lip and rooftop plant boxes.
    const capGeo = new THREE.ShapeGeometry(shape);
    capGeo.rotateX(-Math.PI / 2);
    const cap = new THREE.Mesh(capGeo, mat(roofColor, { roughness: 1 }));
    cap.position.y = baseY + height + 0.07;
    cap.userData.noDrape = true;
    tag(cap, 'flatRoofCap');
    cap.receiveShadow = true;
    scene.add(cap);
    const [minX, maxX, minZ, maxZ] = polyBBox(building.poly);
    const cx = (minX + maxX) / 2; const cz = (minZ + maxZ) / 2;
    if (maxX - minX > 24 && maxZ - minZ > 18) {
      for (let i = 0; i < 3; i += 1) {
        const unit = new THREE.Mesh(
          new THREE.BoxGeometry(3.4, 1.5, 2.4), mat('#8b9494', { metalness: 0.3, roughness: 0.6 }),
        );
        unit.position.set(cx + (i - 1) * (maxX - minX) * 0.24, baseY + height + 0.8, cz + (i % 2 ? 1 : -1) * (maxZ - minZ) * 0.2);
        unit.userData.noDrape = true;
        tag(unit, 'roofUnit');
        unit.castShadow = true;
        scene.add(unit);
      }
    }
  }
  collisions.push({ poly: building.poly, name: building.name });
}

// Entrance on the footprint edge nearest the official place point: glass double
// door, canopy, steps and a small name plaque.
function addEntrance(scene, place) {
  let best = null;
  for (const b of BUILDINGS) {
    if (!b.name || !place.name.includes(b.name.split('/')[0].trim().slice(0, 12))) continue;
    for (let i = 0, j = b.poly.length - 1; i < b.poly.length; j = i, i += 1) {
      const [ax, az] = b.poly[j]; const [bx, bz] = b.poly[i];
      const mx = (ax + bx) / 2; const mz = (az + bz) / 2;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 9) continue;
      const d = Math.hypot(mx - place.x, mz - place.z);
      if (!best || d < best.d) best = { d, mx, mz, ax, az, bx, bz, len };
    }
  }
  if (!best) return;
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
  // Face outward, away from the building centroid side of the edge.
  group.position.set(best.mx, 0, best.mz);
  tag(group, 'entrance');
  group.rotation.y = angle + Math.PI / 2;
  const outward = new THREE.Vector3(0, 0, 1).applyEuler(group.rotation);
  if (pointInPoly(best.mx + outward.x * 3, best.mz + outward.z * 3,
    BUILDINGS.find((b) => b.poly.some(([x, z]) => x === best.ax && z === best.az))?.poly || [])) {
    group.rotation.y += Math.PI;
  }
  const out = new THREE.Vector3(0, 0, 1).applyEuler(group.rotation);
  group.position.y = Math.min(
    heightAt(best.mx, best.mz),
    heightAt(best.mx + out.x * 3.2, best.mz + out.z * 3.2),
  ) - 0.05;
  group.userData.noDrape = true;
  scene.add(group);
  ENTRANCES.push({ x: best.mx, z: best.mz, outX: out.x, outZ: out.z, baseY: group.position.y });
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
const asphaltMat = () => new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.97, side: THREE.DoubleSide });
const concreteMat = () => new THREE.MeshStandardMaterial({ map: concreteTexture(), roughness: 0.95, side: THREE.DoubleSide });

function addRoads(scene) {
  const asphalt = asphaltMat();
  const concrete = concreteMat();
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
      for (const side of [-1, 1]) {
        const edge = new THREE.Mesh(
          ribbonGeometry(road.points, 0.28, side * (road.width / 2 - 0.55)), edgeMat,
        );
        edge.position.y = 0.065;
        edge.userData.noDrape = true;
        tag(edge, 'roadEdgeLine');
        scene.add(edge);
      }
      // Centre dashes every 12 m.
      let carry = 0;
      for (let i = 1; i < road.points.length; i += 1) {
        const [ax, az] = road.points[i - 1]; const [bx, bz] = road.points[i];
        const segLen = Math.hypot(bx - ax, bz - az);
        for (let d = 6 - carry; d < segLen; d += 12) {
          const t = d / segLen;
          dashTransforms.push([ax + (bx - ax) * t, az + (bz - az) * t, Math.atan2(bx - ax, bz - az)]);
        }
        carry = (carry + segLen) % 12;
      }
    }
  }
  const dashGeo = new THREE.PlaneGeometry(0.32, 3.2);
  dashGeo.rotateX(-Math.PI / 2);
  const dashes = new THREE.InstancedMesh(dashGeo, mat('#f0eee2', { side: THREE.DoubleSide }), dashTransforms.length);
  const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion();
  const e = new THREE.Euler(); const v = new THREE.Vector3(); const one = new THREE.Vector3(1, 1, 1);
  dashTransforms.forEach(([x, z, angle], i) => {
    v.set(x, 0.07, z);
    m4.compose(v, slopeQuaternion(x, z, angle), one); dashes.setMatrixAt(i, m4);
  });
  tag(dashes, 'roadDashes');
  scene.add(dashes);

  // Zebra crosswalks where footways cross real streets.
  const crossings = [];
  const streets = CAMPUS_ROADS.filter((r) => ['primary', 'residential', 'tertiary'].includes(r.cls));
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
            const x = ax + t * (bx - ax); const z = az + t * (bz - az);
            if (!crossings.some(([px, pz]) => Math.hypot(px - x, pz - z) < 16)) {
              crossings.push([x, z, Math.atan2(dx - cx, dz - cz), street.width]);
            }
          }
        }
      }
    }
  }
  const stripeGeo = new THREE.PlaneGeometry(0.85, 3.4);
  stripeGeo.rotateX(-Math.PI / 2);
  const stripeCount = crossings.reduce((n, [, , , width]) => n + Math.floor(width / 1.7), 0);
  const stripes = new THREE.InstancedMesh(stripeGeo, mat('#eef0e2', { side: THREE.DoubleSide }), stripeCount);
  let stripeIndex = 0;
  for (const [x, z, angle, width] of crossings) {
    const n = Math.floor(width / 1.7);
    for (let k = 0; k < n; k += 1) {
      const off = -width / 2 + 1.2 + k * 1.7;
      const sx = x + Math.cos(angle) * off; const sz = z - Math.sin(angle) * off;
      v.set(sx, 0.075, sz);
      m4.compose(v, slopeQuaternion(sx, sz, angle), one);
      stripes.setMatrixAt(stripeIndex, m4);
      stripeIndex += 1;
    }
  }
  CROSSINGS = crossings;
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
function streetSignTexture(name) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  g.fillStyle = '#14532d'; g.fillRect(0, 0, 512, 96);
  g.strokeStyle = '#f4f6f2'; g.lineWidth = 5; g.strokeRect(6, 6, 500, 84);
  g.fillStyle = '#ffffff';
  g.font = '700 44px Arial';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(name.toUpperCase(), 256, 50, 478);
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
  const signAt = (name, x, z, angle) => {
    const group = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.4, 7), mat('#5c666b', { metalness: 0.5, roughness: 0.5 }));
    pole.position.y = 1.7;
    group.add(pole);
    const tex = streetSignTexture(name);
    const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, side: THREE.DoubleSide });
    const board = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.62, 0.06),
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
    if (PLACEMENT) PLACEMENT.signs.push([name, x, z]);
  };
  for (const [name, roads] of byName) {
    // Longest segment's midpoint, offset to the roadside.
    let best = null;
    for (const road of roads) {
      for (let i = 1; i < road.points.length; i += 1) {
        const [ax, az] = road.points[i - 1]; const [bx, bz] = road.points[i];
        const len = Math.hypot(bx - ax, bz - az);
        if (!best || len > best.len) best = { len, ax, az, bx, bz, width: road.width };
      }
    }
    if (!best || best.len < 18) continue;
    const mx = (best.ax + best.bx) / 2; const mz = (best.az + best.bz) / 2;
    const angle = Math.atan2(best.bx - best.ax, best.bz - best.az);
    for (const side of [1, -1]) {
      const ox = Math.cos(angle) * (best.width / 2 + 1.6) * side;
      const oz = -Math.sin(angle) * (best.width / 2 + 1.6) * side;
      const sx = mx + ox; const sz = mz + oz;
      if (inAnyBuilding(sx, sz) || roadEdgeDistance(sx, sz) < 0.2) continue;
      signAt(name, sx, sz, angle + Math.PI / 2);
      break;
    }
  }
  // Campus drive the map data leaves unnamed, known from its addresses.
  const uc = CAMPUS_LOCATIONS.find((p) => p.name.includes('James University Center'));
  if (uc) signAt('Thunder Avenue', uc.x + 42, uc.z + 52, Math.PI / 2);
}

// ---------- land, cars, trees, lamps ----------
// Every non-road/parking/path land surface is grass green (varied winter
// greens); water stays ice blue, bunkers stay sand, parking asphalt grey.
const LAND_STYLE = {
  golf: ['#5d7d4a', 0.012], forest: ['#4e6e42', 0.014], fairway: ['#6b8f52', 0.02],
  green: ['#7fa35c', 0.026], tee: ['#74975a', 0.024], pitch: ['#5f8f4e', 0.022],
  stadium: ['#5f8f4e', 0.024], parking: [null, 0.03], water: ['#a8c8dc', 0.018], bunker: ['#c9b183', 0.028],
};
function addLand(scene) {
  const asphalt = asphaltMat();
  const grassMats = new Map();
  const order = ['golf', 'forest', 'fairway', 'tee', 'green', 'pitch', 'stadium', 'bunker', 'water', 'parking'];
  for (const kind of order) {
    for (const land of CAMPUS_LAND.filter((l) => l.kind === kind)) {
      const maxEdge = { golf: 16, forest: 16, fairway: 12 }[kind] || 8;
      const geo = drapedPolygonGeometry(land.poly, land.holes, LAND_STYLE[kind][1], maxEdge);
      let material;
      if (kind === 'parking') material = asphalt;
      else if (kind === 'water') material = mat('#a8c8dc', { roughness: 0.16, metalness: 0.1, side: THREE.DoubleSide });
      else if (kind === 'bunker') material = mat('#c9b183', { roughness: 1, side: THREE.DoubleSide });
      else {
        if (!grassMats.has(kind)) {
          grassMats.set(kind, new THREE.MeshStandardMaterial({
            map: grassTexture(LAND_STYLE[kind][0]), roughness: 1, side: THREE.DoubleSide,
          }));
        }
        material = grassMats.get(kind);
      }
      const mesh = new THREE.Mesh(geo, material);
      mesh.userData.noDrape = true;
      tag(mesh, `land-${kind}`);
      mesh.receiveShadow = true;
      scene.add(mesh);
      if (kind === 'pitch') addPitchMarkings(scene, land.poly);
    }
  }
}
function addPitchMarkings(scene, poly) {
  const [minX, maxX, minZ, maxZ] = polyBBox(poly);
  const w = maxX - minX; const d = maxZ - minZ;
  if (w < 26 || d < 18) return;
  const cx = (minX + maxX) / 2; const cz = (minZ + maxZ) / 2;
  const lineMat = mat('#eef0e2', { side: THREE.DoubleSide });
  const line = (x, z, lw, ld) => {
    addDrapedPlane(scene, lw, ld, x, z, lineMat, 0.06, 0, 'pitchLine');
  };
  const inset = 2.5;
  line(cx, minZ + inset, w - inset * 2, 0.3);
  line(cx, maxZ - inset, w - inset * 2, 0.3);
  line(minX + inset, cz, 0.3, d - inset * 2);
  line(maxX - inset, cz, 0.3, d - inset * 2);
  if (w >= d) line(cx, cz, 0.3, d - inset * 2); else line(cx, cz, w - inset * 2, 0.3);
  const circleGeo = new THREE.RingGeometry(6.4, 6.7, 40);
  circleGeo.rotateX(-Math.PI / 2);
  {
    const pos = circleGeo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      pos.setY(i, heightAt(cx + pos.getX(i), cz + pos.getZ(i)) + 0.06);
    }
    circleGeo.computeVertexNormals();
  }
  const circle = new THREE.Mesh(circleGeo,
    new THREE.MeshBasicMaterial({ color: '#eef0e2', side: THREE.DoubleSide }));
  circle.position.set(cx, 0, cz);
  circle.userData.noDrape = true;
  tag(circle, 'pitchLine');
  scene.add(circle);
  // Penalty boxes, spots and corner ticks (instanced, draped per segment).
  const boxW = Math.min(26, (w >= d ? d : w) - 7);
  for (const side of [-1, 1]) {
    if (w >= d) {
      const gx = cx + side * (w / 2 - inset); const bx = gx - side * 11;
      dSegment(scene, 'pitchDetailLines', bx, cz - boxW / 2, bx, cz + boxW / 2, 0.28, 0.05, '#eef0e2', 'paint', 0.07);
      dSegment(scene, 'pitchDetailLines', bx, cz - boxW / 2, gx, cz - boxW / 2, 0.28, 0.05, '#eef0e2', 'paint', 0.07);
      dSegment(scene, 'pitchDetailLines', bx, cz + boxW / 2, gx, cz + boxW / 2, 0.28, 0.05, '#eef0e2', 'paint', 0.07);
      dGroundBox(scene, 'pitchDetailLines', gx - side * 7.5, cz, 0.55, 0.05, 0.55, 0, '#eef0e2', 'paint', 0.07);
    } else {
      const gz = cz + side * (d / 2 - inset); const bz = gz - side * 11;
      dSegment(scene, 'pitchDetailLines', cx - boxW / 2, bz, cx + boxW / 2, bz, 0.28, 0.05, '#eef0e2', 'paint', 0.07);
      dSegment(scene, 'pitchDetailLines', cx - boxW / 2, bz, cx - boxW / 2, gz, 0.28, 0.05, '#eef0e2', 'paint', 0.07);
      dSegment(scene, 'pitchDetailLines', cx + boxW / 2, bz, cx + boxW / 2, gz, 0.28, 0.05, '#eef0e2', 'paint', 0.07);
      dGroundBox(scene, 'pitchDetailLines', cx, gz - side * 7.5, 0.55, 0.05, 0.55, 0, '#eef0e2', 'paint', 0.07);
    }
  }
  dGroundBox(scene, 'pitchDetailLines', cx, cz, 0.55, 0.05, 0.55, 0, '#eef0e2', 'paint', 0.07);
  // Simple white goals at each end of the long axis.
  const goalMat = mat('#f2f3ee');
  for (const side of [-1, 1]) {
    const goal = new THREE.Group();
    for (const x of [-3.6, 3.6]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3.1, 7), goalMat);
      post.position.set(x, 0.85, 0);
      goal.add(post);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 7.4, 7), goalMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.y = 2.4;
    goal.add(bar);
    if (w >= d) { goal.position.set(cx + side * (w / 2 - inset - 1), 0, cz); goal.rotation.y = Math.PI / 2; }
    else goal.position.set(cx, 0, cz + side * (d / 2 - inset - 1));
    goal.position.y = heightAt(goal.position.x, goal.position.z) - 0.05;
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
    palette: ['#d90429', '#ff7b00', '#7209b7', '#00b4d8'],
    body: [[-2.4, 0.28], [-2.42, 0.78], [-1.7, 0.92], [-0.7, 1.12], [0.55, 1.08], [1.55, 0.72], [2.42, 0.5], [2.45, 0.3]],
    glass: [[-1.15, 0.94], [-0.62, 1.1], [0.42, 1.06], [1.05, 0.8]],
    extras: ['bigWing', 'diffuser'] },
  { name: 'supercar', weight: 3, width: 2.0, wheelR: 0.37, wheelbase: 1.58,
    palette: ['#ffd60a', '#06d6a0', '#ef476f', '#118ab2', '#f8f9fa'],
    body: [[-2.35, 0.3], [-2.36, 0.82], [-1.55, 0.9], [-0.55, 1.16], [0.7, 1.12], [1.7, 0.68], [2.38, 0.52], [2.4, 0.3]],
    glass: [[-1.0, 0.92], [-0.48, 1.14], [0.58, 1.1], [1.18, 0.78]],
    extras: ['wing'] },
  { name: 'sports coupe', weight: 5, width: 1.9, wheelR: 0.37, wheelbase: 1.52,
    palette: ['#c1121f', '#003049', '#f77f00', '#e8e8e6', '#2c2c30'],
    body: [[-2.3, 0.32], [-2.32, 0.92], [-1.35, 1.0], [-0.45, 1.34], [0.75, 1.3], [1.55, 0.92], [2.32, 0.78], [2.34, 0.34]],
    glass: [[-0.95, 1.02], [-0.4, 1.32], [0.66, 1.28], [1.15, 0.96]],
    extras: ['lipSpoiler'] },
  { name: 'convertible', weight: 3, width: 1.88, wheelR: 0.37, wheelbase: 1.5,
    palette: ['#d90429', '#ffb703', '#8ecae6', '#e8e8e6'],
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
    palette: ['#e63946', '#457b9d', '#f4a261', '#a8dadc', '#e8e8e6'],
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
    palette: ['#14181d', '#e8e8e6', '#343a40', '#5a189a'],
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
    palette: ['#f77f00', '#e8e8e6'],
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

// Parking stall spots validated so the whole car (centre + corners, with
// jitter margin) sits inside a parking polygon, never on grass, a public
// road/path, or inside a building. Service drive-aisles inside lots are
// allowed (they are part of the lot surface).
let ALL_PARKING_SPOTS = null;
function parkingSpots(rand, keepProbability = 0.6) {
  if (!rand && keepProbability === 1 && ALL_PARKING_SPOTS) return ALL_PARKING_SPOTS;
  const spots = [];
  const publicRoad = (seg) => seg.subtype !== 'rail' && seg.cls !== 'service';
  for (const land of CAMPUS_LAND.filter((l) => l.kind === 'parking')) {
    const [minX, maxX, minZ, maxZ] = polyBBox(land.poly);
    const alongX = (maxX - minX) >= (maxZ - minZ);
    const heading = alongX ? 0 : Math.PI / 2;
    const fx = Math.sin(heading); const fz = Math.cos(heading);
    const rx = Math.cos(heading); const rz = -Math.sin(heading);
    for (let x = minX + 4; x < maxX - 3; x += alongX ? 3.1 : 6.4) {
      for (let z = minZ + 4; z < maxZ - 3; z += alongX ? 6.4 : 3.1) {
        if (!pointInPoly(x, z, land.poly)) continue;
        if (rand && rand() >= keepProbability) continue;
        const corners = [[2.8, 1.3], [2.8, -1.3], [-2.8, 1.3], [-2.8, -1.3]]
          .map(([a, b]) => [x + fx * a + rx * b, z + fz * a + rz * b]);
        const ok = [[x, z], ...corners].every(([cx, cz]) => pointInPoly(cx, cz, land.poly)
          && !inAnyBuilding(cx, cz) && roadEdgeDistance(cx, cz, publicRoad) >= 0);
        if (ok) spots.push([x, z, heading]);
      }
    }
  }
  return spots;
}

function addCars(scene) {
  let seed = 20261216;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const spots = parkingSpots(rand);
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
    const heading = angle + (rand() > 0.5 ? Math.PI : 0) + (rand() - 0.5) * 0.045;
    const cx = x + (rand() - 0.5) * 0.35;
    const cz = z + (rand() - 0.5) * 0.5;
    if (PLACEMENT) PLACEMENT.cars.push([cx, cz, heading]);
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
    light: mat('#fff3cf', { emissive: '#d9a441', emissiveIntensity: 0.75 }),
    tail: mat('#c1121f', { emissive: '#7f1d1d', emissiveIntensity: 0.8 }),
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
const KENNEY_WEIGHTS = [
  ['sedan', 18], ['suv', 16], ['hatchback-sports', 10], ['sedan-sports', 8],
  ['suv-luxury', 7], ['van', 7], ['truck', 8], ['delivery', 5], ['taxi', 3],
  ['police', 3], ['race', 2], ['tractor', 2], ['ambulance', 1],
  ['firetruck', 1], ['garbage-truck', 1],
];
function addKenneyFleet(scene) {
  let seed = 20261216;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const spots = parkingSpots(rand);
  if (!spots.length) { addCars(scene); return; }
  const totalWeight = KENNEY_WEIGHTS.reduce((n, [, weight]) => n + weight, 0);
  const assignments = new Map();
  for (const [x, z, angle] of spots) {
    let roll = rand() * totalWeight;
    let name = 'sedan';
    if (x < -180 && z > 0 && rand() < 0.16) name = 'tractor';
    else {
      for (const [model, weight] of KENNEY_WEIGHTS) { roll -= weight; if (roll <= 0) { name = model; break; } }
    }
    const heading = angle + (rand() > 0.5 ? Math.PI : 0) + (rand() - 0.5) * 0.045;
    const cx = x + (rand() - 0.5) * 0.35;
    const cz = z + (rand() - 0.5) * 0.5;
    if (PLACEMENT) PLACEMENT.cars.push([cx, cz, heading]);
    for (const s of [-1.6, 0, 1.6]) addCollider(cx + Math.sin(heading) * s, cz + Math.cos(heading) * s, 1.3);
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
          material.needsUpdate = true;
          parts.push({ geo: object.geometry, material, matrix: object.matrixWorld.clone() });
        }
      });
      const scale = new THREE.Matrix4().makeScale(1.25, 1.15, 1.75); // real-car proportions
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
    && !inLandKind(x, z, 'pitch') && !inLandKind(x, z, 'stadium'));
  if (PLACEMENT) PLACEMENT.trees.push(...trees.map(([x, z]) => [x, z]));
  for (const [x, z] of trees) addCollider(x, z, 0.6);
  const pines = trees.filter((_, i) => i % 5 < 3);
  const bare = trees.filter((_, i) => i % 5 >= 3);
  const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion();
  const v = new THREE.Vector3(); const s = new THREE.Vector3();
  const instanced = (geo, material, list, scaleMul, colors = null) => {
    const mesh = new THREE.InstancedMesh(geo, material, list.length);
    const col = new THREE.Color();
    list.forEach(([x, z, scale], i) => {
      v.set(x, 0, z); s.setScalar(scale * scaleMul);
      m4.compose(v, q, s); mesh.setMatrixAt(i, m4);
      if (colors) mesh.setColorAt(i, col.set(colors[i % colors.length]));
    });
    mesh.castShadow = true;
    scene.add(mesh);
    return mesh;
  };
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 2.4, 6); trunkGeo.translate(0, 1.2, 0);
  tag(instanced(trunkGeo, mat('#ffffff'), trees, 1.7,
    ['#5d4632', '#6e5540', '#4e3a2a', '#7a6248']), 'treeTrunks');
  const crownGeo = new THREE.ConeGeometry(2.1, 6.4, 8); crownGeo.translate(0, 5.4, 0);
  tag(instanced(crownGeo, mat('#ffffff', { flatShading: true }), pines, 1.55,
    ['#1f5c3a', '#276b42', '#1a4f33', '#2e7a4a', '#245e46']), 'treeCrowns');
  // Second, narrower pine tier for a layered silhouette.
  const tierGeo = new THREE.ConeGeometry(1.45, 4.2, 8); tierGeo.translate(0, 8.3, 0);
  tag(instanced(tierGeo, mat('#ffffff', { flatShading: true }), pines, 1.55,
    ['#276b42', '#1f5c3a', '#2e7a4a', '#1a4f33']), 'treeCrownTiers');
  const snowGeo = new THREE.ConeGeometry(1.35, 3.6, 8); snowGeo.translate(0, 7.4, 0);
  tag(instanced(snowGeo, mat('#ffffff', { flatShading: true }), pines, 1.55,
    ['#e8f0ec', '#dfe9e4', '#f2f6f2']), 'treeSnow');
  // Bare winter deciduous trees: sparse branch cone plus real branch limbs.
  const branchGeo = new THREE.ConeGeometry(2.5, 5.6, 7); branchGeo.translate(0, 5.6, 0);
  tag(instanced(branchGeo, mat('#ffffff', { flatShading: true, transparent: true, opacity: 0.5 }), bare, 1.5,
    ['#6b5a4a', '#7a6752', '#5c4c3e']), 'treeBranches');
  const limbGeo = new THREE.CylinderGeometry(0.035, 0.09, 1, 5); limbGeo.translate(0, 0.5, 0);
  const limbs = new THREE.InstancedMesh(limbGeo, mat('#5c4a38'), bare.length * 4);
  {
    const e = new THREE.Euler(); const qq = new THREE.Quaternion();
    let li = 0;
    bare.forEach(([x, z, scale], i) => {
      for (let k = 0; k < 4; k += 1) {
        const yaw = i * 1.7 + k * (Math.PI / 2) + 0.4;
        e.set(0.55 + (k % 2) * 0.22, yaw, 0, 'YXZ'); qq.setFromEuler(e);
        v.set(x, 3.1 * scale, z);
        s.set(scale, (3.6 + (k % 3)) * scale, scale);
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
    if (!['primary', 'residential', 'tertiary'].includes(road.cls)) continue;
    let carry = 0;
    for (let i = 1; i < road.points.length; i += 1) {
      const [ax, az] = road.points[i - 1]; const [bx, bz] = road.points[i];
      const segLen = Math.hypot(bx - ax, bz - az);
      for (let d = 16 - carry; d < segLen; d += 34) {
        const t = d / segLen;
        const angle = Math.atan2(bx - ax, bz - az);
        const side = (positions.length % 2 ? 1 : -1) * (road.width / 2 + 1.4);
        positions.push([
          ax + (bx - ax) * t + Math.cos(angle) * side,
          az + (bz - az) * t - Math.sin(angle) * side,
          angle, road.name,
        ]);
      }
      carry = (carry + segLen) % 34;
    }
  }
  const kept = positions.filter(([x, z]) => !inAnyBuilding(x, z) && roadEdgeDistance(x, z) >= 0.25);
  positions.length = 0; positions.push(...kept);
  LAMP_POSITIONS = positions;
  if (PLACEMENT) PLACEMENT.lamps.push(...positions.map(([x, z]) => [x, z]));
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 6.2, 7); poleGeo.translate(0, 3.1, 0);
  const poles = new THREE.InstancedMesh(poleGeo, mat('#28343a', { metalness: 0.45, roughness: 0.6 }), positions.length);
  const headGeo = new THREE.SphereGeometry(0.34, 10, 8); headGeo.translate(0, 6.3, 0);
  const heads = new THREE.InstancedMesh(headGeo,
    mat('#ffe4aa', { emissive: '#d58b36', emissiveIntensity: 1.1 }), positions.length);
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
    g.fillStyle = '#ffffff'; g.font = '700 74px Arial'; g.textAlign = 'center';
    'TRINE'.split('').forEach((ch, i) => g.fillText(ch, 64, 78 + i * 56));
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; return tex;
  })();
  const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, side: THREE.DoubleSide, roughness: 0.8 });
  const wreathGeo = new THREE.TorusGeometry(0.55, 0.18, 8, 18);
  const wreathMat = mat('#2c5c40', { flatShading: true });
  let bannerCount = 0;
  for (const [x, z, angle, name] of positions) {
    if (!name || bannerCount >= 46) continue;
    if (!['West Maumee Street', 'University Avenue', 'Park Avenue', 'College Street'].includes(name)) continue;
    const lampGroup = new THREE.Group();
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 2.75), bannerMat);
    banner.position.y = 4.5;
    banner.rotation.y = angle;
    lampGroup.add(banner);
    const wreath = new THREE.Mesh(wreathGeo, wreathMat);
    wreath.position.y = 3.1;
    wreath.rotation.y = angle;
    lampGroup.add(wreath);
    const bow = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), mat('#b3232a'));
    bow.position.y = 2.62;
    lampGroup.add(bow);
    lampGroup.position.set(x, heightAt(x, z), z);
    lampGroup.userData.noDrape = true;
    tag(lampGroup, 'lampBanner');
    scene.add(lampGroup);
    bannerCount += 1;
  }
}


// Dormers + brick chimneys on the historic sage-roof buildings, as drawn on
// the illustrated map.
function addRoofDetails(scene, building, height, roofColor, baseY = 0) {
  if (!['Academic', 'Administrative'].includes(building.cat)) return;
  const [minX, maxX, minZ, maxZ] = polyBBox(building.poly);
  const cx = (minX + maxX) / 2; const cz = (minZ + maxZ) / 2;
  if (maxX - minX < 18 || maxZ - minZ < 12) return;
  const dormerMat = mat(roofColor, { roughness: 0.92 });
  const faceMat = mat('#ece3cf');
  const n = Math.min(5, Math.floor((maxX - minX) / 11));
  for (let i = 0; i < n; i += 1) {
    const x = cx + (i - (n - 1) / 2) * 10;
    for (const side of [-1, 1]) {
      const z = cz + side * (maxZ - minZ) * 0.3;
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
      dormer.userData.noDrape = true;
      tag(dormer, 'dormer');
      scene.add(dormer);
    }
  }
  for (const dx of [-0.32, 0.32]) {
    const x = cx + dx * (maxX - minX);
    if (!pointInPoly(x, cz, building.poly)) continue;
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.3, 3.4, 1.3), mat('#9e5843'));
    chimney.position.set(x, baseY + height + 3.4, cz);
    chimney.userData.noDrape = true;
    tag(chimney, 'chimney');
    chimney.castShadow = true;
    scene.add(chimney);
    const snowCap = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.32, 1.55), mat('#eef3f1'));
    snowCap.position.set(x, baseY + height + 5.25, cz);
    snowCap.userData.noDrape = true;
    scene.add(snowCap);
  }
}

// Gold stall lines in the parking lots, as drawn on the illustrated map.
function addParkingLines(scene) {
  const spots = [];
  for (const land of CAMPUS_LAND.filter((l) => l.kind === 'parking')) {
    const [minX, maxX, minZ, maxZ] = polyBBox(land.poly);
    const alongX = (maxX - minX) >= (maxZ - minZ);
    for (let x = minX + 3; x < maxX - 2; x += alongX ? 3.1 : 6.4) {
      for (let z = minZ + 3; z < maxZ - 2; z += alongX ? 6.4 : 3.1) {
        if (pointInPoly(x, z, land.poly)) spots.push([x, z, alongX ? 0 : Math.PI / 2]);
      }
    }
  }
  if (!spots.length) return;
  const geo = new THREE.PlaneGeometry(0.18, 5.4);
  geo.rotateX(-Math.PI / 2);
  geo.translate(1.55, 0, 0);
  const lines = new THREE.InstancedMesh(geo, mat('#e0b400', { side: THREE.DoubleSide }), spots.length);
  const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion();
  const e = new THREE.Euler(); const v = new THREE.Vector3(); const one = new THREE.Vector3(1, 1, 1);
  spots.forEach(([x, z, angle], i) => {
    v.set(x, 0.055, z);
    m4.compose(v, slopeQuaternion(x, z, angle), one); lines.setMatrixAt(i, m4);
  });
  tag(lines, 'parkingLines');
  scene.add(lines);
}

// Ryan Tennis Center courts, Jannen Field baseball diamond, quad brick allée
// with flag poles, Taylor Hall cupola, James Center teal roof section and a
// navy stadium scoreboard — features drawn on the illustrated map.
function addMapFeatures(scene) {
  const place = (name) => CAMPUS_LOCATIONS.find((p) => p.name.includes(name));
  const tennis = place('Ryan Tennis Center');
  if (tennis) {
    addDrapedPlane(scene, 66, 38, tennis.x, tennis.z,
      mat('#557f52', { roughness: 1, side: THREE.DoubleSide }), 0.045, 0, 'tennisSurround');
    for (let i = 0; i < 6; i += 1) {
      const x = tennis.x - 27.5 + i * 11;
      addDrapedPlane(scene, 9.2, 21, x, tennis.z,
        mat('#2e5fa3', { roughness: 0.95, side: THREE.DoubleSide }), 0.06, 0, 'tennisCourt');
      const lineMat = mat('#eef0e2', { side: THREE.DoubleSide });
      for (const dz of [-10.2, 10.2]) {
        addDrapedPlane(scene, 8.4, 0.28, x, tennis.z + dz, lineMat, 0.075, 0, 'tennisLine');
      }
      const net = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.5, 0.12),
        mat('#20303a', { transparent: true, opacity: 0.85 }));
      net.position.set(x, heightAt(x, tennis.z) + 0.32, tennis.z);
      net.userData.noDrape = true;
      tag(net, 'netTennis');
      scene.add(net);
    }
    const fenceMat = mat('#1f5c3a', { transparent: true, opacity: 0.5, side: THREE.DoubleSide });
    for (const [x, z, wdt, rot] of [
      [tennis.x, tennis.z - 19, 66, 0], [tennis.x, tennis.z + 19, 66, 0],
      [tennis.x - 33, tennis.z, 38, Math.PI / 2], [tennis.x + 33, tennis.z, 38, Math.PI / 2],
    ]) {
      const fenceGeo = new THREE.PlaneGeometry(wdt, 3.5, Math.ceil(wdt / 4), 1);
      {
        const pos = fenceGeo.attributes.position;
        const cos = Math.cos(rot); const sin = Math.sin(rot);
        for (let i = 0; i < pos.count; i += 1) {
          const lx = pos.getX(i);
          pos.setY(i, pos.getY(i) + heightAt(x + lx * cos, z - lx * sin) - heightAt(x, z));
        }
        fenceGeo.computeVertexNormals();
      }
      const fence = new THREE.Mesh(fenceGeo, fenceMat);
      fence.position.set(x, heightAt(x, z) + 1.45, z);
      fence.rotation.y = rot;
      fence.userData.noDrape = true;
      tag(fence, 'fenceTennis');
      scene.add(fence);
    }
  }
  const jannen = place('Jannen Field');
  if (jannen) {
    const dirt = mat('#d9b380', { roughness: 1, side: THREE.DoubleSide });
    const infield = new THREE.Mesh(drapedPolygonGeometry(
      [[jannen.x - 13.4, jannen.z - 13.4], [jannen.x + 13.4, jannen.z - 13.4],
       [jannen.x + 13.4, jannen.z + 13.4], [jannen.x - 13.4, jannen.z + 13.4]], [], 0.05, 5,
    ), dirt);
    infield.userData.noDrape = true;
    tag(infield, 'infield');
    infield.receiveShadow = true;
    scene.add(infield);
    const mound = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.4, 1.2, 16), dirt);
    mound.position.set(jannen.x, heightAt(jannen.x, jannen.z) - 0.05, jannen.z);
    mound.userData.noDrape = true;
    tag(mound, 'mound');
    scene.add(mound);
    const homeGeo = new THREE.CircleGeometry(3.2, 18);
    homeGeo.rotateX(-Math.PI / 2);
    {
      const pos = homeGeo.attributes.position;
      for (let i = 0; i < pos.count; i += 1) {
        pos.setY(i, heightAt(jannen.x + pos.getX(i), jannen.z + 17 + pos.getZ(i)) + 0.06);
      }
      homeGeo.computeVertexNormals();
    }
    const home = new THREE.Mesh(homeGeo, dirt);
    home.position.set(jannen.x, 0, jannen.z + 17);
    home.userData.noDrape = true;
    tag(home, 'homePlate');
    scene.add(home);
    for (const side of [-1, 1]) {
      const dugout = new THREE.Mesh(new THREE.BoxGeometry(11, 3.4, 3), mat('#1b3a6b'));
      dugout.position.set(jannen.x + side * 17, 1.0, jannen.z + 13);
      tag(dugout, 'dugout');
      dugout.rotation.y = side * 0.7;
      dugout.castShadow = true;
      scene.add(dugout);
    }
  }
  const fountain = CAMPUS_FEATURES.find((f) => f.kind === 'fountain');
  if (fountain) {
    // Red-brick allée through the quad, partly cleared of snow.
    addDrapedPlane(scene, 150, 6.5, fountain.x + 6, fountain.z,
      mat('#b06a5a', { roughness: 1, side: THREE.DoubleSide }), 0.035, 0, 'allee');
    const flagColors = ['#16294d', '#e8c766', '#ffffff'];
    flagColors.forEach((color, i) => {
      const x = fountain.x - 13 + i * 6.5;
      const flagGroup = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 11.6, 7),
        mat('#8b979c', { metalness: 0.5, roughness: 0.45 }));
      pole.position.y = 5.2;
      flagGroup.add(pole);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.85),
        mat(color, { side: THREE.DoubleSide, roughness: 0.85 }));
      flag.position.set(1.6, 9.9, 0);
      flagGroup.add(flag);
      flagGroup.position.set(x, heightAt(x, fountain.z - 9), fountain.z - 9);
      flagGroup.userData.noDrape = true;
      tag(flagGroup, 'flagPole');
      scene.add(flagGroup);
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
    const spire = new THREE.Mesh(new THREE.ConeGeometry(3.1, 5.4, 4), mat('#7a9a8a', { flatShading: true }));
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
    // Dark teal-green sloped roof section on the west side, as drawn.
    const teal = new THREE.Mesh(new THREE.BoxGeometry(38, 1.1, 62), mat('#2f6b5e', { roughness: 0.8 }));
    teal.position.set(uc.x - 30, buildingTopY('James University Center') + 0.75, uc.z);
    teal.rotation.z = 0.04;
    teal.userData.noDrape = true;
    tag(teal, 'tealRoof');
    teal.castShadow = true;
    scene.add(teal);
  }
  const stadium = place('Fred Zollner Athletic Stadium');
  if (stadium) {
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
    const text = makeLabel('TRINE THUNDER', '#e8c766', 10.5);
    text.position.set(0, 11.5, 0.55);
    board.add(text);
    board.position.set(stadium.x - 44, 0, stadium.z + 44);
    board.rotation.y = Math.PI / 4;
    board.position.y = terrainRange([
      [board.position.x - 2.4, board.position.z + 2.4],
      [board.position.x + 2.4, board.position.z - 2.4],
    ]).min - 0.05;
    board.userData.noDrape = true;
    tag(board, 'scoreboard');
    scene.add(board);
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
  const colors = ['#ffd66b', '#ec6e62', '#7bbbd0', '#9be15d'];
  points.slice(1, -1).forEach((p, i) => {
    const bulb = new THREE.Mesh(bulbGeo,
      mat(colors[i % 4], { emissive: colors[i % 4], emissiveIntensity: 0.9 }));
    bulb.position.copy(p).y -= 0.22;
    bulb.userData.noDrape = true;
    tag(bulb, 'stringLightBulb');
    scene.add(bulb);
  });
}

function addLandmarks(scene) {
  const place = (name) => CAMPUS_LOCATIONS.find((p) => p.name.includes(name));
  const white = mat('#f2f3ee', { roughness: 0.55 });
  const navy = mat('#16294d');

  // White cable-stayed pedestrian bridge over Thunder Avenue at the James
  // University Center, with its circular T sign and Christmas string lights.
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
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, 31, 10), white);
    mast.position.set(0, 14.5, -14);
    mast.castShadow = true;
    bridge.add(mast);
    const cableMat = new THREE.LineBasicMaterial({ color: '#eef2f0' });
    for (let i = 0; i < 9; i += 1) {
      const z = -40 + i * 10;
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 29.4, -14), new THREE.Vector3(0, 7.6, z),
      ]);
      bridge.add(new THREE.Line(geo, cableMat));
    }
    const sign = makeLabel('T', '#16294d', 7);
    sign.position.set(3.4, 10.5, -14);
    bridge.add(sign);
    const bridgeY = heightAt(uc.x + 8, uc.z + 58) - 0.1;
    bridge.position.set(uc.x + 8, bridgeY, uc.z + 72);
    bridge.userData.noDrape = true;
    tag(bridge, 'bridge');
    scene.add(bridge);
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
    ) - 0.05, uc.z + 42);
    pergola.userData.noDrape = true;
    tag(pergola, 'pergola');
    scene.add(pergola);
    addTree(scene, uc.x - 34, uc.z + 52, 2.1, true);
    addTree(scene, uc.x + 38, uc.z + 52, 1.9, true);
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
    for (let i = 0; i < 6; i += 1) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(20 - i * 0.9, 0.34, 1.15), mat('#b9b4a6'));
      step.position.set(0, 0.18 + i * 0.34, 4.6 - i * 0.82);
      portico.add(step);
    }
    const porticoY = terrainRange([
      [furth.x - 11, furth.z + 17], [furth.x + 11, furth.z + 17],
      [furth.x - 11, furth.z + 21.6], [furth.x + 11, furth.z + 21.6],
    ]).min - 0.05;
    portico.position.set(furth.x, porticoY, furth.z + 17);
    portico.userData.noDrape = true;
    tag(portico, 'portico');
    scene.add(portico);
    for (let i = 0; i < 3; i += 1) {
      stringLights(scene,
        new THREE.Vector3(furth.x - 8.4 + i * 5.6, porticoY + 10.8, furth.z + 17.8),
        new THREE.Vector3(furth.x - 2.8 + i * 5.6, porticoY + 10.8, furth.z + 17.8), 1.1, 9);
    }
  }

  // Zollner Stadium: navy end zones with THUNDER, stands, floodlights, fence.
  const stadium = place('Fred Zollner Athletic Stadium');
  if (stadium) {
    for (const side of [-1, 1]) {
      addDrapedPlane(scene, 44, 11, stadium.x + side * 26, stadium.z - side * 26,
        navy, 0.07, 0.72, 'endzone');
      const word = makeLabel('THUNDER', '#ffffff', 26);
      word.position.set(stadium.x + side * 26, 2.2, stadium.z - side * 26);
      scene.add(word);
      const standCx = stadium.x + side * 23; const standCz = stadium.z + side * 23;
      const axisX = Math.cos(0.72); const axisZ = -Math.sin(0.72);
      const standRange = terrainRange([
        [standCx - axisX * 39, standCz - axisZ * 39],
        [standCx + axisX * 39, standCz + axisZ * 39],
      ]);
      const standH = (side > 0 ? 6.5 : 4) + (standRange.max - standRange.min);
      const stand = new THREE.Mesh(new THREE.BoxGeometry(78, standH, 6), mat('#2e5fa3'));
      stand.rotation.y = 0.72;
      stand.position.set(standCx, standRange.min - 0.1 + standH / 2, standCz);
      stand.userData.noDrape = true;
      tag(stand, 'stadiumStand');
      stand.castShadow = true;
      scene.add(stand);
      for (let row = 0; row < 5; row += 1) {
        const bench = new THREE.Mesh(new THREE.BoxGeometry(76, 0.35, 1.1), mat('#aeb8ba'));
        bench.rotation.y = 0.72;
        bench.position.set(
          stadium.x + side * (19.5 + row * 1.15),
          standRange.min - 0.1 + 1 + row * 1.05,
          stadium.z + side * (19.5 + row * 1.15),
        );
        bench.userData.noDrape = true;
        tag(bench, 'stadiumBench');
        scene.add(bench);
      }
    }
    for (const [dx, dz] of [[-40, -40], [40, -40], [-40, 40], [40, 40]]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 24, 8), mat('#39444a'));
      pole.position.set(stadium.x + dx, 12, stadium.z + dz);
      scene.add(pole);
      const head = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.9, 0.5),
        mat('#fff3cf', { emissive: '#c9a24d', emissiveIntensity: 0.85 }));
      head.position.set(stadium.x + dx, 24.6, stadium.z + dz);
      head.lookAt(stadium.x, 18, stadium.z);
      scene.add(head);
    }
  }

  // Barrel roofs: Thunder Ice Arena (beige) and ARC/Thunderdome (cream).
  for (const [name, color] of [['Thunder Ice Arena', '#cfc4ae'], ['Athletic and Recreation Center', '#e3ddcb']]) {
    const p = place(name);
    if (!p) continue;
    const radius = Math.min(30, Math.min(p.w, p.d) * 0.5);
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, Math.min(95, Math.max(p.w, p.d) * 0.92), 22, 1, false, 0, Math.PI),
      mat(color, { roughness: 0.65, side: THREE.DoubleSide }),
    );
    barrel.rotation.z = Math.PI / 2;
    barrel.rotation.y = p.d > p.w ? Math.PI / 2 : 0;
    barrel.position.set(p.x, buildingTopY(name) - radius * 0.72, p.z);
    barrel.userData.noDrape = true;
    tag(barrel, 'barrelRoof');
    barrel.castShadow = true;
    scene.add(barrel);
  }

  // Quad fountain, water tower, decorated quad trees.
  for (const feature of CAMPUS_FEATURES) {
    if (feature.kind === 'fountain') {
      const basin = new THREE.Mesh(new THREE.CylinderGeometry(6, 6.6, 1.9, 22), mat('#9aa5a2'));
      basin.position.set(feature.x, 0.15, feature.z);
      tag(basin, 'fountainBasin');
      scene.add(basin);
      addCollider(feature.x, feature.z, 7.0);
      const water = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.5, 0.3, 22),
        mat('#6fa3b5', { roughness: 0.18, metalness: 0.12 }));
      water.position.set(feature.x, 1.15, feature.z);
      scene.add(water);
      const jet = new THREE.Mesh(new THREE.ConeGeometry(1.1, 4.6, 10),
        mat('#cfe6ee', { transparent: true, opacity: 0.72 }));
      jet.position.set(feature.x, 3.4, feature.z);
      scene.add(jet);
      addTree(scene, feature.x - 16, feature.z + 12, 2.0, true);
      addTree(scene, feature.x + 16, feature.z + 12, 1.8, true);
    }
    if (feature.kind === 'water_tower') {
      const tower = new THREE.Group();
      for (const [dx, dz] of [[-4.5, -4.5], [4.5, -4.5], [-4.5, 4.5], [4.5, 4.5]]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 35.5, 7), mat('#8b979c'));
        leg.position.set(dx, 16.25, dz);
        tower.add(leg);
      }
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(9, 7.4, 11, 20), white);
      tank.position.y = 39.5;
      tank.castShadow = true;
      tower.add(tank);
      const capTop = new THREE.Mesh(new THREE.ConeGeometry(9.3, 3.6, 20), white);
      capTop.position.y = 46.8;
      tower.add(capTop);
      const tSign = makeLabel('T', '#16294d', 8.5);
      tSign.position.set(0, 39.5, 9.4);
      tower.add(tSign);
      tower.position.set(feature.x, terrainRange([
        [feature.x - 4.5, feature.z - 4.5], [feature.x + 4.5, feature.z - 4.5],
        [feature.x - 4.5, feature.z + 4.5], [feature.x + 4.5, feature.z + 4.5],
      ]).min - 0.05, feature.z);
      tower.userData.noDrape = true;
      tag(tower, 'waterTower');
      scene.add(tower);
    }
  }

  // Hedges along the academic-core footways and a snowman by the quad.
  const hedgeMat = mat('#33523c', { flatShading: true });
  let hedgeCount = 0;
  for (const road of CAMPUS_ROADS) {
    if (road.cls !== 'footway' || hedgeCount > 90) continue;
    const [ax, az] = road.points[0];
    if (Math.hypot(ax - 330, az + 190) > 190) continue;
    for (let i = 1; i < road.points.length && hedgeCount <= 90; i += 1) {
      const [x0, z0] = road.points[i - 1]; const [x1, z1] = road.points[i];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 14) continue;
      const angle = Math.atan2(x1 - x0, z1 - z0);
      const hx = (x0 + x1) / 2 + Math.cos(angle) * 2.2;
      const hz = (z0 + z1) / 2 - Math.sin(angle) * 2.2;
      if (inAnyBuilding(hx, hz) || roadEdgeDistance(hx, hz) < 0) continue;
      const hedgeLen = Math.min(len, 26);
      const hedgeRange = terrainRange([
        [hx - Math.sin(angle) * hedgeLen / 2, hz - Math.cos(angle) * hedgeLen / 2],
        [hx + Math.sin(angle) * hedgeLen / 2, hz + Math.cos(angle) * hedgeLen / 2],
      ]);
      const hedgeH = 1.05 + (hedgeRange.max - hedgeRange.min);
      const hedge = new THREE.Mesh(new THREE.BoxGeometry(1.1, hedgeH, hedgeLen), hedgeMat);
      hedge.position.set(hx, hedgeRange.min - 0.05 + hedgeH / 2, hz);
      hedge.rotation.y = angle;
      hedge.userData.noDrape = true;
      tag(hedge, 'hedge');
      hedge.castShadow = true;
      scene.add(hedge);
      for (let s = -0.4; s <= 0.41; s += 0.2) {
        addCollider(hedge.position.x + Math.sin(angle) * Math.min(len, 26) * s,
          hedge.position.z + Math.cos(angle) * Math.min(len, 26) * s, 0.85);
      }
      hedgeCount += 1;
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
    snowman.position.set(quad.x - 24, heightAt(quad.x - 24, quad.z + 34) - 0.02, quad.z + 34);
    snowman.userData.noDrape = true;
    tag(snowman, 'snowman');
    scene.add(snowman);
    addCollider(quad.x - 24, quad.z + 34, 1.3);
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

  // ----- building facades, trim, roofs, foundation shrubs -----
  const spoutSeen = new Set();
  BUILDINGS.forEach((building, bi) => {
    const baseY = buildingBaseY(building);
    const height = buildingHeight(building);
    const p = PALETTES[building.cat] || PALETTES[''];
    const roofOverride = ROOF_OVERRIDES.find(([n]) => building.name.includes(n));
    const roofColor = roofOverride ? roofOverride[1] : p.roof;
    const pitched = roofOverride ? roofOverride[2] === 'pitched' : PITCHED.has(building.cat);
    const glassy = building.name.includes('Best Hall') || building.name.includes('Bock Center')
      || building.name.includes('Steel Dynamics Inc. Center');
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
      } else {
        dBox(scene, 'roofParapet', mx, baseY + height + 0.3, mz,
          0.34, 0.62, len, yaw, roofColor);
      }
      // Raised window units with frames, mullions and sills (lit/unlit mix).
      if (!glassy && height >= 6.5 && len >= 11) {
        const n = Math.max(1, Math.floor((len - 4) / 6.5));
        for (let k = 0; k < n; k += 1) {
          const t = (k + 0.5) / n;
          const wx = ax + (bx - ax) * t; const wz = az + (bz - az) * t;
          for (let fy = 3.15, floor = 0; fy < height - 1.15 && floor < 4; fy += 3.6, floor += 1) {
            const px = wx + nx * 0.09; const pz = wz + nz * 0.09;
            if (heightAt(px, pz) > baseY + fy - 1.25) continue; // buried on uphill side
            const lit = hash01(Math.round(wx), Math.round(wz), floor) < 0.38;
            dBox(scene, 'windowFrames', px, baseY + fy, pz, 0.12, 2.16, 1.56, yaw, CREAM);
            dBox(scene, lit ? 'windowsLit' : 'windowsUnlit',
              wx + nx * 0.17, baseY + fy, wz + nz * 0.17, 0.1, 1.92, 1.32, yaw,
              lit ? ['#ffd88a', '#ffc46b', '#ffe9b0'][Math.floor(hash01(wx, wz, 9) * 3)]
                : ['#2e4552', '#3a5566', '#24363f'][Math.floor(hash01(wx, wz, 7) * 3)],
              lit ? 'glow' : 'glass');
            dBox(scene, 'windowMullions', wx + nx * 0.23, baseY + fy, wz + nz * 0.23,
              0.05, 1.92, 0.09, yaw, '#e8e0cc');
            dBox(scene, 'windowMullions', wx + nx * 0.23, baseY + fy, wz + nz * 0.23,
              0.05, 0.09, 1.32, yaw, '#e8e0cc');
            dBox(scene, 'windowSills', wx + nx * 0.16, baseY + fy - 1.16, wz + nz * 0.16,
              0.3, 0.15, 1.78, yaw, '#d9cfb6');
          }
        }
      }
      // Foundation shrubs along longer walls.
      if (len >= 14) {
        const n = Math.floor(len / 9.5);
        for (let k = 0; k < n; k += 1) {
          const t = (k + 0.5) / n;
          const sx = ax + (bx - ax) * t + nx * 2.15;
          const sz = az + (bz - az) * t + nz * 2.15;
          if (inBuildingFast(sx, sz) || roadEdgeDistance(sx, sz) < 0.7) continue;
          if (!clearOfLand(sx, sz, ['parking', 'water', 'pitch', 'stadium'])) continue;
          const r = 1.5 + hash01(sx, sz) * 1.1;
          const gy = heightAt(sx, sz);
          dAdd(scene, 'foundationShrubs', 'sphere', 'std', sx, gy + r * 0.32, sz,
            r * 1.25, r * 0.85, r * 1.25, yawQuat(hash01(sz, sx) * 3),
            GREENS[Math.floor(hash01(sx, sz, 3) * GREENS.length)], gy - 0.06);
          if (hash01(sx, sz, 5) < 0.65) {
            dAdd(scene, 'shrubSnowCaps', 'sphere', 'std', sx, gy + r * 0.62, sz,
              r * 0.95, r * 0.34, r * 0.95, yawQuat(0), '#eef3f1');
          }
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
          yawQuat(hash01(bi, 8) * 3), '#eef3f1');
      }
    } else if (pitched && area > 300) {
      for (const s of [-0.18, 0.18]) {
        const vx = cx + s * (maxX - minX); const vz = cz;
        if (!pointInPoly(vx, vz, building.poly)) continue;
        dAdd(scene, 'roofVents', 'cyl', 'metal', vx, baseY + height + 4.3, vz,
          0.4, 2.1, 0.4, yawQuat(0), '#8b9494');
      }
    }
  });

  // ----- entrances: wreaths, sconces, planters, racks, signs, benches -----
  ENTRANCES.forEach((e, ei) => {
    const yaw = Math.atan2(e.outX, e.outZ);
    const sideX = e.outZ; const sideZ = -e.outX;
    const at = (side, out) => [e.x + sideX * side + e.outX * out, e.z + sideZ * side + e.outZ * out];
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
      if (!inBuildingFast(px, pz) && roadEdgeDistance(px, pz) > -0.4) {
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
      for (let k = 0; k < 3; k += 1) {
        const bx = rx + sideX * k * 0.95; const bz = rz + sideZ * k * 0.95;
        dAdd(scene, 'bikeRacks', 'torus', 'metal', bx, heightAt(bx, bz) + 0.42, bz,
          0.95, 0.95, 0.55, yawQuat(yaw + Math.PI / 2), '#8b979c', heightAt(bx, bz) - 0.05);
      }
    }
    const [gx, gz] = at(-5.8, 3.4);
    if (!inBuildingFast(gx, gz) && roadEdgeDistance(gx, gz) > 0.3) {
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
        dAdd(scene, 'trashBins', 'cyl', 'metal', tx, heightAt(tx, tz) + 0.42, tz,
          0.62, 0.9, 0.62, yawQuat(0), '#2e4a3a', heightAt(tx, tz) - 0.03);
      }
    }
  });

  // ----- roads: curbs, path edges, drains, manholes, reflectors, signs -----
  const streets = CAMPUS_ROADS.filter((r) => ['primary', 'residential', 'tertiary'].includes(r.cls));
  for (const road of CAMPUS_ROADS) {
    if (road.subtype === 'rail') continue;
    if (road.cls === 'footway') {
      if (road.width < 1.6) continue;
      for (const side of [-1, 1]) {
        walkRoad(road.points, 6, side * (road.width / 2 + 0.1), (x, z, angle) => {
          if (inBuildingFast(x, z) || roadEdgeDistance(x, z) < -0.25) return;
          if (!clearOfLand(x, z, ['parking'])) return;
          dGroundBox(scene, 'pathEdges', x, z, 0.2, 0.08, 6.1, angle,
            hash01(x, z) > 0.5 ? '#a89f8d' : '#9c937f', 'std', -0.015);
        });
      }
      continue;
    }
    if (road.width < 6) continue;
    for (const side of [-1, 1]) {
      walkRoad(road.points, 6, side * (road.width / 2 + 0.24), (x, z, angle) => {
        if (inBuildingFast(x, z) || roadEdgeDistance(x, z) < -0.05) return;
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
        const gy = heightAt(x, z);
        dAdd(scene, 'speedSignPosts', 'cyl', 'metal', x, gy + 1.5, z,
          0.13, 3.1, 0.13, yawQuat(0), '#5c666b', gy - 0.04);
        dBox(scene, 'speedLimitSigns', x, gy + 2.85, z, 1.05, 1.35, 0.07, angle, '#f2f3ee');
        for (const f of [-1, 1]) {
          dBox(scene, 'speedLimitSignStripes', x + Math.sin(angle) * 0.05 * f, gy + 3.28,
            z + Math.cos(angle) * 0.05 * f, 1.05, 0.3, 0.04, angle, '#20262b');
        }
        addCollider(x, z, 0.32);
      });
    }
  }
  // Stop bars at the footway crossings found by addRoads.
  for (const [x, z, angle, width] of CROSSINGS) {
    for (const s of [-1, 1]) {
      const bx = x + Math.sin(angle) * s * (width / 2 + 1.1) + Math.cos(angle) * s * width * 0.22;
      const bz = z + Math.cos(angle) * s * (width / 2 + 1.1) - Math.sin(angle) * s * width * 0.22;
      dGroundBox(scene, 'stopBars', bx, bz, width * 0.42, 0.05, 0.55, angle, '#eef0e2', 'paint', 0.065);
    }
  }
  // Street intersections: OSM ways split at nodes, so intersections are
  // shared polyline points where differently-named streets meet.
  const nodes = new Map();
  for (const road of streets) {
    road.points.forEach(([x, z], i) => {
      const key = `${Math.round(x * 2)},${Math.round(z * 2)}`;
      if (!nodes.has(key)) nodes.set(key, { x, z, arms: [] });
      const prev = road.points[i - 1]; const next = road.points[i + 1];
      for (const other of [prev, next]) {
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
    if (inBuildingFast(node.x, node.z)) continue;
    if (intersections.some(([px, pz]) => Math.hypot(px - node.x, pz - node.z) < 30)) continue;
    // Dedupe arms pointing the same way (split ways of one street).
    const arms = [];
    for (const arm of node.arms) {
      if (!arms.some((a) => a.dx * arm.dx + a.dz * arm.dz > 0.92)) arms.push(arm);
    }
    if (arms.length < 3) continue;
    intersections.push([node.x, node.z, arms]);
    if (intersections.length >= 36) break;
  }
  for (const [x, z, arms] of intersections) {
    const maxOther = Math.max(...arms.map((a) => a.width));
    for (const arm of arms) {
      const angle = Math.atan2(arm.dx, arm.dz);
      const cxp = x + arm.dx * (maxOther / 2 + 2.6);
      const czp = z + arm.dz * (maxOther / 2 + 2.6);
      const n = Math.floor(arm.width / 1.7);
      for (let k = 0; k < n; k += 1) {
        const off = -arm.width / 2 + 1.2 + k * 1.7;
        const sx = cxp + Math.cos(angle) * off;
        const sz = czp - Math.sin(angle) * off;
        if (inBuildingFast(sx, sz)) continue;
        dGroundBox(scene, 'intersectionCrosswalkStripes', sx, sz,
          0.85, 0.05, 3.1, angle, '#eef0e2', 'paint', 0.07);
      }
      const bx = x + arm.dx * (maxOther / 2 + 5.4) + Math.cos(angle) * arm.width * 0.22;
      const bz = z + arm.dz * (maxOther / 2 + 5.4) - Math.sin(angle) * arm.width * 0.22;
      dGroundBox(scene, 'stopBars', bx, bz, arm.width * 0.42, 0.05, 0.55, angle, '#eef0e2', 'paint', 0.065);
    }
    // One stop sign on a clear corner.
    for (let k = 0; k < 8; k += 1) {
      const a = (k / 8) * Math.PI * 2 + 0.4;
      const px = x + Math.cos(a) * (maxOther / 2 + 2.2);
      const pz = z + Math.sin(a) * (maxOther / 2 + 2.2);
      if (inBuildingFast(px, pz) || roadEdgeDistance(px, pz) < 0.35) continue;
      const gy = heightAt(px, pz);
      const face = Math.atan2(x - px, z - pz);
      dAdd(scene, 'stopSignPosts', 'cyl', 'metal', px, gy + 1.55, pz,
        0.13, 3.2, 0.13, yawQuat(0), '#5c666b', gy - 0.04);
      dAdd(scene, 'stopSigns', 'oct', 'std', px, gy + 3.15, pz,
        1.55, 1.55, 0.09, yawQuat(face), '#b3232a');
      dAdd(scene, 'stopSignFaces', 'oct', 'paint', px + Math.sin(face) * 0.06, gy + 3.15,
        pz + Math.cos(face) * 0.06, 1.18, 1.18, 0.04, yawQuat(face), '#f2f3ee');
      addCollider(px, pz, 0.32);
      break;
    }
  }

  // ----- parking: wheel stops, accessible stalls, lot lights, curbs -----
  const spots = parkingSpots(null, 1);
  for (const [x, z, heading] of spots) {
    const wx = x + Math.sin(heading) * 2.62; const wz = z + Math.cos(heading) * 2.62;
    dGroundBox(scene, 'parkingWheelStops', wx, wz, 1.7, 0.17, 0.24, heading, '#b9b4a6', 'std', 0.03);
  }
  const accessibleSeen = new Set();
  for (const e of ENTRANCES) {
    let best = null;
    for (const [x, z, heading] of spots) {
      const d = Math.hypot(x - e.x, z - e.z);
      if (d < 95 && (!best || d < best.d)) best = { d, x, z, heading };
    }
    if (!best) continue;
    const key = `${best.x},${best.z}`;
    if (accessibleSeen.has(key)) continue;
    accessibleSeen.add(key);
    dGroundBox(scene, 'accessibleStalls', best.x, best.z, 2.7, 0.05, 4.9,
      best.heading, '#2e5fa3', 'paint', 0.045);
    dGroundBox(scene, 'accessibleStallSymbols', best.x, best.z, 0.9, 0.05, 1.3,
      best.heading, '#f2f3ee', 'paint', 0.075);
  }
  for (const land of CAMPUS_LAND.filter((l) => l.kind === 'parking')) {
    for (let i = 0, j = land.poly.length - 1; i < land.poly.length; j = i, i += 1) {
      const [ax, az] = land.poly[j]; const [bx, bz] = land.poly[i];
      dSegment(scene, 'parkingCurbs', ax, az, bx, bz, 0.32, 0.17, '#a9aca4', 'std', -0.02);
    }
    const [minX, maxX, minZ, maxZ] = polyBBox(land.poly);
    for (let x = minX + 23; x < maxX; x += 46) {
      for (let z = minZ + 23; z < maxZ; z += 46) {
        if (!pointInPoly(x, z, land.poly) || inBuildingFast(x, z)) continue;
        const gy = heightAt(x, z);
        dAdd(scene, 'parkingLightPoles', 'cyl', 'metal', x, gy + 3.7, z,
          0.22, 7.5, 0.22, yawQuat(0), '#39444a', gy - 0.04);
        dBox(scene, 'parkingLightArms', x, gy + 7.45, z, 2.6, 0.14, 0.14, hash01(x, z) * 3, '#39444a', 'metal');
        for (const s of [-1.15, 1.15]) {
          dAdd(scene, 'parkingLightHeads', 'sphere', 'glow', x + s, gy + 7.35, z,
            0.5, 0.36, 0.5, yawQuat(0), '#ffe4aa');
        }
        addCollider(x, z, 0.42);
      }
    }
  }

  // ----- vegetation & ground variation -----
  for (const [x, z] of (PLACEMENT ? PLACEMENT.trees : [])) {
    dAdd(scene, 'treeMulchRings', 'disc', 'paint', x, heightAt(x, z) + 0.025, z,
      4.4, 1, 4.4, slopeQuaternion(x, z, 0), '#6b5138', heightAt(x, z) + 0.025);
  }
  (PLACEMENT ? PLACEMENT.trees : []).forEach(([x, z], i) => {
    if (hash01(i, 21) > 0.45) return;
    const a = hash01(i, 22) * Math.PI * 2;
    const sx = x + Math.cos(a) * 2.9; const sz = z + Math.sin(a) * 2.9;
    if (inBuildingFast(sx, sz) || roadEdgeDistance(sx, sz) < 0.5) return;
    if (!clearOfLand(sx, sz, ['parking', 'water', 'pitch', 'stadium'])) return;
    const r = 1.1 + hash01(i, 23) * 0.9;
    const gy = heightAt(sx, sz);
    dAdd(scene, 'treeShrubs', 'sphere', 'std', sx, gy + r * 0.34, sz,
      r * 1.3, r * 0.9, r * 1.3, yawQuat(a), GREENS[i % GREENS.length], gy - 0.06);
  });
  // Grass-tone patches: green variation only, never bare/snow ground.
  const landBoxes = CAMPUS_LAND.map((l) => ({ kind: l.kind, poly: l.poly, box: polyBBox(l.poly) }));
  const onExcludedLand = (x, z) => landBoxes.some(({ kind, poly, box }) => (
    ['parking', 'water', 'pitch', 'stadium', 'bunker'].includes(kind)
    && x >= box[0] && x <= box[1] && z >= box[2] && z <= box[3] && pointInPoly(x, z, poly)
  ));
  let seed = 987654321;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let patches = 0;
  for (let attempt = 0; attempt < 3200 && patches < 950; attempt += 1) {
    const x = (rand() * 2 - 1) * (GAME_CONFIG.world.boundary - 12);
    const z = (rand() * 2 - 1) * (GAME_CONFIG.world.depthBoundary - 12);
    if (inBuildingFast(x, z) || roadEdgeDistance(x, z) < 1.3 || onExcludedLand(x, z)) continue;
    const r = 3.5 + rand() * 6;
    dAdd(scene, 'grassPatches', 'disc', 'paint', x, heightAt(x, z) + 0.012, z,
      r, 1, r * (0.55 + rand() * 0.5), slopeQuaternion(x, z, rand() * 3),
      ['#5d7d4a', '#71915a', '#54744a', '#67854f', '#7a9a5e'][Math.floor(rand() * 5)],
      heightAt(x, z) + 0.012);
    patches += 1;
  }
  // Ornamental pines flanking the quad allée.
  const fountain = CAMPUS_FEATURES.find((f) => f.kind === 'fountain');
  if (fountain) {
    for (let dx = -62; dx <= 72; dx += 15) {
      for (const side of [-1, 1]) {
        const x = fountain.x + dx; const z = fountain.z + side * 6.8;
        if (inBuildingFast(x, z) || roadEdgeDistance(x, z) < 0.4) continue;
        const gy = heightAt(x, z);
        dAdd(scene, 'ornamentalPineTrunks', 'cyl', 'std', x, gy + 0.55, z,
          0.34, 1.2, 0.34, yawQuat(0), '#5d4632', gy - 0.04);
        dAdd(scene, 'ornamentalPines', 'cone', 'std', x, gy + 2.9, z,
          2.5, 4.4, 2.5, yawQuat(hash01(x, z) * 3), GREENS[Math.floor(hash01(x, z, 2) * GREENS.length)]);
        dAdd(scene, 'ornamentalPineSnow', 'cone', 'std', x, gy + 4.35, z,
          1.25, 1.9, 1.25, yawQuat(0), '#e8f0ec');
        addCollider(x, z, 0.55);
      }
    }
    // Fountain benches, rim lights and upper tier.
    for (let k = 0; k < 6; k += 1) {
      const a = (k / 6) * Math.PI * 2 + 0.3;
      const bx = fountain.x + Math.cos(a) * 10; const bz = fountain.z + Math.sin(a) * 10;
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
      dAdd(scene, 'fountainRimLights', 'sphere', 'glow',
        fountain.x + Math.cos(a) * 6.1, fgy + 1.35, fountain.z + Math.sin(a) * 6.1,
        0.3, 0.3, 0.3, yawQuat(0), '#ffd88a');
    }
    dAdd(scene, 'fountainTierStem', 'cyl', 'std', fountain.x, fgy + 1.9, fountain.z,
      0.85, 2.2, 0.85, yawQuat(0), '#9aa5a2');
    dAdd(scene, 'fountainTierBowl', 'cyl', 'std', fountain.x, fgy + 3.05, fountain.z,
      4.4, 0.42, 4.4, yawQuat(0), '#aab5b2');
    dAdd(scene, 'fountainTierIce', 'disc', 'paint', fountain.x, fgy + 3.3, fountain.z,
      3.9, 1, 3.9, yawQuat(0), '#cfe6ee');
  }

  // ----- lamps: twin heads, base collars, wreath berries, string lights -----
  let bannerSeen = 0;
  LAMP_POSITIONS.forEach(([x, z, angle, name]) => {
    const gy = heightAt(x, z);
    dAdd(scene, 'lampBaseCollars', 'cyl', 'metal', x, gy + 0.24, z,
      0.64, 0.56, 0.64, yawQuat(0), '#28343a', gy - 0.04);
    dBox(scene, 'lampArms', x, gy + 6.08, z, 2.7, 0.13, 0.13, angle, '#28343a', 'metal');
    for (const s of [-1.3, 1.3]) {
      dAdd(scene, 'lampTwinHeads', 'sphere', 'glow',
        x + Math.cos(angle) * s, gy + 6.02, z - Math.sin(angle) * s,
        0.44, 0.44, 0.44, yawQuat(0), '#ffe4aa');
    }
    if (name && bannerSeen < 46
      && ['West Maumee Street', 'University Avenue', 'Park Avenue', 'College Street'].includes(name)) {
      bannerSeen += 1;
      for (let k = 0; k < 7; k += 1) {
        const t = (k / 7) * Math.PI * 2;
        const lx = Math.cos(t) * 0.55; const lz = 0.2;
        dAdd(scene, 'wreathBerries', 'sphere', 'std',
          x + lx * Math.cos(angle) + lz * Math.sin(angle), gy + 3.1 + Math.sin(t) * 0.55,
          z - lx * Math.sin(angle) + lz * Math.cos(angle),
          0.15, 0.15, 0.15, yawQuat(0), '#c23b47');
      }
    }
  });
  const bulbColors = ['#ffd66b', '#ec6e62', '#7bbbd0', '#9be15d'];
  let spans = 0;
  for (let i = 1; i < LAMP_POSITIONS.length && spans < 70; i += 1) {
    const [ax, az, , aName] = LAMP_POSITIONS[i - 1];
    const [bx, bz, , bName] = LAMP_POSITIONS[i];
    if (!aName || aName !== bName) continue;
    const dist = Math.hypot(bx - ax, bz - az);
    if (dist < 20 || dist > 48) continue;
    spans += 1;
    for (let k = 1; k < 10; k += 1) {
      const t = k / 10;
      const x = ax + (bx - ax) * t; const z = az + (bz - az) * t;
      const y = (heightAt(ax, az) + (heightAt(bx, bz) - heightAt(ax, az)) * t)
        + 6.0 - Math.sin(t * Math.PI) * 1.25;
      dAdd(scene, 'lampStringBulbs', 'sphere', 'glow', x, y, z,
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
      dAdd(scene, 'bridgeLampHeads', 'sphere', 'glow', uc.x + 8 + side, bridgeY + 10.85,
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
    const A = [Math.cos(0.72), -Math.sin(0.72)];
    const B = [Math.sin(0.72), Math.cos(0.72)];
    for (let t = -32; t <= 32; t += 8) {
      const cxp = stadium.x + A[0] * t; const czp = stadium.z + A[1] * t;
      dSegment(scene, 'stadiumYardLines', cxp - B[0] * 21, czp - B[1] * 21,
        cxp + B[0] * 21, czp + B[1] * 21, 0.3, 0.05, '#eef0e2', 'paint', 0.075);
    }
    for (let t = -36; t <= 36; t += 4) {
      for (const s of [-6, 6]) {
        const cxp = stadium.x + A[0] * t + B[0] * s;
        const czp = stadium.z + A[1] * t + B[1] * s;
        dSegment(scene, 'stadiumHashMarks', cxp - A[0] * 0.8, czp - A[1] * 0.8,
          cxp + A[0] * 0.8, czp + A[1] * 0.8, 0.26, 0.05, '#eef0e2', 'paint', 0.075);
      }
    }
    for (const s of [-1, 1]) {
      const gx = stadium.x + A[0] * 40 * s; const gz = stadium.z + A[1] * 40 * s;
      const gy = heightAt(gx, gz);
      dBeam(scene, 'goalPosts', gx, gy, gz, gx, gy + 3.1, gz, 0.14, '#e8c766');
      dBeam(scene, 'goalPosts', gx - B[0] * 2.9, gy + 3.1, gz - B[1] * 2.9,
        gx + B[0] * 2.9, gy + 3.1, gz + B[1] * 2.9, 0.11, '#e8c766');
      for (const u of [-2.9, 2.9]) {
        dBeam(scene, 'goalPosts', gx + B[0] * u, gy + 3.1, gz + B[1] * u,
          gx + B[0] * u, gy + 6.4, gz + B[1] * u, 0.1, '#e8c766');
      }
    }
  }
  for (const feature of CAMPUS_FEATURES) {
    if (feature.kind !== 'water_tower') continue;
    const baseY = terrainRange([
      [feature.x - 4.5, feature.z - 4.5], [feature.x + 4.5, feature.z - 4.5],
      [feature.x - 4.5, feature.z + 4.5], [feature.x + 4.5, feature.z + 4.5],
    ]).min - 0.05;
    const legs = [[-4.5, -4.5], [4.5, -4.5], [4.5, 4.5], [-4.5, 4.5]];
    for (let f = 0; f < 4; f += 1) {
      const [ax, az] = legs[f]; const [bx, bz] = legs[(f + 1) % 4];
      for (const [y0, y1] of [[0.6, 17], [17, 33.5]]) {
        dBeam(scene, 'waterTowerBraces', feature.x + ax, baseY + y0, feature.z + az,
          feature.x + bx, baseY + y1, feature.z + bz, 0.09, '#8b979c');
        dBeam(scene, 'waterTowerBraces', feature.x + bx, baseY + y0, feature.z + bz,
          feature.x + ax, baseY + y1, feature.z + az, 0.09, '#8b979c');
      }
    }
    for (const s of [-0.45, 0.45]) {
      dBeam(scene, 'waterTowerLadder', feature.x + s, baseY + 0.4, feature.z + 4.95,
        feature.x + s, baseY + 34, feature.z + 4.95, 0.06, '#6a7276');
    }
    for (let y = 1.6; y < 34; y += 2.2) {
      dBox(scene, 'waterTowerLadderRungs', feature.x, baseY + y, feature.z + 4.95,
        0.95, 0.09, 0.09, 0, '#6a7276', 'metal');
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
  const tennis = place('Ryan Tennis Center');
  if (tennis) {
    for (let i = 0; i < 6; i += 1) {
      const x = tennis.x - 27.5 + i * 11;
      for (const s of [-4.1, 4.1]) {
        dSegment(scene, 'tennisDetailLines', x + s, tennis.z - 10.2, x + s, tennis.z + 10.2,
          0.22, 0.05, '#eef0e2', 'paint', 0.078);
      }
      for (const s of [-6.4, 6.4]) {
        dSegment(scene, 'tennisDetailLines', x - 4.1, tennis.z + s, x + 4.1, tennis.z + s,
          0.22, 0.05, '#eef0e2', 'paint', 0.078);
      }
      dSegment(scene, 'tennisDetailLines', x, tennis.z - 6.4, x, tennis.z + 6.4,
        0.2, 0.05, '#eef0e2', 'paint', 0.078);
      for (const s of [-5, 5]) {
        const gy = heightAt(x + s, tennis.z);
        dAdd(scene, 'tennisNetPosts', 'cyl', 'metal', x + s, gy + 0.55, tennis.z,
          0.16, 1.25, 0.16, yawQuat(0), '#20303a', gy - 0.04);
      }
      dBox(scene, 'tennisNetTapes', x, heightAt(x, tennis.z) + 1.16, tennis.z,
        10, 0.1, 0.15, 0, '#f2f3ee');
    }
  }
  const jannen = place('Jannen Field');
  if (jannen) {
    for (const s of [-1, 1]) {
      dSegment(scene, 'baseballFoulLines', jannen.x, jannen.z + 17,
        jannen.x + s * 44, jannen.z - 27, 0.3, 0.05, '#eef0e2', 'paint', 0.07);
      const dx = jannen.x + s * 17; const dz = jannen.z + 13;
      dBox(scene, 'dugoutSnowRoofs', dx, heightAt(dx, dz) + 2.82, dz,
        11.3, 0.18, 3.3, s * 0.7, '#eef3f1');
    }
    for (const [bx, bz] of [[0, 17], [13.4, 3.6], [0, -9.8], [-13.4, 3.6]]) {
      dGroundBox(scene, 'baseballBases', jannen.x + bx, jannen.z + bz,
        0.62, 0.14, 0.62, 0.78, '#f2f3ee', 'std', 0.055);
    }
    for (const s of [-6, -3, 0, 3, 6]) {
      const gy = heightAt(jannen.x + s, jannen.z + 22.5);
      dAdd(scene, 'backstopPosts', 'cyl', 'metal', jannen.x + s, gy + 1.8, jannen.z + 22.5,
        0.14, 3.7, 0.14, yawQuat(0), '#39444a', gy - 0.04);
    }
    dBeam(scene, 'backstopRail', jannen.x - 6.4, heightAt(jannen.x, jannen.z + 22.5) + 3.6,
      jannen.z + 22.5, jannen.x + 6.4, heightAt(jannen.x, jannen.z + 22.5) + 3.6,
      jannen.z + 22.5, 0.07, '#39444a');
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
function addHeroVehicles(scene) {
  // Showcase targets snap to the nearest validated parking stall so hero
  // cars never sit on grass, a road, or inside a building.
  const candidates = parkingSpots(null, 1);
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
  for (const vehicle of HERO_VEHICLES) {
    const spots = vehicle.spots.map(resolve);
    for (const [x, z, yaw] of spots) {
      addCollider(x, z, 2.2);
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
  }
}

export function createWorld(scene) {
  PROP_COLLIDERS = [];
  DETAIL = null;
  ENTRANCES = []; LAMP_POSITIONS = []; CROSSINGS = [];
  PLACEMENT = { cars: [], hero: [], trees: [], lamps: [], signs: [], labels: [] };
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
    new THREE.MeshStandardMaterial({ map: groundTexture(), roughness: 1 }),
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
    if (['Academic', 'Administrative', 'Student Life and Dining', 'Guest Housing'].includes(place.cat)) {
      addEntrance(scene, place);
    }
  }
  addLandmarks(scene);
  addMapFeatures(scene);
  addParkingLines(scene);
  addKenneyFleet(scene);
  addHeroVehicles(scene);
  addTrees(scene);
  addLampsAndBanners(scene);
  addCampusDetail(scene);
  finalizeDetail(scene);

  for (const lot of PARKING_AREAS) {
    const label = makeLabel(lot.name.toUpperCase(), '#dfe8ea', 11);
    label.position.set(lot.x, 5.5, lot.z);
    label.visible = false;
    scene.add(label);
    locationLabels.push({ sprite: label, x: lot.x, z: lot.z, name: lot.name });
  }
  for (const place of CAMPUS_LOCATIONS) {
    if (place.kind === 'parking') continue;
    let lx = place.x; let lz = place.z;
    if (place.kind === 'building') {
      const matches = BUILDINGS.filter((b) => b.name && (b.name === place.name
        || b.name.startsWith(place.name) || place.name.startsWith(b.name)
        || b.name.includes(place.name)));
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
          if (inside) [lx, lz] = inside;
        }
      }
    }
    const label = makeLabel(place.label, '#f7dfb2', Math.max(15, Math.min(30, place.w * 0.55)));
    label.position.set(lx, (place.h || 8) + 6, lz);
    label.visible = false;
    tag(label, 'locationLabel');
    scene.add(label);
    locationLabels.push({ sprite: label, x: lx, z: lz, name: place.name });
    PLACEMENT.labels.push({ name: place.name, x: lx, z: lz });
  }

  // Brick entrance sign with gold letters and red flower bed.
  const entrySign = new THREE.Group();
  const signBase = new THREE.Mesh(new THREE.BoxGeometry(17, 3.6, 0.9), mat('#8a4f3d'));
  signBase.position.y = 1.82;
  signBase.castShadow = true;
  entrySign.add(signBase);
  const signText = makeLabel('TRINE UNIVERSITY', '#f4d489', 16);
  signText.position.set(0, 1.95, 0.8);
  entrySign.add(signText);
  const flowers = new THREE.Mesh(new THREE.BoxGeometry(17, 0.55, 1.7), mat('#a52a30'));
  flowers.position.set(0, 0.32, 1.5);
  entrySign.add(flowers);
  const signSnow = new THREE.Mesh(new THREE.BoxGeometry(17.4, 0.35, 1.2), mat('#eef3f1'));
  signSnow.position.y = 3.8;
  entrySign.add(signSnow);
  const entryY = terrainRange([
    [ENTRY_SIGN_POSITION.x - 8.5, ENTRY_SIGN_POSITION.z],
    [ENTRY_SIGN_POSITION.x + 8.5, ENTRY_SIGN_POSITION.z],
  ]).min - 0.03;
  entrySign.position.set(ENTRY_SIGN_POSITION.x, entryY, ENTRY_SIGN_POSITION.z);
  entrySign.userData.noDrape = true;
  tag(entrySign, 'entrySign');
  scene.add(entrySign);
  for (const dx of [-6, 0, 6]) addCollider(ENTRY_SIGN_POSITION.x + dx, ENTRY_SIGN_POSITION.z, 1.6);
  stringLights(scene,
    new THREE.Vector3(ENTRY_SIGN_POSITION.x - 8.5, entryY + 4.05, ENTRY_SIGN_POSITION.z + 0.8),
    new THREE.Vector3(ENTRY_SIGN_POSITION.x + 8.5, entryY + 4.05, ENTRY_SIGN_POSITION.z + 0.8), 0.9, 16);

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
    new THREE.MeshBasicMaterial({ color: '#f1c56b', side: THREE.DoubleSide, transparent: true, opacity: 0.92 }),
  );
  ring.position.set(DELIVERY_POINT.x, 0, DELIVERY_POINT.z);
  ring.userData.noDrape = true;
  tag(ring, 'deliveryRing');
  scene.add(ring);
  const goalMarker = makeLabel('DELIVERY ZONE - JAMES UNIVERSITY CENTER', '#ffdc93', 24);
  goalMarker.position.set(DELIVERY_POINT.x, 7.5, DELIVERY_POINT.z);
  scene.add(goalMarker);
  addTree(scene, DELIVERY_POINT.x + 11, DELIVERY_POINT.z + 4, 1.7, true);

  const boundaryMat = mat('#4e6e42', { transparent: true, opacity: 0.55 });
  const boundarySegments = [];
  for (const x of [-GAME_CONFIG.world.boundary, GAME_CONFIG.world.boundary]) {
    for (let z = -GAME_CONFIG.world.depthBoundary; z < GAME_CONFIG.world.depthBoundary; z += 16) {
      boundarySegments.push([x, z + 8, 1.4, 16.2]);
    }
  }
  for (const z of [-GAME_CONFIG.world.depthBoundary, GAME_CONFIG.world.depthBoundary]) {
    for (let x = -GAME_CONFIG.world.boundary; x < GAME_CONFIG.world.boundary; x += 16) {
      boundarySegments.push([x + 8, z, 16.2, 1.4]);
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
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.42 * scale), mat('#ffd66b', { emissive: '#8a5c12', emissiveIntensity: 0.65 }));
    star.position.y = 4.0 * scale;
    group.add(star);
    for (let i = 0; i < 8; i += 1) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12 * scale, 8, 8), mat(i % 2 ? '#ec6e62' : '#f3d46d', { emissive: i % 2 ? '#8c1d18' : '#9b7418', emissiveIntensity: 0.6 }));
      const angle = i * Math.PI * 0.78;
      bulb.position.set(Math.cos(angle) * (0.85 - (i % 3) * 0.12) * scale, (1.4 + (i % 4) * 0.55) * scale, Math.sin(angle) * (0.85 - (i % 3) * 0.12) * scale);
      group.add(bulb);
    }
  }
  scene.add(group);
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
  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.85, 0), mat(index % 2 ? '#74d5d4' : '#b38be8', { emissive: index % 2 ? '#1d777b' : '#50237d', emissiveIntensity: 1.1, metalness: 0.1, roughness: 0.25 }));
  crystal.position.y = 1.8;
  group.add(crystal);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.05, 8, 32), new THREE.MeshBasicMaterial({ color: '#8cdbd6', transparent: true, opacity: 0.65 }));
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 0.08;
  group.add(halo);
  scene.add(group);
  return { group, crystal };
}
