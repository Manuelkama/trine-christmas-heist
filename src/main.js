import './styles.css';
import { Game } from './game/Game.js';
import { mountApp } from './ui/app.js';
import { RoomSession, makeRoomCode } from './game/multiplayer.js';

const root = document.querySelector('#app');
const app = mountApp(root);
let game = null;

let currentMode = 'christmas-heist';
let room = null;
function ensureRoom() {
  if (!room) {
    room = new RoomSession({
      onStatus: (text) => app.setRoomStatus(text),
      onRemoteState: (data) => game?.applyRemoteState(data),
      onRemoteLeave: (id) => game?.removeRemotePlayer(id),
      onChat: (data) => {
        game?.applyRemoteChat(data);
        app.addChatMessage?.({ ...data, own: false });
      },
    });
  }
  return room;
}
app.onHostRoom(async () => {
  room?.destroy();
  room = null;
  try {
    const code = makeRoomCode();
    app.setRoomCode(code);
    app.setRoomStatus(`Creating room ${code}…`);
    await ensureRoom().host(code);
  } catch (error) {
    app.setRoomStatus(`Could not host: ${error.message} Solo still works.`);
    room?.destroy();
    room = null;
  }
});
app.onJoinRoom(async (code) => {
  room?.destroy();
  room = null;
  try {
    app.setRoomStatus(`Joining room ${code}…`);
    await ensureRoom().join(code);
  } catch (error) {
    app.setRoomStatus(`Could not join: ${error.message} Solo still works.`);
    room?.destroy();
    room = null;
  }
});
// Public party: one shared room (max 12). joinPublicParty() joins the
// existing host, or becomes the host when nobody is hosting yet. The
// session sets the detailed status (host/guest, player count, full).
app.onPublicParty?.(async () => {
  room?.destroy();
  room = null;
  try {
    app.setRoomStatus('Finding the public party…');
    await ensureRoom().joinPublicParty();
  } catch (error) {
    app.setRoomStatus(error.type === 'room-full'
      ? error.message
      : `Could not join the public party: ${error.message} Solo still works.`);
    room?.destroy();
    room = null;
  }
});
let currentCharacter = 'heister';
app.onStart((mode = 'christmas-heist', character = 'heister') => {
  currentMode = mode;
  currentCharacter = character;
  app.showGame();
  game = new Game({
    mode,
    character,
    room,
    mount: app.getGameMount(),
    onHudUpdate: (state) => app.updateHud(state),
    onToast: (message) => app.toast(message),
    onGameComplete: (result) => app.showResult(result),
    onExitParty: () => { if (game) game.dispose(); game = null; app.showMenu(); },
  });
  game.start();
  window.__heistGame = game; // debug/QA hook
});

app.onRestart(() => {
  if (game) game.dispose();
  app.showGame();
  game = new Game({
    mode: currentMode,
    character: currentCharacter,
    room,
    mount: app.getGameMount(),
    onHudUpdate: (state) => app.updateHud(state),
    onToast: (message) => app.toast(message),
    onGameComplete: (result) => app.showResult(result),
    onExitParty: () => { if (game) game.dispose(); game = null; app.showMenu(); },
  });
  game.start();
  window.__heistGame = game;
});
app.onChat((text) => {
  const clean = String(text ?? '').trim().slice(0, 80);
  if (!clean) return;
  // The game forwards chat to the room (and shows the local bubble);
  // if it returns the sent message, echo that into the feed, otherwise
  // echo a local "You" copy so own chat shows alongside remote chat.
  const sent = game ? game.sendChat(clean) : room?.sendChat(clean, 'You');
  app.addChatMessage?.(sent && typeof sent === 'object'
    ? { ...sent, text: sent.text ?? clean, own: true }
    : { type: 'chat', id: room?.localId ?? 'you', name: 'You', text: clean, own: true });
});
app.onEmote((id) => game?.playEmote(id));

app.onQuit(() => {
  if (game) game.dispose();
  game = null;
  app.showMenu();
});

app.onModeInfo((mode) => app.showInfo({
  eyebrow: 'MODE ROADMAP · PLANNED',
  title: 'COMING IN<br><em>AN UPDATE.</em>',
  copy: `${mode} is included in the game design. Christmas Heist is the first playable mode; this mode will be developed after the shared multiplayer foundation is ready.`,
  note: 'The planned mode is not selectable in this prototype yet.',
}));

app.onOnlineInfo(() => app.showInfo({
  eyebrow: 'ONLINE MULTIPLAYER · PHASE 2',
  title: 'YOUR PARTY<br><em>IS COMING.</em>',
  copy: 'This build is a local 3D prototype. Party codes, matchmaking, 12-player synchronization, accounts, and saved progression require the separate online backend.',
  note: 'No fake lobby: online play will be enabled after the match server is connected and tested.',
}));
