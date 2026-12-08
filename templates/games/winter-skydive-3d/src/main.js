import { FLIGHT, STAGES } from './config.js';
import { Game, altitude, clamp, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { FlightAudio } from './audio.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const game = new Game();
const audio = new FlightAudio();
const keys = new Set();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const actionKeys = { ArrowLeft: -1, a: -1, ArrowRight: 1, d: 1 };
let renderer;
let pointer = null;
let renderedPhase;
let dialogAction;

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.x, z: -game.distance || 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, combo: game.combo,
      bestCombo: game.bestCombo, rings: game.hits, altitude: altitude(game.distance),
      distance: game.distance, canopy: Number(game.deployed),
    };
  },
  sendAction,
  runSelfTests,
};

function begin(index, phase = 'playing') {
  game.load(index, phase);
  keys.clear();
  releasePointer();
  renderer?.load(game);
  ui.popups.replaceChildren();
  updateUI();
  if (phase === 'playing') {
    audio.cue('start');
    ui.world.focus({ preventScroll: true });
  }
}

function sendAction(action) {
  const command = typeof action === 'string' ? action : action?.type ?? action?.action;
  const level = Number.isInteger(action?.level) ? action.level - 1 : game.index;
  switch (command) {
    case 'start':
      if (game.phase !== 'title') return false;
      audio.unlock();
      begin(level);
      return true;
    case 'restart':
      audio.unlock();
      begin(game.index);
      return true;
    case 'next_level':
      if (game.index >= STAGES.length - 1) return false;
      begin(game.index + 1, game.phase === 'title' ? 'title' : 'playing');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      keys.clear();
      releasePointer();
      audio.wind(false, game.deployed, 0);
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      break;
    case 'steer':
      if (game.phase !== 'playing' || !Number.isFinite(action.x ?? action.value)) return false;
      game.aim(action.x ?? action.value);
      return true;
    case 'left':
    case 'move_left':
    case 'right':
    case 'move_right':
      if (game.phase !== 'playing') return false;
      game.aim(game.steer + (command.endsWith('left') ? -3 : 3));
      return true;
    default:
      return false;
  }
  updateUI();
  if (command === 'resume') ui.world.focus({ preventScroll: true });
  return true;
}

function selectStage(index) {
  if (game.phase !== 'title') return;
  begin((index + STAGES.length) % STAGES.length, 'title');
}

const stageOptions = STAGES.map((stage, i) => {
  const option = document.createElement('option');
  option.value = i;
  option.textContent = stage.name;
  return option;
});
const stageMarks = STAGES.map(() => document.createElement('span'));
ui['stage-select'].append(...stageOptions);
ui['stage-track'].append(...stageMarks);
ui['chute-mark'].style.left = (FLIGHT.openAt / FLIGHT.length * 100) + '%';

function updateUI() {
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const pause = game.phase === 'paused';
  const win = game.phase === 'victory';
  const terminal = win || game.phase === 'gameover';
  const phaseChanged = renderedPhase !== game.phase;
  renderedPhase = game.phase;
  ui.game.dataset.phase = game.phase;
  ui['title-screen'].hidden = !title;
  ui.hud.hidden = title;
  ui['dialog-screen'].hidden = !pause && !terminal;
  ui.hud.inert = pause || terminal;
  if (title) {
    ui['stage-number'].textContent = 'STAGE ' + String(game.index + 1).padStart(2, '0') + ' / ' + STAGES.length;
    ui['stage-select'].value = String(game.index);
    stageMarks.forEach((mark, i) => mark.classList.toggle('active', game.index === i));
    return;
  }
  ui.score.textContent = game.score.toLocaleString('en');
  ui.altitude.firstChild.nodeValue = String(Math.round(altitude(game.distance)));
  ui['ring-count'].textContent = game.hits + ' / ' + game.rings.length + ' RINGS';
  ui['flight-mode'].textContent = game.deployed ? 'CANOPY OPEN' : 'FREEFALL';
  ui['flight-progress'].style.transform = 'scaleX(' + game.distance / FLIGHT.length + ')';
  ui['flight-hint'].textContent = game.deployed ? 'Line up with the center of the landing target'
    : game.distance < 100 ? 'Drag left or right to fly through the rings' : 'Stay clear of the ice spires';
  if (playing) return;

  const next = win && game.index < STAGES.length - 1;
  ui['dialog-kicker'].textContent = game.stage.name.toUpperCase();
  ui['dialog-title'].textContent = pause ? 'Flight paused' : game.landing;
  ui['dialog-text'].textContent = pause ? 'Pick up right where you left off.'
    : win ? (next ? 'Stage complete. Ready for the next ridge?' : 'Final stage complete.')
    : game.landing === 'Ice strike' ? 'Give the ice spires more room on your next flight.' : 'Keep the canopy centered over the landing pad.';
  ui['flight-result'].hidden = pause;
  ui['result-score'].textContent = game.score.toLocaleString('en');
  ui['result-combo'].textContent = game.bestCombo + '×';
  ui['dialog-main'].textContent = pause ? 'RESUME' : next ? 'NEXT STAGE' : win ? 'STAGE SELECT' : 'RETRY';
  ui.retry.hidden = !win;
  ui.back.hidden = win && !next;
  dialogAction = pause ? 'resume' : next ? 'next_level' : win ? 'title' : 'restart';
  if (phaseChanged) ui['dialog-main'].focus({ preventScroll: true });
}

function popup(text, caption) {
  const label = document.createElement('div');
  label.className = 'popup';
  label.append(document.createTextNode(text));
  if (caption) {
    const small = document.createElement('small');
    small.textContent = caption;
    label.append(small);
  }
  ui.popups.append(label);
  label.addEventListener('animationend', () => label.remove(), { once: true });
}

function releasePointer() {
  if (pointer && ui.world.hasPointerCapture(pointer.id)) ui.world.releasePointerCapture(pointer.id);
  pointer = null;
}

ui.world.tabIndex = -1;
ui.world.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  pointer = { id: event.pointerId, x: event.clientX, aim: game.x };
  ui.world.setPointerCapture(event.pointerId);
  event.preventDefault();
});
ui.world.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  game.aim(pointer.aim + (event.clientX - pointer.x) / ui.world.clientWidth * FLIGHT.width * 3.35);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.world.addEventListener(name, event => {
    if (pointer?.id === event.pointerId) releasePointer();
  });
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (event.key === 'Tab' && !ui['dialog-screen'].hidden) {
    const buttons = [...ui['dialog-screen'].querySelectorAll('button:not([hidden])')];
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
  }
  const key = event.key.toLowerCase().startsWith('arrow') ? event.key : event.key.toLowerCase();
  if (game.phase !== 'playing' || !Object.hasOwn(actionKeys, key)) return;
  event.preventDefault();
  keys.add(key);
});
document.addEventListener('keyup', event => keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
window.addEventListener('blur', () => { keys.clear(); releasePointer(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) sendAction('pause'); });
ui.play.addEventListener('click', () => sendAction('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui['prev-stage'].addEventListener('click', () => selectStage(game.index - 1));
ui['next-stage'].addEventListener('click', () => selectStage(game.index + 1));
ui['stage-select'].addEventListener('change', () => selectStage(Number(ui['stage-select'].value)));
ui.sound.addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
  ui['sound-label'].textContent = audio.enabled ? 'Sound on' : 'Sound off';
});
function returnToTitle() {
  begin(game.index, 'title');
  ui.play.focus({ preventScroll: true });
}
ui['dialog-main'].addEventListener('click', () => dialogAction === 'title' ? returnToTitle() : sendAction(dialogAction));
ui.retry.addEventListener('click', () => sendAction('restart'));
ui.back.addEventListener('click', returnToTitle);

try {
  renderer = new Renderer(ui.world, matchMedia('(prefers-reduced-motion: reduce)').matches);
  renderer.load(game);
} catch (error) {
  console.error('Could not initialize the flight renderer', error);
  ui['render-error'].hidden = false;
  ui.play.disabled = true;
}

updateUI();
let previous = performance.now();
function frame(now) {
  const dt = clamp((now - previous) / 1000, 0, 0.035);
  previous = now;
  if (game.phase === 'playing') {
    if (keys.size) {
      let direction = 0;
      for (const key of keys) direction += actionKeys[key];
      game.aim(game.steer + clamp(direction, -1, 1) * dt * 24);
    }
    game.update(dt);
    for (const event of game.events.splice(0)) {
      renderer?.effect(event, game);
      audio.cue(event.type, event.combo);
      if (event.type === 'ring') popup('+' + event.points, event.combo > 1 ? event.combo + '× combo' : 'Ring clear');
      if (event.type === 'chute') popup('Canopy open');
    }
    updateUI();
  }
  audio.wind(game.phase === 'playing', game.deployed, game.velocity);
  renderer?.render(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
