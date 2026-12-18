export function getTeamSizes(playerCount, teamCount = 2) {
  if (!Number.isInteger(playerCount) || playerCount < 0) throw new TypeError('playerCount must be a non-negative integer');
  if (!Number.isInteger(teamCount) || teamCount < 1) throw new TypeError('teamCount must be a positive integer');
  const base = Math.floor(playerCount / teamCount);
  const remainder = playerCount % teamCount;
  return Array.from({ length: teamCount }, (_, index) => base + (index < remainder ? 1 : 0));
}

export function getKiskoHolderCount(playerCount) {
  if (!Number.isInteger(playerCount) || playerCount < 0) throw new TypeError('playerCount must be a non-negative integer');
  if (playerCount < 4) return 0;
  return Math.min(3, Math.floor(playerCount / 4));
}

export function isInsideDeliveryZone(player, target, radius = 5.8) {
  if (!player || !target || !Number.isFinite(player.x) || !Number.isFinite(player.z) || !Number.isFinite(target.x) || !Number.isFinite(target.z)) {
    throw new TypeError('player and target must contain finite x and z coordinates');
  }
  return Math.hypot(player.x - target.x, player.z - target.z) <= radius;
}

export function isRadarActive(elapsedSeconds, interval = 10, revealSeconds = 3) {
  if (![elapsedSeconds, interval, revealSeconds].every(Number.isFinite) || interval <= 0 || revealSeconds < 0 || revealSeconds > interval) {
    throw new TypeError('invalid radar timing values');
  }
  const phase = ((elapsedSeconds % interval) + interval) % interval;
  return phase < revealSeconds;
}
