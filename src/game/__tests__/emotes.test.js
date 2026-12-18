import { describe, expect, it } from 'vitest';
import {
  EMOTES, sanitizeEmote, emoteForKey, emoteDuration, emoteBubble,
  activeEmote, emoteEnvelope,
} from '../emotes.js';

describe('Emotes', () => {
  it('has 8 unique emotes on keys 1-8', () => {
    expect(EMOTES).toHaveLength(8);
    expect(new Set(EMOTES.map((e) => e.id)).size).toBe(8);
    expect(EMOTES.map((e) => e.key)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(EMOTES.map((e) => e.id)).toEqual(
      ['dance', 'jump', 'wave', 'spin', 'dab', 'clap', 'bow', 'heart']);
    for (const emote of EMOTES) {
      expect(emote.duration).toBeGreaterThanOrEqual(0.8);
      expect(emote.duration).toBeLessThanOrEqual(3);
      expect(emoteBubble(emote.id).length).toBeGreaterThan(0);
    }
  });
  it('sanitises untrusted emote ids (network sync)', () => {
    expect(sanitizeEmote('dab')).toBe('dab');
    expect(sanitizeEmote('heart')).toBe('heart');
    expect(sanitizeEmote('<script>')).toBeNull();
    expect(sanitizeEmote('DAB')).toBeNull();
    expect(sanitizeEmote('')).toBeNull();
    expect(sanitizeEmote(null)).toBeNull();
    expect(sanitizeEmote(42)).toBeNull();
    expect(sanitizeEmote({ id: 'dab' })).toBeNull();
    expect(sanitizeEmote('x'.repeat(100))).toBeNull();
  });
  it('maps keys 1-8 and rejects others', () => {
    expect(emoteForKey('1')).toBe('dance');
    expect(emoteForKey('2')).toBe('jump');
    expect(emoteForKey('8')).toBe('heart');
    expect(emoteForKey('9')).toBeNull();
    expect(emoteForKey('w')).toBeNull();
  });
  it('active emote progresses then expires', () => {
    const emote = { id: 'spin', startedAt: 10 };
    const mid = activeEmote(emote, 10 + emoteDuration('spin') / 2);
    expect(mid.id).toBe('spin');
    expect(mid.progress).toBeCloseTo(0.5);
    expect(activeEmote(emote, 10 + emoteDuration('spin') + 0.01)).toBeNull();
    expect(activeEmote({ id: 'nope', startedAt: 0 }, 0.1)).toBeNull();
    expect(activeEmote(null, 0)).toBeNull();
  });
  it('envelope blends in and out', () => {
    expect(emoteEnvelope(0)).toBe(0);
    expect(emoteEnvelope(0.5)).toBe(1);
    expect(emoteEnvelope(1)).toBe(0);
  });
});
