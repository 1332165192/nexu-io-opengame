import { FLIGHT, LEVELS } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const freshPlayer = () => ({ x: 0, y: FLIGHT.altitude, z: 0, vx: 0, vz: 0 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export function peakSlice(peak, y) {
  const depth = peak.y - y;
  if (depth < 0 || depth > 32) return null;
  return { x: peak.x + Math.sign(peak.x) * depth * 0.45, z: peak.z, radius: depth / 32 * peak.width };
}

export class Game {
  constructor() {
    this.level = 0;
    this.tick = 0;
    this.reset('title');
  }

  get course() { return LEVELS[this.level]; }

  reset(phase) {
    this.phase = phase;
    this.player = freshPlayer();
    this.intent = { x: 0, z: 0 };
    this.score = this.combo = this.bestCombo = this.hits = this.cursor = this.elapsed = 0;
    this.chute = false;
    this.landing = null;
    this.reason = '';
    this.events = [];
  }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.level = index;
    return true;
  }

  steer(x, z, relative = false) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    this.intent.x = clamp(x + (relative ? this.intent.x : 0), -FLIGHT.xLimit, FLIGHT.xLimit);
    this.intent.z = clamp(z + (relative ? this.intent.z : 0), -FLIGHT.zLimit, FLIGHT.zLimit);
    return true;
  }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    switch (action?.type) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset('playing');
        this.events.push({ type: 'jump' });
        return true;
      case 'restart':
        this.reset('playing');
        this.events.push({ type: 'jump' });
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level + 1 >= LEVELS.length) return false;
        this.level++;
        return this.action('restart');
      case 'title':
        this.reset('title');
        return true;
      case 'select_level':
        return this.select(action.index);
      case 'steer':
        return this.steer(action.x, action.z);
      case 'drag':
        return this.steer(action.dx, action.dz, true);
      case 'left': return this.steer(-4, 0, true);
      case 'right': return this.steer(4, 0, true);
      case 'up': return this.steer(0, -4, true);
      case 'down': return this.steer(0, 4, true);
      default: return false;
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    const p = this.player;
    const from = { x: p.x, y: p.y, z: p.z };
    const maxSpeed = this.chute ? FLIGHT.chuteSteer : FLIGHT.freeSteer;
    const wind = this.course.wind;
    p.vx = clamp((this.intent.x - p.x) * 5, -maxSpeed, maxSpeed) + Math.sin(this.elapsed * 0.8) * wind * 3;
    p.vz = clamp((this.intent.z - p.z) * 5, -maxSpeed, maxSpeed) + Math.cos(this.elapsed * 0.58) * wind * 2;
    p.x = clamp(p.x + p.vx * dt, -FLIGHT.xLimit, FLIGHT.xLimit);
    p.z = clamp(p.z + p.vz * dt, -FLIGHT.zLimit, FLIGHT.zLimit);
    p.y = Math.max(0, p.y - (this.chute ? FLIGHT.chuteSpeed : this.course.speed) * dt);

    for (const peak of this.course.peaks) {
      const slice = peakSlice(peak, p.y);
      if (slice && distance(p, slice) < slice.radius * 0.83 + 0.38) {
        this.phase = 'gameover';
        this.reason = 'Clipped a peak';
        this.events.push({ type: 'crash', ...p });
        return;
      }
    }

    const ring = this.course.rings[this.cursor];
    if (ring && from.y >= ring.y && p.y <= ring.y) {
      const crossing = (from.y - ring.y) / (from.y - p.y);
      const contact = { x: from.x + (p.x - from.x) * crossing, z: from.z + (p.z - from.z) * crossing };
      this.cursor++;
      if (distance(contact, ring) < this.course.radius - 0.35) {
        const points = FLIGHT.ringPoints + this.combo * FLIGHT.comboStep;
        this.score += points;
        this.hits++;
        this.combo++;
        this.bestCombo = Math.max(this.combo, this.bestCombo);
        this.events.push({ type: 'ring', points, combo: this.combo, ...ring });
      } else {
        this.combo = 0;
        this.events.push({ type: 'miss', ...ring });
      }
    }

    if (!this.chute && p.y <= FLIGHT.deployAt) {
      this.chute = true;
      this.events.push({ type: 'chute', ...p });
    }
    if (p.y === 0) this.touchdown();
  }

  touchdown() {
    const [x, z] = this.course.target;
    this.landing = distance(this.player, { x, z });
    if (this.landing > this.course.pad) {
      this.phase = 'gameover';
      this.reason = 'Outside the landing zone';
      this.events.push({ type: 'crash', ...this.player });
      return;
    }
    const bullseye = this.landing <= FLIGHT.bullseye;
    const points = bullseye ? 600 : Math.round(200 + 250 * (1 - this.landing / this.course.pad));
    this.score += points;
    this.phase = 'victory';
    this.reason = bullseye ? 'Bullseye!' : 'Clean landing';
    this.events.push({ type: 'land', bullseye, points, ...this.player });
  }
}

export function runSelfTests() {
  const probe = new Game();
  const results = {};
  const check = (name, detail, test) => {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  };
  check('courseSelection', 'Ten distinct courses are editable and selectable from the title.', () =>
    LEVELS.length === 10 && new Set(LEVELS.map(course => course.name)).size === 10 &&
    probe.select(9) && !probe.select(10) && probe.select(0));
  check('steering', 'Drag moves both axes and stays inside flight bounds.', () => {
    probe.action('start');
    probe.action({ type: 'drag', dx: 90, dz: -90 });
    probe.update(1 / 60);
    return probe.player.x > 0 && probe.player.z < 0 && probe.intent.x === FLIGHT.xLimit &&
      probe.intent.z === -FLIGHT.zLimit;
  });
  check('pauseAndTick', 'The flight clock freezes while paused and advances after resume.', () => {
    const tick = probe.tick;
    probe.action('pause');
    probe.update(1 / 60);
    const froze = probe.tick === tick;
    probe.action('resume');
    probe.update(1 / 60);
    return froze && probe.tick === tick + 1;
  });
  check('ringCombo', 'Two consecutive rings score 240, then a miss breaks the streak.', () => {
    probe.action('restart');
    for (const [i, ring] of probe.course.rings.slice(0, 3).entries()) {
      Object.assign(probe.player, { ...ring, y: ring.y + 0.01, x: i === 2 ? -20 : ring.x });
      probe.steer(probe.player.x, ring.z);
      probe.update(1 / 60);
    }
    return probe.score === 240 && probe.hits === 2 && probe.combo === 0;
  });
  check('peakCollision', 'Entering a ridge ends the run.', () => {
    probe.action('restart');
    const peak = probe.course.peaks[0];
    const y = peak.y - 8;
    Object.assign(probe.player, { ...peakSlice(peak, y), y });
    probe.steer(probe.player.x, probe.player.z);
    probe.update(1 / 60);
    return probe.phase === 'gameover';
  });
  check('precisionLanding', 'The chute opens, a bullseye wins, and the next stage starts clean.', () => {
    probe.action('restart');
    const [x, z] = probe.course.target;
    Object.assign(probe.player, { x, z, y: FLIGHT.deployAt + 0.01 });
    probe.steer(x, z);
    probe.update(1 / 60);
    const deployed = probe.chute;
    probe.player.y = 0.01;
    probe.update(1 / 60);
    return deployed && probe.phase === 'victory' && probe.score === 600 &&
      probe.action('next_level') && probe.level === 1 && probe.score === 0;
  });
  check('missedLanding', 'A touchdown outside the marked circle loses the run.', () => {
    Object.assign(probe.player, { x: -20, z: 14, y: 0.01 });
    probe.update(1 / 60);
    return probe.phase === 'gameover' && probe.landing > probe.course.pad;
  });
  return results;
}
