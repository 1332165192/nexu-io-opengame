import { FIELD, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { GameRenderer } from './renderer.js';
import { BarricadeAudio } from './audio.js';

const byId = id => document.getElementById(id);
const cabinet = byId('cabinet');
const canvas = byId('world');
const title = byId('title');
const hud = byId('hud');
const panel = byId('panel');
const selector = byId('stage-select');
const joystick = byId('joystick');
const stick = byId('stick');
const sound = byId('sound');
const announcement = byId('announcement');
const objective = byId('objective');
const continueButton = byId('continue');
const numbers = new Intl.NumberFormat('en-US');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const game = new Game();
const audio = new BarricadeAudio();
const buttons = new Set();
const movement = { x: 0, z: 0 };
const assisted = { x: 0, z: 0 };
const directions = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
const bridgePhases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let pointer;
let renderer;
let notice = 0;
let intro = 0;
let displayedPhase;
let graphicsError = false;

function normalize(x, z) {
  const scale = Math.max(1, Math.hypot(x, z));
  return { x: x / scale, z: z / scale };
}

function inputVector() {
  let { x, z } = pointer ? movement : assisted;
  for (const code of buttons) {
    x += directions[code][0];
    z += directions[code][1];
  }
  return normalize(x, z);
}

function releasePointer() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = undefined;
  Object.assign(movement, { x: 0, z: 0 });
  joystick.classList.remove('active');
}

function clearInput() {
  releasePointer();
  buttons.clear();
  Object.assign(assisted, { x: 0, z: 0 });
}

function stageLabel(index) {
  return String(index + 1).padStart(2, '0') + ' / ' + STAGES[index].name;
}

function updateSelection() {
  selector.value = String(game.level);
  byId('stage-description').textContent = STAGES[game.level].text;
}

function updatePhase() {
  cabinet.dataset.phase = game.phase;
  title.hidden = game.phase !== 'title' || graphicsError;
  hud.hidden = game.phase === 'title' || graphicsError;
  panel.hidden = !graphicsError && (game.phase === 'title' || game.phase === 'playing');
  byId('pause').hidden = game.phase !== 'playing';
  sound.hidden = graphicsError;
  if (graphicsError) {
    byId('panel-tag').textContent = 'DISPLAY ERROR';
    byId('panel-title').textContent = 'WebGL unavailable';
    byId('panel-detail').textContent = 'Enable hardware acceleration in your browser, then reload the game.';
    continueButton.hidden = true;
    byId('back').hidden = true;
  } else if (game.phase === 'paused') {
    byId('panel-tag').textContent = 'STAGE ' + stageLabel(game.level);
    byId('panel-title').textContent = 'Paused';
    byId('panel-detail').textContent = 'Your survivor is holding position.';
    continueButton.textContent = 'RESUME';
  } else if (game.phase === 'victory' || game.phase === 'gameover') {
    const win = game.phase === 'victory';
    byId('panel-tag').textContent = win ? 'AREA SECURED' : 'SIGNAL LOST';
    byId('panel-title').textContent = win ? 'Barricade held' : 'Line breached';
    byId('panel-detail').textContent = numbers.format(game.score) + ' points · ' + game.kills + ' eliminated';
    continueButton.textContent = win && game.level < STAGES.length - 1 ? 'NEXT STAGE' : 'PLAY AGAIN';
  }
  if (displayedPhase && displayedPhase !== game.phase) {
    if (!panel.hidden && !graphicsError) continueButton.focus({ preventScroll: true });
    else if (!title.hidden) byId('play').focus({ preventScroll: true });
    else if (panel.contains(document.activeElement) || title.contains(document.activeElement)) document.activeElement.blur();
  }
  displayedPhase = game.phase;
  updateSelection();
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (graphicsError && type !== 'select_level') return false;
  switch (type) {
    case 'start':
    case 'restart':
    case 'next_level': {
      if (type === 'start' && game.phase !== 'title') return false;
      if (type === 'next_level' && (game.phase !== 'victory' || game.level >= STAGES.length - 1)) return false;
      const level = type === 'next_level' ? game.level + 1 : Number.isInteger(action?.level) ? action.level - 1 : game.level;
      clearInput();
      audio.unlock();
      game.start(level);
      renderer?.resetEffects();
      intro = 6;
      notice = 0;
      announcement.textContent = '';
      break;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      clearInput();
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      break;
    case 'select_level':
      if (game.phase !== 'title' || !Number.isInteger(action?.level)) return false;
      game.reset(action.level - 1);
      break;
    case 'menu':
      clearInput();
      game.reset();
      renderer?.resetEffects();
      announcement.textContent = '';
      break;
    case 'move':
    case 'joystick':
      if (game.phase !== 'playing') return false;
      Object.assign(assisted, normalize(Number.isFinite(action.x) ? action.x : 0, Number.isFinite(action.z) ? action.z : Number.isFinite(action.y) ? action.y : 0));
      return true;
    case 'stop':
      clearInput();
      return true;
    default:
      return false;
  }
  updatePhase();
  updateHud();
  return true;
}

window.__omGame = {
  getState() {
    const phase = bridgePhases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, wave: game.wave + 1,
      kills: game.kills, cash: game.cash, health: game.player.health, integrity: game.integrity,
      combo: game.combo, turrets: Number(game.pads[0].built) + Number(game.pads[3].built),
    };
  },
  sendAction,
  runSelfTests,
};

function show(id, value) {
  const element = byId(id);
  if (element.textContent !== value) element.textContent = value;
}

function updateHud() {
  if (game.phase === 'title') return;
  show('stage-hud', 'Stage ' + stageLabel(game.level));
  show('wave', (game.wave + 1) + ' / ' + STAGES[game.level].waves.length);
  show('cash', '$' + numbers.format(game.cash));
  show('score', numbers.format(game.score));
  byId('integrity').value = game.integrity;
  byId('health').value = game.player.health;
  const nearby = game.pads.find(pad => !pad.built && (pad.id !== 'forward' || game.expanded) &&
    Math.hypot(pad.x - game.player.x, pad.z - game.player.z) < 1.4);
  const message = nearby ? nearby.label + (nearby.cost > game.cash ? ' needs $' + (nearby.cost - game.cash) + ' more' : ' ready to build') :
    intro > 0 ? 'Collect cash and step onto a build pad' : '';
  if (objective.textContent !== message) objective.textContent = message;
}

STAGES.forEach((stage, index) => selector.add(new Option(stageLabel(index), String(index))));
selector.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(selector.value) + 1 }));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('back').addEventListener('click', () => sendAction('menu'));
continueButton.addEventListener('click', () =>
  sendAction(game.phase === 'paused' ? 'resume' : game.phase === 'victory' && game.level < STAGES.length - 1 ? 'next_level' : 'restart'));
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  audio.unlock();
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  const frame = canvas.getBoundingClientRect();
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(pointer.id);
  joystick.style.left = Math.max(47, Math.min(frame.width - 47, pointer.x - frame.left)) + 'px';
  joystick.style.top = Math.max(47, Math.min(frame.height - 47, pointer.y - frame.top)) + 'px';
  stick.style.transform = '';
  joystick.classList.add('active');
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const x = (event.clientX - pointer.x) / 43;
  const z = (event.clientY - pointer.y) / 43;
  Object.assign(movement, normalize(x, z));
  stick.style.transform = 'translate(' + movement.x * 29 + 'px, ' + movement.z * 29 + 'px)';
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (pointer?.id === event.pointerId) releasePointer(); });
}
window.addEventListener('keydown', event => {
  if (directions[event.code] && game.phase === 'playing') {
    event.preventDefault();
    buttons.add(event.code);
  }
  if (event.code === 'Escape' && !event.repeat) {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
});
window.addEventListener('keyup', event => buttons.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

try {
  renderer = new GameRenderer(canvas, byId('effects'));
  new ResizeObserver(() => renderer.resize()).observe(canvas);
} catch (error) {
  graphicsError = true;
  console.error(error);
}
updatePhase();

let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - previous) / 1000, 0.05));
  previous = now;
  if (game.phase === 'playing') {
    game.step(dt, inputVector());
    notice = Math.max(0, notice - dt);
    intro = Math.max(0, intro - dt);
    if (notice === 0 && announcement.textContent) announcement.textContent = '';
    updateHud();
  }
  const events = game.events.splice(0);
  for (const event of events) {
    audio.play(event);
    if (event.type === 'wave') {
      show('announcement', 'WAVE ' + event.wave);
      notice = 1.5;
    }
  }
  if (displayedPhase !== game.phase) {
    clearInput();
    updatePhase();
  }
  renderer.render(game, dt, events, reducedMotion.matches);
  requestAnimationFrame(frame);
}
if (renderer) requestAnimationFrame(frame);
