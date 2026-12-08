import { FIELD, LEVELS, PADS } from './config.js';
import { Game } from './game.js';
import { SiegeRenderer } from './renderer.js';
import { SiegeAudio } from './audio.js';

const byId = id => document.getElementById(id);
const shell = byId('game-shell');
const canvas = byId('battlefield');
const joystick = byId('joystick');
const game = new Game();
const audio = new SiegeAudio();
const controls = { pointer: null, keys: new Set(), drag: { x: 0, z: 0 }, remote: null };
const directions = {
  arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1],
  arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0]
};
const publicPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const hud = Object.fromEntries(['title-header', 'title-panel', 'hud', 'game-controls', 'overlay',
  'overlay-tag', 'overlay-title', 'overlay-summary', 'continue', 'retry', 'prev-stage', 'next-stage',
  'stage-index', 'stage-name', 'hud-stage', 'wave-count', 'hull-number', 'hull-meter', 'scrap', 'score',
  'announcement', 'build-message', 'goal', 'pulse', 'pulse-charge'].map(id => [id, byId(id)]));
const number = new Intl.NumberFormat('en-US');
let selected = 0;
let view;
let announcement = null;
let padLabels = [];

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function release() {
  if (controls.pointer !== null && canvas.hasPointerCapture(controls.pointer)) {
    canvas.releasePointerCapture(controls.pointer);
  }
  controls.pointer = null;
  controls.keys.clear();
  controls.drag = { x: 0, z: 0 };
  controls.remote = null;
  joystick.classList.remove('active');
}

function reset(stage, phase) {
  game.reset(stage, phase);
  selected = game.level;
  announcement = null;
  release();
  view?.reset();
}

function updateInterface() {
  const phase = game.phase;
  const changed = shell.dataset.phase !== phase;
  if (changed) shell.dataset.phase = phase;
  const title = phase === 'title';
  const playing = phase === 'playing';
  hud['title-header'].hidden = title === false;
  hud['title-panel'].hidden = title === false;
  hud.hud.hidden = title;
  hud['game-controls'].hidden = !playing;
  hud.overlay.hidden = title || playing;
  if (title) {
    setText(hud['stage-index'], 'STAGE ' + String(selected + 1).padStart(2, '0') + ' / ' + LEVELS.length);
    setText(hud['stage-name'], LEVELS[selected].name);
    hud['prev-stage'].disabled = selected === 0;
    hud['next-stage'].disabled = selected === LEVELS.length - 1;
  } else {
    const level = LEVELS[game.level];
    setText(hud['hud-stage'], 'STAGE ' + String(game.level + 1).padStart(2, '0') + '  /  ' + level.name.toUpperCase());
    setText(hud['wave-count'], 'WAVE ' + game.wave + ' / ' + level.waves.length);
    setText(hud['hull-number'], Math.ceil(game.hull) + '%');
    hud['hull-meter'].style.setProperty('--charge', game.hull + '%');
    hud['hull-meter'].parentElement.dataset.low = game.hull < 35;
    setText(hud.scrap, String(game.scrap));
    setText(hud.score, number.format(game.score));
  }
  if (playing) {
    setText(hud['pulse-charge'], game.pulse === 100 ? 'READY' : game.pulse + '%');
    hud.pulse.disabled = game.pulse < 100;
    hud.pulse.classList.toggle('ready', game.pulse === 100);
    setText(hud.goal, game.delay >= 0 ? 'Collect scrap and build defenses' :
      (game.enemies.length + game.queue.length) + ' HOSTILES REMAINING');
  }
  const countdown = game.delay >= 0 && playing;
  hud.announcement.hidden = !playing || (!announcement && !countdown);
  if (!hud.announcement.hidden) setText(hud.announcement, announcement ? announcement.text :
    (game.wave === 0 ? 'FIRST WAVE IN ' : 'NEXT WAVE IN ') + Math.ceil(game.delay) + 's');
  const pad = playing && game.pads.find(item => Math.hypot(item.x - game.player.x, item.z - game.player.z) <= 1.4);
  hud['build-message'].hidden = !pad;
  if (pad) {
    const cost = game.cost(pad);
    let message = pad.name + ' · ' + cost + ' scrap';
    if (pad.rank === 3) message = pad.name + ' · MAX RANK';
    else if (pad.latched) message = pad.name + ' built · Step off to upgrade';
    else if (game.scrap < cost) message = pad.name + ' · Need ' + (cost - game.scrap) + ' more scrap';
    else if (pad.charge > 0) message = pad.name + ' · BUILDING ' + Math.min(99, Math.round(pad.charge / .55 * 100)) + '%';
    setText(hud['build-message'], message);
  }
  if (!hud.overlay.hidden && changed) {
    const won = phase === 'victory';
    const paused = phase === 'paused';
    const final = game.level === LEVELS.length - 1;
    setText(hud['overlay-tag'].querySelector('span'), paused ? 'TACTICAL HOLD' : won ? 'MISSION COMPLETE' : 'MISSION FAILED');
    setText(hud['overlay-title'], paused ? 'Siege paused' : won ? (final ? 'Campaign secured' : 'Outpost secured') : 'Outpost overrun');
    setText(hud['overlay-summary'], paused ? LEVELS[game.level].name + ' · Drag or use WASD to move.' :
      number.format(game.score) + ' points · ' + game.kills + ' hostiles down');
    setText(hud.continue, paused ? 'RESUME' : won ? (final ? 'STAGE SELECT' : 'NEXT STAGE') : 'TRY AGAIN');
    hud.retry.hidden = phase === 'gameover';
    hud.continue.focus();
  }
}

function sendAction(action) {
  const message = typeof action === 'string' ? { type: action } : action;
  if (!message || typeof message.type !== 'string') return false;
  switch (message.type) {
    case 'start':
      if (game.phase !== 'title') return false;
      audio.unlock();
      reset(selected);
      break;
    case 'restart':
      audio.unlock();
      reset(game.phase === 'title' ? selected : game.level);
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      release();
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.level + 1 >= LEVELS.length) return false;
      reset(game.level + 1);
      break;
    case 'title':
      reset(game.phase === 'title' ? selected : game.level, 'title');
      break;
    case 'select_level':
      if (game.phase !== 'title' || !Number.isInteger(message.level) || message.level < 1 || message.level > LEVELS.length) return false;
      selected = message.level - 1;
      break;
    case 'move': {
      if (game.phase !== 'playing') return false;
      const x = message.x ?? message.dx;
      const z = message.z ?? message.dz ?? message.y;
      if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
      controls.remote = { x: Math.max(-1, Math.min(1, x)), z: Math.max(-1, Math.min(1, z)) };
      return true;
    }
    case 'stop':
      controls.remote = null;
      return true;
    case 'pulse':
      return game.activatePulse();
    default:
      return false;
  }
  updateInterface();
  return true;
}

function runSelfTests() {
  const report = {};
  const check = (name, detail, test) => {
    try {
      const pass = Boolean(test(new Game(() => 0.5)));
      report[name] = { pass, detail: pass ? detail : 'Failed: ' + detail };
    } catch (error) {
      report[name] = { pass: false, detail: String(error.message || error) };
    }
  };
  check('campaign', 'Ten escalating stages contain three playable waves each.', () =>
    LEVELS.length === 10 && LEVELS.every((level, i) => level.waves.length === 3 &&
      level.waves.every(wave => wave[0] + wave[1] + wave[2] > 0) &&
      (!i || level.cadence < LEVELS[i - 1].cadence)));
  check('liveTick', 'Ready and paused states leave the simulation tick unchanged.', test => {
    test.step(0.01);
    test.reset(0);
    test.step(0.01);
    test.phase = 'paused';
    test.step(0.01);
    return test.tick === 1;
  });
  check('movement', 'Movement is live and stays inside the patrol perimeter.', test => {
    test.reset(0);
    for (let i = 0; i < 200; i++) test.step(0.02, { x: 1, z: 0 });
    return test.player.x > 10 && Math.hypot(test.player.x, test.player.z) <= FIELD.radius + 0.001;
  });
  check('salvageAndBuild', 'Salvage funds a sentry and standing still only buys one rank.', test => {
    test.reset(0);
    const pad = test.pads[0];
    const initial = test.scrap;
    test.drop(pad.x, pad.z, 20);
    Object.assign(test.player, { x: pad.x, z: pad.z });
    for (let i = 0; i < 72; i++) test.step(0.025);
    return pad.rank === 1 && test.scrap === initial + 20 - pad.cost;
  });
  check('combatAndPulse', 'Auto-fire awards points and a charged pulse hits several enemies.', test => {
    test.reset(0);
    test.pattern = 'S';
    test.spawn('walker');
    Object.assign(test.enemies[0], { x: 0, z: 7 });
    for (let i = 0; i < 40; i++) test.step(0.025);
    for (const x of [-2.5, 2.5]) {
      test.spawn('runner');
      Object.assign(test.enemies.at(-1), { x, z: 4 });
    }
    test.pulse = 100;
    return test.score > 0 && test.activatePulse() && test.enemies.every(enemy => enemy.hp <= 0) && test.pulse < 100;
  });
  check('victory', 'Clearing the final wave banks a hull bonus and wins the stage.', test => {
    test.reset(0);
    test.wave = 3;
    test.delay = -1;
    test.step(0.02);
    return publicPhase[test.phase] === 'win' && test.score === FIELD.hull * 20;
  });
  check('defeat', 'A core breach can destroy the outpost and end the stage.', test => {
    test.reset(0);
    test.pattern = 'N';
    test.spawn('brute');
    Object.assign(test.enemies[0], { x: 0, z: -2.5, attack: 0 });
    test.hull = 8;
    test.step(0.02);
    return publicPhase[test.phase] === 'loss' && test.hull === 0;
  });
  return report;
}

window.__omGame = {
  getState() {
    const phase = publicPhase[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.phase === 'title' ? 0 : game.player.x,
        z: game.phase === 'title' ? 0 : game.player.z } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return { score: game.score, level: (game.phase === 'title' ? selected : game.level) + 1,
      tick: game.tick, wave: game.wave, hull: Math.ceil(game.hull), scrap: game.scrap,
      kills: game.kills, combo: game.combo, pulse: game.pulse, hostiles: game.enemies.length + game.queue.length };
  },
  sendAction,
  runSelfTests
};

function inputVector() {
  let { x, z } = controls.remote || controls.drag;
  for (const key of controls.keys) {
    const [dx, dz] = directions[key];
    x += dx;
    z += dz;
  }
  return { x, z };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || controls.pointer !== null || event.button !== 0) return;
  audio.unlock();
  controls.remote = null;
  controls.pointer = event.pointerId;
  canvas.setPointerCapture(event.pointerId);
  const rect = canvas.getBoundingClientRect();
  controls.originX = event.clientX;
  controls.originY = event.clientY;
  joystick.style.left = event.clientX - rect.left + 'px';
  joystick.style.top = event.clientY - rect.top + 'px';
  joystick.style.setProperty('--stick-x', '0px');
  joystick.style.setProperty('--stick-y', '0px');
  joystick.classList.add('active');
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== controls.pointer) return;
  const x = event.clientX - controls.originX;
  const z = event.clientY - controls.originY;
  const denominator = Math.max(33, Math.hypot(x, z));
  controls.drag = { x: x / denominator, z: z / denominator };
  joystick.style.setProperty('--stick-x', controls.drag.x * 26 + 'px');
  joystick.style.setProperty('--stick-y', controls.drag.z * 26 + 'px');
});
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (event.pointerId !== controls.pointer) return;
    controls.pointer = null;
    controls.drag = { x: 0, z: 0 };
    joystick.classList.remove('active');
  });
}
window.addEventListener('keydown', event => {
  const key = event.key.toLowerCase();
  if (game.phase === 'playing' && Object.hasOwn(directions, key)) {
    event.preventDefault();
    controls.keys.add(key);
  }
  if (event.repeat) return;
  if (key === 'escape' || key === 'p') sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  if (key === ' ' && game.phase === 'playing' && event.target?.tagName !== 'BUTTON') {
    event.preventDefault();
    sendAction('pulse');
  }
});
window.addEventListener('keyup', event => controls.keys.delete(event.key.toLowerCase()));
window.addEventListener('blur', () => {
  if (game.phase === 'playing') sendAction('pause');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

byId('play').onclick = () => sendAction('start');
hud['prev-stage'].onclick = () => sendAction({ type: 'select_level', level: selected });
hud['next-stage'].onclick = () => sendAction({ type: 'select_level', level: selected + 2 });
byId('pause').onclick = () => sendAction('pause');
hud.pulse.onclick = () => sendAction('pulse');
hud.retry.onclick = () => sendAction('restart');
byId('return').onclick = () => sendAction('title');
hud.continue.onclick = () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory') sendAction(game.level + 1 < LEVELS.length ? 'next_level' : 'title');
  else sendAction('restart');
};

function labelPads() {
  for (const [index, label] of padLabels.entries()) {
    label.hidden = game.phase !== 'playing';
    if (label.hidden) continue;
    const pad = game.pads[index];
    const point = view.project(pad.x, 0.12, pad.z + 1.37);
    label.style.transform = 'translate(' + point.x + 'px,' + point.y + 'px) translateX(-50%)';
    setText(label, pad.name.toUpperCase() + '  ·  ' + (pad.rank === 0 ? game.cost(pad) : 'MK ' + pad.rank));
  }
}

let previous = performance.now();
let hudBudget = 0;
function frame(now) {
  const dt = Math.max(0, Math.min((now - previous) / 1000, 0.05));
  previous = now;
  if (game.phase === 'playing') game.step(dt, inputVector());
  const events = game.events.splice(0);
  let signal = false;
  if (events.length) {
    view?.ingest(events);
    for (const event of events) {
      audio.play(event.type);
      if (event.type === 'wave' || event.type === 'clear') {
        announcement = { time: 1.65, text: 'WAVE ' + event.wave + (event.type === 'wave' ? ' · INCOMING' : ' · CLEAR') };
        signal = true;
      }
    }
  }
  if (announcement && game.phase === 'playing') {
    announcement.time -= dt;
    if (announcement.time <= 0) announcement = null;
  }
  hudBudget -= dt;
  if (hudBudget <= 0 || signal || shell.dataset.phase !== game.phase) {
    updateInterface();
    hudBudget = 0.085;
  }
  if (view) {
    view.draw(game, game.phase === 'paused' ? 0 : dt);
    labelPads();
  }
  requestAnimationFrame(frame);
}

try {
  view = new SiegeRenderer(canvas, byId('popups'));
  const resize = () => view.resize(shell.clientWidth, shell.clientHeight);
  resize();
  new ResizeObserver(resize).observe(shell);
  padLabels = PADS.map(pad => {
    const label = document.createElement('span');
    label.className = 'pad-label';
    label.style.color = '#' + pad.color.toString(16).padStart(6, '0');
    label.hidden = true;
    byId('pads').append(label);
    return label;
  });
} catch {
  byId('render-error').hidden = false;
}
updateInterface();
requestAnimationFrame(frame);
