import { GAME_MODES } from '../game/config.js';
import { CHARACTERS, preloadHumanModels } from '../game/player.js';
import { getRadio } from '../game/radio.js';
import { createMenuSnowfall } from '../game/effects.js';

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
        <canvas class="menu-snow" id="menu-snow" aria-hidden="true"></canvas>
        <div class="simple-menu-inner">
          <span class="brand-mark">T</span>
          <h1>Trine</h1>
          <p class="simple-menu-sub">The Christmas Heist</p>
          <p class="picker-label">Choose your character</p>
          <div class="character-row" id="character-row"></div>
          <p class="picker-label">Choose a mode</p>
          <div class="mode-list" id="mode-grid"></div>
          <p class="picker-label">Play with friends (room code)</p>
          <div class="room-row">
            <button type="button" class="room-button" id="room-host">Host room</button>
            <input id="room-code" class="room-input" maxlength="5" placeholder="CODE" aria-label="Room code" />
            <button type="button" class="room-button" id="room-join">Join</button>
          </div>
          <p class="room-status" id="room-status">Solo vs AI by default. Host or join a room to see friends on campus (needs internet).</p>
          <p class="simple-menu-foot">WASD to move · Shift to sprint · Walk into things to pick them up</p>
        </div>
      </section>

      <section class="game-screen hidden" id="game-screen">
        <div class="game-mount" id="game-mount"></div>
        <div class="hud-top">
          <div class="hud-brand"><span class="brand-mark">T</span><div><b>TRINE: THE CHRISTMAS HEIST</b><small>SOLO TRAINING · CAMPUS MAP</small></div></div>
          <div class="objective-card"><small>PRIMARY OBJECTIVE</small><strong id="objective-title">FIND THE HIDDEN TREE</strong><span id="objective-detail">Search the campus for the tree.</span></div>
          <div class="timer-card"><small>TIME REMAINING</small><strong id="timer">08:00</strong><span id="radar-status">RADAR IN 10s</span></div>
        </div>

        <div class="hud-right">
          <div class="map-card"><div class="map-heading"><span>CAMPUS MAP</span><small id="map-radar">STANDBY</small></div><canvas id="minimap" width="640" height="475" role="img" aria-label="Campus minimap: you, the goal, Kisko shrines and guards"></canvas><div class="map-legend"><span><i class="legend-dot player-dot"></i> YOU</span><span><i class="legend-dot goal-dot"></i> GOAL</span><span><i class="legend-dot power-dot"></i> KISKO</span><span><i class="legend-dot guard-dot"></i> GUARD</span></div></div>
          <div class="kisko-card"><div class="map-heading"><span>KISKO INVENTORY</span><small id="kisko-count">0 / 2</small></div><strong id="kisko-name">NO POWER</strong><p id="kisko-copy">Find a glowing Kisko shrine to discover a hidden ability.</p><div class="kisko-bottom"><span id="shield-status">NO SHIELD</span><kbd>Q</kbd></div></div>
        </div>

        <div class="hud-bottom-left"><div class="stamina-card"><div><span>STAMINA</span><b id="stamina-value">100%</b></div><div class="stamina-track"><i id="stamina-fill"></i></div></div><div class="desktop-help"><span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> MOVE</span><span><kbd>SHIFT</kbd> SPRINT</span><span><kbd>C</kbd> CROUCH</span><span>WALK INTO THINGS TO PICK THEM UP</span><span><kbd>Q</kbd> KISKO</span><span><kbd>R</kbd> SWITCH POWER</span><span>DRAG UP TO LOOK UP · DOWN TO LOOK OVER CAMPUS</span></div></div>

        <div class="touch-controls" id="touch-controls">
          <div class="virtual-stick" id="virtual-stick"><div class="stick-knob" id="virtual-stick-knob"></div></div>
          <div class="touch-action-stack"><button id="touch-sprint" class="touch-button sprint-button">RUN</button><button id="touch-crouch" class="touch-button">CROUCH</button></div>
          <div class="touch-main-actions"><button id="touch-jump" class="touch-button">JUMP</button><button id="touch-interact" class="touch-button touch-interact">INTERACT</button><button id="touch-ability" class="touch-button touch-power">KISKO</button><button id="touch-cycle" class="touch-button">SWITCH</button></div>
        </div>

        <div class="crosshair hidden" id="crosshair" aria-hidden="true">+</div>
        <div class="scooter-pill hidden" id="scooter-pill"><span>SCOOTER</span><div class="scooter-track"><i id="scooter-fill"></i></div><b id="scooter-battery">60s</b></div>
        <div class="detection-pill" id="detection-pill"><span id="detection-eye">◉</span><div class="detection-track"><i id="detection-fill"></i></div><b id="detection-label">Hidden</b></div>
        <div class="toast" id="toast" role="status" aria-live="polite"></div>
        <button class="quit-button" id="quit-game">EXIT TRAINING</button>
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
  for (const character of CHARACTERS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `character-chip${character.id === selectedCharacter ? ' character-chip-active' : ''}`;
    chip.setAttribute('aria-pressed', String(character.id === selectedCharacter));
    chip.innerHTML = `<strong>${character.name}</strong><small>${character.tag}</small>`;
    chip.addEventListener('click', () => {
      selectedCharacter = character.id;
      preloadHumanModels(character.id);
      characterRow.querySelectorAll('.character-chip').forEach((el) => { el.classList.remove('character-chip-active'); el.setAttribute('aria-pressed', 'false'); });
      chip.classList.add('character-chip-active');
      chip.setAttribute('aria-pressed', 'true');
    });
    characterRow.append(chip);
  }
  // Start fetching the human models now, while the menu is up.
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => preloadHumanModels(), { timeout: 2500 });
  else window.setTimeout(() => preloadHumanModels(), 600);
  for (const [index, mode] of GAME_MODES.entries()) {
    const card = document.createElement('button');
    card.className = `mode-card ${index === 0 ? 'mode-card-active' : ''}`;
    card.type = 'button';
    card.setAttribute('aria-label', `Play ${mode.name}: ${mode.summary}`);
    card.innerHTML = `<strong>${mode.name}</strong><span class="mode-summary">${mode.summary}</span><span class="mode-play">Play</span>`;
    card.addEventListener('click', () => handlers.start?.(mode.id, selectedCharacter));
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

  const handlers = {
    start: null,
    hostRoom: null,
    joinRoom: null,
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
    'crosshair','detection-pill','detection-fill','detection-label','result-overlay','scooter-pill','scooter-fill','scooter-battery']) {
    hud[id] = root.querySelector(`#${id}`);
  }
  document.addEventListener('trine-mode-info', (event) => handlers.modeInfo?.(event.detail));

  return {
    onStart(callback) { handlers.start = callback; },
    onHostRoom(callback) { handlers.hostRoom = callback; },
    onJoinRoom(callback) { handlers.joinRoom = callback; },
    setRoomStatus(text) { root.querySelector('#room-status').textContent = text; },
    setRoomCode(code) { root.querySelector('#room-code').value = code; },
    onRestart(callback) { handlers.restart = callback; },
    onQuit(callback) { handlers.quit = callback; },
    onModeInfo(callback) { handlers.modeInfo = callback; },
    onOnlineInfo(callback) { handlers.onlineInfo = callback; },
    showInfo,
    radio,
    getGameMount() { return gameMount; },
    showGame() { menu.classList.add('hidden'); gameScreen.classList.remove('hidden'); root.querySelector('#result-overlay').classList.add('hidden'); },
    showMenu() { gameScreen.classList.add('hidden'); menu.classList.remove('hidden'); root.querySelector('#result-overlay').classList.add('hidden'); },
    showResult(result = { success: true }) {
      root.querySelector('#result-eyebrow').textContent = result.success ? 'YOU WIN' : 'TIME UP';
      root.querySelector('#result-title').innerHTML = result.title || (result.success ? 'THE TREE<br><em>IS HOME.</em>' : 'THE TREE<br><em>STAYS LOST.</em>');
      root.querySelector('#result-copy').textContent = result.copy || (result.success ? 'You delivered the Christmas tree to the James University Center.' : 'Time expired. Give it another run.');
      root.querySelector('#result-overlay').classList.remove('hidden');
    },
    updateHud(state) {
      hud.timer.textContent = formatTime(state.time);
      hud['objective-title'].textContent = state.objective;
      hud['objective-detail'].textContent = state.objectiveDetail;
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
