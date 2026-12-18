import { describe, expect, it } from 'vitest';
import { RoomSession, makeRoomCode } from '../multiplayer.js';

describe('multiplayer', () => {
  it('makes 5-character room codes', () => {
    expect(makeRoomCode()).toMatch(/^[A-Z2-9]{5}$/);
  });
  it('sends nothing without a peer', () => {
    expect(() => new RoomSession().sendState({ x: 0 })).not.toThrow();
  });
});
