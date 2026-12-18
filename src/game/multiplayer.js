// Room-code multiplayer over WebRTC (PeerJS public broker).
//
// No custom server: the host registers a peer id derived from the room
// code, guests connect to it, and the host relays position updates.
// Limits (honest): needs internet, the free PeerJS broker must be up,
// NAT traversal can fail on strict networks, and only player position /
// rotation / character choice are synced (host-authoritative relay).
// Solo play never touches this module's network paths.

const PEERJS_CDN = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const ROOM_PREFIX = 'trine-christmas-heist-room-';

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

export class RoomSession {
  constructor({ onStatus = () => {}, onRemoteState = () => {}, onRemoteLeave = () => {} } = {}) {
    this.onStatus = onStatus;
    this.onRemoteState = onRemoteState;
    this.onRemoteLeave = onRemoteLeave;
    this.peer = null;
    this.connections = new Map(); // peerId -> DataConnection
    this.isHost = false;
    this.code = null;
    this.localId = null;
    this.remoteIds = new Set();
  }

  async host(code) {
    const Peer = await loadPeerJs();
    this.isHost = true;
    this.code = code.toUpperCase();
    this.peer = new Peer(ROOM_PREFIX + this.code);
    await this.#waitOpen();
    this.localId = this.peer.id;
    this.peer.on('connection', (conn) => this.#adopt(conn));
    this.onStatus(`Hosting room ${this.code} — share the code, then pick a mode.`);
    return this.code;
  }

  async join(code) {
    const Peer = await loadPeerJs();
    this.isHost = false;
    this.code = code.toUpperCase();
    this.peer = new Peer();
    await this.#waitOpen();
    this.localId = this.peer.id;
    const conn = this.peer.connect(ROOM_PREFIX + this.code, { reliable: true });
    this.#adopt(conn);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Room ${this.code} not found (host offline?)`)), 12000);
      conn.on('open', () => { clearTimeout(timer); resolve(); });
      conn.on('error', (error) => { clearTimeout(timer); reject(error); });
    });
    this.onStatus(`Joined room ${this.code}. Pick a mode to play together.`);
    return this.code;
  }

  #waitOpen() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Could not reach the PeerJS broker (internet required).')), 12000);
      this.peer.on('open', () => { clearTimeout(timer); resolve(); });
      this.peer.on('error', (error) => {
        clearTimeout(timer);
        reject(new Error(error.type === 'unavailable-id'
          ? 'That room code is already hosting. Pick another code.'
          : `Network error: ${error.type || error.message}`));
      });
    });
  }

  #adopt(conn) {
    conn.on('open', () => {
      this.connections.set(conn.peer, conn);
      this.onStatus(this.isHost
        ? `Room ${this.code}: ${this.connections.size + 1} players connected.`
        : `Connected to room ${this.code}.`);
    });
    conn.on('data', (data) => {
      if (data?.type === 'leave' && !this.isHost) {
        this.remoteIds.delete(data.id);
        this.onRemoteLeave(data.id);
        return;
      }
      if (!data || data.type !== 'state') return;
      this.remoteIds.add(data.id);
      this.onRemoteState(data);
      // Host relays guest states to the other guests (star topology).
      if (this.isHost) {
        for (const [peerId, other] of this.connections) {
          if (peerId !== conn.peer && other.open) other.send(data);
        }
      }
    });
    const drop = () => {
      if (!this.connections.delete(conn.peer)) return;
      if (this.isHost) {
        this.onRemoteLeave(conn.peer);
        // Tell the other guests, otherwise they keep a frozen ghost avatar.
        for (const other of this.connections.values()) {
          if (other.open) other.send({ type: 'leave', id: conn.peer });
        }
      } else {
        // Host gone: every relayed player is gone too.
        for (const id of new Set([conn.peer, ...this.remoteIds])) this.onRemoteLeave(id);
        this.remoteIds.clear();
      }
    };
    conn.on('close', drop);
    conn.on('error', drop);
  }

  sendState(state) {
    if (!this.peer) return;
    const message = { type: 'state', id: this.localId, ...state };
    for (const conn of this.connections.values()) {
      if (conn.open) conn.send(message);
    }
  }

  get connected() {
    return Boolean(this.peer) && (this.isHost || this.connections.size > 0);
  }

  destroy() {
    for (const conn of this.connections.values()) conn.close();
    this.connections.clear();
    this.peer?.destroy();
    this.peer = null;
  }
}
