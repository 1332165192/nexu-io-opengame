import { RULES, STAGES } from './config.js';
import { createGame, dispatch, runSelfTests, update } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const playerId = 'player-1';

window.__omGame = {
  getState() {
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: game.player.x, z: game.player.z } },
      phase: game.phase,
      result: game.result,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.stage + 1, tick: game.tick, wave: game.wave + 1,
      health: game.core, wall: game.wall, salvage: game.supply, kills: game.kills,
      combo: game.combo, enemies: game.enemies.length,
    };
  },
  sendAction,
  runSelfTests,
};

const get = id => document.getElementById(id);
const ui = Object.fromEntries([
  'siege', 'field', 'field-labels', 'title-screen', 'play', 'stage-select', 'stage-intel',
  'hud', 'mission-stage', 'mission-wave', 'core-meter', 'core-value', 'wall-meter', 'wall-value',
  'salvage', 'score', 'status-line', 'pulse', 'pulse-label', 'pause', 'sound', 'end-screen',
  'end-title', 'end-detail', 'end-kicker', 'end-main', 'end-menu', 'end-retry', 'render-error',
].map(id => [id, get(id)]));
const audio = createAudio();
const renderer = createRenderer(ui.field, ui['field-labels'], () => {
  ui['render-error'].hidden = false;
  ui.play.disabled = true;
});
const keys = new Set();
const vectors = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
const scoreFormat = new Intl.NumberFormat('en-US');
let pointer = null;
let keyboardMoving = false;
let renderedPhase;
let endAction = 'resume';
let visualTime = 0;
let previousFrame = null;
let note = '';
let noteTime = 0;

function sendAction(action) {
  const oldPhase = game.phase;
  const oldPlayer = game.player;
  const changed = dispatch(game, action);
  if (!changed) return false;
  if (game.player !== oldPlayer || game.phase !== oldPhase) {
    clearInput();
    note = '';
    noteTime = 0;
    if (game.phase === 'playing' && oldPhase !== 'paused') audio.play('wave');
    renderHud();
  }
  return true;
}

function clearInput() {
  if (pointer && ui.field.hasPointerCapture(pointer.id)) ui.field.releasePointerCapture(pointer.id);
  pointer = null;
  keys.clear();
  keyboardMoving = false;
  game.player.target = null;
  game.player.moving = false;
}

function text(id, value) {
  const node = ui[id];
  if (node.textContent !== String(value)) node.textContent = value;
}

function renderHud() {
  const stage = STAGES[game.stage];
  const { phase } = game;
  if (phase !== renderedPhase) {
    const previous = renderedPhase;
    const modal = ['paused', 'win', 'loss'].includes(phase);
    ui.siege.dataset.phase = phase;
    ui['title-screen'].hidden = phase !== 'ready';
    ui.hud.hidden = phase === 'ready';
    ui.hud.inert = modal;
    ui['end-screen'].hidden = !modal;
    if (modal) {
      const retry = phase === 'loss';
      const campaignClear = phase === 'win' && game.stage === STAGES.length - 1;
      endAction = phase === 'paused' ? 'resume' : retry ? 'restart' : campaignClear ? 'title' : 'next_level';
      ui['end-kicker'].lastElementChild.textContent = phase === 'paused' ? 'ON HOLD' : stage.name.toUpperCase();
      text('end-title', phase === 'paused' ? 'Siege paused' : retry ? 'Outpost overrun' : campaignClear ? 'Campaign cleared' : 'Outpost secured');
      text('end-detail', phase === 'paused' ? 'Resume when you’re ready.' : `${scoreFormat.format(game.score)} points · ${game.kills} zombies eliminated`);
      ui['end-main'].firstElementChild.textContent = phase === 'paused' ? 'RESUME' : retry ? 'TRY AGAIN' : campaignClear ? 'STAGE SELECT' : 'NEXT STAGE';
      ui['end-retry'].hidden = retry;
      ui['end-menu'].hidden = campaignClear;
      ui['end-main'].focus({ preventScroll: true });
    } else if (phase === 'ready' && previous) {
      ui.play.focus({ preventScroll: true });
    } else if (phase === 'playing' && previous === 'paused') {
      ui.pause.focus({ preventScroll: true });
    }
    renderedPhase = phase;
  }
  if (phase === 'ready') {
    ui['stage-select'].value = String(game.stage + 1);
    text('stage-intel', stage.intel);
    return;
  }
  text('mission-stage', `${String(game.stage + 1).padStart(2, '0')} / ${stage.name.toUpperCase()}`);
  text('mission-wave', `Wave ${game.wave + 1} / ${stage.waves.length}`);
  text('core-value', Math.ceil(game.core));
  text('wall-value', Math.ceil(game.wall));
  ui['core-meter'].value = game.core;
  ui['wall-meter'].max = game.wallMax;
  ui['wall-meter'].value = game.wall;
  text('salvage', game.supply);
  text('score', scoreFormat.format(game.score));
  ui.pulse.disabled = game.burstCooldown > 0;
  text('pulse-label', game.burstCooldown > 0 ? `PULSE · ${Math.ceil(game.burstCooldown)}s` : 'SHOCK PULSE');
  let status = '';
  if (phase === 'playing') {
    if (noteTime > 0) status = note;
    else if (game.breakTime !== null) status = `Next wave in ${Math.ceil(game.breakTime)}s · Gather salvage`;
    else if (!game.spawned) status = `Incoming in ${Math.max(1, Math.ceil(game.timer))}s`;
    else if (game.wall === 0) status = 'Wall breached · Upgrade to rebuild';
    else if (game.combo >= 3) status = `×${game.combo} COMBO`;
  }
  text('status-line', status);
}

function activatePulse() {
  if (game.phase !== 'playing' || game.burstCooldown > 0) return;
  if (!sendAction('pulse')) {
    note = 'Move closer to the horde';
    noteTime = 1.6;
  }
}

for (const [index, stage] of STAGES.entries()) {
  const option = new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, index + 1);
  ui['stage-select'].add(option);
}
ui['stage-select'].addEventListener('change', event => sendAction({ type: 'select_stage', level: Number(event.target.value) }));
ui.play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
ui.pause.addEventListener('click', () => sendAction('pause'));
ui['end-main'].addEventListener('click', () => sendAction(endAction));
ui['end-retry'].addEventListener('click', () => sendAction('restart'));
ui['end-menu'].addEventListener('click', () => sendAction('title'));
ui.pulse.addEventListener('click', activatePulse);
ui.sound.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  ui.sound.setAttribute('aria-pressed', String(muted));
});

function worldAt(x, y) {
  return renderer?.worldAt(x, y);
}

ui.field.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  const hit = worldAt(event.clientX, event.clientY);
  if (!hit) return;
  audio.unlock();
  pointer = { id: event.pointerId, hit, x: game.player.x, z: game.player.z };
  ui.field.setPointerCapture(event.pointerId);
});
ui.field.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const hit = worldAt(event.clientX, event.clientY);
  if (hit) sendAction({ type: 'move', x: pointer.x + (hit.x - pointer.hit.x) * 1.32,
    z: pointer.z + (hit.z - pointer.hit.z) * 1.32 });
});
function release(event) {
  if (pointer?.id !== event.pointerId) return;
  if (event.type !== 'pointerup') sendAction('stop');
  pointer = null;
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) ui.field.addEventListener(type, release);

window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !event.repeat) {
    if (sendAction(game.phase === 'playing' ? 'pause' : 'resume')) event.preventDefault();
    return;
  }
  if (game.phase !== 'playing') return;
  if (vectors[event.code]) {
    keys.add(event.code);
    event.preventDefault();
  }
  if (event.code === 'Space' && !event.repeat && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    activatePulse();
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function keyboardInput() {
  if (!keys.size) {
    if (keyboardMoving && !pointer) sendAction('stop');
    keyboardMoving = false;
    return;
  }
  if (pointer) return;
  keyboardMoving = true;
  let x = 0;
  let y = 0;
  for (const key of keys) {
    x += vectors[key][0];
    y += vectors[key][1];
  }
  const from = worldAt(innerWidth / 2, innerHeight / 2);
  const to = worldAt(innerWidth / 2 + x * 80, innerHeight / 2 + y * 80);
  if (from && to) sendAction({ type: 'move', x: game.player.x + to.x - from.x, z: game.player.z + to.z - from.z });
}

function frame(now) {
  const dt = previousFrame === null ? 0 : Math.min(.05, Math.max(0, (now - previousFrame) / 1000));
  previousFrame = now;
  if (game.phase !== 'paused') visualTime += dt;
  if (game.phase === 'playing') {
    const wave = game.wave;
    keyboardInput();
    noteTime = Math.max(0, noteTime - dt);
    update(game, dt);
    if (game.wave !== wave) audio.play('wave');
    if (game.result) {
      clearInput();
      audio.play(game.result);
    }
  }
  const events = game.events.splice(0);
  renderer?.draw(game, dt, visualTime, events);
  for (const event of events) audio.play(event.type);
  renderHud();
  requestAnimationFrame(frame);
}
renderHud();
requestAnimationFrame(frame);
