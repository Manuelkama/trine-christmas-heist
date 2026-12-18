// Emotes (v0.32.0): 8 procedural emotes, keys 1-8 + tap bar, synced to
// room friends by id + sequence number. Pure data/logic here so the
// sanitiser and timing are unit-testable; posing lives in player.js.
export const EMOTES = [
  { id: 'dance', label: 'Dance', icon: '♪', key: '1', duration: 2.6, bubble: '♪ Dance ♪' },
  { id: 'jump', label: 'Jump', icon: '⬆', key: '2', duration: 1.2, bubble: 'Jump!' },
  { id: 'wave', label: 'Wave', icon: '✋', key: '3', duration: 2.0, bubble: 'Hey!' },
  { id: 'spin', label: 'Spin', icon: '↻', key: '4', duration: 1.6, bubble: 'Spin!' },
  { id: 'dab', label: 'Dab', icon: '⚡', key: '5', duration: 1.8, bubble: 'Dab!' },
  { id: 'clap', label: 'Clap', icon: '👏', key: '6', duration: 2.0, bubble: '👏👏👏' },
  { id: 'bow', label: 'Bow', icon: '🎩', key: '7', duration: 2.0, bubble: 'Thank you!' },
  { id: 'heart', label: 'Heart', icon: '♥', key: '8', duration: 2.2, bubble: '♥ ♥ ♥' },
];

const BY_ID = new Map(EMOTES.map((emote) => [emote.id, emote]));
const BY_KEY = new Map(EMOTES.map((emote) => [emote.key, emote]));

// Network/UI input is untrusted: only known emote ids pass, anything
// else (objects, markup, oversized strings) becomes null.
export function sanitizeEmote(value) {
  if (typeof value !== 'string' || value.length > 16) return null;
  return BY_ID.has(value) ? value : null;
}

export function emoteForKey(key) {
  return BY_KEY.get(key)?.id || null;
}

export function emoteDuration(id) {
  return BY_ID.get(id)?.duration || 0;
}

export function emoteBubble(id) {
  return BY_ID.get(id)?.bubble || '';
}

// Active emote at time `now`, or null once finished. Progress is
// clamped 0..1; moving cancels at the Game level, not here.
export function activeEmote(emote, now) {
  if (!emote || !sanitizeEmote(emote.id)) return null;
  const duration = emoteDuration(emote.id);
  const elapsed = now - emote.startedAt;
  if (elapsed < 0 || elapsed >= duration) return null;
  return { id: emote.id, elapsed, progress: elapsed / duration, duration };
}

// Smooth in/out envelope so poses blend instead of snapping.
export function emoteEnvelope(progress) {
  const p = Math.max(0, Math.min(1, progress));
  return Math.max(0, Math.min(1, p * 6, (1 - p) * 6));
}
