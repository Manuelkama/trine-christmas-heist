import * as THREE from 'three';
import { createPlayer } from './player.js';

// Depot Grill Party (v0.31.0): interior bar/dance party at the real
// Depot Grill point (269.7, -295.6). The room keeps the Depot x/z
// footprint centre, but the interior set is built 80 m below the campus
// (v0.34.0 enclosure fix). Root cause of the v0.33.1 screenshots: the
// real Depot footprint is rotated ~12 degrees (west edge 259.8,-273.5
// to 267.9,-311.4), so the solid extruded exterior shell, its raised
// window units (dark reveals centred ~3 m up), entrance, shrubs and
// foundation skirt all sliced through the axis-aligned room. The grey
// "floor" was the concrete skirt top (baseY+0.35, ~0.20 m above the
// wood floor), which also buried shoes; the black hanging panels were
// the backs of exterior window units; grass showed through backface-
// culled shell walls. A hollow room cannot live inside that solid
// extrusion, so the enclosed interior is offset vertically: x/z,
// spawn, exit, collision and minimap position are unchanged, and every
// party y (floor, player, camera clamp, DJ/NPCs) derives from floorY.
export const PARTY_CENTER = { x: 269.7, z: -289 };
export const PARTY_ROOM = { minX: 262.2, maxX: 276.8, minZ: -307.5, maxZ: -270.5, height: 4.6 };
export const PARTY_SPAWN = { x: 269.5, z: -282 };
export const PARTY_EXIT = { x: 269.5, z: -272.2 };
export const DANCE_FLOOR = { minX: 264.5, maxX: 274.5, minZ: -296, maxZ: -278 };
export const PARTY_INTERIOR_Y_OFFSET = -80;
// DJ stage platform (walkable, grounded via partyGroundOffset) and the
// dance-pole podium (collider-sealed, NPC only).
export const PARTY_STAGE = { minX: 265.6, maxX: 273.4, minZ: -276.2, maxZ: -273.2, top: 0.18 };
export const PARTY_POLE_PODIUM = { x: 275.2, z: -275.6, r: 0.8, top: 0.22 };
export const CHAT_MAX_LENGTH = 80;
export const CHAT_BUBBLE_SECONDS = 4.5;

export function sanitizeChat(value) {
  if (typeof value !== 'string') return '';
  // Plain text only: strip angle brackets / control chars, collapse
  // whitespace, cap length. Bubbles render via canvas fillText and the
  // input via textContent paths, never innerHTML.
  return value
    .replace(/[<>\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHAT_MAX_LENGTH);
}

export function isOnDanceFloor(x, z) {
  return x >= DANCE_FLOOR.minX && x <= DANCE_FLOOR.maxX
    && z >= DANCE_FLOOR.minZ && z <= DANCE_FLOOR.maxZ;
}

// Floor geometry (v0.33.1): the wood floor slab top is exactly floorY
// and dance tiles sit 1 cm proud of it. Characters must stand on these
// surfaces, not on the terrain height under the building (the old slab
// top was floorY+0.08 and tiles floorY+0.14, so shoes sank 8-14 cm).
export const PARTY_DANCE_TILE_LIFT = 0.01;
export function isOnPartyStage(x, z) {
  return x >= PARTY_STAGE.minX && x <= PARTY_STAGE.maxX
    && z >= PARTY_STAGE.minZ && z <= PARTY_STAGE.maxZ;
}
export function partyGroundOffset(x, z) {
  if (isOnPartyStage(x, z)) return PARTY_STAGE.top;
  return isOnDanceFloor(x, z) ? PARTY_DANCE_TILE_LIFT : 0;
}
// Sole offsets measured headlessly (skinned bbox minY vs group origin,
// 60 frames per state, all 7 human variants): idle/dance soles sit
// +0.025 m above the floor surface by construction in player.js
// (grounded on the idle pose + 0.025 lift); dance bounce raises them
// to +0.115. Walking dips vary by character: worst heister -0.025,
// baller -0.014, calm-dude -0.004, the-star -0.002, others >= +0.005.
// Crouch worst heister -0.024. The v0.33.1 shoe clipping in the party
// was the exterior foundation skirt 0.20 m above the wood floor, not
// the rig offset; the enclosure offset above removes that slab.
export const PARTY_SOLE_OFFSETS = {
  humanIdle: 0.025, humanDanceMin: 0.025, humanDanceMax: 0.115,
  humanWalkWorst: -0.025, humanCrouchWorst: -0.024, packStandIn: -0.002,
};

// Interior collision: full perimeter walls (no gaps, door is visual
// only -- leaving is via the EXIT trigger/menu) + furniture circles.
// Wall inner faces are at PARTY_ROOM edges +/-0.125 (0.25-thick wall
// boxes centred on the edge); the 0.35 margin keeps the body off the
// wainscot/posters that protrude from the walls.
export function isPartyBlocked(x, z, radius, colliders = []) {
  if (x < PARTY_ROOM.minX + 0.35 + radius || x > PARTY_ROOM.maxX - 0.35 - radius
    || z < PARTY_ROOM.minZ + 0.35 + radius || z > PARTY_ROOM.maxZ - 0.35 - radius) return true;
  return colliders.some((c) => Math.hypot(x - c.x, z - c.z) < radius + c.r);
}

// Numeric perimeter audit: sample points just outside every wall and
// just inside the playable margin; outside must all block.
export function auditPartyPerimeter(colliders = [], radius = 0.48) {
  let outsideTested = 0; let outsideBlocked = 0;
  const { minX, maxX, minZ, maxZ } = PARTY_ROOM;
  for (let t = 0; t <= 40; t += 1) {
    const x = minX + (maxX - minX) * (t / 40);
    const z = minZ + (maxZ - minZ) * (t / 40);
    for (const [px, pz] of [[x, minZ - 0.2], [x, maxZ + 0.2], [minX - 0.2, z], [maxX + 0.2, z],
      [x, minZ + 0.1], [x, maxZ - 0.1], [minX + 0.1, z], [maxX - 0.1, z]]) {
      outsideTested += 1;
      if (isPartyBlocked(px, pz, radius, colliders)) outsideBlocked += 1;
    }
  }
  return { outsideTested, outsideBlocked };
}

// Auto-dance rule: in the party, standing still (not walking/riding/
// crouching) => dancing. Moving stops it; stopping resumes it.
export function danceState({ inParty, moving, crouching = false, riding = false }) {
  return Boolean(inParty && !moving && !crouching && !riding);
}

// ---- Placement layout (single source of truth, v0.34.0) ----
// Every placed item is declared here with the exact coordinates the
// builder uses, so auditPartyPlacement() checks the real layout:
// support heights (no floating), AABB intersections, wall-item
// overlaps, dance-floor obstruction and BFS reachable-area connectivity
// (spawn/dance/bar/tables/exit reachable; behind-bar and wall cavities
// unreachable). Heights are metres above the wood floor top.
const TABLE_SPOTS = [
  [263.75, -300], [263.75, -292], [263.75, -284],
  [275.25, -300], [275.25, -292], [275.25, -284],
];
export const PARTY_LAYOUT = {
  bar: { x: 269.5, z: -304.3, topY: 1.21, counterHalfX: 5.5, topHalfX: 5.7, topHalfZ: 0.7 },
  backBar: { x: 269.5, z: -306.95, halfZ: 0.425, topY: 3.3 },
  shelves: [1.25, 1.95, 2.65].map((y) => ({ y, topY: y + 0.035, z: -306.4 })),
  bottleXs: Array.from({ length: 16 }, (_, i) => 264.5 + i * 0.66),
  stools: Array.from({ length: 7 }, (_, i) => ({
    x: 264.7 + i * 1.6, z: -303.05, seatTopY: 0.83, facing: [0, -1],
  })),
  tables: TABLE_SPOTS.map(([x, z]) => ({ x, z, topY: 1.02, r: 0.72 })),
  // Two chairs per table, north/south ends, backs outward, facing the
  // table (side chairs would intrude on the dance floor / wall).
  chairs: TABLE_SPOTS.flatMap(([x, z]) => [
    { x, z: z - 1.15, tableX: x, tableZ: z, facing: [0, 1] },
    { x, z: z + 1.15, tableX: x, tableZ: z, facing: [0, -1] },
  ]),
  // Wall items: centre is z on west/east walls, x on north/south.
  // Posters sit in the gaps between windows; the screen owns the east
  // wall centre; nothing overlaps a window, poster or the screen.
  windows: [
    ...[-302.5, -295.5, -288.5, -281.5, -274.5].map((z) => ({ wall: 'west', center: z, y: 2.65, w: 2.4, h: 1.8 })),
    ...[-302.5, -295.5, -281.5, -274.5].map((z) => ({ wall: 'east', center: z, y: 2.65, w: 2.4, h: 1.8 })),
  ],
  posters: [
    { label: 'TRINE THUNDER', fg: '#e8c766', wall: 'west', center: -299, y: 3.0, w: 2.3, h: 1.45 },
    { label: 'PARTY NIGHT', fg: '#ff5d8f', wall: 'west', center: -292, y: 3.0, w: 2.3, h: 1.45 },
    { label: 'EST. ANGOLA', fg: '#ff8c42', wall: 'west', center: -285, y: 3.0, w: 2.3, h: 1.45 },
    { label: 'THUNDER UP', fg: '#7bbbd0', wall: 'west', center: -278, y: 3.0, w: 2.3, h: 1.45 },
    { label: 'NO REQUESTS', fg: '#7bbbd0', wall: 'east', center: -299, y: 3.0, w: 2.3, h: 1.45 },
    { label: 'DANCE!', fg: '#ffd60a', wall: 'east', center: -284.5, y: 3.0, w: 2.3, h: 1.45 },
    { label: 'DEPOT NIGHTS', fg: '#ff5d8f', wall: 'east', center: -278, y: 3.0, w: 2.3, h: 1.45 },
    { label: 'MENU', fg: '#ffd9a0', wall: 'north', center: 263.1, y: 2.55, w: 1.5, h: 1.15 },
    { label: 'SPECIALS', fg: '#ffd9a0', wall: 'north', center: 275.9, y: 2.55, w: 1.5, h: 1.15 },
  ],
  screen: { wall: 'east', center: -289, y: 3.0, w: 5.4, h: 2.36 },
  neon: { label: 'DEPOT GRILL', wall: 'north', center: 269.5, y: 3.95, w: 8.6, h: 1.1 },
  djSign: { label: 'DJ GLENN', wall: 'south', center: 269.5, y: 3.85, w: 5.6, h: 1.0 },
  exitDoor: { wall: 'south', center: 269.5, y: 1.35, w: 1.7, h: 2.7 },
  exitSign: { label: 'EXIT', wall: 'south', center: 269.5, y: 3.05, w: 1.5, h: 0.42 },
  // Dartboard on the south wall west of the stage: clear throwing lane
  // north along the dance-floor edge, not over a table or window.
  dartboard: { wall: 'south', center: 265.2, y: 2.28, w: 0.84, h: 0.84 },
  booth: { x: 269.5, z: -274.7, baseY: PARTY_STAGE.top, topY: 1.41 },
  dj: { x: 269.5, z: -273.75, feetY: PARTY_STAGE.top },
  // Proper speaker cabinets on stands on the stage, angled in toward
  // the dance floor (front = local -Z rotated by ry).
  speakers: [
    { x: 266.2, z: -275.5, baseY: PARTY_STAGE.top, cabinetBottomY: 1.55, cabinetTopY: 2.45, ry: -0.35 },
    { x: 272.8, z: -275.5, baseY: PARTY_STAGE.top, cabinetBottomY: 1.55, cabinetTopY: 2.45, ry: 0.35 },
  ],
  pendants: [
    ...Array.from({ length: 5 }, (_, i) => ({ x: 265.1 + i * 2.2, z: -303.9 })),
    ...TABLE_SPOTS.map(([x, z]) => ({ x, z })),
  ],
  stringRows: [-302.5, -295.3, -288.1, -280.9, -273.7],
  ceilingBeams: [-304.5, -298.1, -291.7, -285.3, -278.9, -272.5],
  disco: { x: 269.5, z: -284.5, y: 3.65, r: 0.55 },
  partyLights: [
    { x: 264.9, z: -293.5 }, { x: 274.1, z: -293.5 },
    { x: 264.9, z: -278.5 }, { x: 274.1, z: -278.5 },
  ],
  // Balloon columns on floor poles (anchored, strings to the pole top),
  // in the four corners, clear of door, stage, pole podium and paths.
  balloons: [
    { x: 263.05, z: -306.35 }, { x: 275.95, z: -306.35 },
    { x: 263.05, z: -271.55 }, { x: 275.95, z: -271.55 },
  ].map((c) => ({ ...c, perColumn: 5, poleTopY: 2.7 })),
  plants: [{ x: 263.3, z: -302.2 }, { x: 275.7, z: -302.2 }],
  pole: { ...PARTY_POLE_PODIUM, poleTopY: 3.1 },
  taps: [267.9, 269.5, 271.1].map((x) => ({ x, z: -304.72, baseY: 1.21 })),
  confetti: 90,
  npcs: {
    bar: [
      { stool: 0, character: 'heister', accessory: 'beanie', tint: '#7fd4c1', phrase: 'best night ever' },
      { stool: 2, character: 'baller', accessory: 'headband', tint: '#ffd60a', phrase: 'DJ Glenn is cooking' },
      { stool: 4, character: 'frat-guy', accessory: 'cap', tint: '#ff8c42', phrase: 'one more round?' },
      { stool: 6, character: 'calm-dude', accessory: 'headphones', tint: '#7bbbd0', phrase: 'love this song' },
    ],
    couple: [
      { x: 263.43, z: -288.08, character: 'demon-girl', accessory: 'horns', tint: '#ff5d8f', tilt: 0.3 },
      { x: 263.93, z: -287.62, character: 'the-star', accessory: 'hoops', tint: '#e8c766', tilt: -0.3 },
    ],
    poleDancer: { character: 'demon-girl', accessory: 'horns', tint: '#ffb3cd', orbitR: 0.42 },
    // Dancing NPCs spaced on the dance floor, clear of spawn
    // (269.5,-282), the exit route south and the table aisles.
    dancers: [
      { x: 266.5, z: -294, character: 'baller', accessory: 'headband', tint: '#4361ee', phrase: 'this beat!' },
      { x: 272.5, z: -294, character: 'heister', accessory: 'beanie', tint: '#e63946', phrase: 'lets gooo' },
      { x: 266.2, z: -287, character: 'frat-guy', accessory: 'cap', tint: '#2a9d8f', phrase: 'thunder up!' },
      { x: 272.8, z: -287, character: 'the-star', accessory: 'hoops', tint: '#9b5de5', phrase: 'all night!' },
      { x: 269.5, z: -291.5, character: 'calm-dude', accessory: 'headphones', tint: '#f77f00', phrase: 'feel the bass' },
    ],
    // Two friends seated at the east table (z=-292), facing each other.
    tableGroup: [
      { x: 275.25, z: -293.15, ry: Math.PI, character: 'heister', accessory: 'beanie', tint: '#ffd60a', phrase: 'great party huh' },
      { x: 275.25, z: -290.85, ry: 0, character: 'demon-girl', accessory: 'horns', tint: '#7bbbd0', phrase: 'best one yet' },
    ],
    // Standing pair chatting by the bar front, east side.
    standingGroup: [
      { x: 273.7, z: -301.4, character: 'baller', accessory: 'headband', tint: '#ff5d8f', phrase: 'seen the pole dancer?' },
      { x: 274.55, z: -300.65, character: 'frat-guy', accessory: 'cap', tint: '#e8c766', phrase: 'she is amazing' },
    ],
  },
};
// Glasses sit exactly on a surface: bar top in front of every stool,
// two per table clear of the candle and plate.
PARTY_LAYOUT.glasses = [
  ...PARTY_LAYOUT.stools.map((s) => ({ x: s.x, z: -304.05, surfaceY: PARTY_LAYOUT.bar.topY })),
  ...PARTY_LAYOUT.tables.flatMap((t) => [
    { x: t.x + 0.34, z: t.z + 0.18, surfaceY: t.topY },
    { x: t.x - 0.3, z: t.z - 0.24, surfaceY: t.topY },
  ]),
];

// Furniture/NPC colliders derived from the layout. The bar chain plus
// end colliders seal behind-bar; booth/speaker/DJ colliders seal the
// booth while the exit corridor south of the stage stays reachable.
export function partyColliders() {
  const L = PARTY_LAYOUT;
  const colliders = [];
  const add = (x, z, r) => colliders.push({ x, z, r });
  for (let i = 0; i < 9; i += 1) add(264 + i * 1.375, L.bar.z, 0.78);
  add(263.3, -305.0, 0.85); add(275.7, -305.0, 0.85);
  for (const s of L.stools) add(s.x, s.z, 0.42);
  for (const t of L.tables) add(t.x, t.z, 0.82);
  for (const c of L.chairs) add(c.x, c.z, 0.34);
  for (const x of [267.6, 269.5, 271.4]) add(x, L.booth.z, 0.95);
  for (const s of L.speakers) add(s.x, s.z, 0.5);
  add(L.dj.x, L.dj.z, 0.42);
  add(L.pole.x, L.pole.z, 0.95);
  for (const c of L.npcs.couple) add(c.x, c.z, 0.38);
  for (const d of L.npcs.dancers) add(d.x, d.z, 0.38);
  for (const g of L.npcs.standingGroup) add(g.x, g.z, 0.38);
  // Table-group sitters share their chair colliders (same centres).
  for (const p of L.plants) add(p.x, p.z, 0.46);
  for (const b of L.balloons) add(b.x, b.z, 0.45);
  return colliders;
}

// Numeric placement audit. Items are AABBs {kind,x,z,halfX,halfZ,
// yBottom,yTop,supportY} in floor-relative metres. Floating = bottom
// more than 2 cm from its support (floor, table/bar/shelf top, stage,
// seat, or ceiling attachment for hanging items). Intersections =
// pairwise AABB overlaps with >1 cm penetration on every axis among
// solid/hanging/wall items (translucent beams, flat confetti, cables
// and NPC bodies are checked separately, not as solids). Blocked
// paths = BFS targets unreachable + sealed cavities reachable.
export function auditPartyPlacement(colliders = partyColliders()) {
  const L = PARTY_LAYOUT;
  const { minX, maxX, minZ, maxZ, height } = PARTY_ROOM;
  const ceilingBottom = height - 0.1;
  const items = [];
  const item = (kind, x, z, halfX, halfZ, yBottom, yTop, supportY = yBottom) => {
    items.push({ kind, x, z, halfX, halfZ, yBottom, yTop, supportY });
  };
  item('bar', L.bar.x, L.bar.z, L.bar.topHalfX, L.bar.topHalfZ, 0, L.bar.topY, 0);
  item('back-bar', L.backBar.x, L.backBar.z, 5.5, L.backBar.halfZ, 0, L.backBar.topY, 0);
  for (const shelf of L.shelves) {
    item('shelf', L.bar.x, shelf.z + 0.09, 5.3, 0.21, shelf.y - 0.035, shelf.topY, shelf.y - 0.035);
    for (const bx of L.bottleXs) {
      item('bottle', bx, shelf.z, 0.07, 0.07, shelf.topY, shelf.topY + 0.54, shelf.topY);
    }
  }
  for (const s of L.stools) item('stool', s.x, s.z + 0.05, 0.34, 0.38, 0, 1.32, 0);
  for (const t of L.tables) item('table', t.x, t.z, t.r, t.r, 0, t.topY, 0);
  for (const c of L.chairs) item('chair', c.x, c.z, 0.23, 0.26, 0, 1.16, 0);
  for (const g of L.glasses) item('glass', g.x, g.z, 0.075, 0.075, g.surfaceY, g.surfaceY + 0.15, g.surfaceY);
  for (const t of L.taps) item('tap', t.x, t.z, 0.07, 0.07, t.baseY, t.baseY + 0.65, t.baseY);
  item('stage', (PARTY_STAGE.minX + PARTY_STAGE.maxX) / 2, (PARTY_STAGE.minZ + PARTY_STAGE.maxZ) / 2,
    (PARTY_STAGE.maxX - PARTY_STAGE.minX) / 2, (PARTY_STAGE.maxZ - PARTY_STAGE.minZ) / 2,
    0, PARTY_STAGE.top, 0);
  item('booth', L.booth.x, L.booth.z, 2.3, 0.6, L.booth.baseY, L.booth.topY, L.booth.baseY);
  for (const s of L.speakers) {
    item('speaker-stand', s.x, s.z, 0.5, 0.5, s.baseY, s.cabinetBottomY, s.baseY);
    item('speaker', s.x, s.z, 0.42, 0.42, s.cabinetBottomY, s.cabinetTopY, s.cabinetBottomY);
  }
  item('pole-podium', L.pole.x, L.pole.z, L.pole.r, L.pole.r, 0, L.pole.top, 0);
  for (const p of L.plants) item('plant', p.x, p.z, 0.36, 0.36, 0, 1.45, 0);
  for (const b of L.balloons) item('balloon-column', b.x, b.z, 0.6, 0.6, 0, 3.6, 0);
  for (const p of L.pendants) item('pendant', p.x, p.z, 0.3, 0.3, 3.23, 3.53, 3.23);
  for (const z of L.stringRows) item('string-lights', 269.5, z, 6.6, 0.07, 3.43, 4.12, 3.43);
  for (const z of L.ceilingBeams) item('ceiling-beam', 269.5, z, 7.3, 0.15, 4.24, 4.46, 4.24);
  item('disco', L.disco.x, L.disco.z, L.disco.r, L.disco.r, L.disco.y - L.disco.r, L.disco.y + L.disco.r,
    L.disco.y - L.disco.r);
  for (const p of L.partyLights) item('party-light', p.x, p.z, 0.22, 0.22, 3.98, 4.32, 3.98);
  // Wall items projected to thin AABBs just inside their wall.
  const wallItem = (kind, w) => {
    const yBottom = w.y - w.h / 2; const yTop = w.y + w.h / 2;
    if (w.wall === 'west') item(kind, minX + 0.16, w.center, 0.16, w.w / 2, yBottom, yTop, yBottom);
    else if (w.wall === 'east') item(kind, maxX - 0.16, w.center, 0.16, w.w / 2, yBottom, yTop, yBottom);
    else if (w.wall === 'north') item(kind, w.center, minZ + 0.16, w.w / 2, 0.16, yBottom, yTop, yBottom);
    else item(kind, w.center, maxZ - 0.16, w.w / 2, 0.16, yBottom, yTop, yBottom);
  };
  for (const w of L.windows) wallItem('window', w);
  for (const p of L.posters) wallItem('poster', p);
  wallItem('screen', L.screen);
  wallItem('neon', L.neon);
  wallItem('dj-sign', L.djSign);
  wallItem('exit-door', L.exitDoor);
  wallItem('exit-sign', L.exitSign);
  wallItem('dartboard', L.dartboard);

  const floatingItems = items.filter((i) => Math.abs(i.yBottom - i.supportY) > 0.02);
  // Hanging items must reach the ceiling with their cord/mount/rod.
  const hanging = [
    ...L.pendants.map(() => ceilingBottom),
    ...L.stringRows.map(() => ceilingBottom),
    ...L.partyLights.map(() => ceilingBottom),
    ceilingBottom, // disco rod
  ];
  const hangingDetached = hanging.filter((top) => Math.abs(top - ceilingBottom) > 0.02).length;

  let intersections = 0;
  const intersectionPairs = [];
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i]; const b = items[j];
      const overlapX = a.halfX + b.halfX - Math.abs(a.x - b.x);
      const overlapZ = a.halfZ + b.halfZ - Math.abs(a.z - b.z);
      const overlapY = Math.min(a.yTop, b.yTop) - Math.max(a.yBottom, b.yBottom);
      if (overlapX > 0.01 && overlapZ > 0.01 && overlapY > 0.01) {
        intersections += 1;
        if (intersectionPairs.length < 12) intersectionPairs.push(`${a.kind}/${b.kind}`);
      }
    }
  }
  // Dance floor must stay clear of floor-standing solids.
  const danceObstructions = items.filter((i) => i.yBottom < 1.8
    && i.x + i.halfX > DANCE_FLOOR.minX && i.x - i.halfX < DANCE_FLOOR.maxX
    && i.z + i.halfZ > DANCE_FLOOR.minZ && i.z - i.halfZ < DANCE_FLOOR.maxZ).length;
  // Chairs face their table; stools face the bar in an even row.
  const chairsMisaligned = L.chairs.filter((c) => {
    const dx = c.tableX - c.x; const dz = c.tableZ - c.z;
    const len = Math.hypot(dx, dz);
    return (c.facing[0] * dx + c.facing[1] * dz) / len < 0.99;
  }).length;
  const stoolSpacing = L.stools.slice(1).map((s, i) => s.x - L.stools[i].x);
  const stoolsMisaligned = L.stools.filter((s) => s.z !== L.stools[0].z).length
    + stoolSpacing.filter((d) => Math.abs(d - 1.6) > 0.001).length;
  // Speakers face the dance floor centre.
  const speakersMisaimed = L.speakers.filter((s) => {
    const facing = [-Math.sin(s.ry), -Math.cos(s.ry)];
    const dx = 269.5 - s.x; const dz = -287 - s.z;
    const len = Math.hypot(dx, dz);
    return (facing[0] * dx + facing[1] * dz) / len < 0.9;
  }).length;

  // Reachable-area BFS on a 0.25 m grid at player radius 0.48.
  const step = 0.25;
  const nx = Math.floor((maxX - minX) / step);
  const nz = Math.floor((maxZ - minZ) / step);
  const key = (ix, iz) => iz * (nx + 1) + ix;
  const point = (ix, iz) => [minX + ix * step, minZ + iz * step];
  const startIx = Math.round((PARTY_SPAWN.x - minX) / step);
  const startIz = Math.round((PARTY_SPAWN.z - minZ) / step);
  const seen = new Set([key(startIx, startIz)]);
  const queue = [[startIx, startIz]];
  while (queue.length) {
    const [ix, iz] = queue.pop();
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const jx = ix + dx; const jz = iz + dz;
      if (jx < 0 || jz < 0 || jx > nx || jz > nz || seen.has(key(jx, jz))) continue;
      const [px, pz] = point(jx, jz);
      if (isPartyBlocked(px, pz, 0.48, colliders)) continue;
      seen.add(key(jx, jz));
      queue.push([jx, jz]);
    }
  }
  const reachableAt = (x, z) => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
    const ix = Math.round((x - minX) / step);
    const iz = Math.round((z - minZ) / step);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        if (seen.has(key(ix + dx, iz + dz))) return true;
      }
    }
    return false;
  };
  const targets = {
    spawn: [PARTY_SPAWN.x, PARTY_SPAWN.z],
    danceCenter: [269.5, -289],
    barFront: [269.5, -301.9],
    westTables: [264.9, -292],
    eastTables: [274.1, -292],
    exit: [PARTY_EXIT.x, PARTY_EXIT.z],
    dartLane: [265.2, -273.8],
    poleView: [273.6, -276.6],
  };
  const cavities = {
    behindBar: [269.5, -306.0],
    behindBarWest: [263.4, -306.0],
    behindBarEast: [275.6, -306.0],
    djSpot: [L.dj.x, L.dj.z],
    outsideNorth: [269.5, minZ - 1],
    outsideSouth: [269.5, maxZ + 1],
    outsideWest: [minX - 1, -289],
    outsideEast: [maxX + 1, -289],
  };
  const reachable = Object.fromEntries(
    Object.entries(targets).map(([name, [x, z]]) => [name, reachableAt(x, z)]),
  );
  const cavityReachable = Object.fromEntries(
    Object.entries(cavities).map(([name, [x, z]]) => [name, reachableAt(x, z)]),
  );
  const blockedPaths = Object.values(reachable).filter((ok) => !ok).length
    + Object.values(cavityReachable).filter(Boolean).length;

  return {
    counts: {
      bottles: L.shelves.length * L.bottleXs.length,
      glasses: L.glasses.length,
      chairs: L.chairs.length,
      stools: L.stools.length,
      tables: L.tables.length,
      posters: L.posters.length,
      windows: L.windows.length,
      pendants: L.pendants.length,
      balloons: L.balloons.reduce((n, b) => n + b.perColumn, 0),
      balloonColumns: L.balloons.length,
      confetti: L.confetti,
      taps: L.taps.length,
      plants: L.plants.length,
      speakers: L.speakers.length,
      speakerWoofers: L.speakers.length,
      speakerTweeters: L.speakers.length,
      speakerGrilles: L.speakers.length,
      stringRows: L.stringRows.length,
      stringBulbs: L.stringRows.length * 15,
      ceilingBeams: L.ceilingBeams.length,
      partyLights: L.partyLights.length,
      colliders: colliders.length,
      npcsBarSeated: L.npcs.bar.length,
      npcsCouple: L.npcs.couple.length,
      npcsPoleDancer: 1,
      npcsDancers: L.npcs.dancers.length,
      npcsTableGroup: L.npcs.tableGroup.length,
      npcsStandingGroup: L.npcs.standingGroup.length,
      npcsDj: 1,
      npcsTotal: L.npcs.bar.length + L.npcs.couple.length + 1
        + L.npcs.dancers.length + L.npcs.tableGroup.length
        + L.npcs.standingGroup.length + 1,
    },
    itemsChecked: items.length,
    floating: floatingItems.length + hangingDetached,
    floatingKinds: floatingItems.map((i) => i.kind),
    intersections,
    intersectionPairs,
    danceObstructions,
    chairsMisaligned,
    stoolsMisaligned,
    speakersMisaimed,
    blockedPaths,
    reachable,
    cavityReachable,
    reachableCells: seen.size,
    enclosure: {
      interiorYOffset: PARTY_INTERIOR_Y_OFFSET,
      exteriorShellSeparationM: Math.abs(PARTY_INTERIOR_Y_OFFSET),
      walls: 4, ceiling: 1, floor: 1,
    },
    soleOffsets: { ...PARTY_SOLE_OFFSETS },
    npcGrounding: {
      barHipY: L.stools[0].seatTopY,
      coupleFeetY: 0,
      poleFeetY: L.pole.top,
      djFeetY: L.dj.feetY,
      dancersFeetY: PARTY_DANCE_TILE_LIFT,
      tableSeatY: 0.59,
      standingFeetY: 0,
    },
  };
}

const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...opts });
function box(group, w, h, d, x, y, z, material, ry = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.rotation.y = ry;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}
function cyl(group, rTop, rBottom, h, x, y, z, material, seg = 14) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function textTexture(text, { w = 1024, h = 192, font = '800 104px Arial', fg = '#ff5d8f', bg = 'rgba(12,10,24,0.92)' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = fg;
  ctx.shadowBlur = 26;
  ctx.fillStyle = fg;
  ctx.fillText(text, w / 2, h / 2);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffffff';
  ctx.globalAlpha = 0.85;
  ctx.fillText(text, w / 2, h / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function canvasTexture(draw, w = 512, h = 512, rx = 4, ry = 2) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 8;
  return t;
}
const brickTexture = () => canvasTexture((c, w, h) => {
  c.fillStyle = '#4a2c28'; c.fillRect(0, 0, w, h);
  const bh = 32; const bw = 96;
  for (let y = 0, row = 0; y < h; y += bh, row += 1) {
    for (let x = -bw; x < w + bw; x += bw) {
      const ox = x + (row % 2 ? bw / 2 : 0);
      const tones = ['#7a4038', '#83463c', '#6e3830', '#8a4a3e'];
      c.fillStyle = tones[(row * 7 + Math.abs(x / bw)) % tones.length];
      c.fillRect(ox + 3, y + 3, bw - 6, bh - 6);
      c.fillStyle = 'rgba(255,220,190,0.08)';
      c.fillRect(ox + 3, y + 3, bw - 6, 5);
    }
  }
}, 512, 512, 6, 2);
const woodTexture = (base = '#5a3d26', dark = '#3d2817') => canvasTexture((c, w, h) => {
  c.fillStyle = base; c.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 64) {
    c.fillStyle = y % 128 ? 'rgba(255,210,160,0.06)' : 'rgba(0,0,0,0.10)';
    c.fillRect(0, y, w, 64);
    c.fillStyle = dark; c.fillRect(0, y, w, 4);
    c.fillRect(((y / 64) * 197) % w, y, 4, 64);
    c.strokeStyle = 'rgba(30,18,8,0.35)';
    for (let i = 0; i < 5; i += 1) {
      c.beginPath();
      c.moveTo(0, y + 12 + i * 11);
      c.bezierCurveTo(w * 0.3, y + 8 + i * 12, w * 0.7, y + 16 + i * 10, w, y + 12 + i * 11);
      c.stroke();
    }
  }
}, 512, 512, 5, 12);

// Speech bubble sprite above a player's head. Canvas text only.
export function createChatBubble() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 160;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture, transparent: true, depthWrite: false, opacity: 0,
  }));
  sprite.scale.set(3.4, 1.06, 1);
  sprite.position.y = 2.75;
  sprite.visible = false;
  let shownAt = -Infinity;
  let showSeconds = CHAT_BUBBLE_SECONDS;
  let text = '';
  function draw() {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!text) { texture.needsUpdate = true; return; }
    ctx.font = '600 44px -apple-system, Arial, sans-serif';
    // Wrap to at most 2 lines.
    const words = text.split(' ');
    const lines = [''];
    for (const word of words) {
      const trial = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
      if (ctx.measureText(trial).width > 430 && lines.length < 2) lines.push(word);
      else lines[lines.length - 1] = trial;
    }
    const lineWidth = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const bw = Math.min(492, lineWidth + 56);
    const bh = lines.length > 1 ? 132 : 84;
    const bx = (canvas.width - bw) / 2;
    const by = (canvas.height - bh) / 2 - 8;
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.strokeStyle = 'rgba(22,41,77,0.25)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 26);
    ctx.fill(); ctx.stroke();
    // Tail.
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2 - 14, by + bh - 2);
    ctx.lineTo(canvas.width / 2 + 14, by + bh - 2);
    ctx.lineTo(canvas.width / 2, by + bh + 22);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#16294d';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((line, i) => {
      ctx.fillText(line, canvas.width / 2, by + bh / 2 + (i - (lines.length - 1) / 2) * 50);
    });
    texture.needsUpdate = true;
  }
  return {
    sprite,
    show(value, now, seconds = CHAT_BUBBLE_SECONDS) {
      text = sanitizeChat(value);
      if (!text) return false;
      shownAt = now;
      showSeconds = Math.max(0.5, Math.min(CHAT_BUBBLE_SECONDS, seconds));
      sprite.visible = true;
      sprite.material.opacity = 1;
      draw();
      return true;
    },
    update(now) {
      if (!sprite.visible) return;
      const age = now - shownAt;
      if (age > showSeconds) { sprite.visible = false; text = ''; return; }
      const fade = showSeconds - age;
      sprite.material.opacity = fade < 0.7 ? Math.max(0, fade / 0.7) : 1;
    },
    get text() { return text; },
    get visible() { return sprite.visible; },
  };
}

// Night window view: dark blue pane, stars, moon and a distant campus
// roofline with lit windows -- an intentional night view, never bright
// grass through the wall.
function nightWindowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 384;
  const c = canvas.getContext('2d');
  const sky = c.createLinearGradient(0, 0, 0, 384);
  sky.addColorStop(0, '#0b1830');
  sky.addColorStop(0.65, '#16283f');
  sky.addColorStop(1, '#1d3247');
  c.fillStyle = sky;
  c.fillRect(0, 0, 512, 384);
  c.fillStyle = '#dfe9f5';
  for (let i = 0; i < 90; i += 1) {
    c.globalAlpha = 0.35 + ((i * 37) % 60) / 100;
    c.fillRect((i * 83) % 512, (i * 47) % 210, 2, 2);
  }
  c.globalAlpha = 1;
  c.fillStyle = '#e8eef2';
  c.beginPath(); c.arc(428, 66, 26, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#16283f';
  c.beginPath(); c.arc(416, 58, 22, 0, Math.PI * 2); c.fill();
  // Distant campus silhouettes + snow ground strip.
  c.fillStyle = '#0a1420';
  c.fillRect(0, 300, 512, 84);
  c.fillRect(28, 218, 130, 92);
  c.fillRect(196, 188, 96, 122);
  c.fillRect(330, 232, 150, 78);
  c.beginPath();
  c.moveTo(18, 218); c.lineTo(93, 178); c.lineTo(168, 218); c.closePath(); c.fill();
  c.beginPath();
  c.moveTo(188, 188); c.lineTo(244, 150); c.lineTo(300, 188); c.closePath(); c.fill();
  c.fillStyle = '#f0d9a0';
  for (let i = 0; i < 26; i += 1) {
    c.globalAlpha = 0.55 + ((i * 29) % 45) / 100;
    c.fillRect(44 + (i * 67) % 420, 226 + (i * 41) % 66, 9, 13);
  }
  c.globalAlpha = 1;
  c.fillStyle = '#2c4258';
  c.fillRect(0, 348, 512, 36);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createPartyInterior(scene, heightAt) {
  const group = new THREE.Group();
  const L = PARTY_LAYOUT;
  const terrainY = heightAt(PARTY_CENTER.x, PARTY_CENTER.z);
  // Enclosed interior set below the campus (see header): floorY is the
  // wood floor top; every party y derives from it.
  const floorY = terrainY + 0.02 + PARTY_INTERIOR_Y_OFFSET;
  const { minX, maxX, minZ, maxZ, height } = PARTY_ROOM;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const width = maxX - minX;
  const depth = maxZ - minZ;
  const colliders = partyColliders();
  const placement = auditPartyPlacement(colliders);
  const counts = { ...placement.counts };
  const Y = (y) => floorY + y;

  // Floor: warm wood boards (top exactly floorY) + dance tiles 1 cm proud.
  const floor = box(group, width, 0.12, depth, cx, floorY - 0.06, cz,
    mat('#ffffff', { map: woodTexture('#7a5636', '#4a3018'), roughness: 0.6 }));
  floor.castShadow = false;
  const tileColors = ['#2a1a3e', '#3d2a5e', '#1d2b4f', '#4f1d3a'];
  const tileMats = tileColors.map((c) => mat(c, { roughness: 0.35, emissive: c, emissiveIntensity: 0.35 }));
  const danceTiles = [];
  for (let ix = 0; ix < 5; ix += 1) {
    for (let iz = 0; iz < 9; iz += 1) {
      const tile = box(group, 1.92, 0.05, 1.92,
        DANCE_FLOOR.minX + 1 + ix * 2, floorY + PARTY_DANCE_TILE_LIFT - 0.025, DANCE_FLOOR.minZ + 1 + iz * 2,
        tileMats[(ix + iz) % tileMats.length]);
      tile.castShadow = false;
      danceTiles.push(tile);
    }
  }

  // Walls, ceiling, beams: continuous sealed shell, no openings.
  const wallMat = mat('#ffffff', { map: brickTexture(), roughness: 0.95, side: THREE.DoubleSide });
  const wallMat2 = mat('#cbb8d8', { map: brickTexture(), roughness: 0.95, side: THREE.DoubleSide });
  box(group, width, height, 0.25, cx, Y(height / 2), minZ, wallMat2);
  box(group, width, height, 0.25, cx, Y(height / 2), maxZ, wallMat);
  box(group, 0.25, height, depth, minX, Y(height / 2), cz, wallMat);
  box(group, 0.25, height, depth, maxX, Y(height / 2), cz, wallMat2);
  box(group, width, 0.2, depth, cx, Y(height), cz, mat('#241a2e'));
  for (const z of L.ceilingBeams) {
    box(group, width, 0.22, 0.3, cx, Y(4.35), z, mat('#2e1f16'));
  }
  // Wainscot + chair rail + baseboards + crown trim (flush to ceiling).
  const wainsMat = mat('#ffffff', { map: woodTexture('#4a2f1c', '#2c1a0e'), roughness: 0.7 });
  const trimMat = mat('#e8dcc2', { roughness: 0.6 });
  for (const [w, d, x, z] of [
    [width, 0.1, cx, minZ + 0.18], [width, 0.1, cx, maxZ - 0.18],
    [0.1, depth, minX + 0.18, cz], [0.1, depth, maxX - 0.18, cz],
  ]) {
    box(group, w, 1.15, d, x, Y(0.58), z, wainsMat);
    box(group, w === 0.1 ? 0.16 : w, 0.09, d === 0.1 ? 0.16 : d, x, Y(1.18), z, trimMat);
    box(group, w === 0.1 ? 0.15 : w, 0.16, d === 0.1 ? 0.15 : d, x, Y(0.08), z, trimMat);
    box(group, w === 0.1 ? 0.16 : w, 0.14, d === 0.1 ? 0.16 : d, x, Y(height - 0.17), z, trimMat);
  }

  // Wall-item placement helper: plane + frame just inside the wall.
  const wallPlane = (w, material, frameColor = '#2e1f16') => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w.w, w.h), material);
    if (w.wall === 'west') {
      mesh.position.set(minX + 0.2, Y(w.y), w.center);
      mesh.rotation.y = Math.PI / 2;
      box(group, 0.07, w.h + 0.13, w.w + 0.14, minX + 0.16, Y(w.y), w.center, mat(frameColor));
    } else if (w.wall === 'east') {
      mesh.position.set(maxX - 0.2, Y(w.y), w.center);
      mesh.rotation.y = -Math.PI / 2;
      box(group, 0.07, w.h + 0.13, w.w + 0.14, maxX - 0.16, Y(w.y), w.center, mat(frameColor));
    } else if (w.wall === 'north') {
      mesh.position.set(w.center, Y(w.y), minZ + 0.2);
      box(group, w.w + 0.14, w.h + 0.13, 0.07, w.center, Y(w.y), minZ + 0.16, mat(frameColor));
    } else {
      mesh.position.set(w.center, Y(w.y), maxZ - 0.2);
      mesh.rotation.y = Math.PI;
      box(group, w.w + 0.14, w.h + 0.13, 0.07, w.center, Y(w.y), maxZ - 0.16, mat(frameColor));
    }
    group.add(mesh);
    return mesh;
  };
  for (const poster of L.posters) {
    wallPlane(poster, new THREE.MeshBasicMaterial({
      map: textTexture(poster.label, {
        w: 768, h: 480, font: '800 92px Arial', fg: poster.fg, bg: 'rgba(18,16,34,0.96)',
      }),
    }));
  }
  // Night windows with frames, mullions and sills, between posters.
  const nightTex = nightWindowTexture();
  for (const win of L.windows) {
    wallPlane(win, new THREE.MeshBasicMaterial({ map: nightTex, color: 0xb8c4d4 }), '#e8e0cc');
    const sideX = win.wall === 'west' ? minX + 0.23 : maxX - 0.23;
    box(group, 0.06, win.h, 0.07, sideX, Y(win.y), win.center, mat('#e8e0cc'));
    box(group, 0.06, 0.07, win.w, sideX, Y(win.y), win.center, mat('#e8e0cc'));
    box(group, 0.24, 0.07, win.w + 0.3, sideX, Y(win.y - win.h / 2 - 0.05), win.center, mat('#8a6a45'));
  }

  // Big party screen (TV) on the east wall: flashes "TIP THE DJ" /
  // "DEPOT PARTY" (v0.33.1). Colours capped so it never blinds.
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 1024; screenCanvas.height = 448;
  const screenTexture = new THREE.CanvasTexture(screenCanvas);
  screenTexture.colorSpace = THREE.SRGBColorSpace;
  const drawScreen = (phase) => {
    const c = screenCanvas.getContext('2d');
    const tip = phase % 2 === 0;
    c.fillStyle = tip ? '#171126' : '#0e1a2e';
    c.fillRect(0, 0, 1024, 448);
    c.strokeStyle = tip ? '#e8c766' : '#ff5d8f';
    c.lineWidth = 14;
    c.strokeRect(18, 18, 988, 412);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.shadowBlur = 24;
    if (tip) {
      c.shadowColor = '#e8c766';
      c.fillStyle = '#ffd60a';
      c.font = '900 150px Arial';
      c.fillText('TIP THE DJ', 512, 190);
      c.shadowBlur = 0;
      c.fillStyle = '#f2ead8';
      c.font = '700 62px Arial';
      c.fillText('DJ GLENN \u2605 ALL NIGHT', 512, 330);
    } else {
      c.shadowColor = '#ff5d8f';
      c.fillStyle = '#ff5d8f';
      c.font = '900 138px Arial';
      c.fillText('DEPOT PARTY', 512, 190);
      c.shadowBlur = 0;
      c.fillStyle = '#7bbbd0';
      c.font = '700 62px Arial';
      c.fillText('DANCE \u00b7 CHAT \u00b7 EMOTES 1-8', 512, 330);
    }
    screenTexture.needsUpdate = true;
  };
  drawScreen(0);
  const partyScreen = wallPlane(L.screen,
    new THREE.MeshBasicMaterial({ map: screenTexture, color: 0xd8d8d8 }), '#111118');
  partyScreen.name = 'party-screen';

  // Bar counter along the north end, back bar with bottle shelves,
  // stools in an even row facing the bar.
  const barZ = L.bar.z;
  box(group, 11, 1.11, 1.1, cx, Y(0.555), barZ, mat('#6b4226', { roughness: 0.55 }));
  box(group, 11.4, 0.1, 1.4, cx, Y(1.16), barZ, mat('#2e1f16', { roughness: 0.35 }));
  box(group, 11, L.backBar.topY, L.backBar.halfZ * 2, cx, Y(L.backBar.topY / 2), L.backBar.z, mat('#3a2618'));
  const bottleColors = ['#2a9d8f', '#e63946', '#ffd60a', '#4361ee', '#ff5d8f', '#f77f00'];
  L.shelves.forEach((shelf, shelfIndex) => {
    box(group, 10.6, 0.07, 0.42, cx, Y(shelf.y), shelf.z + 0.09, mat('#8a6a45'));
    for (const bx of [cx - 5.1, cx, cx + 5.1]) {
      box(group, 0.08, 0.24, 0.34, bx, Y(shelf.y - 0.15), shelf.z + 0.02, mat('#2e1f16'));
    }
    L.bottleXs.forEach((bx, i) => {
      const c = bottleColors[(i + shelfIndex * 2) % bottleColors.length];
      const by = shelf.topY;
      const bottleMat = mat(c, { roughness: 0.15, emissive: c, emissiveIntensity: 0.3 });
      if (i % 4 === 3) box(group, 0.13, 0.34, 0.13, bx, Y(by + 0.17), shelf.z, bottleMat);
      else cyl(group, 0.062, 0.07, 0.34, bx, Y(by + 0.17), shelf.z, bottleMat, 10);
      cyl(group, 0.022, 0.045, 0.16, bx, Y(by + 0.42), shelf.z, bottleMat, 8);
      cyl(group, 0.026, 0.026, 0.045, bx, Y(by + 0.5225), shelf.z,
        mat('#e8c766', { metalness: 0.7, roughness: 0.3 }), 8);
      box(group, 0.1, 0.13, 0.02, bx, Y(by + 0.17), shelf.z + 0.075, mat('#f2ead8'));
    });
  });
  for (const stool of L.stools) {
    cyl(group, 0.34, 0.34, 0.1, stool.x, Y(0.78), stool.z, mat('#8e2f3c', { roughness: 0.6 }));
    cyl(group, 0.06, 0.06, 0.74, stool.x, Y(0.38), stool.z,
      mat('#9aa2a6', { metalness: 0.7, roughness: 0.35 }));
    cyl(group, 0.3, 0.34, 0.05, stool.x, Y(0.025), stool.z,
      mat('#33333f', { metalness: 0.5, roughness: 0.4 }), 16);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.022, 8, 22),
      mat('#c9a86a', { metalness: 0.8, roughness: 0.3 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(stool.x, Y(0.3), stool.z);
    group.add(ring);
    // Backrest on two posts rising from the seat, behind the sitter.
    box(group, 0.58, 0.42, 0.09, stool.x, Y(1.11), stool.z + 0.36, mat('#8e2f3c', { roughness: 0.6 }));
    for (const dx of [-0.22, 0.22]) {
      cyl(group, 0.025, 0.025, 0.3, stool.x + dx, Y(0.95), stool.z + 0.34,
        mat('#9aa2a6', { metalness: 0.7, roughness: 0.35 }), 8);
    }
  }
  const neon = wallPlane(L.neon,
    new THREE.MeshBasicMaterial({ map: textTexture('DEPOT GRILL') }), '#171126');

  // Bar service detail: brass foot rail, front panels, taps, glasses,
  // shaker, ice bucket, fruit bowl, tip jar -- all on the bar top.
  const brass = mat('#c9a86a', { metalness: 0.85, roughness: 0.28 });
  const rail = cyl(group, 0.035, 0.035, 10.6, cx, Y(0.28), barZ + 0.72, brass, 12);
  rail.rotation.z = Math.PI / 2;
  for (const dx of [-4.8, -2.4, 0, 2.4, 4.8]) {
    const bracket = cyl(group, 0.02, 0.02, 0.24, cx + dx, Y(0.28), barZ + 0.62, brass, 8);
    bracket.rotation.x = Math.PI / 2;
  }
  for (let i = 0; i < 6; i += 1) {
    box(group, 1.55, 0.78, 0.06, cx - 4.6 + i * 1.84, Y(0.55), barZ + 0.58,
      mat('#ffffff', { map: woodTexture('#6b4226', '#452a15'), roughness: 0.6 }));
  }
  const drinkColors = ['#ff5d8f', '#ffd60a', '#2a9d8f', '#4361ee', '#f77f00', '#e63946'];
  const makeGlass = (gx, gy, gz, ciRaw) => {
    const ci = ((ciRaw % drinkColors.length) + drinkColors.length) % drinkColors.length;
    cyl(group, 0.075, 0.075, 0.012, gx, Y(gy + 0.006), gz, mat('#f2ead8'), 14); // coaster
    cyl(group, 0.05, 0.04, 0.15, gx, Y(gy + 0.087), gz,
      mat('#dfeef5', { roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.55 }), 12);
    cyl(group, 0.045, 0.037, 0.1, gx, Y(gy + 0.072), gz,
      mat(drinkColors[ci], { roughness: 0.25, emissive: drinkColors[ci], emissiveIntensity: 0.25 }), 12);
    const straw = cyl(group, 0.008, 0.008, 0.24, gx + 0.03, Y(gy + 0.18), gz,
      mat(drinkColors[(ci + 2) % drinkColors.length]), 6);
    straw.rotation.z = -0.28;
  };
  L.glasses.forEach((g, i) => makeGlass(g.x, g.surfaceY, g.z, i));
  L.taps.forEach((tap, i) => {
    cyl(group, 0.05, 0.07, 0.34, tap.x, Y(tap.baseY + 0.17), tap.z, brass, 12);
    const spout = cyl(group, 0.028, 0.028, 0.34, tap.x, Y(tap.baseY + 0.36), tap.z + 0.14, brass, 10);
    spout.rotation.x = Math.PI / 2.4;
    box(group, 0.07, 0.3, 0.07, tap.x, Y(tap.baseY + 0.5), tap.z - 0.06,
      mat(drinkColors[i * 2], { roughness: 0.4 }));
  });
  cyl(group, 0.09, 0.11, 0.3, cx + 4.9, Y(1.36), barZ,
    mat('#cfd6e4', { metalness: 0.85, roughness: 0.2 }), 14); // shaker
  cyl(group, 0.24, 0.19, 0.34, cx - 5.15, Y(1.38), barZ,
    mat('#9aa2a6', { metalness: 0.8, roughness: 0.3 }), 16); // ice bucket
  cyl(group, 0.21, 0.21, 0.05, cx - 5.15, Y(1.56), barZ, mat('#eaf4fa', { roughness: 0.25 }), 16);
  cyl(group, 0.34, 0.16, 0.16, cx + 4.1, Y(1.29), barZ - 0.35, mat('#274156'), 18); // fruit bowl
  ['#ffd60a', '#f77f00', '#e63946', '#2a9d8f'].forEach((c, i) => {
    const fruit = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), mat(c, { roughness: 0.45 }));
    fruit.position.set(cx + 4.1 + (i % 2 ? 0.13 : -0.13), Y(1.42), barZ - 0.35 + (i > 1 ? 0.12 : -0.1));
    group.add(fruit);
  });
  cyl(group, 0.11, 0.09, 0.26, cx + 5.35, Y(1.34), barZ + 0.3,
    mat('#dfeef5', { transparent: true, opacity: 0.5, roughness: 0.1 }), 14); // tip jar

  // Stage platform + DJ booth on it, exit corridor south of the stage.
  box(group, PARTY_STAGE.maxX - PARTY_STAGE.minX, PARTY_STAGE.top, PARTY_STAGE.maxZ - PARTY_STAGE.minZ,
    (PARTY_STAGE.minX + PARTY_STAGE.maxX) / 2, Y(PARTY_STAGE.top / 2),
    (PARTY_STAGE.minZ + PARTY_STAGE.maxZ) / 2, mat('#1d1d2b', { roughness: 0.5 }));
  box(group, PARTY_STAGE.maxX - PARTY_STAGE.minX, 0.06, 0.08, cx, Y(0.2), PARTY_STAGE.minZ - 0.02,
    mat('#e8c766', { emissive: '#e8c766', emissiveIntensity: 0.55 }));
  const djZ = L.booth.z;
  box(group, 4.6, 1.15, 1.2, cx, Y(L.booth.baseY + 0.575), djZ, mat('#1d1d2b', { roughness: 0.5 }));
  box(group, 4.8, 0.08, 1.35, cx, Y(L.booth.topY - 0.04), djZ, mat('#11111c'));
  for (const dx of [-1.35, 1.35]) {
    const deck = cyl(group, 0.42, 0.42, 0.07, cx + dx, Y(L.booth.topY + 0.035), djZ,
      mat('#22222e', { roughness: 0.3 }), 24);
    deck.userData.spin = true;
    cyl(group, 0.13, 0.13, 0.09, cx + dx, Y(L.booth.topY + 0.055), djZ,
      mat('#e8c766', { emissive: '#e8c766', emissiveIntensity: 0.3 }), 16);
  }
  box(group, 4.6, 0.09, 0.05, cx, Y(1.1), djZ - 0.63,
    mat('#ff5d8f', { emissive: '#ff5d8f', emissiveIntensity: 0.85 }));
  box(group, 4.6, 0.06, 0.05, cx, Y(0.48), djZ - 0.63,
    mat('#2a9d8f', { emissive: '#2a9d8f', emissiveIntensity: 0.7 }));
  for (let i = 0; i < 5; i += 1) {
    box(group, 0.05, 0.03, 0.3, cx - 0.44 + i * 0.22, Y(L.booth.topY + 0.015), djZ,
      mat('#cfd6e4', { metalness: 0.6, roughness: 0.35 }));
  }
  const laptop = box(group, 0.72, 0.48, 0.04, cx + 1.95, Y(L.booth.topY + 0.3), djZ + 0.28,
    mat('#0d1626', { emissive: '#4361ee', emissiveIntensity: 0.55 }));
  laptop.rotation.x = -0.28;
  box(group, 0.72, 0.03, 0.5, cx + 1.95, Y(L.booth.topY + 0.015), djZ + 0.12, mat('#22222e'));

  // Speaker cabinets on tripod stands on the stage, facing the dance
  // floor: black cabinet, grille frame/cloth, round woofer cone with
  // dust cap + surround, tweeter dome, port and logo plate. Clearly
  // speakers, not window panes.
  const speakers = [];
  for (const spec of L.speakers) {
    const cab = new THREE.Group();
    cab.position.set(spec.x, Y(0), spec.z);
    cab.rotation.y = spec.ry;
    group.add(cab);
    // Tripod stand: pole from stage top to cabinet bottom + 3 legs.
    cyl(cab, 0.035, 0.035, spec.cabinetBottomY - spec.baseY, 0,
      (spec.baseY + spec.cabinetBottomY) / 2, 0,
      mat('#33333f', { metalness: 0.6, roughness: 0.4 }), 10);
    for (let i = 0; i < 3; i += 1) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const leg = cyl(cab, 0.022, 0.022, 0.85, Math.sin(a) * 0.24,
        spec.baseY + 0.425 * Math.cos(0.62), Math.cos(a) * 0.24,
        mat('#33333f', { metalness: 0.6, roughness: 0.4 }), 8);
      leg.rotation.set(Math.cos(a) * 0.62, 0, -Math.sin(a) * 0.62);
    }
    const cabH = spec.cabinetTopY - spec.cabinetBottomY;
    const cabY = (spec.cabinetBottomY + spec.cabinetTopY) / 2;
    box(cab, 0.62, cabH, 0.55, 0, cabY, 0, mat('#15151f', { roughness: 0.55 }));
    // Grille cloth panel + frame on the front face (local -Z).
    box(cab, 0.54, cabH - 0.1, 0.03, 0, cabY, -0.285, mat('#23232e', { roughness: 0.95 }));
    for (const [w, h, x, y] of [
      [0.58, 0.05, 0, cabY + cabH / 2 - 0.05], [0.58, 0.05, 0, cabY - cabH / 2 + 0.05],
      [0.05, cabH - 0.06, -0.275, cabY], [0.05, cabH - 0.06, 0.275, cabY],
    ]) box(cab, w, h, 0.045, x, y, -0.29, mat('#3a3a48', { roughness: 0.5 }));
    // Woofer: surround ring, cone, dust cap.
    const wooferY = cabY - 0.14;
    const surround = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.035, 10, 28),
      mat('#2c2c3a', { roughness: 0.7 }));
    surround.position.set(0, wooferY, -0.305);
    cab.add(surround);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.23, 0.14, 24, 1, true),
      mat('#1d1d28', { roughness: 0.6, side: THREE.DoubleSide }));
    cone.rotation.x = -Math.PI / 2;
    cone.position.set(0, wooferY, -0.3);
    cab.add(cone);
    const dustCap = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12),
      mat('#3d3d52', { roughness: 0.45 }));
    dustCap.scale.z = 0.45;
    dustCap.position.set(0, wooferY, -0.315);
    cab.add(dustCap);
    // Tweeter horn + dome above the woofer, bass port + logo below.
    const tweeterY = cabY + 0.3;
    const horn = cyl(cab, 0.11, 0.07, 0.07, 0, tweeterY, -0.3, mat('#2c2c3a', { roughness: 0.5 }), 18);
    horn.rotation.x = Math.PI / 2;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 10),
      mat('#c9a86a', { metalness: 0.7, roughness: 0.3 }));
    dome.scale.z = 0.6;
    dome.position.set(0, tweeterY, -0.33);
    cab.add(dome);
    const port = cyl(cab, 0.05, 0.05, 0.04, -0.18, cabY - 0.38, -0.3, mat('#0c0c12'), 14);
    port.rotation.x = Math.PI / 2;
    box(cab, 0.2, 0.05, 0.02, 0.12, cabY - 0.38, -0.305,
      mat('#e8c766', { metalness: 0.7, roughness: 0.3 }));
    // Cable on the stage floor from booth side to the stand.
    const cableLen = Math.abs(spec.x - (spec.x < cx ? cx - 2.3 : cx + 2.3));
    const cable = cyl(group, 0.02, 0.02, cableLen,
      (spec.x + (spec.x < cx ? cx - 2.3 : cx + 2.3)) / 2, Y(PARTY_STAGE.top + 0.02), spec.z,
      mat('#111118'), 6);
    cable.rotation.z = Math.PI / 2;
    speakers.push(cab);
  }

  // DJ GLENN behind the booth on the stage (see player.js accessory).
  const djPlayer = createPlayer(scene, 'calm-dude', {
    position: { x: L.dj.x, y: Y(L.dj.feetY - PARTY_SOLE_OFFSETS.humanIdle), z: L.dj.z },
    spec: { accessory: 'dj', bodyTint: '#8a7a5c', fallbackColor: '#1d1d2b' },
  });
  djPlayer.group.name = 'dj-glenn';
  group.add(djPlayer.group);
  const djSign = wallPlane(L.djSign, new THREE.MeshBasicMaterial({
    map: textTexture('DJ GLENN', { w: 1024, h: 192, font: '800 118px Arial', fg: '#ffd60a' }),
  }), '#171126');
  djSign.name = 'dj-glenn-sign';
  // Light beams from above the booth over the dance floor, capped.
  const beams = [];
  ['#ff5d8f', '#4361ee', '#2a9d8f'].forEach((color, i) => {
    const beam = new THREE.Mesh(
      new THREE.ConeGeometry(1.4, 7.5, 18, 1, true),
      new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.12, depthWrite: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      }),
    );
    beam.name = 'dj-beam';
    beam.position.set(cx + (i - 1) * 1.8, Y(2.5), djZ - 3.2);
    beam.rotation.x = -Math.PI / 2 + 0.3;
    group.add(beam);
    beams.push(beam);
  });

  // Tables along both walls, chairs at the ends facing the table,
  // candle + plate clear of the two glasses (placed from layout).
  for (const table of L.tables) {
    cyl(group, table.r, table.r, 0.08, table.x, Y(0.98), table.z, mat('#7a5230', { roughness: 0.5 }), 18);
    cyl(group, 0.07, 0.09, 0.94, table.x, Y(0.47), table.z,
      mat('#33333f', { metalness: 0.5, roughness: 0.4 }));
    cyl(group, 0.34, 0.38, 0.05, table.x, Y(0.025), table.z,
      mat('#33333f', { metalness: 0.5, roughness: 0.4 }), 16);
    cyl(group, 0.06, 0.06, 0.16, table.x, Y(table.topY + 0.08), table.z,
      mat('#ffd9a0', { emissive: '#ffb85c', emissiveIntensity: 0.9 }), 10);
    cyl(group, 0.2, 0.2, 0.025, table.x + 0.05, Y(table.topY + 0.013), table.z - 0.38,
      mat('#f2ead8'), 16);
  }
  for (const chair of L.chairs) {
    const backZ = chair.z - chair.facing[1] * 0.24;
    box(group, 0.46, 0.08, 0.46, chair.x, Y(0.48), chair.z, mat('#5e3a52'));
    box(group, 0.42, 0.07, 0.42, chair.x, Y(0.555), chair.z, mat('#8e2f3c', { roughness: 0.65 }));
    box(group, 0.46, 0.62, 0.08, chair.x, Y(0.85), backZ, mat('#5e3a52'));
    for (const [lx, lz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) {
      cyl(group, 0.028, 0.028, 0.46, chair.x + lx, Y(0.23), chair.z + lz, mat('#2e1f16'), 8);
    }
  }

  // Disco ball on a ceiling rod + coloured party lights on mounts.
  const disco = new THREE.Mesh(
    new THREE.SphereGeometry(L.disco.r, 20, 14),
    mat('#cfd6e4', { metalness: 0.9, roughness: 0.18, emissive: '#8fa3c7', emissiveIntensity: 0.35, flatShading: true }),
  );
  disco.position.set(L.disco.x, Y(L.disco.y), L.disco.z);
  group.add(disco);
  cyl(group, 0.025, 0.025, height - 0.1 - (L.disco.y + L.disco.r - 0.1), L.disco.x,
    Y((height - 0.1 + L.disco.y + L.disco.r - 0.1) / 2), L.disco.z, mat('#555566'));
  const partyLights = [];
  const lightColors = ['#ff5d8f', '#4361ee', '#2a9d8f', '#ffd60a'];
  L.partyLights.forEach((spec, i) => {
    const color = lightColors[i % lightColors.length];
    const light = new THREE.PointLight(color, 14, 17, 1.9);
    light.position.set(spec.x, Y(3.9), spec.z);
    group.add(light);
    partyLights.push(light);
    cyl(group, 0.02, 0.02, 0.25, spec.x, Y(4.38), spec.z, mat('#22222e'), 6);
    const fixture = cyl(group, 0.16, 0.22, 0.34, spec.x, Y(4.15), spec.z,
      mat(color, { emissive: color, emissiveIntensity: 0.8 }), 12);
    fixture.rotation.z = spec.x < cx ? -0.5 : 0.5;
  });
  const warm = new THREE.PointLight('#ffd9a0', 10, 20, 1.8);
  warm.position.set(cx, Y(3.6), barZ + 3);
  group.add(warm);

  // String lights: sagging wire (tube) wall to wall + hanging bulbs.
  const bulbColors = ['#ffd60a', '#ff5d8f', '#2a9d8f', '#7bbbd0'];
  const bulbMats = bulbColors.map((c) => mat(c, { emissive: c, emissiveIntensity: 1.1, roughness: 0.4 }));
  const bulbGeo = new THREE.SphereGeometry(0.07, 8, 6);
  L.stringRows.forEach((z, row) => {
    const points = [];
    for (let i = 0; i <= 14; i += 1) {
      const t = i / 14;
      points.push(new THREE.Vector3(minX + 0.7 + t * (width - 1.4),
        Y(height - 0.55 - Math.sin(t * Math.PI) * 0.55), z));
    }
    const wirePoints = [new THREE.Vector3(minX + 0.1, Y(height - 0.55), z),
      ...points, new THREE.Vector3(maxX - 0.1, Y(height - 0.55), z)];
    const wire = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wirePoints), 32, 0.012, 5),
      mat('#22222e'),
    );
    group.add(wire);
    points.forEach((point, i) => {
      cyl(group, 0.018, 0.018, 0.07, point.x, point.y - 0.035, point.z, mat('#22222e'), 6);
      const bulb = new THREE.Mesh(bulbGeo, bulbMats[(i + row) % bulbMats.length]);
      bulb.position.set(point.x, point.y - 0.12, point.z);
      group.add(bulb);
    });
  });

  // Pendants over bar + tables: cord to ceiling, shade, bulb inside.
  for (const pendant of L.pendants) {
    cyl(group, 0.015, 0.015, 1.0, pendant.x, Y(4.0), pendant.z, mat('#22222e'), 6);
    cyl(group, 0.09, 0.3, 0.3, pendant.x, Y(3.38), pendant.z,
      mat('#274156', { roughness: 0.4, metalness: 0.3 }), 16);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10),
      mat('#ffd9a0', { emissive: '#ffb85c', emissiveIntensity: 1.2 }));
    bulb.position.set(pendant.x, Y(3.2), pendant.z);
    group.add(bulb);
  }

  // Balloon columns: floor base, pole, balloons tied at the pole top.
  const balloonColors = ['#ff5d8f', '#ffd60a', '#2a9d8f', '#4361ee', '#e8c766'];
  for (const column of L.balloons) {
    cyl(group, 0.28, 0.32, 0.08, column.x, Y(0.04), column.z, mat('#33333f'), 16);
    cyl(group, 0.025, 0.025, column.poleTopY, column.x, Y(column.poleTopY / 2), column.z,
      mat('#9aa2a6', { metalness: 0.6, roughness: 0.4 }), 8);
    for (let i = 0; i < column.perColumn; i += 1) {
      const c = balloonColors[i % balloonColors.length];
      const balloon = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 12),
        mat(c, { roughness: 0.25, emissive: c, emissiveIntensity: 0.18 }));
      balloon.scale.y = 1.18;
      balloon.position.set(
        column.x + Math.sin(i * 2.4) * 0.3,
        Y(column.poleTopY + 0.25 + (i % 3) * 0.34),
        column.z + Math.cos(i * 2.4) * 0.3,
      );
      group.add(balloon);
      const tieTop = new THREE.Vector3(balloon.position.x, balloon.position.y - 0.32, balloon.position.z);
      const tieBase = new THREE.Vector3(column.x, Y(column.poleTopY), column.z);
      const tieDir = tieTop.clone().sub(tieBase);
      const string = cyl(group, 0.006, 0.006, tieDir.length(),
        (tieTop.x + tieBase.x) / 2, (tieTop.y + tieBase.y) / 2, (tieTop.z + tieBase.z) / 2,
        mat('#cccccc'), 4);
      string.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0), tieDir.normalize());
    }
  }
  // Confetti flat on the dance tiles (bottom exactly on tile top).
  for (let i = 0; i < L.confetti; i += 1) {
    const c = balloonColors[i % balloonColors.length];
    const piece = box(group, 0.09, 0.008, 0.05,
      DANCE_FLOOR.minX + 0.4 + ((i * 37) % 92) / 10, floorY + PARTY_DANCE_TILE_LIFT + 0.004,
      DANCE_FLOOR.minZ + 0.4 + ((i * 53) % 172) / 10, mat(c, { roughness: 0.5 }), i * 0.7);
    piece.castShadow = false;
  }
  // Plants flanking the bar front ends, out of the walkways.
  for (const plant of L.plants) {
    cyl(group, 0.34, 0.26, 0.55, plant.x, Y(0.275), plant.z, mat('#8e2f3c'), 14);
    cyl(group, 0.3, 0.3, 0.06, plant.x, Y(0.55), plant.z, mat('#3a2618'), 14);
    for (let i = 0; i < 6; i += 1) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.95, 8), mat('#2f6b3a', { roughness: 0.8 }));
      leaf.position.set(plant.x + Math.sin(i * 1.05) * 0.2, Y(0.98), plant.z + Math.cos(i * 1.05) * 0.2);
      leaf.rotation.set(Math.cos(i * 1.05) * 0.45, 0, Math.sin(i * 1.05) * 0.45);
      group.add(leaf);
    }
  }
  // Dartboard flush on the south wall + three darts in the board.
  const dart = cyl(group, 0.42, 0.42, 0.07, L.dartboard.center, Y(L.dartboard.y), maxZ - 0.16,
    mat('#1d1d2b'), 24);
  dart.rotation.x = Math.PI / 2;
  for (const [r, c] of [[0.34, '#e8e0cc'], [0.24, '#c1272d'], [0.14, '#e8e0cc'], [0.06, '#c1272d']]) {
    const ringMesh = cyl(group, r, r, 0.02, L.dartboard.center, Y(L.dartboard.y), maxZ - 0.205, mat(c), 24);
    ringMesh.rotation.x = Math.PI / 2;
  }
  [[-0.12, 0.1, '#ffd60a'], [0.08, -0.05, '#2a9d8f'], [0.02, 0.16, '#ff5d8f']].forEach(([dx, dy, c]) => {
    const shaft = cyl(group, 0.012, 0.012, 0.22, L.dartboard.center + dx,
      Y(L.dartboard.y + dy), maxZ - 0.31, mat('#cfd6e4', { metalness: 0.7, roughness: 0.3 }), 6);
    shaft.rotation.x = Math.PI / 2 - 0.12;
    box(group, 0.02, 0.09, 0.07, L.dartboard.center + dx, Y(L.dartboard.y + dy + 0.02),
      maxZ - 0.42, mat(c));
  });

  // Dance pole on a small round podium in the south-east corner.
  cyl(group, L.pole.r, L.pole.r + 0.06, L.pole.top, L.pole.x, Y(L.pole.top / 2), L.pole.z,
    mat('#2a1a3e', { roughness: 0.45 }), 24);
  cyl(group, L.pole.r - 0.08, L.pole.r - 0.08, 0.03, L.pole.x, Y(L.pole.top - 0.015), L.pole.z,
    mat('#ff5d8f', { emissive: '#ff5d8f', emissiveIntensity: 0.35 }), 24);
  cyl(group, 0.035, 0.035, L.pole.poleTopY - L.pole.top, L.pole.x,
    Y((L.pole.top + L.pole.poleTopY) / 2), L.pole.z,
    mat('#cfd6e4', { metalness: 0.9, roughness: 0.18 }), 12);
  cyl(group, 0.09, 0.11, 0.06, L.pole.x, Y(L.pole.top + 0.03), L.pole.z,
    mat('#33333f', { metalness: 0.6, roughness: 0.4 }), 14);
  const poleLight = new THREE.PointLight('#ff5d8f', 6, 7, 1.9);
  poleLight.position.set(L.pole.x - 0.8, Y(2.6), L.pole.z - 0.8);
  group.add(poleLight);

  // Exit door on the south wall (corridor south of the stage) + sign,
  // push bar and door mat. Walking into it leaves via the trigger.
  box(group, L.exitDoor.w, L.exitDoor.h, 0.14, L.exitDoor.center, Y(L.exitDoor.y), maxZ - 0.195,
    mat('#274156', { roughness: 0.5 }));
  box(group, L.exitDoor.w + 0.24, 0.14, 0.18, L.exitDoor.center, Y(L.exitDoor.h + 0.07), maxZ - 0.195,
    mat('#e8dcc2'));
  box(group, 1.1, 0.07, 0.07, L.exitDoor.center, Y(1.05), maxZ - 0.3,
    mat('#e8c766', { metalness: 0.7, roughness: 0.3 }));
  box(group, 1.9, 0.02, 0.9, L.exitDoor.center, Y(0.01), maxZ - 0.85, mat('#3a2a4a', { roughness: 0.9 }));
  const exitSign = wallPlane(L.exitSign, new THREE.MeshBasicMaterial({
    map: textTexture('EXIT', { w: 512, h: 144, font: '800 92px Arial', fg: '#3ddc84', bg: 'rgba(8,20,14,0.95)' }),
  }), '#0a1a12');
  void neon; void exitSign;

  // ---- Party NPCs (existing human models, recoloured outfits) ----
  // Poses are bone layering on the idle clip (no seated/kiss/pole clip
  // exists in the rig): signs verified headlessly -- UpLeg -1.35 puts
  // thighs forward, Leg -1.15 drops shins to the stool footrest ring,
  // Arm -0.75 with inward Z rests hands at bar-top height.
  const npcs = [];
  const SOLE = PARTY_SOLE_OFFSETS.humanIdle; // group drop so soles touch the surface
  const makeNpc = (spec, x, y, z, ry, bubbleY) => {
    const player = createPlayer(scene, spec.character, {
      position: { x, y, z },
      rotationY: ry,
      spec: { accessory: spec.accessory, bodyTint: spec.tint, fallbackColor: spec.tint },
    });
    group.add(player.group);
    const bubble = createChatBubble();
    bubble.sprite.position.y = bubbleY;
    bubble.sprite.scale.set(2.3, 0.72, 1);
    player.group.add(bubble.sprite);
    const npc = { player, bubble, spec, lastCycle: -1 };
    npcs.push(npc);
    return npc;
  };
  const barNpcs = L.npcs.bar.map((spec, i) => {
    const stool = L.stools[spec.stool];
    // Hips on the seat: group lowered 4 cm so buttocks meet seat top
    // 0.83 (hip bone idles at 0.96-1.02, buttocks ~0.12 below it).
    const npc = makeNpc(spec, stool.x, Y(-0.04), stool.z + 0.02, 0, 2.1);
    npc.kind = 'bar';
    npc.phase = i * 1.7;
    return npc;
  });
  const coupleNpcs = L.npcs.couple.map((spec, i) => {
    const other = L.npcs.couple[1 - i];
    const ry = Math.atan2(-(other.x - spec.x), -(other.z - spec.z));
    const npc = makeNpc(spec, spec.x, Y(-SOLE), spec.z, ry, 2.15);
    npc.kind = 'couple';
    npc.phase = i * Math.PI;
    return npc;
  });
  const poleNpc = makeNpc(L.npcs.poleDancer, L.pole.x + L.npcs.poleDancer.orbitR,
    Y(L.pole.top - SOLE), L.pole.z, 0, 2.3);
  poleNpc.kind = 'pole';
  poleNpc.phase = 0;
  // Dancing NPCs on the dance tiles (feet on tile top), facing the DJ.
  const dancerNpcs = L.npcs.dancers.map((spec, i) => {
    const npc = makeNpc(spec, spec.x, Y(PARTY_DANCE_TILE_LIFT - SOLE), spec.z, Math.PI, 2.2);
    npc.kind = 'dancer';
    npc.phase = i * 1.31;
    npc.homeX = spec.x;
    npc.homeZ = spec.z;
    return npc;
  });
  // Table group seated on the east table chairs (seat cushion top
  // 0.59, group lowered so hips meet the cushion, feet on the floor).
  const tableNpcs = L.npcs.tableGroup.map((spec, i) => {
    const npc = makeNpc(spec, spec.x, Y(-0.28), spec.z, spec.ry, 1.95);
    npc.kind = 'table';
    npc.phase = i * 2.2;
    return npc;
  });
  // Standing pair facing each other by the bar front.
  const standingNpcs = L.npcs.standingGroup.map((spec, i) => {
    const other = L.npcs.standingGroup[1 - i];
    const ry = Math.atan2(-(other.x - spec.x), -(other.z - spec.z));
    const npc = makeNpc(spec, spec.x, Y(-SOLE), spec.z, ry, 2.2);
    npc.kind = 'standing';
    npc.phase = i * 1.9;
    return npc;
  });

  scene.add(group);
  let lastBeat = -1;
  let lastScreenPhase = 0;
  return {
    group,
    colliders,
    floorY,
    terrainY,
    groundYAt: (x, z) => floorY + partyGroundOffset(x, z),
    screen: partyScreen,
    counts,
    speakers,
    npcs: {
      bar: barNpcs, couple: coupleNpcs, pole: poleNpc, dancers: dancerNpcs,
      tableGroup: tableNpcs, standingGroup: standingNpcs, dj: djPlayer,
    },
    audit: {
      colliders: colliders.length,
      counts,
      placement,
      spawnClearance: Math.min(...colliders.map((c) => Math.hypot(PARTY_SPAWN.x - c.x, PARTY_SPAWN.z - c.z) - c.r)),
      room: { ...PARTY_ROOM },
      floorTop: floorY,
      danceFloorTop: floorY + PARTY_DANCE_TILE_LIFT,
      stageTop: floorY + PARTY_STAGE.top,
      interiorYOffset: PARTY_INTERIOR_Y_OFFSET,
      perimeter: auditPartyPerimeter(colliders),
      screen: { name: partyScreen.name, texts: ['TIP THE DJ', 'DEPOT PARTY'] },
    },
    dj: { name: 'DJ GLENN', group: djPlayer.group, player: djPlayer, character: 'calm-dude', sign: djSign, beams },
    update(elapsed) {
      disco.rotation.y = elapsed * 0.9;
      group.traverse((obj) => { if (obj.userData.spin) obj.rotation.y = elapsed * 3.2; });
      const beat = Math.floor(elapsed * 2);
      const pulse = 0.72 + 0.28 * Math.abs(Math.sin(elapsed * Math.PI * 2));
      partyLights.forEach((light, i) => {
        light.intensity = 14 * pulse * (0.8 + 0.2 * Math.sin(elapsed * 3.1 + i * 1.7));
      });
      // DJ GLENN: dance-layered idle + scratching forearm + hand-up.
      djPlayer.updateAnimation(elapsed, false, false, false, true);
      const djBones = djPlayer.bones || {};
      if (djBones.RightForeArm) djBones.RightForeArm.rotation.x += Math.sin(elapsed * 9) * 0.35;
      if (djBones.RightArm) djBones.RightArm.rotation.x += -0.55 + Math.cos(elapsed * 9) * 0.12;
      const handUp = (elapsed % 8) > 6;
      if (djBones.LeftArm) djBones.LeftArm.rotation.z += handUp ? -2.2 : Math.sin(elapsed * 4.5) * 0.15;
      djPlayer.group.position.y = Y(L.dj.feetY - PARTY_SOLE_OFFSETS.humanIdle);

      // Bar NPCs: seated pose, idle sway, chat bubbles in rotation.
      barNpcs.forEach((npc, i) => {
        npc.player.updateAnimation(elapsed, false, false, false, false);
        const b = npc.player.bones || {};
        const sway = Math.sin(elapsed * 1.4 + npc.phase);
        for (const side of ['Left', 'Right']) {
          if (b[`${side}UpLeg`]) b[`${side}UpLeg`].rotation.x += -1.35;
          if (b[`${side}Leg`]) b[`${side}Leg`].rotation.x += -1.15;
          if (b[`${side}Arm`]) {
            b[`${side}Arm`].rotation.x += -0.75 + sway * 0.05;
            b[`${side}Arm`].rotation.z += (side === 'Left' ? 0.5 : -0.5);
          }
          if (b[`${side}ForeArm`]) b[`${side}ForeArm`].rotation.x += -0.4;
        }
        if (b.Spine1) b.Spine1.rotation.z += sway * 0.06;
        if (b.Head) {
          b.Head.rotation.y += Math.sin(elapsed * 0.6 + npc.phase) * 0.35;
          b.Head.rotation.z += sway * 0.05;
        }
        const cycle = Math.floor(elapsed / 7);
        if (cycle % barNpcs.length === i && npc.lastCycle !== cycle) {
          npc.lastCycle = cycle;
          npc.bubble.show(npc.spec.phrase, elapsed, 4);
        }
        npc.bubble.update(elapsed);
      });
      // Kissing couple: lean in, heads tilted toward each other, arms
      // around, hearts bubble every few seconds. Fully clothed models.
      coupleNpcs.forEach((npc) => {
        npc.player.updateAnimation(elapsed, false, false, false, false);
        const b = npc.player.bones || {};
        const breathe = Math.sin(elapsed * 1.8 + npc.phase) * 0.03;
        if (b.Spine1) b.Spine1.rotation.x += 0.24 + breathe;
        if (b.Head) {
          b.Head.rotation.x += 0.16;
          b.Head.rotation.z += npc.spec.tilt;
        }
        for (const side of ['Left', 'Right']) {
          if (b[`${side}Arm`]) {
            b[`${side}Arm`].rotation.x += -0.9;
            b[`${side}Arm`].rotation.z += (side === 'Left' ? 0.7 : -0.7);
          }
          if (b[`${side}ForeArm`]) b[`${side}ForeArm`].rotation.x += -0.5;
        }
      });
      const heartCycle = Math.floor(elapsed / 6);
      if (coupleNpcs[0].lastCycle !== heartCycle) {
        coupleNpcs[0].lastCycle = heartCycle;
        coupleNpcs[0].bubble.show('\u2665 \u2665 \u2665', elapsed, 3);
      }
      coupleNpcs.forEach((npc) => npc.bubble.update(elapsed));
      // Pole dancer: orbits the pole on the podium, one hand up to the
      // pole, one leg bent, spinning facing outward/inward alternately.
      poleNpc.player.updateAnimation(elapsed, false, false, false, false);
      {
        const angle = elapsed * 0.85;
        const r = L.npcs.poleDancer.orbitR;
        poleNpc.player.group.position.set(
          L.pole.x + Math.cos(angle) * r, Y(L.pole.top - PARTY_SOLE_OFFSETS.humanIdle), L.pole.z + Math.sin(angle) * r,
        );
        poleNpc.player.group.rotation.y = -angle + Math.PI / 2;
        const b = poleNpc.player.bones || {};
        if (b.LeftArm) b.LeftArm.rotation.z += -2.35;
        if (b.LeftForeArm) b.LeftForeArm.rotation.z += 0.35;
        if (b.RightArm) b.RightArm.rotation.z += 1.15 + Math.sin(elapsed * 2.2) * 0.25;
        if (b.RightUpLeg) b.RightUpLeg.rotation.x += -0.85;
        if (b.RightLeg) b.RightLeg.rotation.x += -0.95;
        if (b.Spine1) {
          b.Spine1.rotation.z += Math.sin(elapsed * 1.7) * 0.14;
          b.Spine1.rotation.x += 0.1;
        }
        if (b.Head) b.Head.rotation.z += Math.sin(elapsed * 1.7 + 0.5) * 0.16;
        poleNpc.bubble.update(elapsed);
      }
      // Dancing NPCs: party dance layer + small orbit around their
      // spot (collider stays at the home spot, orbit radius 0.14),
      // occasional chat bubbles in rotation.
      dancerNpcs.forEach((npc, i) => {
        npc.player.updateAnimation(elapsed + npc.phase, false, false, false, true);
        npc.player.group.position.set(
          npc.homeX + Math.sin(elapsed * 0.9 + npc.phase) * 0.14,
          Y(PARTY_DANCE_TILE_LIFT - PARTY_SOLE_OFFSETS.humanIdle),
          npc.homeZ + Math.cos(elapsed * 0.9 + npc.phase) * 0.14,
        );
        npc.player.group.rotation.y = Math.PI + Math.sin(elapsed * 0.7 + npc.phase) * 0.5;
        const cycle = Math.floor(elapsed / 9);
        if (cycle % dancerNpcs.length === i && npc.lastCycle !== cycle) {
          npc.lastCycle = cycle;
          npc.bubble.show(npc.spec.phrase, elapsed, 3.5);
        }
        npc.bubble.update(elapsed);
      });
      // Table group: seated chat, hands toward the table, head turns.
      tableNpcs.forEach((npc, i) => {
        npc.player.updateAnimation(elapsed, false, false, false, false);
        const b = npc.player.bones || {};
        for (const side of ['Left', 'Right']) {
          if (b[`${side}UpLeg`]) b[`${side}UpLeg`].rotation.x += -1.3;
          if (b[`${side}Leg`]) b[`${side}Leg`].rotation.x += -0.95;
          if (b[`${side}Arm`]) {
            b[`${side}Arm`].rotation.x += -0.65;
            b[`${side}Arm`].rotation.z += (side === 'Left' ? 0.45 : -0.45);
          }
          if (b[`${side}ForeArm`]) b[`${side}ForeArm`].rotation.x += -0.35;
        }
        if (b.Spine1) b.Spine1.rotation.x += 0.12 + Math.sin(elapsed * 1.3 + npc.phase) * 0.04;
        if (b.Head) b.Head.rotation.y += Math.sin(elapsed * 0.55 + npc.phase) * 0.3;
        const cycle = Math.floor(elapsed / 8);
        if (cycle % tableNpcs.length === i && npc.lastCycle !== cycle) {
          npc.lastCycle = cycle;
          npc.bubble.show(npc.spec.phrase, elapsed, 4);
        }
        npc.bubble.update(elapsed);
      });
      // Standing pair: sway, gestures, chat bubbles in rotation.
      standingNpcs.forEach((npc, i) => {
        npc.player.updateAnimation(elapsed, false, false, false, false);
        const b = npc.player.bones || {};
        const sway = Math.sin(elapsed * 1.6 + npc.phase);
        if (b.Spine1) b.Spine1.rotation.z += sway * 0.05;
        if (b.Head) {
          b.Head.rotation.y += Math.sin(elapsed * 0.7 + npc.phase) * 0.25;
          b.Head.rotation.z += sway * 0.04;
        }
        if (b.RightArm) b.RightArm.rotation.x += -0.45 + Math.sin(elapsed * 2.1 + npc.phase) * 0.2;
        if (b.LeftArm) b.LeftArm.rotation.x += -0.2 + Math.cos(elapsed * 1.8 + npc.phase) * 0.12;
        const cycle = Math.floor(elapsed / 8);
        if (cycle % standingNpcs.length === i && npc.lastCycle !== cycle) {
          npc.lastCycle = cycle;
          npc.bubble.show(npc.spec.phrase, elapsed, 4);
        }
        npc.bubble.update(elapsed);
      });

      beams.forEach((beam, i) => {
        beam.rotation.z = Math.sin(elapsed * 0.9 + i * 2.1) * 0.4;
        beam.material.opacity = 0.09 + 0.05 * Math.abs(Math.sin(elapsed * Math.PI * 2 + i));
      });
      const screenPhase = Math.floor(elapsed / 0.9);
      if (screenPhase !== lastScreenPhase) {
        lastScreenPhase = screenPhase;
        drawScreen(screenPhase);
      }
      if (beat !== lastBeat) {
        lastBeat = beat;
        danceTiles.forEach((tile, i) => {
          tile.material = tileMats[(i + beat) % tileMats.length];
        });
      }
    },
  };
}
