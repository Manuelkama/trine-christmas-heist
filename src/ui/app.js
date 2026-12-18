import { GAME_MODES } from '../game/config.js';
import { CHARACTERS, preloadHumanModels } from '../game/player.js';
import { getRadio, RADIO_TRACKS, PARTY_RADIO_TRACKS } from '../game/radio.js';
import { createMenuSnowfall } from '../game/effects.js';
import { createMenuPreview } from './menu-preview.js';
import { EMOTES } from '../game/emotes.js';

// SF-Symbols-style line icons per mode (inline SVG, currentColor).
const MODE_ICONS = {
  'christmas-heist': '<path d="M12 3l2.2 4.6L19 9l-3.5 3.3.9 4.9L12 14.8l-4.4 2.4.9-4.9L5 9l4.8-1.4z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 17.2V21" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  'hide-seek': '<circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M15 15l5.2 5.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  infection: '<circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  artifact: '<path d="M12 3l6 6-6 12L6 9z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M6 9h12M12 3L9.5 9 12 21 14.5 9z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  traitor: '<path d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9.5 9.5l5 5M14.5 9.5l-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  'team-tag': '<path d="M5 21V4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M5 4h12l-2.5 4L17 12H5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  'window-panic': '<rect x="4" y="4" width="16" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 4v16M4 12h16M8 8l2 2M16 8l-2 2" stroke="currentColor" stroke-width="1.4"/>',
  'depot-party': '<circle cx="12" cy="8" r="4.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 3.5v9M7.5 8h9M12 12.5V16M8 21l4-5 4 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
};

function formatTime(seconds) {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = String(Math.floor(safe / 60)).padStart(2, '0');
  const remainder = String(safe % 60).padStart(2, '0');
  return `${minutes}:${remainder}`;
}

export function mountApp(root) {
  root.innerHTML = `
    <main class="app-shell">
      <section class="menu-screen simple-menu" id="menu-screen">
        <div class="menu-aurora" aria-hidden="true"><i></i><i></i><i></i></div>
        <canvas class="menu-snow" id="menu-snow" aria-hidden="true"></canvas>
        <div class="menu-shell">
          <header class="menu-header">
            <span class="brand-mark">T</span>
            <div class="menu-title">
              <h1>Trine</h1>
              <p class="simple-menu-sub">The Christmas Heist</p>
            </div>
            <p class="menu-header-hint">Pick a character, pick a mode.<br>Walk into things to pick them up.</p>
          </header>
          <div class="menu-columns">
            <section class="menu-panel menu-characters" aria-label="Choose your character">
              <div class="menu-panel-head">
                <h2>Character</h2>
                <span class="menu-panel-count" id="character-count"></span>
              </div>
              <div class="character-stage" id="character-stage">
                <div class="stage-fallback" id="stage-fallback" aria-hidden="true">T</div>
                <canvas class="character-preview" id="character-preview" aria-label="3D character preview. Drag to spin."></canvas>
                <button type="button" class="stage-arrow stage-prev" id="stage-prev" aria-label="Previous character">&#8249;</button>
                <button type="button" class="stage-arrow stage-next" id="stage-next" aria-label="Next character">&#8250;</button>
                <div class="stage-meta">
                  <strong id="stage-name"></strong>
                  <span id="stage-tag"></span>
                  <em id="stage-tagline"></em>
                </div>
              </div>
              <div class="character-row" id="character-row" role="listbox" aria-label="Characters"></div>
            </section>
            <section class="menu-panel menu-modes" aria-label="Choose a mode">
              <div class="menu-panel-head">
                <h2>Mode</h2>
                <span class="menu-panel-count" id="mode-count">8 ways to play</span>
              </div>
              <div class="mode-list" id="mode-grid"></div>
              <div class="room-card">
                <div class="menu-panel-head">
                  <h2>Play with friends</h2>
                  <span class="menu-panel-count">Room code</span>
                </div>
                <div class="room-row">
                  <button type="button" class="room-button" id="room-host">Host room</button>
                  <input id="room-code" class="room-input" maxlength="5" placeholder="CODE" aria-label="Room code" />
                  <button type="button" class="room-button" id="room-join">Join</button>
                </div>
                <button type="button" class="room-button room-public" id="room-public">Join Public Party</button>
                <p class="room-public-note">Public party &middot; up to 12 players &middot; no code needed</p>
                <p class="room-status" id="room-status">Solo vs AI by default. Host or join a room to see friends on campus (needs internet).</p>
              </div>
              <p class="simple-menu-foot">WASD to move · Shift to sprint · Space to jump · E off a scooter · v0.34.0</p>
            </section>
          </div>
        </div>
      </section>

      <section class="game-screen hidden" id="game-screen">
        <div class="game-mount" id="game-mount"></div>
        <div class="hud-top">
          <div class="hud-brand"><span class="brand-mark">T</span><div><b>TRINE: THE CHRISTMAS HEIST</b><small>CAMPUS</small></div></div>
          <div class="objective-card"><small>PRIMARY OBJECTIVE</small><strong id="objective-title">FIND THE HIDDEN TREE</strong><span class="objective-detail-row"><span class="objective-arrow" id="objective-arrow" aria-hidden="true">&#10148;</span><span id="objective-detail">Search the campus for the tree.</span></span></div>
          <div class="timer-card"><small>TIME REMAINING</small><strong id="timer">08:00</strong><span id="radar-status">RADAR IN 10s</span></div>
        </div>

        <div class="hud-right">
          <div class="map-card"><div class="map-heading"><span>CAMPUS MAP</span><small id="map-radar">STANDBY</small></div><canvas id="minimap" width="640" height="475" role="img" aria-label="Campus minimap: you, the goal, Kisko shrines and guards"></canvas><div class="map-legend"><span><i class="legend-dot player-dot"></i> YOU</span><span><i class="legend-dot goal-dot"></i> GOAL</span><span><i class="legend-dot power-dot"></i> KISKO</span><span><i class="legend-dot guard-dot"></i> GUARD</span></div></div>
          <div class="kisko-card"><div class="map-heading"><span>KISKO INVENTORY</span><small id="kisko-count">0 / 2</small></div><strong id="kisko-name">NO POWER</strong><p id="kisko-copy">Find a glowing Kisko shrine to discover a hidden ability.</p><div class="kisko-bottom"><span id="shield-status">NO SHIELD</span><kbd>Q</kbd></div></div>
        </div>

        <div class="hud-bottom-left"><div class="stamina-card"><div><span>STAMINA</span><b id="stamina-value">100%</b></div><div class="stamina-track"><i id="stamina-fill"></i></div></div><div class="desktop-help"><span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> MOVE</span><span><kbd>SHIFT</kbd> SPRINT</span><span><kbd>C</kbd> CROUCH</span><span>WALK INTO THINGS TO PICK THEM UP</span><span><kbd>Q</kbd> KISKO</span><span><kbd>R</kbd> SWITCH POWER</span><span>DRAG UP TO LOOK UP · DOWN TO LOOK OVER CAMPUS</span></div></div>

        <div class="touch-controls" id="touch-controls">
          <div class="virtual-stick" id="virtual-stick"><div class="stick-knob" id="virtual-stick-knob"></div></div>
          <div class="touch-action-stack"><button type="button" id="touch-sprint" class="touch-button sprint-button">RUN</button><button type="button" id="touch-crouch" class="touch-button">CROUCH</button></div>
          <div class="touch-main-actions"><button type="button" id="touch-jump" class="touch-button">JUMP</button><button type="button" id="touch-interact" class="touch-button touch-interact">INTERACT</button><button type="button" id="touch-ability" class="touch-button touch-power">KISKO</button><button type="button" id="touch-cycle" class="touch-button">SWITCH</button></div>
        </div>

        <div class="emote-bar" id="emote-bar" role="toolbar" aria-label="Emotes (keys 1 to 8)"></div>
        <div class="chat-dock hidden" id="chat-dock">
          <div class="chat-feed" id="chat-feed" role="log" aria-live="polite" aria-label="Recent chat messages"></div>
          <form class="chat-bar" id="chat-bar" autocomplete="off">
            <input id="chat-input" class="chat-input" maxlength="80" placeholder="Type a message… Enter to send" aria-label="Chat message" enterkeyhint="send" />
            <button type="submit" class="chat-send" id="chat-send">Send</button>
          </form>
        </div>
        <div class="crosshair hidden" id="crosshair" aria-hidden="true">+</div>
        <div class="scooter-pill hidden" id="scooter-pill"><span>SCOOTER</span><div class="scooter-track"><i id="scooter-fill"></i></div><b id="scooter-battery">60s</b></div>
        <div class="detection-pill" id="detection-pill"><span id="detection-eye">◉</span><div class="detection-track"><i id="detection-fill"></i></div><b id="detection-label">Hidden</b></div>
        <div class="toast" id="toast" role="status" aria-live="polite"></div>
        <button class="quit-button" id="quit-game">EXIT</button>
        <div class="result-overlay hidden" id="result-overlay"><div class="result-card"><p class="eyebrow" id="result-eyebrow">MISSION COMPLETE</p><h2 id="result-title">THE TREE<br><em>IS HOME.</em></h2><p id="result-copy">You delivered the Christmas tree to the James University Center.</p><div class="result-actions"><button class="button button-primary" id="restart-game">PLAY AGAIN</button><button class="button button-ghost" id="return-menu">MAIN MENU</button></div></div></div>
      </section>

      <div class="radio-pill" id="radio-pill" data-playing="false" data-muted="false" data-started="false" role="region" aria-label="Campus radio">
        <img class="radio-art" id="radio-art" alt="" width="44" height="44" />
        <div class="radio-meta">
          <strong class="radio-track" id="radio-track">Campus Radio</strong>
          <small class="radio-artist" id="radio-artist">30s previews</small>
          <span class="radio-progress"><i id="radio-progress-fill"></i></span>
        </div>
        <span class="radio-eq" aria-hidden="true"><i></i><i></i><i></i></span>
        <div class="radio-controls">
          <button type="button" class="radio-btn" id="radio-prev" aria-label="Previous track"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9.5 12z"/></svg></button>
          <button type="button" class="radio-btn radio-btn-main" id="radio-play" aria-label="Play radio"><svg viewBox="0 0 24 24" aria-hidden="true"><path id="radio-play-icon" d="M8 5v14l11-7z"/></svg></button>
          <button type="button" class="radio-btn" id="radio-next" aria-label="Next track"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l10.5-7z"/></svg></button>
          <button type="button" class="radio-btn radio-btn-mute" id="radio-mute" aria-label="Mute radio" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path id="radio-mute-waves" d="M16 8.8a4.5 4.5 0 0 1 0 6.4M18.5 6a8 8 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
        </div>
      </div>
      <div class="info-modal hidden" id="info-modal"><div class="info-card"><button class="modal-close" id="modal-close" aria-label="Close">×</button><p class="eyebrow" id="modal-eyebrow">ONLINE MULTIPLAYER · PHASE 2</p><h2 id="modal-title">YOUR PARTY<br><em>IS COMING.</em></h2><p id="modal-copy">The project is currently a local 3D prototype. Party codes, matchmaking, 12-player synchronization, accounts, and saved progression need the online backend and will be added in the next development phase.</p><div class="modal-note" id="modal-note">No fake lobby: online play will only be enabled once the server is connected and tested.</div><button class="button button-primary" id="modal-ok">GOT IT</button></div></div>
    </main>
  `;

  const menu = root.querySelector('#menu-screen');
  const gameScreen = root.querySelector('#game-screen');
  const gameMount = root.querySelector('#game-mount');
  const toastElement = root.querySelector('#toast');
  const modeGrid = root.querySelector('#mode-grid');
  // Gentle menu snowfall (capped 80/40 flakes, pauses in-game; effects.js).
  createMenuSnowfall(root.querySelector('#menu-snow'), { watchElement: menu });
  let toastTimer = null;

  let selectedCharacter = 'heister';
  const characterRow = root.querySelector('#character-row');
  const stage = root.querySelector('#character-stage');
  const preview = createMenuPreview(root.querySelector('#character-preview'), menu);
  if (!preview) stage.classList.add('stage-no-webgl');
  root.querySelector('#character-count').textContent = `${CHARACTERS.length} on the roster`;
  const chips = new Map();
  function selectCharacter(character, { scroll = false } = {}) {
    selectedCharacter = character.id;
    preloadHumanModels(character.id);
    for (const [id, chip] of chips) {
      const active = id === character.id;
      chip.classList.toggle('character-chip-active', active);
      chip.setAttribute('aria-pressed', String(active));
      chip.setAttribute('aria-selected', String(active));
      if (active && scroll) chip.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
    stage.style.setProperty('--accent', character.accent || '#e8c766');
    root.querySelector('#stage-name').textContent = character.name;
    root.querySelector('#stage-tag').textContent = character.tag;
    root.querySelector('#stage-tagline').textContent = character.tagline || '';
    root.querySelector('#stage-fallback').textContent = character.name.replace(/^The /, '').charAt(0);
    preview?.setCharacter(character.id, character.accent);
  }
  for (const character of CHARACTERS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'character-chip';
    chip.setAttribute('role', 'option');
    chip.style.setProperty('--accent', character.accent || '#e8c766');
    chip.innerHTML = `<span class="character-avatar" aria-hidden="true">${character.name.replace(/^The /, '').charAt(0)}</span><span class="character-chip-text"><strong>${character.name}</strong><small>${character.tag}</small></span>`;
    chip.addEventListener('click', () => selectCharacter(character));
    chips.set(character.id, chip);
    characterRow.append(chip);
  }
  const stepCharacter = (step) => {
    const index = CHARACTERS.findIndex((c) => c.id === selectedCharacter);
    const next = CHARACTERS[(index + step + CHARACTERS.length) % CHARACTERS.length];
    selectCharacter(next, { scroll: true });
  };
  root.querySelector('#stage-prev').addEventListener('click', () => stepCharacter(-1));
  root.querySelector('#stage-next').addEventListener('click', () => stepCharacter(1));
  selectCharacter(CHARACTERS.find((c) => c.id === selectedCharacter) || CHARACTERS[0]);
  // Start fetching the human models now, while the menu is up.
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => preloadHumanModels(), { timeout: 2500 });
  else window.setTimeout(() => preloadHumanModels(), 600);
  for (const [index, mode] of GAME_MODES.entries()) {
    const card = document.createElement('button');
    card.className = `mode-card ${index === 0 ? 'mode-card-active' : ''}`;
    card.type = 'button';
    card.setAttribute('aria-label', `Play ${mode.name}: ${mode.summary}`);
    card.innerHTML = `<span class="mode-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${MODE_ICONS[mode.id] || ''}</svg></span><span class="mode-text"><strong>${mode.name}</strong><span class="mode-summary">${mode.summary}</span></span><span class="mode-play">Play</span>`;
    card.addEventListener('click', () => {
      // Depot Grill Party gets its special party playlist (embedded
      // previews); other modes keep the campus radio set.
      radio.setTracks(mode.id === 'depot-party' ? PARTY_RADIO_TRACKS : RADIO_TRACKS);
      if (mode.id === 'depot-party') radio.play();
      handlers.start?.(mode.id, selectedCharacter);
    });
    modeGrid.append(card);
  }

  // --- Campus radio (30s iTunes previews; see src/game/radio.js) ---
  // Default ON, but browsers block audio before a user gesture, so the
  // first click/keypress anywhere (menu, character, Play) starts it.
  // Explicit pause/mute is respected and never overridden by unlock().
  const radio = getRadio();
  const radioPill = root.querySelector('#radio-pill');
  const radioArt = root.querySelector('#radio-art');
  const radioTrack = root.querySelector('#radio-track');
  const radioArtist = root.querySelector('#radio-artist');
  const radioPlayBtn = root.querySelector('#radio-play');
  const radioPlayIcon = root.querySelector('#radio-play-icon');
  const radioMuteBtn = root.querySelector('#radio-mute');
  const radioProgress = root.querySelector('#radio-progress-fill');
  radio.subscribe((state) => {
    radioPill.dataset.playing = String(state.playing);
    radioPill.dataset.muted = String(state.muted);
    radioPill.dataset.started = String(state.started);
    radioTrack.textContent = state.track.track;
    radioArtist.textContent = state.muted
      ? `${state.track.artist} · muted`
      : !state.started
        ? `${state.track.artist} · tap anywhere to play`
        : `${state.track.artist} · ${state.track.vibe}`;
    if (state.track.artwork && radioArt.getAttribute('src') !== state.track.artwork) {
      radioArt.src = state.track.artwork;
    }
    radioPlayIcon.setAttribute('d', state.playing ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z');
    radioPlayBtn.setAttribute('aria-label', state.playing ? 'Pause radio' : 'Play radio');
    radioMuteBtn.setAttribute('aria-pressed', String(state.muted));
    radioMuteBtn.setAttribute('aria-label', state.muted ? 'Unmute radio' : 'Mute radio');
  });
  radio.audio.addEventListener('timeupdate', () => {
    const duration = radio.audio.duration;
    radioProgress.style.width = duration > 0
      ? `${Math.min(100, (radio.audio.currentTime / duration) * 100)}%` : '0%';
  });
  root.querySelector('#radio-prev').addEventListener('click', () => radio.prev());
  radioPlayBtn.addEventListener('click', () => radio.toggle());
  root.querySelector('#radio-next').addEventListener('click', () => radio.next());
  radioMuteBtn.addEventListener('click', () => radio.toggleMute());
  const unlockRadio = (event) => {
    if (event.target?.closest?.('#radio-pill')) return; // pill buttons handle themselves
    radio.unlock();
  };
  document.addEventListener('pointerdown', unlockRadio);
  document.addEventListener('keydown', unlockRadio);

  const chatDock = root.querySelector('#chat-dock');
  const chatFeed = root.querySelector('#chat-feed');
  const chatBar = root.querySelector('#chat-bar');
  const chatInput = root.querySelector('#chat-input');
  // Chat feed: main.js calls addChatMessage({type,id,name,text,own}) for
  // BOTH own and remote messages, so submit must not render locally
  // (that would duplicate the own message). This only renders the feed;
  // the speech bubble over the player is handled elsewhere.
  const seenChatIds = new Set();
  function addChatMessage(message, maybeText) {
    const data = (message && typeof message === 'object')
      ? message
      : { name: message, text: maybeText };
    const text = String(data.text ?? '').trim().slice(0, 160);
    if (!text) return;
    if (data.id !== undefined && data.id !== null) {
      const key = String(data.id);
      if (seenChatIds.has(key)) return; // same message delivered twice
      seenChatIds.add(key);
    }
    const own = Boolean(data.own);
    const name = String(data.name ?? '').trim().slice(0, 24) || (own ? 'You' : 'Player');
    const row = document.createElement('div');
    row.className = own ? 'chat-message chat-message-own' : 'chat-message';
    const nameEl = document.createElement('strong');
    nameEl.className = 'chat-name';
    nameEl.textContent = name;
    const textEl = document.createElement('span');
    textEl.className = 'chat-text';
    textEl.textContent = text;
    row.append(nameEl, textEl);
    chatFeed.append(row);
    while (chatFeed.children.length > 6) chatFeed.firstElementChild.remove();
  }
  chatBar.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = chatInput.value.trim();
    if (text) handlers.chat?.(text); // main.js echoes it back via addChatMessage
    chatInput.value = '';
    chatInput.blur();
  });
  // Keep game keys from firing while typing (input.js also guards).
  chatInput.addEventListener('keydown', (event) => event.stopPropagation());

  // Emote bar (v0.32.0): glass pills, tap or keys 1-8, all modes.
  const emoteBar = root.querySelector('#emote-bar');
  const emoteButtons = new Map();
  for (const emote of EMOTES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'emote-btn';
    button.dataset.emote = emote.id;
    button.setAttribute('aria-label', `${emote.label} emote (key ${emote.key})`);
    button.innerHTML = `<span class="emote-icon" aria-hidden="true">${emote.icon}</span><span class="emote-label">${emote.label}</span><kbd>${emote.key}</kbd>`;
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      handlers.emote?.(emote.id);
    });
    emoteButtons.set(emote.id, button);
    emoteBar.append(button);
  }

  const handlers = {
    chat: null,
    emote: null,
    start: null,
    hostRoom: null,
    joinRoom: null,
    publicParty: null,
    restart: null,
    quit: null,
    modeInfo: null,
    onlineInfo: null,
  };
  const infoModal = root.querySelector('#info-modal');
  const showInfo = ({ eyebrow, title, copy, note }) => {
    root.querySelector('#modal-eyebrow').textContent = eyebrow;
    root.querySelector('#modal-title').innerHTML = title;
    root.querySelector('#modal-copy').textContent = copy;
    root.querySelector('#modal-note').textContent = note;
    infoModal.classList.remove('hidden');
  };

  root.querySelector('#room-public').addEventListener('click', () => {
    root.querySelector('#room-status').textContent = handlers.publicParty
      ? 'Joining public party… up to 12 players, no code needed.'
      : 'Public party · up to 12 players · no code needed.';
    handlers.publicParty?.();
  });
  root.querySelector('#room-host').addEventListener('click', () => handlers.hostRoom?.());
  root.querySelector('#room-join').addEventListener('click', () => {
    const code = root.querySelector('#room-code').value.trim().toUpperCase();
    if (code.length >= 4) handlers.joinRoom?.(code);
    else root.querySelector('#room-status').textContent = 'Enter the 5-letter room code your friend shared.';
  });
  root.querySelector('#modal-close').addEventListener('click', () => root.querySelector('#info-modal').classList.add('hidden'));
  root.querySelector('#modal-ok').addEventListener('click', () => root.querySelector('#info-modal').classList.add('hidden'));
  root.querySelector('#quit-game').addEventListener('click', () => handlers.quit?.());
  root.querySelector('#restart-game').addEventListener('click', () => handlers.restart?.());
  root.querySelector('#return-menu').addEventListener('click', () => handlers.quit?.());
  // Cached HUD nodes: updateHud runs ~8x/s; avoid 16 querySelector calls
  // per tick (was ~128 DOM queries/s for identical nodes).
  const hud = {};
  for (const id of ['timer','objective-title','objective-detail','radar-status','map-radar',
    'kisko-count','kisko-name','kisko-copy','shield-status','stamina-value','stamina-fill',
    'crosshair','objective-arrow','detection-pill','detection-fill','detection-label','result-overlay','scooter-pill','scooter-fill','scooter-battery']) {
    hud[id] = root.querySelector(`#${id}`);
  }
  const mapCard = root.querySelector('.map-card');
  mapCard?.addEventListener('click', () => mapCard.classList.toggle('map-expanded'));
  document.addEventListener('trine-mode-info', (event) => handlers.modeInfo?.(event.detail));

  return {
    onStart(callback) { handlers.start = callback; },
    onChat(callback) { handlers.chat = callback; },
    onEmote(callback) { handlers.emote = callback; },
    onHostRoom(callback) { handlers.hostRoom = callback; },
    onJoinRoom(callback) { handlers.joinRoom = callback; },
    onPublicParty(callback) { handlers.publicParty = callback; },
    addChatMessage,
    setRoomStatus(text) { root.querySelector('#room-status').textContent = text; },
    setRoomCode(code) { root.querySelector('#room-code').value = code; },
    onRestart(callback) { handlers.restart = callback; },
    onQuit(callback) { handlers.quit = callback; },
    onModeInfo(callback) { handlers.modeInfo = callback; },
    onOnlineInfo(callback) { handlers.onlineInfo = callback; },
    showInfo,
    radio,
    getGameMount() { return gameMount; },
    showGame() { menu.classList.add('hidden'); gameScreen.classList.remove('hidden', 'result-open'); root.querySelector('#result-overlay').classList.add('hidden'); },
    showMenu() {
      chatDock.classList.add('hidden');
      chatFeed.replaceChildren();
      seenChatIds.clear();
      gameScreen.classList.add('hidden');
      gameScreen.classList.remove('result-open');
      menu.classList.remove('hidden');
      root.querySelector('#result-overlay').classList.add('hidden');
    },
    showResult(result = { success: true }) {
      gameScreen.classList.add('result-open');
      root.querySelector('#result-eyebrow').textContent = result.success ? 'YOU WIN' : 'TIME UP';
      root.querySelector('#result-title').innerHTML = result.title || (result.success ? 'THE TREE<br><em>IS HOME.</em>' : 'THE TREE<br><em>STAYS LOST.</em>');
      root.querySelector('#result-copy').textContent = result.copy || (result.success ? 'You delivered the Christmas tree to the James University Center.' : 'Time expired. Give it another run.');
      root.querySelector('#result-overlay').classList.remove('hidden');
    },
    updateHud(state) {
      chatDock.classList.toggle('hidden', !state.party);
      // Party HUD: no minimap/objective/timer/Kisko/detection clutter;
      // chat, emotes, radio, stamina and EXIT stay (CSS .party-mode).
      gameScreen.classList.toggle('party-mode', Boolean(state.party));
      for (const [id, button] of emoteButtons) {
        button.classList.toggle('emote-active', state.emote === id);
      }
      hud.timer.textContent = state.party ? 'PARTY' : formatTime(state.time);
      hud['objective-title'].textContent = state.objective;
      hud['objective-detail'].textContent = state.objectiveDetail;
      // Arrow points toward the objective relative to where the camera faces.
      if (hud['objective-arrow'] && Number.isFinite(state.objectiveBearing)) {
        hud['objective-arrow'].style.transform = `rotate(${Math.round(state.objectiveBearing * 180 / Math.PI - 90)}deg)`;
      }
      hud['radar-status'].textContent = state.radarActive ? `PULSE ACTIVE · ${state.radarLeft}s` : `RADAR IN ${state.radarNext}s`;
      hud['map-radar'].textContent = state.radarActive ? 'SIGNALS LIVE' : 'STANDBY';
      hud['kisko-count'].textContent = `${state.kiskoCount} / 2`;
      hud['kisko-name'].textContent = state.kisko === 'NONE' ? 'NO POWER' : state.kisko;
      hud['kisko-copy'].textContent = state.kisko === 'NONE' ? 'Find a glowing Kisko shrine to discover a hidden ability.' : state.kiskoCooldown ? `Recharging · ${state.kiskoCooldown}s. Press Q when ready.` : 'Power ready. Press Q to activate.';
      hud['shield-status'].textContent = state.shield ? 'SHIELD READY' : 'NO SHIELD';
      hud['stamina-value'].textContent = `${state.stamina}%`;
      hud['stamina-fill'].style.width = `${state.stamina}%`;
      hud.crosshair.classList.toggle('hidden', !state.crosshair);
      // Scooter battery pill: only while riding.
      const riding = state.scooterBattery !== null && state.scooterBattery !== undefined;
      hud['scooter-pill'].classList.toggle('hidden', !riding);
      if (riding) {
        hud['scooter-battery'].textContent = `${state.scooterBattery}s`;
        hud['scooter-fill'].style.width = `${(state.scooterBattery / 60) * 100}%`;
        hud['scooter-pill'].dataset.low = String(state.scooterBattery <= 10);
      }
      const pill = hud['detection-pill'];
      if (pill) {
        pill.dataset.state = state.alertState || 'hidden';
        hud['detection-fill'].style.width = `${state.detection || 0}%`;
        hud['detection-label'].textContent =
          state.alertState === 'chased' ? 'Chased — break line of sight'
          : state.alertState === 'suspicious' ? 'Suspicious — stay low'
          : state.alertState === 'seen' ? 'Seen — move to cover'
          : state.caught ? `Hidden · caught ${state.caught}×` : 'Hidden';
      }
    },
    toast(message) {
      toastElement.textContent = message;
      toastElement.classList.add('toast-visible');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastElement.classList.remove('toast-visible'), 3000);
    },
  };
}
