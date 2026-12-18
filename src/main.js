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
  });
  game.start();
  window.__heistGame = game;
});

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
