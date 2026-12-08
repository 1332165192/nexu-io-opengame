import { ENEMIES, FIELD, LEVELS, PADS, PLAYER } from './config.js';

const TAU = Math.PI * 2;
const ENTRY_ANGLES = { N: Math.PI, E: Math.PI / 2, S: 0, W: -Math.PI / 2 };
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function waveQueue([walkers, runners, brutes]) {
  const groups = [['walker', walkers], ['runner', runners], ['brute', brutes]];
  return groups.flatMap(([type, count]) => Array.from({ length: count }, (_, index) => ({
    type, order: (index + (type === 'brute' ? 0.95 : 0.38)) / count
  }))).sort((a, b) => a.order - b.order).map(({ type }) => type);
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(stage, phase = 'playing') {
    this.level = clamp(Math.trunc(stage), 0, LEVELS.length - 1);
    this.phase = phase;
    this.elapsed = 0;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.hull = FIELD.hull;
    this.scrap = LEVELS[this.level].scrap;
    this.wave = 0;
    this.delay = FIELD.prep;
    this.spawnTime = 0;
    this.queue = [];
    this.pattern = '';
    this.spawnIndex = 0;
    this.serial = 0;
    this.pulse = 0;
    this.player = { x: 0, z: 3.45, yaw: Math.PI, shot: 0, moving: false };
    this.pads = PADS.map(pad => ({ ...pad, rank: 0, charge: 0, cooldown: 0, latched: false }));
    this.enemies = [];
    this.drops = [];
    this.events = [];
    for (const [x, z] of [[-3, 3.2], [3.3, 2.4], [0, -4.3]]) this.drop(x, z, 5);
  }

  drop(x, z, value) {
    const radius = Math.hypot(x, z);
    const limit = Math.min(1, (FIELD.radius - 0.55) / Math.max(radius, 0.01));
    this.drops.push({ id: ++this.serial, x: x * limit, z: z * limit, value });
  }

  cost(pad) {
    return pad.rank >= 3 ? 0 : pad.cost + pad.rank * 13;
  }

  startWave() {
    const spec = LEVELS[this.level].waves[this.wave];
    this.wave++;
    this.queue = waveQueue(spec);
    this.pattern = spec[3];
    this.spawnIndex = 0;
    this.delay = -1;
    this.spawnTime = 0;
    this.events.push({ type: 'wave', wave: this.wave });
  }

  spawn(type) {
    const entry = this.pattern[this.spawnIndex++ % this.pattern.length];
    const angle = ENTRY_ANGLES[entry] + (this.random() - 0.5) * 1.2;
    const radius = FIELD.radius + 1.45 + this.random() * 1.3;
    const spec = ENEMIES[type];
    const hp = spec.hp * (1 + this.level * 0.036);
    this.enemies.push({
      id: ++this.serial, type, x: Math.sin(angle) * radius, z: Math.cos(angle) * radius,
      yaw: angle + Math.PI, hp, maxHp: hp, hit: 0, attack: 0.35, seed: this.random() * TAU
    });
  }

  closest(origin, range) {
    let target;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const separation = distance(origin, enemy);
      if (separation < range) {
        range = separation;
        target = enemy;
      }
    }
    return target;
  }

  strike(enemy, amount) {
    if (enemy.hp <= 0) return;
    enemy.hp -= amount;
    enemy.hit = 0.13;
    this.events.push({ type: 'hit', x: enemy.x, z: enemy.z });
    if (enemy.hp > 0) return;
    const spec = ENEMIES[enemy.type];
    this.kills++;
    this.combo++;
    this.comboTime = 2.45;
    this.pulse = Math.min(100, this.pulse + (enemy.type === 'brute' ? 30 : 14));
    const points = spec.score * Math.min(5, 1 + Math.floor(this.combo / 3));
    this.score += points;
    this.drop(enemy.x, enemy.z, spec.scrap);
    this.events.push({ type: 'kill', x: enemy.x, z: enemy.z, points, combo: this.combo });
  }

  fire(origin, target, amount, type) {
    this.events.push({ type, x: origin.x, z: origin.z, tx: target.x, tz: target.z });
    this.strike(target, amount);
  }

  activatePulse() {
    if (this.phase !== 'playing' || this.pulse < 100) return false;
    this.pulse = 0;
    this.events.push({ type: 'pulse', x: 0, z: 0 });
    for (const enemy of this.enemies) {
      const radius = Math.hypot(enemy.x, enemy.z);
      if (radius <= 9) {
        const shove = Math.min(2.7, 9.8 - radius) / Math.max(radius, 0.01);
        enemy.x += enemy.x * shove;
        enemy.z += enemy.z * shove;
        this.strike(enemy, 52);
      }
    }
    return true;
  }

  move(dt, input) {
    const player = this.player;
    const length = Math.hypot(input.x, input.z);
    player.moving = length > 0.04;
    if (!player.moving) return;
    const pace = PLAYER.speed * dt / Math.max(1, length);
    const x = player.x + input.x * pace;
    const z = player.z + input.z * pace;
    const radius = Math.hypot(x, z);
    const limit = Math.min(1, FIELD.radius / Math.max(radius, 0.01));
    if (radius >= FIELD.coreRadius) {
      player.x = x * limit;
      player.z = z * limit;
    } else {
      player.x = x * FIELD.coreRadius / radius;
      player.z = z * FIELD.coreRadius / radius;
    }
    player.yaw = Math.atan2(input.x, input.z);
  }

  updatePads(dt) {
    for (const pad of this.pads) {
      if (distance(pad, this.player) > 1.4) {
        pad.charge = 0;
        pad.latched = false;
      } else if (pad.rank < 3 && !pad.latched && this.scrap >= this.cost(pad)) {
        pad.charge += dt;
        if (pad.charge >= 0.55) {
          this.scrap -= this.cost(pad);
          pad.rank++;
          pad.latched = true;
          pad.charge = 0;
          if (pad.id === 'wall') this.hull = Math.min(FIELD.hull, this.hull + 18);
          this.events.push({ type: 'build', x: pad.x, z: pad.z, name: pad.name, rank: pad.rank });
        }
      }
      if (!pad.rank || pad.id === 'wall') continue;
      pad.cooldown -= dt;
      if (pad.cooldown > 0) continue;
      const target = this.closest(pad, pad.id === 'tower' ? 6 + pad.rank * 1.4 : 2.6 + pad.rank * 0.62);
      if (!target) continue;
      if (pad.id === 'tower') {
        pad.cooldown = 0.86 - pad.rank * 0.13;
        this.fire(pad, target, 15 + pad.rank * 9, 'tower');
      } else {
        pad.cooldown = 1.8 - pad.rank * 0.22;
        this.events.push({ type: 'trap', x: pad.x, z: pad.z });
        for (const enemy of this.enemies) {
          if (distance(enemy, pad) < 2.6 + pad.rank * 0.62) this.strike(enemy, 17 + pad.rank * 11);
        }
      }
    }
  }

  updateEnemies(dt) {
    const armor = this.pads[1].rank;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const spec = ENEMIES[enemy.type];
      const radius = Math.hypot(enemy.x, enemy.z);
      enemy.yaw = Math.atan2(-enemy.x, -enemy.z);
      enemy.hit = Math.max(0, enemy.hit - dt);
      if (radius > FIELD.coreRadius + 0.4 + armor * 0.16) {
        const pace = spec.speed * (1 + this.level * 0.025) * dt / radius;
        enemy.x -= enemy.x * pace;
        enemy.z -= enemy.z * pace;
      } else {
        enemy.attack -= dt;
        if (enemy.attack > 0) continue;
        enemy.attack = 1.14;
        this.hull = Math.max(0, this.hull - spec.damage * (1 - armor * 0.19));
        this.events.push({ type: 'breach', x: enemy.x, z: enemy.z });
      }
    }
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
  }

  step(dt, input = { x: 0, z: 0 }) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;
    this.move(dt, input);
    this.drops = this.drops.filter(drop => {
      if (distance(this.player, drop) >= PLAYER.collectRadius) return true;
      this.scrap += drop.value;
      this.events.push({ type: 'collect', x: drop.x, z: drop.z, value: drop.value });
      return false;
    });
    this.updatePads(dt);
    const player = this.player;
    player.shot -= dt;
    const target = this.closest(player, PLAYER.range);
    if (target) {
      player.yaw = Math.atan2(target.x - player.x, target.z - player.z);
      if (player.shot <= 0) {
        player.shot = PLAYER.cadence;
        this.fire(player, target, PLAYER.damage, 'shot');
      }
    }
    if (this.delay >= 0) {
      this.delay = Math.max(0, this.delay - dt);
      if (this.delay === 0) this.startWave();
    }
    if (this.queue.length) {
      this.spawnTime -= dt;
      if (this.spawnTime <= 0) {
        this.spawn(this.queue.shift());
        this.spawnTime += LEVELS[this.level].cadence;
      }
    }
    this.updateEnemies(dt);
    if (this.hull <= 0) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss' });
    } else if (this.delay < 0 && !this.queue.length && !this.enemies.length) {
      if (this.wave === LEVELS[this.level].waves.length) {
        this.phase = 'victory';
        this.score += Math.round(this.hull) * 20;
        this.events.push({ type: 'win' });
      } else {
        this.delay = FIELD.intermission;
        this.scrap += 8;
        this.events.push({ type: 'clear', wave: this.wave });
      }
    }
  }
}
