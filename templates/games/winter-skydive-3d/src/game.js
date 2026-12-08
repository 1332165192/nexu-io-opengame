import { FLIGHT, STAGES } from './config.js';

export const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export function altitude(distance) {
  if (distance < FLIGHT.openAt) {
    return FLIGHT.launchHeight + (FLIGHT.glideHeight - FLIGHT.launchHeight) * distance / FLIGHT.openAt;
  }
  return FLIGHT.glideHeight * (FLIGHT.length - distance) / (FLIGHT.length - FLIGHT.openAt);
}

export class Game {
  constructor() {
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    this.index = clamp(index, 0, STAGES.length - 1);
    this.stage = STAGES[this.index];
    this.phase = phase;
    this.score = this.combo = this.bestCombo = this.hits = this.tick = this.distance = 0;
    this.x = this.steer = this.velocity = this.wind = 0;
    this.deployed = false;
    this.landing = null;
    this.events = [];
    this.rings = this.stage.rings.map((x, i) => ({ x, distance: FLIGHT.ringDistances[i], status: 'open' }));
    this.peaks = this.stage.peaks.map((x, i) => ({
      x, distance: FLIGHT.peakDistances[i], radius: 2.3 + this.index * 0.055,
    }));
  }

  aim(x) {
    if (this.phase === 'playing' && Number.isFinite(x)) this.steer = clamp(x, -FLIGHT.width, FLIGHT.width);
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    const previous = this.distance;
    const lastX = this.x;
    const speed = this.deployed ? FLIGHT.glideSpeed : FLIGHT.diveSpeed;
    this.distance = Math.min(FLIGHT.length, previous + dt * speed * (1 + this.index * 0.018));
    this.wind = Math.sin(this.distance * 0.066 + this.index * 0.8) * this.stage.wind;
    const desired = clamp((this.steer - this.x) * (this.deployed ? 3.7 : 5.5), -FLIGHT.steering, FLIGHT.steering);
    this.velocity += (desired + this.wind * 2.5 - this.velocity) * (1 - Math.exp(-dt * 12));
    this.x = clamp(this.x + this.velocity * dt, -FLIGHT.width, FLIGHT.width);
    const crossed = distance => distance > previous && distance <= this.distance;
    const at = distance => lastX + (this.x - lastX) * (distance - previous) / (this.distance - previous);

    for (const ring of this.rings) {
      if (!crossed(ring.distance)) continue;
      if (Math.abs(at(ring.distance) - ring.x) <= this.stage.gate) {
        ring.status = 'hit';
        this.hits++;
        this.combo++;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        const points = 100 + 40 * (this.combo - 1);
        this.score += points;
        this.events.push({ type: 'ring', ring, points, combo: this.combo });
      } else {
        ring.status = 'miss';
        this.combo = 0;
        this.events.push({ type: 'miss' });
      }
    }

    if (!this.deployed && crossed(FLIGHT.openAt)) {
      this.deployed = true;
      this.events.push({ type: 'chute' });
    }

    for (const peak of this.peaks) {
      if (crossed(peak.distance) && Math.abs(at(peak.distance) - peak.x) < peak.radius) {
        this.distance = peak.distance;
        this.phase = 'gameover';
        this.landing = 'Ice strike';
        this.events.push({ type: 'crash' });
        return;
      }
    }

    if (this.distance === FLIGHT.length) {
      const error = Math.abs(this.x - this.stage.target);
      const landed = error <= this.stage.radius;
      const bullseye = error <= this.stage.radius * 0.32;
      this.phase = landed ? 'victory' : 'gameover';
      this.landing = landed ? (bullseye ? 'Bullseye' : 'Clean landing') : 'Missed the target';
      this.score += landed ? (bullseye ? 850 : 450) : 0;
      this.events.push({ type: landed ? 'land' : 'crash', bullseye });
    }
  }
}

export function runSelfTests() {
  const results = {};
  const verify = (name, detail, check) => {
    try {
      results[name] = { pass: Boolean(check()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  };
  const fly = (game, distance) => {
    while (game.phase === 'playing' && game.distance < distance) game.update(1 / 60);
  };
  verify('stages', 'Ten complete courses with targets inside steering limits.', () =>
    STAGES.length === 10 && STAGES.every(stage => stage.rings.length === FLIGHT.ringDistances.length
      && stage.peaks.length === FLIGHT.peakDistances.length && Math.abs(stage.target) < FLIGHT.width));
  verify('clock', 'Only live flight advances the simulation clock.', () => {
    const game = new Game();
    game.update(1 / 60);
    if (game.tick !== 0) return false;
    game.load(0);
    game.update(1 / 60);
    game.phase = 'paused';
    game.update(1 / 60);
    return game.tick === 1;
  });
  verify('steering', 'Out-of-range input clamps and live position follows it.', () => {
    const game = new Game();
    game.load(0);
    game.aim(100);
    fly(game, 25);
    return game.steer === FLIGHT.width && game.x > 3 && game.x <= FLIGHT.width;
  });
  verify('scoring', 'Two center passes score an escalating combo, and a miss breaks it.', () => {
    const game = new Game();
    game.load(0);
    fly(game, FLIGHT.ringDistances[1]);
    if (game.score !== 240 || game.combo !== 2) return false;
    game.aim(10);
    fly(game, FLIGHT.ringDistances[2]);
    return game.combo === 0 && game.bestCombo === 2;
  });
  verify('deployment', 'The canopy opens at the configured altitude and slows the descent.', () => {
    const game = new Game();
    game.load(0);
    fly(game, FLIGHT.openAt);
    const before = game.distance;
    game.update(1 / 60);
    return game.deployed && game.events.some(event => event.type === 'chute')
      && Math.abs(game.distance - before - FLIGHT.glideSpeed / 60) < 1e-8;
  });
  verify('collision', 'Flying through an ice spire ends the run.', () => {
    const game = new Game();
    game.load(0);
    game.aim(game.peaks[0].x);
    fly(game, FLIGHT.peakDistances[0]);
    return game.phase === 'gameover' && game.landing === 'Ice strike';
  });
  verify('touchdown', 'The bullseye awards a bonus, and an off-pad approach loses.', () => {
    const centered = new Game();
    centered.load(0);
    fly(centered, FLIGHT.length);
    const wide = new Game();
    wide.load(0);
    fly(wide, FLIGHT.openAt + 45);
    wide.aim(8);
    fly(wide, FLIGHT.length);
    return centered.phase === 'victory' && centered.landing === 'Bullseye' && centered.score >= 850
      && wide.phase === 'gameover' && wide.landing === 'Missed the target';
  });
  return results;
}
