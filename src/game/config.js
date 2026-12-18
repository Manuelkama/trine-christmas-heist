import { CAMPUS_FOOTPRINTS, CAMPUS_LOCATION_DATA, CAMPUS_ROAD_DATA, CAMPUS_GAMEPLAY } from './campus-data.js';

export const PLAYER_REFERENCE_HEIGHT_METERS = 1.95;

export const GAME_CONFIG = {
  title: 'TRINE: THE CHRISTMAS HEIST',
  version: '0.34.0',
  maxPlayers: 12,
  minPlayers: 4,
  matchSeconds: 10 * 60,
  radarIntervalSeconds: 10,
  radarRevealSeconds: 3,
  playerWalkSpeed: 4.6,
  playerSprintSpeed: 7.0,
  playerCarrySpeedMultiplier: 0.74,
  interactionRadius: 3.0,
  // Real campus geometry at TRUE SCALE: 1 game unit = 1 metre (see campus-data.js).
  // The playable area is the real Angola campus bounding box: about 1,248 x 1,039 m.
  world: { width: 1280, depth: 1072, boundary: 632, depthBoundary: 528 },
};

// ---- v0.27.0 map-verification patch layer ----
// campus-data.js keeps the surveyed Overture/OSM geometry untouched; the
// transforms below apply the audited corrections (see
// MAP-VERIFICATION-v0.27.0.md) so every consumer (world, minimap, nav,
// window occluders, tests) sees the same corrected campus.
const clipHalfPlane = (poly, axis, value, keepBelow) => {
  // Sutherland-Hodgman clip against x<=value / x>=value / z<=value / z>=value.
  const inside = (pt) => (keepBelow ? pt[axis] <= value : pt[axis] >= value);
  const out = [];
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]; const b = poly[(i + 1) % poly.length];
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) {
      const t = (value - a[axis]) / (b[axis] - a[axis]);
      const cut = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      cut[axis] = value;
      out.push(cut);
    }
  }
  return out;
};
const rectPoly = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
// Satellite fragments the generator named after a hall 40-74 m away (plus the
// stadium/Jannen stand fragments): they are neighbouring houses/stands, not
// the named hall, and must not inherit its roof/height/label. Original
// CAMPUS_FOOTPRINTS indices, verified in the buildings audit.
const SATELLITE_UNNAME = new Set([
  151, 154, 168, // Capri Hall neighbours
  45, 140, 145, // Trine Guest Cottage neighbours (idx 97 is the cottage)
  46, 95, 162, 144, // Taylor / Shambaugh / Fawick / Depot neighbours
  60, 104, 170, // Quest Hall neighbours (Quest itself has no footprint)
  6, 28, 105, 164, // stadium stand + Jannen fragments (not white-roof blocks)
]);
const patchedFootprints = [];
CAMPUS_FOOTPRINTS.forEach((building, index) => {
  if (SATELLITE_UNNAME.has(index)) {
    patchedFootprints.push({ ...building, name: '', cat: '' });
    return;
  }
  if (building.name.includes('Athletic and Recreation Center (ARC)')) {
    // One merged Overture polygon held both Hershey Hall (west/north block,
    // official point -218.2, 42.8) and the ARC (south block, -147.5, 146.7),
    // joined by a corridor at z 86-119. Split at the corridor midpoint so
    // Hershey's charcoal flat roof + 10 m height stop being dead code.
    patchedFootprints.push({
      name: 'Hershey Hall', cat: 'Athletics', h: 10, holes: [],
      poly: clipHalfPlane(building.poly, 1, 103, true),
    });
    patchedFootprints.push({
      ...building, poly: clipHalfPlane(building.poly, 1, 103, false),
    });
    return;
  }
  if (building.name === 'Best Hall') {
    // L-shaped polygon: west tower (x 260-282) contains the Pellegrino
    // official point (269.6, -202.7); east/south block is Best Hall.
    patchedFootprints.push({
      name: 'John and Mary Pellegrino Student Design Center',
      cat: 'Academic', h: 11, holes: [],
      poly: clipHalfPlane(building.poly, 0, 282, true),
    });
    patchedFootprints.push({
      ...building, poly: clipHalfPlane(building.poly, 0, 282, false),
    });
    return;
  }
  patchedFootprints.push(building);
});
// Bock + Steel Dynamics share one complex south of Fawick Hall with no
// Overture footprint (official points 2.7 m apart at z ~ -146). Two adjacent
// blocks split between the points so the white (Bock) and taupe (SDI) flat
// roofs and glass facades apply. Rectangles verified clear of every road
// ribbon and existing footprint by sampling (0 hits); depth kept to
// z -148..-132 so the Best/Forman guard patrol leg at z=-152 stays clear.
patchedFootprints.push({
  name: 'Jim and Joan Bock Center for Innovation and Biomedical Engineering',
  cat: 'Academic', h: 11, holes: [], poly: rectPoly(255, -148, 263.2, -132),
});
patchedFootprints.push({
  name: 'Steel Dynamics Inc. Center for Engineering and Computing',
  cat: 'Academic', h: 11, holes: [], poly: rectPoly(263.2, -148, 285, -132),
});
// Trine Family Training Center likewise had no footprint (borrowed
// Reiners' minimap rectangle). Block at its official point, verified clear
// of roads/footprints/parking by sampling.
patchedFootprints.push({
  name: 'Trine Family Training Center', cat: 'Athletics', h: 8, holes: [],
  poly: rectPoly(-21.1, -26.9, 12.9, -4.9),
});

// Location record fixes: heights synced to effective building heights,
// borrowed w/d replaced with each place's own extent, Ryan Tennis is courts
// (not a building), and the three lot label anchors that sat off-asphalt
// (Lot 7/8/10) snapped onto their parking polygons (official points were
// 2.5 / 5.6 / 10.0 m outside the nearest asphalt; snapped points verified
// inside a parking polygon).
const LOCATION_FIXES = {
  'Best Hall': { w: 80, d: 22, h: 12 },
  'Fabiani Hall': { h: 12 },
  'Forman Hall/Trine Welcome Center': { h: 10 },
  'Hershey Hall': { w: 70, d: 116, h: 10 },
  'Jim and Joan Bock Center for Innovation and Biomedical Engineering': { w: 8, d: 16, h: 11 },
  'John and Mary Pellegrino Student Design Center': { w: 22, d: 52, h: 11 },
  'Keith E. Busse/Steel Dynamics Inc. Athletic and Recreation Center (ARC)': { w: 113, d: 75, h: 16 },
  'Quest Hall': { w: 26, d: 17, h: 5.5 },
  'Reiners Hall/Stadium Hall': { h: 11 },
  'Rick L. and Vicki L. James University Center': { h: 11 },
  'Ryan Tennis Center': { kind: 'tennis', w: 105, d: 25, h: 0.2 },
  'Steel Dynamics Inc. Center for Engineering and Computing': { w: 22, d: 16, h: 11 },
  'T. Furth Center for Performing Arts': { h: 12 },
  'Thunder Ice Arena': { h: 15 },
  'Trine Family Training Center': { w: 34, d: 22, h: 8 },
  'Ingledue Villas': { h: 8.5 },
  'Lot 7': { x: 212, z: -337 },
  'Lot 8': { x: 428, z: -456 },
  'Lot 10': { x: 236, z: -313 },
};
// 60 official Trine Angola locations (names/categories/positions from map.trine.edu).
export const CAMPUS_LOCATIONS = CAMPUS_LOCATION_DATA.map((place) => (
  LOCATION_FIXES[place.name] ? { ...place, ...LOCATION_FIXES[place.name] } : place
));
// Real building footprints (Overture Maps / OSM) with the v0.27.0 splits and
// additions above, extruded in world.js.
export const BUILDINGS = patchedFootprints;
// Real road, service-drive, footway and rail centre-lines (Overture Maps /
// OSM). Naming correction: Overture calls the whole east-west campus road
// "Park Avenue", but the official map/addresses call the campus frontage
// Thunder Drive (720/815/1001 Thunder Drive; Ryan Skywalk spans Thunder
// Drive) at least as far east as College Street, with Park Avenue by
// Darling Street. Ways entirely west of the College junction (max x <= 386)
// are Thunder Drive; geometry is untouched.
export const CAMPUS_ROADS = CAMPUS_ROAD_DATA.map((road) => (
  road.name === 'Park Avenue' && Math.max(...road.points.map((pt) => pt[0])) <= 386
    ? { ...road, name: 'Thunder Drive' }
    : road
));
export const PARKING_AREAS = CAMPUS_LOCATIONS.filter((item) => item.kind === 'parking');

export const PLAYER_START = CAMPUS_GAMEPLAY.PLAYER_START;
// Brick entrance sign at the University Avenue entrance (west side of the
// avenue mouth, south of West Maumee), not in the east quad where the
// generated position put it. Verified clear of both carriageways: the
// 17 m slab spans x 355.5-372.5, University Ave west edge is x ~374.2 and
// the Maumee south edge is z ~-389.5 at that x.
export const ENTRY_SIGN_POSITION = { x: 364, z: -382 };
// Gameplay audit nudges (campus-data.js keeps the surveyed points): tree2
// (121.4, 91.4) and shrine0 (112.5, -296.4) sat inside parked-car colliders,
// so the tree/shrine spawned inside a car. Both move to the nearest clear
// ground with metres of prop clearance: tree2 -> (118.4, 83.4) on the
// stadium green, shrine0 -> (112.5, -289.4) just north of its parking lot.
export const TREE_SPAWNS = CAMPUS_GAMEPLAY.TREE_SPAWNS.map((spawn, index) => (
  index === 2 ? { ...spawn, x: 118.4, z: 83.4 } : spawn
));
export const DELIVERY_POINT = CAMPUS_GAMEPLAY.DELIVERY_POINT;
export const SHRINE_POSITIONS = CAMPUS_GAMEPLAY.SHRINE_POSITIONS.map((shrine, index) => (
  index === 0 ? { ...shrine, x: 112.5, z: -289.4 } : shrine
));
export const SIGNAL_POSITIONS = CAMPUS_GAMEPLAY.SIGNAL_POSITIONS;

export const KISKO_TYPES = [
  { id: 'phantom', name: 'PHANTOM', description: 'Fade out for 5 seconds. Carrying the tree disables this power.', duration: 5, cooldown: 42 },
  { id: 'emp', name: 'EMP', description: 'Disrupt nearby enemy tracking for 8 seconds.', duration: 8, cooldown: 48 },
  { id: 'rift', name: 'RIFT', description: 'Blink a short distance in the direction you are facing.', duration: 0, cooldown: 38 },
  { id: 'guardian', name: 'GUARDIAN', description: 'Gain a shield that blocks one tag or capture attempt.', duration: 0, cooldown: 55 },
  { id: 'decoy', name: 'DECOY', description: 'Leave a false radar trace at your previous position.', duration: 4, cooldown: 44 },
  { id: 'pulse', name: 'PULSE', description: 'Reveal nearby opponents to your team for 3 seconds.', duration: 3, cooldown: 50 },
];

export const GAME_MODES = [
  { id: 'christmas-heist', name: 'Christmas Heist', status: 'PLAY', summary: 'Find the tree. Deliver it. Avoid security.' },
  { id: 'hide-seek', name: 'Classic Hide & Seek', status: 'PLAY', summary: 'Find 8 hidden students around campus.' },
  { id: 'infection', name: 'Infection', status: 'PLAY', summary: 'Tag everyone. They join your team.' },
  { id: 'artifact', name: 'The Artifact', status: 'PLAY', summary: 'Grab the artifact. Extract it past security.' },
  { id: 'traitor', name: 'Traitor Mode', status: 'PLAY', summary: 'Finish 5 tasks. Dodge the traitor.' },
  { id: 'team-tag', name: 'Team Deathmatch / Tag', status: 'PLAY', summary: 'Tag 10 opponents at the stadium.' },
  { id: 'window-panic', name: 'Window Panic', status: 'PLAY', summary: 'Shoot 30 colored windows before time runs out.' },
  { id: 'depot-party', name: 'Depot Grill Party', status: 'PLAY', summary: 'Bar party inside the Depot Grill. Dance, chat, party playlist.' },
];
