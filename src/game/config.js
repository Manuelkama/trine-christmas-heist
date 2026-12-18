import { CAMPUS_FOOTPRINTS, CAMPUS_LOCATION_DATA, CAMPUS_ROAD_DATA, CAMPUS_GAMEPLAY } from './campus-data.js';

export const PLAYER_REFERENCE_HEIGHT_METERS = 1.95;

export const GAME_CONFIG = {
  title: 'TRINE: THE CHRISTMAS HEIST',
  version: '0.23.2',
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

// 60 official Trine Angola locations (names/categories/positions from map.trine.edu).
export const CAMPUS_LOCATIONS = CAMPUS_LOCATION_DATA;
// 181 real building footprints (Overture Maps / OSM), extruded in world.js.
export const BUILDINGS = CAMPUS_FOOTPRINTS;
// Real road, service-drive, footway and rail centre-lines (Overture Maps / OSM).
export const CAMPUS_ROADS = CAMPUS_ROAD_DATA;
export const PARKING_AREAS = CAMPUS_LOCATIONS.filter((item) => item.kind === 'parking');

export const PLAYER_START = CAMPUS_GAMEPLAY.PLAYER_START;
export const ENTRY_SIGN_POSITION = CAMPUS_GAMEPLAY.ENTRY_SIGN_POSITION;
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
];
