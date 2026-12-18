// Room-code multiplayer over WebRTC (PeerJS public broker).
//
// No custom server: the host registers a peer id derived from the room
// code, guests connect to it, and the host relays position updates.
// The public party is one fixed room everyone shares: joining it first
// tries the existing host and, if nobody is hosting, becomes the host.
// Limits (honest): needs internet, the free PeerJS broker must be up,
// NAT traversal can fail on strict networks, and only player position /
// rotation / character choice / chat are synced (host-authoritative
// relay). Solo play never touches this module's network paths.

const PEERJS_CDN = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const ROOM_PREFIX = 'trine-christmas-heist-room-';

/** Hard cap for every room, public party included (host + guests). */
export const MAX_ROOM_PLAYERS = 12;

/**
 * Fixed code for the shared public party. Deliberately longer than the
 * 5-character private codes makeRoomCode() produces, so a private room
 * can never collide with (or be mistaken for) the public party.
 */
export const PUBLIC_PARTY_CODE = 'PUBLIC-PARTY';

const PRIVATE_JOIN_TIMEOUT_MS = 12000;
const PUBLIC_JOIN_TIMEOUT_MS = 7000;
// A host running this build answers a guest with a welcome / room-full
// message immediately. An older host sends neither, so a guest whose
// connection opened but heard nothing for this long assumes it was let in.
const WELCOME_GRACE_MS = 1500;
const PENDING_GUEST_TIMEOUT_MS = 15000;
const MAX_PUBLIC_JOIN_ATTEMPTS = 3;
// Guest re-hosting after the public host leaves: a few tries, then stop
// and let the player tap Public Party again instead of looping forever
// against a flapping party.
const MAX_REHOST_ATTEMPTS = 3;
const STABLE_CONNECTION_MS = 30000;

let peerJsPromise = null;
function loadPeerJs() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!peerJsPromise) {
    peerJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = PEERJS_CDN;
      script.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('PeerJS failed to load')));
      script.onerror = () => reject(new Error('PeerJS CDN unreachable (offline?)'));
      document.head.append(script);
    });
  }
  return peerJsPromise;
}

export function makeRoomCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i += 1) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}

/** PeerJS id a room code registers / connects to. */
export function roomPeerId(code) {
  return ROOM_PREFIX + String(code).trim().toUpperCase();
}

/** PeerJS id of the one fixed public-party room. */
export function publicPartyPeerId() {
  return roomPeerId(PUBLIC_PARTY_CODE);
}

/** True while a room with this many players (host included) has a seat. */
export function hasRoomCapacity(currentPlayerCount, maxPlayers = MAX_ROOM_PLAYERS) {
  return currentPlayerCount < maxPlayers;
}

/** True while a host with this many guests may accept one more. */
export function canAcceptGuest(currentGuestCount, maxPlayers = MAX_ROOM_PLAYERS) {
  return hasRoomCapacity(currentGuestCount + 1, maxPlayers);
}

export function isRoomFull(currentPlayerCount, maxPlayers = MAX_ROOM_PLAYERS) {
  return !hasRoomCapacity(currentPlayerCount, maxPlayers);
}

/** Friendly message the 13th player sees instead of a silent drop. */
export function roomFullMessage({ isPublic = false, maxPlayers = MAX_ROOM_PLAYERS } = {}) {
  return isPublic
    ? `The public party is full (${maxPlayers}/${maxPlayers}) — try again in a bit, or host a private room for your friends.`
    : `That room is full (${maxPlayers}/${maxPlayers}) — ask the host for a new room, or host your own.`;
}

/**
 * True when a join failed because no host answered (nobody hosting, host
 * gone, or the connection never opened) — the one case where a public
 * party guest should try becoming the host. A full room, a broker/CDN
 * failure, or a cancelled attempt must never trigger hosting.
 */
export function isHostUnavailableError(error) {
  if (!error) return false;
  if (error.type === 'peer-unavailable' || error.type === 'join-timeout' || error.type === 'host-unavailable') {
    return true;
  }
  return /not found|host offline|peer-unavailable/i.test(error.message || '');
}

export function shouldTryHostingAfterJoinFailure(error) {
  return isHostUnavailableError(error);
}

/** Status line for a room the local player is in. */
export function formatRoomStatus({
  isPublic = false,
  isHost = false,
  code = null,
  playerCount = 1,
  maxPlayers = MAX_ROOM_PLAYERS,
} = {}) {
  const count = `${playerCount}/${maxPlayers} players`;
  if (isPublic) {
    return isHost
      ? `Public party: you're the host (${count}). Friends can drop in with Public Party.`
      : `Public party: you're in (${count}). Pick a mode to play together.`;
  }
  return isHost
    ? `Room ${code}: ${count} connected.`
    : `Joined room ${code} (${count}). Pick a mode to play together.`;
}

function makeError(message, type) {
  const error = new Error(message);
  if (type) error.type = type;
  return error;
}

export class RoomSession {
  constructor({ onStatus = () => {}, onRemoteState = () => {}, onRemoteLeave = () => {}, onChat = () => {} } = {}) {
    this.onStatus = onStatus;
    this.onRemoteState = onRemoteState;
    this.onRemoteLeave = onRemoteLeave;
    this.onChat = onChat;
    this.peer = null;
    this.connections = new Map(); // peerId -> DataConnection (open only)
    this.isHost = false;
    this.isPublic = false;
    this.code = null;
    this.localId = null;
    this.remoteIds = new Set();
    this.maxPlayers = MAX_ROOM_PLAYERS;
    this._pendingGuests = new Map(); // peerId -> { conn, timer } host-side seat reservations
    this._pendingJoin = null; // { conn, resolve, reject, timer, graceTimer }
    this._openWaiter = null; // { peer, resolve, reject, timer }
    this._peerOpen = false;
    this._joined = false; // host registered, or guest welcomed / let in
    this._welcomed = false;
    this._knownPlayerCount = 0; // guest-side count from welcome / room-status
    this._connectedSince = 0;
    this._destroyed = false;
    this._generation = 0; // bumped by destroy() and each top-level attempt
    this._peerGeneration = 0; // bumped whenever the peer is replaced
    this._rehostAttempts = 0;
    this._rehostTimer = null;
    this._rehostInFlight = false;
  }

  /** Players in the room including the local player (0 when not in one). */
  get playerCount() {
    if (!this.peer || !this._joined) return 0;
    if (this.isHost) return this.connections.size + 1;
    return this._knownPlayerCount || this.remoteIds.size + 1;
  }

  get connected() {
    return Boolean(this.peer) && this._peerOpen && this._joined
      && (this.isHost || this.connections.size > 0);
  }

  async host(code, { isPublic = false } = {}) {
    const generation = this._beginOperation();
    return this._host(code, { isPublic, generation });
  }

  async join(code, { isPublic = false, timeoutMs = PRIVATE_JOIN_TIMEOUT_MS } = {}) {
    const generation = this._beginOperation();
    return this._join(code, { isPublic, timeoutMs, generation });
  }

  /**
   * Join the one fixed public party. Tries the existing host first; if
   * nobody is hosting, becomes the host. If another player wins the
   * race to host in between (unavailable-id), joins them instead.
   * Resolves { code, isHost, isPublic: true, playerCount }.
   * Rejects with a friendly room-full error (error.type 'room-full')
   * when the party already has MAX_ROOM_PLAYERS players.
   */
  async joinPublicParty({ isRehost = false } = {}) {
    const generation = this._beginOperation();
    if (!isRehost) this._rehostAttempts = 0;
    let lastError = null;
    for (let attempt = 1; attempt <= MAX_PUBLIC_JOIN_ATTEMPTS; attempt += 1) {
      try {
        await this._join(PUBLIC_PARTY_CODE, {
          isPublic: true,
          timeoutMs: PUBLIC_JOIN_TIMEOUT_MS,
          generation,
        });
        return this._publicPartyResult();
      } catch (error) {
        this._assertCurrent(generation);
        lastError = error;
        // Full party, broker down, CDN unreachable: hosting cannot help.
        if (!shouldTryHostingAfterJoinFailure(error)) throw error;
        if (attempt === MAX_PUBLIC_JOIN_ATTEMPTS) break;
      }
      // Nobody answered: try to become the host. A short jitter spreads
      // out guests who all noticed the host leave at the same moment.
      await this._sleep(Math.floor(Math.random() * 400));
      this._assertCurrent(generation);
      try {
        await this._host(PUBLIC_PARTY_CODE, { isPublic: true, generation });
        return this._publicPartyResult();
      } catch (error) {
        this._assertCurrent(generation);
        lastError = error;
        // Someone else registered the public room first — loop around
        // and join them. Anything else (broker down) is final.
        if (error.type !== 'unavailable-id') throw error;
        await this._sleep(300 + Math.floor(Math.random() * 500));
        this._assertCurrent(generation);
      }
    }
    throw makeError(
      `The public party kept changing hosts — tap Public Party to try again.${lastError ? ` (${lastError.message})` : ''}`,
      'public-party-busy',
    );
  }

  _publicPartyResult() {
    return {
      code: PUBLIC_PARTY_CODE,
      isHost: this.isHost,
      isPublic: true,
      playerCount: this.playerCount,
      maxPlayers: this.maxPlayers,
    };
  }

  _beginOperation() {
    this._destroyed = false;
    this._generation += 1;
    this._cancelRehostTimer();
    this._resetPeer();
    return this._generation;
  }

  _assertCurrent(generation) {
    if (this._destroyed || generation !== this._generation) {
      throw makeError('Room attempt cancelled.', 'cancelled');
    }
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async _host(code, { isPublic, generation }) {
    const Peer = await loadPeerJs();
    this._assertCurrent(generation);
    this._resetPeer();
    this.isHost = true;
    this.isPublic = isPublic;
    this.code = String(code).trim().toUpperCase();
    const peer = new Peer(roomPeerId(this.code));
    this.peer = peer;
    const peerGeneration = this._peerGeneration;
    this._attachPeerHandlers(peer, peerGeneration);
    // Attach before 'open' so an early guest is never missed.
    peer.on('connection', (conn) => {
      if (peerGeneration === this._peerGeneration && this.peer === peer) this._adopt(conn, peerGeneration);
    });
    try {
      await this._waitOpen(peer);
      this._assertCurrent(generation);
    } catch (error) {
      if (generation === this._generation) this._resetPeer();
      throw error;
    }
    this.localId = peer.id;
    this._joined = true;
    this._connectedSince = Date.now();
    this.onStatus(isPublic
      ? formatRoomStatus({ isPublic, isHost: true, playerCount: 1, maxPlayers: this.maxPlayers })
      : `Hosting room ${this.code} — share the code, then pick a mode.`);
    return this.code;
  }

  async _join(code, { isPublic, timeoutMs, generation }) {
    const Peer = await loadPeerJs();
    this._assertCurrent(generation);
    this._resetPeer();
    this.isHost = false;
    this.isPublic = isPublic;
    this.code = String(code).trim().toUpperCase();
    const peer = new Peer();
    this.peer = peer;
    const peerGeneration = this._peerGeneration;
    this._attachPeerHandlers(peer, peerGeneration);
    try {
      await this._waitOpen(peer);
      this._assertCurrent(generation);
      this.localId = peer.id;
      const conn = peer.connect(roomPeerId(this.code), { reliable: true });
      this._adopt(conn, peerGeneration);
      await new Promise((resolve, reject) => {
        const pending = { conn, resolve, reject, timer: null, graceTimer: null };
        pending.timer = setTimeout(() => {
          this._settlePendingJoin(pending, makeError(
            isPublic
              ? 'No public party host answered.'
              : `Room ${this.code} not found (host offline?)`,
            'join-timeout',
          ));
        }, timeoutMs);
        this._pendingJoin = pending;
      });
      this._assertCurrent(generation);
    } catch (error) {
      if (generation === this._generation) this._resetPeer();
      throw error;
    }
    this._joined = true;
    this._connectedSince = Date.now();
    if (!this._welcomed) {
      // Legacy host sent no welcome; the open connection is the welcome.
      this.onStatus(formatRoomStatus({
        isPublic, isHost: false, code: this.code, playerCount: this.playerCount, maxPlayers: this.maxPlayers,
      }));
    }
    return this.code;
  }

  _attachPeerHandlers(peer, peerGeneration) {
    peer.on('open', () => {
      if (this.peer !== peer) return;
      this._peerOpen = true;
      if (this._openWaiter?.peer === peer) {
        const waiter = this._openWaiter;
        this._openWaiter = null;
        clearTimeout(waiter.timer);
        waiter.resolve();
      }
    });
    peer.on('error', (error) => {
      if (peerGeneration !== this._peerGeneration || this.peer !== peer) return;
      const type = error?.type || 'network-error';
      if (this._openWaiter?.peer === peer) {
        const waiter = this._openWaiter;
        this._openWaiter = null;
        clearTimeout(waiter.timer);
        waiter.reject(makeError(
          type === 'unavailable-id'
            ? (this.isPublic
              ? 'Another player just became the public party host.'
              : 'That room code is already hosting. Pick another code.')
            : `Network error: ${type}`,
          type,
        ));
        return;
      }
      // Guest connecting to a host id nobody registered: PeerJS reports
      // this on the peer, not on the connection.
      if (this._pendingJoin && type === 'peer-unavailable') {
        this._settlePendingJoin(this._pendingJoin, makeError(
          this.isPublic ? 'No public party host yet.' : `Room ${this.code} not found (host offline?)`,
          'peer-unavailable',
        ));
        return;
      }
      if (!this._destroyed && type !== 'peer-unavailable') {
        this.onStatus(`Network hiccup (${type}) — the room may need rejoining.`);
      }
    });
    peer.on('disconnected', () => {
      if (this.peer !== peer || this._destroyed) return;
      // Broker link dropped; existing WebRTC connections keep working,
      // but a host must re-register or new guests cannot find the room.
      try { peer.reconnect(); } catch { /* status below covers it */ }
    });
  }

  _waitOpen(peer) {
    if (this._peerOpen && this.peer === peer) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const waiter = { peer, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        if (this._openWaiter === waiter) this._openWaiter = null;
        reject(makeError('Could not reach the PeerJS broker (internet required).', 'broker-timeout'));
      }, PRIVATE_JOIN_TIMEOUT_MS);
      this._openWaiter = waiter;
    });
  }

  _settlePendingJoin(pending, error = null) {
    if (!pending || this._pendingJoin !== pending) return;
    this._pendingJoin = null;
    clearTimeout(pending.timer);
    clearTimeout(pending.graceTimer);
    if (error) pending.reject(error);
    else pending.resolve();
  }

  _adopt(conn, peerGeneration) {
    const isCurrent = () => peerGeneration === this._peerGeneration && !this._destroyed;
    let rejectedFull = false;
    let duplicate = false;

    if (this.isHost) {
      if (this.connections.has(conn.peer) || this._pendingGuests.has(conn.peer)) {
        duplicate = true;
      } else if (!canAcceptGuest(this.connections.size + this._pendingGuests.size, this.maxPlayers)) {
        // Reserve nothing: this guest is the 13th. It still gets a
        // friendly room-full message once its connection opens.
        rejectedFull = true;
      } else {
        // Reserve the seat now, before 'open', so a burst of guests
        // connecting at once cannot overshoot the cap.
        const timer = setTimeout(() => {
          if (this._pendingGuests.delete(conn.peer)) conn.close();
        }, PENDING_GUEST_TIMEOUT_MS);
        this._pendingGuests.set(conn.peer, { conn, timer });
      }
    }

    conn.on('open', () => {
      if (!isCurrent()) return;
      if (duplicate) {
        conn.close();
        return;
      }
      if (rejectedFull) {
        try {
          conn.send({
            type: 'room-full',
            code: this.code,
            isPublic: this.isPublic,
            playerCount: this.maxPlayers,
            maxPlayers: this.maxPlayers,
            message: roomFullMessage({ isPublic: this.isPublic, maxPlayers: this.maxPlayers }),
          });
        } catch { /* closing anyway */ }
        // Give the message a moment to flush before closing.
        setTimeout(() => conn.close(), 300);
        return;
      }
      const pendingGuest = this._pendingGuests.get(conn.peer);
      if (pendingGuest) {
        clearTimeout(pendingGuest.timer);
        this._pendingGuests.delete(conn.peer);
      }
      this.connections.set(conn.peer, conn);
      if (this.isHost) {
        conn.send({
          type: 'welcome',
          id: this.localId,
          code: this.code,
          isPublic: this.isPublic,
          playerCount: this.playerCount,
          maxPlayers: this.maxPlayers,
        });
        this.onStatus(formatRoomStatus({
          isPublic: this.isPublic, isHost: true, code: this.code,
          playerCount: this.playerCount, maxPlayers: this.maxPlayers,
        }));
        this._broadcastRoomStatus(conn.peer);
      } else if (this._pendingJoin?.conn === conn) {
        // Open, but not in yet: wait briefly for welcome / room-full.
        const pending = this._pendingJoin;
        pending.graceTimer = setTimeout(() => this._settlePendingJoin(pending), WELCOME_GRACE_MS);
      }
    });

    conn.on('data', (data) => {
      if (!isCurrent() || rejectedFull || duplicate || !data) return;
      if (this.isHost && !this.connections.has(conn.peer)) return; // still pending
      if (!this.isHost && data.type === 'welcome') {
        this._welcomed = true;
        this._knownPlayerCount = data.playerCount || this._knownPlayerCount;
        if (data.maxPlayers) this.maxPlayers = data.maxPlayers;
        this.remoteIds.add(data.id || conn.peer);
        this.onStatus(formatRoomStatus({
          isPublic: this.isPublic, isHost: false, code: this.code,
          playerCount: this.playerCount || data.playerCount || 1, maxPlayers: this.maxPlayers,
        }));
        this._settlePendingJoin(this._pendingJoin);
        return;
      }
      if (!this.isHost && data.type === 'room-full') {
        const message = data.message || roomFullMessage({ isPublic: this.isPublic, maxPlayers: data.maxPlayers || this.maxPlayers });
        this.onStatus(message);
        this._settlePendingJoin(this._pendingJoin, makeError(message, 'room-full'));
        return;
      }
      if (!this.isHost && data.type === 'room-status') {
        this._knownPlayerCount = data.playerCount || this._knownPlayerCount;
        if (this._joined) {
          this.onStatus(formatRoomStatus({
            isPublic: this.isPublic, isHost: false, code: this.code,
            playerCount: this.playerCount, maxPlayers: this.maxPlayers,
          }));
        }
        return;
      }
      if (data.type === 'leave' && !this.isHost) {
        this.remoteIds.delete(data.id);
        this.onRemoteLeave(data.id);
        return;
      }
      if (data.type === 'chat') {
        this.remoteIds.add(data.id);
        this.onChat(data);
        if (this.isHost) this._relay(data, conn.peer);
        return;
      }
      if (data.type !== 'state') return;
      this.remoteIds.add(data.id);
      this.onRemoteState(data);
      // Host relays guest states to the other guests (star topology).
      if (this.isHost) this._relay(data, conn.peer);
    });

    let dropped = false;
    const drop = () => {
      if (dropped || !isCurrent()) return;
      dropped = true;
      const pendingGuest = this._pendingGuests.get(conn.peer);
      if (pendingGuest?.conn === conn) {
        clearTimeout(pendingGuest.timer);
        this._pendingGuests.delete(conn.peer);
      }
      const wasConnected = this.connections.delete(conn.peer);
      if (duplicate || rejectedFull) return;
      if (this.isHost) {
        if (!wasConnected) return;
        this.remoteIds.delete(conn.peer);
        this.onRemoteLeave(conn.peer);
        // Tell the other guests, otherwise they keep a frozen ghost avatar.
        this._relay({ type: 'leave', id: conn.peer }, conn.peer);
        this.onStatus(formatRoomStatus({
          isPublic: this.isPublic, isHost: true, code: this.code,
          playerCount: this.playerCount, maxPlayers: this.maxPlayers,
        }));
        this._broadcastRoomStatus();
        return;
      }
      // Guest side: the only connection is to the host.
      if (this._pendingJoin?.conn === conn) {
        this._settlePendingJoin(this._pendingJoin, makeError(
          this.isPublic ? 'The public party host went away.' : `Room ${this.code} closed before you joined.`,
          'host-unavailable',
        ));
        return;
      }
      if (!wasConnected || !this._joined) return;
      const wasPublic = this.isPublic;
      const code = this.code;
      const connectedForMs = Date.now() - this._connectedSince;
      this._joined = false;
      this._welcomed = false;
      this._knownPlayerCount = 0;
      // Host gone: every relayed player is gone too.
      for (const id of new Set([conn.peer, ...this.remoteIds])) this.onRemoteLeave(id);
      this.remoteIds.clear();
      if (!wasPublic) {
        this.onStatus(`Host left room ${code} — party ended. Host a new room or join another code.`);
        return;
      }
      this._schedulePublicRehost(connectedForMs);
    };
    conn.on('close', drop);
    conn.on('error', drop);
  }

  _relay(message, exceptPeerId = null) {
    for (const [peerId, conn] of this.connections) {
      if (peerId !== exceptPeerId && conn.open) conn.send(message);
    }
  }

  _broadcastRoomStatus(exceptPeerId = null) {
    if (!this.isHost) return;
    this._relay({
      type: 'room-status',
      code: this.code,
      isPublic: this.isPublic,
      playerCount: this.playerCount,
      maxPlayers: this.maxPlayers,
    }, exceptPeerId);
  }

  _schedulePublicRehost(connectedForMs) {
    if (this._destroyed || this._rehostInFlight || this._rehostTimer) return;
    // A long stable stay earns a fresh set of tries; rapid host flapping
    // burns through the cap and stops instead of looping forever.
    if (connectedForMs >= STABLE_CONNECTION_MS) this._rehostAttempts = 0;
    if (this._rehostAttempts >= MAX_REHOST_ATTEMPTS) {
      this.onStatus('Public party host left and reconnecting kept failing — tap Public Party to try again.');
      return;
    }
    this._rehostAttempts += 1;
    const generation = this._generation;
    this.onStatus('Public party host left — keeping the party going…');
    // Random delay: every guest notices at once, and the jitter means
    // one of them usually registers as host before the rest try; the
    // others then get unavailable-id and join that winner instead.
    this._rehostTimer = setTimeout(async () => {
      this._rehostTimer = null;
      if (this._destroyed || generation !== this._generation || this._rehostInFlight) return;
      this._rehostInFlight = true;
      try {
        await this.joinPublicParty({ isRehost: true });
      } catch (error) {
        if (!this._destroyed && error.type !== 'cancelled') {
          this.onStatus(`Public party host left and reconnecting didn't work: ${error.message}`);
        }
      } finally {
        this._rehostInFlight = false;
      }
    }, 400 + Math.floor(Math.random() * 1200));
  }

  _cancelRehostTimer() {
    if (this._rehostTimer) clearTimeout(this._rehostTimer);
    this._rehostTimer = null;
  }

  _resetPeer() {
    this._peerGeneration += 1;
    if (this._pendingJoin) {
      const pending = this._pendingJoin;
      this._pendingJoin = null;
      clearTimeout(pending.timer);
      clearTimeout(pending.graceTimer);
      pending.reject(makeError('Room attempt cancelled.', 'cancelled'));
    }
    if (this._openWaiter) {
      const waiter = this._openWaiter;
      this._openWaiter = null;
      clearTimeout(waiter.timer);
      waiter.reject(makeError('Room attempt cancelled.', 'cancelled'));
    }
    for (const { timer } of this._pendingGuests.values()) clearTimeout(timer);
    this._pendingGuests.clear();
    for (const conn of this.connections.values()) {
      try { conn.close(); } catch { /* already gone */ }
    }
    this.connections.clear();
    this.remoteIds.clear();
    if (this.peer) {
      try { this.peer.destroy(); } catch { /* already gone */ }
    }
    this.peer = null;
    this._peerOpen = false;
    this._joined = false;
    this._welcomed = false;
    this._knownPlayerCount = 0;
    this.localId = null;
  }

  sendState(state) {
    if (!this.peer) return;
    const message = { type: 'state', id: this.localId, ...state };
    for (const conn of this.connections.values()) {
      if (conn.open) conn.send(message);
    }
  }

  /**
   * Send chat to the room. Returns the message as the local feed should
   * show it ({ type, id, text, own: true, name? }), or null when there
   * is no peer or the text is empty. `name` may be a string or an
   * options object ({ name, character }) from the game layer.
   */
  sendChat(text, nameOrOptions = null) {
    const clean = String(text ?? '').trim().slice(0, 80);
    if (!this.peer || !clean) return null;
    const extra = typeof nameOrOptions === 'string'
      ? { name: nameOrOptions }
      : (nameOrOptions && typeof nameOrOptions === 'object' ? nameOrOptions : {});
    const message = { type: 'chat', id: this.localId, text: clean, ...extra };
    for (const conn of this.connections.values()) {
      if (conn.open) conn.send(message);
    }
    return { ...message, own: true };
  }

  destroy() {
    this._destroyed = true;
    this._generation += 1;
    this._cancelRehostTimer();
    this._resetPeer();
    this.isHost = false;
    this.isPublic = false;
    this.code = null;
  }
}
