import { describe, expect, it } from 'vitest';
import {
  MAX_ROOM_PLAYERS,
  PUBLIC_PARTY_CODE,
  RoomSession,
  canAcceptGuest,
  formatRoomStatus,
  hasRoomCapacity,
  isHostUnavailableError,
  isRoomFull,
  makeRoomCode,
  publicPartyPeerId,
  roomFullMessage,
  roomPeerId,
  shouldTryHostingAfterJoinFailure,
} from '../multiplayer.js';

describe('multiplayer', () => {
  it('makes 5-character room codes', () => {
    expect(makeRoomCode()).toMatch(/^[A-Z2-9]{5}$/);
  });
  it('sends nothing without a peer', () => {
    expect(() => new RoomSession().sendState({ x: 0 })).not.toThrow();
    expect(new RoomSession().sendChat('hello')).toBeNull();
  });
  it('starts disconnected and destroys idempotently', () => {
    const room = new RoomSession();
    expect(room.connected).toBe(false);
    expect(room.playerCount).toBe(0);
    expect(room.isPublic).toBe(false);
    expect(() => { room.destroy(); room.destroy(); }).not.toThrow();
  });
});

describe('public party identity', () => {
  it('uses one fixed public room that private codes cannot collide with', () => {
    expect(PUBLIC_PARTY_CODE).toBe('PUBLIC-PARTY');
    expect(PUBLIC_PARTY_CODE.length).toBeGreaterThan(5);
    expect(publicPartyPeerId()).toBe(roomPeerId(PUBLIC_PARTY_CODE));
    expect(publicPartyPeerId()).toContain('PUBLIC-PARTY');
    for (let i = 0; i < 50; i += 1) {
      expect(roomPeerId(makeRoomCode())).not.toBe(publicPartyPeerId());
    }
  });
  it('normalises room codes into peer ids', () => {
    expect(roomPeerId(' abc12 ')).toBe(roomPeerId('ABC12'));
  });
});

describe('room capacity (max 12 total)', () => {
  it('caps rooms at 12 players including the host', () => {
    expect(MAX_ROOM_PLAYERS).toBe(12);
    expect(hasRoomCapacity(1)).toBe(true);
    expect(hasRoomCapacity(11)).toBe(true); // 12th player still fits
    expect(hasRoomCapacity(12)).toBe(false); // 13th does not
    expect(hasRoomCapacity(13)).toBe(false);
    expect(isRoomFull(11)).toBe(false);
    expect(isRoomFull(12)).toBe(true);
  });
  it('lets a host accept 11 guests and rejects the 12th guest (13th player)', () => {
    expect(canAcceptGuest(0)).toBe(true);
    expect(canAcceptGuest(10)).toBe(true); // becomes player 12
    expect(canAcceptGuest(11)).toBe(false); // would become player 13
    expect(canAcceptGuest(12)).toBe(false);
  });
  it('honours a custom cap', () => {
    expect(hasRoomCapacity(3, 4)).toBe(true);
    expect(hasRoomCapacity(4, 4)).toBe(false);
    expect(canAcceptGuest(2, 4)).toBe(true);
    expect(canAcceptGuest(3, 4)).toBe(false);
  });
});

describe('room-full message', () => {
  it('is friendly and specific for the public party', () => {
    const message = roomFullMessage({ isPublic: true });
    expect(message).toContain('public party is full');
    expect(message).toContain('12/12');
    expect(message).toMatch(/try again|private room/);
  });
  it('is friendly and specific for a private room', () => {
    const message = roomFullMessage({ isPublic: false });
    expect(message).toContain('room is full');
    expect(message).toContain('12/12');
    expect(message).not.toBe(roomFullMessage({ isPublic: true }));
  });
});

describe('host-unavailable detection (when a guest may become host)', () => {
  it('treats no-host failures as hostable', () => {
    for (const type of ['peer-unavailable', 'join-timeout', 'host-unavailable']) {
      const error = new Error('nope');
      error.type = type;
      expect(isHostUnavailableError(error)).toBe(true);
      expect(shouldTryHostingAfterJoinFailure(error)).toBe(true);
    }
    expect(isHostUnavailableError(new Error('Room ABC12 not found (host offline?)'))).toBe(true);
  });
  it('never hosts over a full room or a network failure', () => {
    for (const type of ['room-full', 'unavailable-id', 'broker-timeout', 'network-error', 'cancelled']) {
      const error = new Error('nope');
      error.type = type;
      expect(isHostUnavailableError(error)).toBe(false);
    }
    expect(isHostUnavailableError(null)).toBe(false);
    expect(isHostUnavailableError(new Error('PeerJS CDN unreachable (offline?)'))).toBe(false);
  });
});

describe('room status lines', () => {
  it('describes public host and guest with counts', () => {
    expect(formatRoomStatus({ isPublic: true, isHost: true, playerCount: 1 }))
      .toContain("you're the host (1/12 players)");
    expect(formatRoomStatus({ isPublic: true, isHost: false, playerCount: 12 }))
      .toContain("you're in (12/12 players)");
  });
  it('describes private rooms with their code', () => {
    expect(formatRoomStatus({ isHost: true, code: 'ABC12', playerCount: 3 }))
      .toContain('Room ABC12: 3/12 players');
    expect(formatRoomStatus({ isHost: false, code: 'ABC12', playerCount: 3 }))
      .toContain('Joined room ABC12 (3/12 players)');
  });
});
