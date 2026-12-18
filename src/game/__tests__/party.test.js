import { describe, expect, it } from 'vitest';
import {
  sanitizeChat, danceState, isOnDanceFloor,
  PARTY_SPAWN, PARTY_ROOM, CHAT_MAX_LENGTH,
} from '../party.js';
import { GAME_MODES } from '../config.js';
import { PARTY_RADIO_TRACKS, RADIO_TRACKS } from '../radio.js';

describe('Depot Grill Party', () => {
  it('is the 8th playable mode', () => {
    expect(GAME_MODES).toHaveLength(8);
    expect(GAME_MODES.at(-1).id).toBe('depot-party');
    expect(GAME_MODES.every((m) => m.status === 'PLAY')).toBe(true);
  });
  it('spawns inside the room on the dance floor', () => {
    expect(PARTY_SPAWN.x).toBeGreaterThan(PARTY_ROOM.minX);
    expect(PARTY_SPAWN.x).toBeLessThan(PARTY_ROOM.maxX);
    expect(PARTY_SPAWN.z).toBeGreaterThan(PARTY_ROOM.minZ);
    expect(PARTY_SPAWN.z).toBeLessThan(PARTY_ROOM.maxZ);
    expect(isOnDanceFloor(PARTY_SPAWN.x, PARTY_SPAWN.z)).toBe(true);
  });
  it('auto-dances when still in party, stops when moving', () => {
    expect(danceState({ inParty: true, moving: false })).toBe(true);
    expect(danceState({ inParty: true, moving: true })).toBe(false);
    expect(danceState({ inParty: false, moving: false })).toBe(false);
    expect(danceState({ inParty: true, moving: false, crouching: true })).toBe(false);
    expect(danceState({ inParty: true, moving: false, riding: true })).toBe(false);
  });
  it('sanitises chat: no HTML, capped length, collapsed whitespace', () => {
    expect(sanitizeChat('<script>alert(1)</script>')).not.toContain('<');
    expect(sanitizeChat('<b>hi</b>   there')).toBe('b hi /b there');
    expect(sanitizeChat('x'.repeat(200))).toHaveLength(CHAT_MAX_LENGTH);
    expect(sanitizeChat('  hello\n\nworld  ')).toBe('hello world');
    expect(sanitizeChat(null)).toBe('');
    expect(sanitizeChat(42)).toBe('');
  });
  it('party playlist reuses embedded previews only', () => {
    expect(PARTY_RADIO_TRACKS.length).toBeGreaterThanOrEqual(6);
    for (const track of PARTY_RADIO_TRACKS) {
      expect(RADIO_TRACKS).toContain(track);
      expect(track.preview.startsWith('data:audio/')).toBe(true);
    }
  });
});

import {
  partyGroundOffset, isPartyBlocked, auditPartyPerimeter, PARTY_DANCE_TILE_LIFT,
  auditPartyPlacement, partyColliders, PARTY_LAYOUT, PARTY_INTERIOR_Y_OFFSET,
  PARTY_STAGE, PARTY_SOLE_OFFSETS, isOnPartyStage,
} from '../party.js';

describe('Depot Grill Party v0.33.1 fixes', () => {
  it('feet ground on floor top / dance tile top, never below', () => {
    expect(partyGroundOffset(269.5, -282)).toBe(PARTY_DANCE_TILE_LIFT); // spawn on dance floor
    expect(partyGroundOffset(263.5, -275)).toBe(0); // wood floor
    expect(PARTY_DANCE_TILE_LIFT).toBeLessThanOrEqual(0.02);
  });
  it('perimeter walls block everywhere, no walk-through gaps', () => {
    const audit = auditPartyPerimeter([]);
    expect(audit.outsideTested).toBeGreaterThan(300);
    expect(audit.outsideBlocked).toBe(audit.outsideTested);
    // Corners and door area blocked too (exit is via trigger/menu).
    expect(isPartyBlocked(PARTY_ROOM.minX, PARTY_ROOM.minZ, 0.48, [])).toBe(true);
    expect(isPartyBlocked(269.5, PARTY_ROOM.maxZ - 0.1, 0.48, [])).toBe(true);
    // Room centre is walkable.
    expect(isPartyBlocked(269.5, -289, 0.48, [])).toBe(false);
  });
});

describe('Depot Grill Party v0.35.0 placement audit', () => {
  const audit = auditPartyPlacement();
  it('encloses the interior away from the exterior shell', () => {
    // Rotated solid Depot extrusion + skirt/window units sliced the
    // room; the enclosed set sits 80 m below, x/z unchanged.
    expect(PARTY_INTERIOR_Y_OFFSET).toBe(-80);
    expect(audit.enclosure.exteriorShellSeparationM).toBe(80);
    expect(audit.enclosure.walls).toBe(4);
    expect(audit.enclosure.ceiling).toBe(1);
  });
  it('has zero floating, intersecting or dance-blocking items', () => {
    expect(audit.itemsChecked).toBeGreaterThan(150);
    expect(audit.floating).toBe(0);
    expect(audit.intersections).toBe(0);
    expect(audit.intersectionPairs).toEqual([]);
    expect(audit.danceObstructions).toBe(0);
    expect(audit.chairsMisaligned).toBe(0);
    expect(audit.stoolsMisaligned).toBe(0);
    expect(audit.speakersMisaimed).toBe(0);
  });
  it('counts every placed item and NPC', () => {
    expect(audit.counts).toMatchObject({
      bottles: 48, glasses: 19, chairs: 12, stools: 7, tables: 6,
      posters: 9, windows: 9, pendants: 11, balloons: 20, confetti: 90,
      taps: 3, plants: 2, speakers: 2, speakerWoofers: 2,
      speakerTweeters: 2, speakerGrilles: 2, stringBulbs: 75, npcsBarSeated: 4,
      npcsCouple: 2, npcsPoleDancer: 1, npcsDancers: 5,
      npcsTableGroup: 2, npcsStandingGroup: 2, npcsDj: 1, npcsTotal: 17,
    });
    expect(audit.counts.colliders).toBe(partyColliders().length);
  });
  it('glasses and bottles sit exactly on their surfaces', () => {
    for (const glass of PARTY_LAYOUT.glasses) {
      expect([PARTY_LAYOUT.bar.topY, 1.02]).toContain(glass.surfaceY);
    }
    for (const shelf of PARTY_LAYOUT.shelves) {
      expect(shelf.topY).toBeCloseTo(shelf.y + 0.035, 6);
      // Top-shelf bottles clear the neon sign bottom (3.4).
      expect(shelf.topY + 0.54).toBeLessThan(3.4);
    }
  });
  it('reachable area connects spawn/dance/bar/tables/exit, cavities sealed', () => {
    expect(audit.blockedPaths).toBe(0);
    expect(Object.values(audit.reachable).every(Boolean)).toBe(true);
    expect(Object.values(audit.cavityReachable).some(Boolean)).toBe(false);
    expect(audit.reachableCells).toBeGreaterThan(4000);
    const colliders = partyColliders();
    // Behind the bar and the DJ spot are blocked at player radius.
    expect(isPartyBlocked(269.5, PARTY_LAYOUT.bar.z, 0.48, colliders)).toBe(true);
    expect(isPartyBlocked(PARTY_LAYOUT.dj.x, PARTY_LAYOUT.dj.z, 0.48, colliders)).toBe(true);
    expect(isPartyBlocked(PARTY_SPAWN.x, PARTY_SPAWN.z, 0.48, colliders)).toBe(false);
  });
  it('grounds feet on wood, dance tiles and stage', () => {
    expect(partyGroundOffset(263.5, -275)).toBe(0);
    expect(partyGroundOffset(PARTY_SPAWN.x, PARTY_SPAWN.z)).toBe(PARTY_DANCE_TILE_LIFT);
    expect(isOnPartyStage(269.5, -275)).toBe(true);
    expect(partyGroundOffset(269.5, -275)).toBe(PARTY_STAGE.top);
    // Measured sole offsets: idle/dance never below the surface.
    expect(PARTY_SOLE_OFFSETS.humanIdle).toBe(0.025);
    expect(PARTY_SOLE_OFFSETS.humanDanceMin).toBeGreaterThanOrEqual(0);
    expect(audit.npcGrounding).toEqual({
      barHipY: 0.83, coupleFeetY: 0, poleFeetY: 0.22, djFeetY: 0.18,
      dancersFeetY: PARTY_DANCE_TILE_LIFT, tableSeatY: 0.59, standingFeetY: 0,
    });
    // No NPC uses the removed Blondie roster entry.
    const npcCharacters = [
      ...PARTY_LAYOUT.npcs.bar, ...PARTY_LAYOUT.npcs.couple,
      PARTY_LAYOUT.npcs.poleDancer, ...PARTY_LAYOUT.npcs.dancers,
      ...PARTY_LAYOUT.npcs.tableGroup, ...PARTY_LAYOUT.npcs.standingGroup,
    ].map((n) => n.character);
    expect(npcCharacters).not.toContain('blondie');
    expect(npcCharacters).toHaveLength(16); // + DJ Glenn = 17 total
    // Dancers keep spawn and the exit route clear.
    for (const dancer of PARTY_LAYOUT.npcs.dancers) {
      expect(Math.hypot(dancer.x - PARTY_SPAWN.x, dancer.z - PARTY_SPAWN.z)).toBeGreaterThan(2.5);
      expect(dancer.z).toBeLessThan(-284);
    }
  });
  it('back bar is flush to the wall and the couple is close enough to kiss', () => {
    expect(PARTY_LAYOUT.backBar.z - PARTY_LAYOUT.backBar.halfZ)
      .toBeCloseTo(PARTY_ROOM.minZ + 0.125, 6);
    const [a, b] = PARTY_LAYOUT.npcs.couple;
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.75);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.55);
  });
  it('speakers are cabinets on stands facing the dance floor', () => {
    for (const speaker of PARTY_LAYOUT.speakers) {
      expect(speaker.baseY).toBe(PARTY_STAGE.top);
      expect(speaker.cabinetTopY - speaker.cabinetBottomY).toBeCloseTo(0.9, 6);
      expect(speaker.z).toBeLessThan(PARTY_STAGE.maxZ);
    }
  });
});
