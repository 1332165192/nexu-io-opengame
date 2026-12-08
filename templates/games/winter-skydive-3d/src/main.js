import { FLIGHT, LEVELS } from './config.js';
import { Game, clamp, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const element = id => document.getElementById(id);
const canvas = element('flight');
const stage = element('stage');
const title = element('title-screen');
const overlay = element('overlay');
const hud = element('hud');
const cue = element('cue');
const cueIcon = element('cue-icon');
const cueText = element('cue-text');
const courseSelect = element('course-select');
const previous = element('previous');
const next = element('next');
const pause = element('pause');
const resultPrimary = element('result-primary');
const sound = element('sound');
const score = element('score');
const altitude = element('altitude');
const rings = element('rings');
const altitudeFill = element('altitude-fill');
const flightHint = element('flight-hint');
const game = new Game();
const audio = createAudio();
const held = new Set();
const formatStage = number => String(number).padStart(2, '0');
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let pointer;
let view;
let shownPhase;
let shownLevel;
let resultAction;
let guideWidth = 0;
let guideHeight = 0;
let lastFrame;

function getState() {
  const phase = phases[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
    phase, result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function sendAction(action) {
  const didAct = game.action(action);
  if (didAct && game.phase !== 'playing') clearInput();
  return didAct;
}

window.__omGame = Object.freeze({
  getState,
  state: getState,
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, rings: game.hits, combo: game.combo,
    bestCombo: game.bestCombo, altitude: game.player.y, elapsed: game.elapsed,
    parachute: Number(game.chute), landingError: game.landing ?? -1,
  }),
  sendAction,
  start: () => sendAction('start'),
  restart: () => sendAction('restart'),
  runSelfTests,
});

try {
  view = createRenderer(canvas, element('effects'));
} catch (error) {
  console.error(error);
  element('renderer-error').hidden = false;
  element('play').disabled = true;
}

function userAction(action) {
  if (['start', 'restart', 'resume', 'next_level'].includes(action)) audio.wake();
  sendAction(action);
}

function renderInterface() {
  if (shownPhase === game.phase && shownLevel === game.level) return;
  const previousPhase = shownPhase;
  shownPhase = game.phase;
  shownLevel = game.level;
  const isTitle = game.phase === 'title';
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  title.hidden = !isTitle;
  hud.hidden = !playing;
  overlay.hidden = isTitle || playing;
  if (isTitle) {
    courseSelect.value = game.level;
    previous.disabled = game.level === 0;
    next.disabled = game.level === LEVELS.length - 1;
    element('course-meta').textContent = `Stage ${formatStage(game.level + 1)} / ${LEVELS.length} · ${game.course.difficulty}`;
    if (previousPhase && previousPhase !== 'title') element('play').focus({ preventScroll: true });
    return;
  }
  if (playing) {
    if (previousPhase === 'paused') pause.focus({ preventScroll: true });
    return;
  }

  const victory = game.phase === 'victory';
  const final = victory && game.level === LEVELS.length - 1;
  element('result-meta').textContent = `Stage ${formatStage(game.level + 1)} · ${game.course.name}`;
  element('result-title').textContent = paused ? 'On hold' : game.reason;
  element('result-stats').hidden = paused;
  element('result-score').textContent = game.score;
  element('result-rings').textContent = `${game.hits} / ${game.course.rings.length}`;
  const landed = game.landing !== null;
  element('result-metric-label').textContent = landed ? 'From center' : 'Best streak';
  element('result-metric').textContent = landed ? `${game.landing.toFixed(1)} m` : `×${game.bestCombo}`;
  resultAction = paused ? 'resume' : final ? 'title' : victory ? 'next_level' : 'restart';
  resultPrimary.textContent = paused ? 'Resume' : final ? 'Stage select' : victory ? 'Next stage' : 'Try again';
  element('retry').hidden = !paused && !victory;
  element('courses').hidden = final;
  resultPrimary.focus({ preventScroll: true });
}

function renderHud() {
  const height = Math.ceil(game.player.y);
  const landing = game.chute;
  score.textContent = String(game.score).padStart(4, '0');
  altitude.firstChild.nodeValue = `${height} `;
  rings.textContent = `${game.hits} / ${game.course.rings.length}`;
  altitudeFill.style.transform = `scaleY(${height / FLIGHT.altitude})`;
  altitudeFill.style.backgroundColor = landing ? 'var(--accent)' : '';
  flightHint.textContent = landing ? 'Guide the chute onto the target' : game.cursor ? 'Drag to steer' : 'Drag to steer · Aim for the rings';

  const ring = game.course.rings[game.cursor];
  cue.hidden = !landing && !ring || !view;
  if (cue.hidden) return;
  const [x, z] = game.course.target;
  const point = landing ? view.pointOnScreen(x, 0, z) : view.pointOnScreen(ring.x, ring.y, ring.z);
  const px = clamp(point.x, 53, guideWidth - 53);
  const py = clamp(point.y, 87, guideHeight - 83);
  const offscreen = px !== point.x || py !== point.y;
  cue.classList.toggle('landing', landing);
  cue.classList.toggle('offscreen', offscreen);
  cueIcon.style.transform = offscreen ? `rotate(${Math.atan2(point.y - py, point.x - px) + Math.PI / 4}rad)` : '';
  cueText.textContent = landing ? 'Landing zone' : `Ring ${game.cursor + 1}`;
  cue.style.transform = `translate(${px}px, ${py - (offscreen ? 0 : landing ? 21 : 15)}px) translate(-50%, -50%)`;
}

LEVELS.forEach((course, index) => courseSelect.add(new Option(course.name, index)));
courseSelect.addEventListener('change', () => sendAction({ type: 'select_level', index: Number(courseSelect.value) }));
previous.addEventListener('click', () => sendAction({ type: 'select_level', index: game.level - 1 }));
next.addEventListener('click', () => sendAction({ type: 'select_level', index: game.level + 1 }));
element('play').addEventListener('click', () => userAction('start'));
pause.addEventListener('click', () => userAction('pause'));
sound.addEventListener('click', () => sound.setAttribute('aria-pressed', audio.toggle()));
element('retry').addEventListener('click', () => userAction('restart'));
element('courses').addEventListener('click', () => userAction('title'));
resultPrimary.addEventListener('click', () => userAction(resultAction));

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const dx = (event.clientX - pointer.x) / Math.max(270, guideWidth) * 57;
  const dz = (event.clientY - pointer.y) / Math.max(430, guideHeight) * 73;
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  game.steer(dx, dz, true);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = undefined;
  });
}
function clearInput() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = undefined;
  held.clear();
}

const movement = {
  arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0],
  arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1],
};
window.addEventListener('keydown', event => {
  const key = event.key.toLowerCase();
  if ((key === 'escape' || key === 'p') && !event.repeat) {
    if (game.phase === 'playing') userAction('pause');
    else if (game.phase === 'paused') userAction('resume');
  }
  if (game.phase === 'playing' && Object.hasOwn(movement, key)) {
    event.preventDefault();
    held.add(key);
  }
});
window.addEventListener('keyup', event => held.delete(event.key.toLowerCase()));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

new ResizeObserver(([entry]) => {
  guideWidth = entry.contentRect.width;
  guideHeight = entry.contentRect.height;
}).observe(stage);

function frame(now) {
  const dt = lastFrame === undefined ? 0 : clamp((now - lastFrame) / 1000, 0, 0.045);
  lastFrame = now;
  if (game.phase === 'playing') {
    let x = 0;
    let z = 0;
    for (const key of held) {
      x += movement[key][0];
      z += movement[key][1];
    }
    const speed = (game.chute ? 13 : 25) * dt / Math.max(1, Math.hypot(x, z));
    if (x || z) game.steer(x * speed, z * speed, true);
    game.update(dt);
  }
  for (const event of game.events.splice(0)) {
    view?.event(event);
    audio.play(event);
  }
  audio.setAir(game.phase === 'playing', game.chute);
  renderInterface();
  view?.render(game, game.phase === 'paused' ? 0 : dt);
  if (game.phase === 'playing') renderHud();
  requestAnimationFrame(frame);
}

renderInterface();
requestAnimationFrame(frame);
