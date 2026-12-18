import { CAMPUS_FOOTPRINTS, CAMPUS_LOCATION_DATA, CAMPUS_ROAD_DATA, CAMPUS_GAMEPLAY } from './campus-data.js';

export const PLAYER_REFERENCE_HEIGHT_METERS = 1.95;

export const GAME_CONFIG = {
  title: 'TRINE: THE CHRISTMAS HEIST',
  version: '0.35.0',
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
// Quest Hall (v0.35.0 forensic fix): the only building-kind location with
// no footprint at all - a label floating over Lot 26 asphalt. No surveyed
// outline exists in the data, so this is a SENSIBLE INFERRED footprint,
// labelled as such: the record's own 26x17 m extent, shifted east so its
// west wall clears the service drive that runs through the official point
// (-211.9,-394; drive centreline x~-218.5 there, ribbon edge x~-215.5) and
// north so it clears the unnamed house to the south-east. Verified by
// sampling: 0 footprint samples inside another building or on a road
// ribbon. It sits on the Lot 26 parking polygon, so stall generation
// (which rejects stalls inside buildings) automatically keeps cars out.
// Replace with a surveyed outline if one is ever sourced.
patchedFootprints.push({
  name: 'Quest Hall', cat: 'Health and Services', h: 5.5, holes: [],
  poly: rectPoly(-213, -400.5, -187, -383.5),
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
  // Quest is in NO official layer and its description is the Campus
  // Health Center; 'Student Life and Dining' had no source basis.
  'Quest Hall': { w: 26, d: 17, h: 5.5, cat: 'Health and Services' },
  // Record heights synced to effective mesh heights (v0.35.0): Reiners
  // renders at the 8.5 m override, Ford at 11 m, Taylor at 9.5 m, and
  // Ingledue's point block is the 5.5 m block, not the 8.5 m west block.
  'Reiners Hall/Stadium Hall': { h: 8.5 },
  'Ford Hall': { h: 11 },
  'Taylor Hall': { h: 9.5 },
  // 'UNIVERSITY CENTER' collided with University Center Apartments.
  'Rick L. and Vicki L. James University Center': { h: 11, label: 'JAMES UNIVERSITY CENTER' },
  'Thunder Dome': { w: 64, d: 52 },
  'Ryan Tennis Center': { kind: 'tennis', w: 105, d: 25, h: 0.2 },
  'Steel Dynamics Inc. Center for Engineering and Computing': { w: 22, d: 16, h: 11 },
  'T. Furth Center for Performing Arts': { h: 12 },
  'Thunder Ice Arena': { h: 15 },
  'Trine Family Training Center': { w: 34, d: 22, h: 8 },
  'Ingledue Villas': { h: 5.5 },
  'Lot 7': { x: 212, z: -337 },
  'Lot 8': { x: 428, z: -456 },
  'Lot 10': { x: 236, z: -313 },
};
// Official map layers (map.trine.edu ULAY sets, forensic Area 1): a
// location can sit in several layers at once (63 memberships over 40
// locations), so membership is stored as cats[] exactly as sourced and
// cat is kept only as the documented primary used for palettes/labels.
// Campus Tour (14) and Engineering (4) exist only in cats[] - no UI reads
// them yet, but the data no longer throws them away. Documented
// inferences where cat has no layer basis: Fabiani Hall -> Student
// Residences (description-based; source layer is Campus Tour only),
// Quest Hall -> Health and Services (in no layer; Campus Health Center),
// the 19 lots -> Parking (game category; source lots are unlayered).
// The 60 records are the Campus Map selectable set; the source also has
// a 61st building (Brooks, Fort Wayne - correctly excluded) and 19 nested
// facilities (CAMPUS_FACILITIES below).
const LAYER_MEMBERS = {
  Academic: ['Best Hall', 'Fawick Hall', 'Ford Hall',
    'Jim and Joan Bock Center for Innovation and Biomedical Engineering',
    'John and Mary Pellegrino Student Design Center', 'Shambaugh Hall',
    'Steel Dynamics Inc. Center for Engineering and Computing',
    'T. Furth Center for Performing Arts', 'Taylor Hall'],
  Administrative: ['C.W. Sponsel Administration Center', 'Campus Operations',
    'Capri Hall', 'Forman Hall/Trine Welcome Center', 'Reiners Hall/Stadium Hall',
    'Rick L. and Vicki L. James University Center', 'Shambaugh Hall'],
  Athletics: ['Fred Zollner Athletic Stadium', 'Hershey Hall', 'Jannen Field',
    'Keith E. Busse/Steel Dynamics Inc. Athletic and Recreation Center (ARC)',
    'MTI Center', 'Ryan Tennis Center', 'SportONE/Parkview Softball Field',
    'Thunder Dome', 'Thunder Ice Arena', 'Trine Family Training Center',
    'Weaver Soccer Field', 'Zollner Golf Course'],
  'Campus Tour': ['Fabiani Hall', 'Fawick Hall', 'Ford Hall',
    'Forman Hall/Trine Welcome Center', 'Fred Zollner Athletic Stadium',
    'Hershey Hall',
    'Keith E. Busse/Steel Dynamics Inc. Athletic and Recreation Center (ARC)',
    'Moyer Apartments', 'MTI Center', 'Reiners Hall/Stadium Hall',
    'Rick L. and Vicki L. James University Center', 'Ryan Tennis Center',
    'Steel Dynamics Inc. Center for Engineering and Computing',
    'Widmann Apartments'],
  Engineering: ['Fawick Hall',
    'Jim and Joan Bock Center for Innovation and Biomedical Engineering',
    'John and Mary Pellegrino Student Design Center',
    'Steel Dynamics Inc. Center for Engineering and Computing'],
  'Guest Housing': ['Fred Zollner Athletic Stadium', 'Trine Guest Cottage'],
  'Student Life and Dining': ['Ford Hall',
    'Rick L. and Vicki L. James University Center',
    'Steel Dynamics Inc. Center for Engineering and Computing', 'The Depot Grill'],
  'Student Residences': ['Bukoff Apartments', 'Ingledue Villas',
    'Moss Street Apartments', 'Moyer Apartments', 'Reiners Hall/Stadium Hall',
    'Seculoff Apartments', 'Summit Street Apartments', 'Trine Villas',
    'University Center Apartments', 'Widmann Apartments', 'Wilson Apartments'],
};
const catsFor = (name) => Object.entries(LAYER_MEMBERS)
  .filter(([, members]) => members.includes(name)).map(([layer]) => layer);
// 60 Campus Map locations (names/positions official; primary cat derived,
// full layer membership in cats[]).
export const CAMPUS_LOCATIONS = CAMPUS_LOCATION_DATA.map((place) => {
  const fixed = LOCATION_FIXES[place.name]
    ? { ...place, ...LOCATION_FIXES[place.name] } : place;
  return { ...fixed, cats: catsFor(place.name) };
});
// The 19 nested facilities (FAC) from the official map data: no geometry
// of their own, selectable in the source via their parent building. Here
// they are child POIs of the parent (label/minimap only, no new meshes).
const FACILITY_RECORDS = [
  ['Club Z', 'MTI Center'],
  ['Fabiani Theatre', 'Rick L. and Vicki L. James University Center'],
  ['Ketner Sports Center', 'Hershey Hall'],
  ['Makerspace Innovation Learning Lab (MILL)',
    'Steel Dynamics Inc. Center for Engineering and Computing'],
  ['Mark and Sarah Music / Ruoff Mortgage Esports Arena', 'Best Hall'],
  ['Metal Technologies Health and Fitness Center', 'Fred Zollner Athletic Stadium'],
  ['Podcast Studio', 'Taylor Hall'],
  ['Ryan Concert Hall', 'T. Furth Center for Performing Arts'],
  ['Ryan Pro Shop', 'MTI Center'],
  ['Ryan Skywalk', 'Fred Zollner Athletic Stadium'],
  ['Shive Field', 'Fred Zollner Athletic Stadium'],
  ["Storm's A-Brewing", 'Steel Dynamics Inc. Center for Engineering and Computing'],
  ['The Bean Counter', 'Ford Hall'],
  ['The LINK', 'Rick L. and Vicki L. James University Center'],
  ['Trine Bowling Alley', 'MTI Center'],
  ['Trine Broadcasting Network', 'Rick L. and Vicki L. James University Center'],
  ['Trine University Bookstore', 'Rick L. and Vicki L. James University Center'],
  ['Wells Theater', 'Taylor Hall'],
  ['Whitney Commons Café', 'Rick L. and Vicki L. James University Center'],
];
export const CAMPUS_FACILITIES = FACILITY_RECORDS.map(([name, parent], index) => {
  const host = CAMPUS_LOCATIONS.find((place) => place.name === parent);
  // Deterministic small offset around the parent point so sibling POIs do
  // not stack on one spot; the marker means "inside this building".
  const siblings = FACILITY_RECORDS.filter(([, p]) => p === parent).length;
  const slot = FACILITY_RECORDS.slice(0, index).filter(([, p]) => p === parent).length;
  const angle = siblings > 1 ? (slot / siblings) * Math.PI * 2 : 0;
  const radius = siblings > 1 ? Math.min(16, 6 + siblings * 2.5) : 0;
  return {
    id: `fac-${index + 1}`, name, parent, kind: 'facility',
    x: host.x + Math.cos(angle) * radius,
    z: host.z + Math.sin(angle) * radius,
    hostX: host.x, hostZ: host.z,
  };
});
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
