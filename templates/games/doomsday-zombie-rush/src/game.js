import { ENEMIES, FIELD, LANES, PADS, STAGES, TYPES } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function waveFormation(level, wave) {
  const spacing = Math.max(0.82, 1.78 - level * 0.085 - wave * 0.11);
  return STAGES[level].waves[wave].split(' ').flatMap(([lane, ...types], group) =>
    types.map((type, index) => ({
      at: group * spacing + index * 0.31,
      type: TYPES[type],
      x: clamp(LANES[lane] + (index - (types.length - 1) / 2) * 0.81, -5.2, 5.2),
    })),
  ).sort((a, b) => a.at - b.at);
}

export class Game {
  constructor(level = 0) { this.reset(level); }

  reset(level = this.level) {
    this.phase = 'title';
    this.level = clamp(Number.isInteger(level) ? level : 0, 0, STAGES.length - 1);
    this.wave = 0;
    this.tick = 0;
    this.score = 0;
    this.kills = 0;
    this.cash = STAGES[this.level].cash;
    this.integrity = FIELD.integrity;
    this.combo = 0;
    this.comboTime = 0;
    this.player = { x: 0, z: 6.25, health: FIELD.hull, cooldown: 0, angle: Math.PI, moving: 0 };
    this.pads = PADS.map(pad => ({ ...pad, built: false, cooldown: 0, angle: Math.PI }));
    this.enemies = [];
    this.loot = [];
    this.events = [];
    this.spawnIndex = 0;
    this.clock = -1.7;
    this.formation = waveFormation(this.level, this.wave);
    this.counter = 0;
  }

  start(level = this.level) {
    this.reset(level);
    this.phase = 'playing';
    this.events.push({ type: 'wave', wave: 1 });
  }

  get expanded() { return this.pads[2].built; }
  get front() { return this.expanded ? FIELD.expandedZ : FIELD.barricadeZ; }

  spawn(entry) {
    const spec = ENEMIES[entry.type];
    const maxHealth = Math.round(spec.health * (1 + this.level * 0.065));
    this.enemies.push({
      ...entry, id: ++this.counter, z: FIELD.spawnZ, maxHealth, health: maxHealth,
      speed: spec.speed * (1 + this.level * 0.028), cooldown: 0.5, angle: 0, moving: 1, flash: 0,
    });
  }

  shoot(source, target, damage, sentry) {
    source.angle = Math.atan2(target.x - source.x, target.z - source.z);
    target.health -= damage;
    target.flash = 0.095;
    this.events.push({ type: 'shot', x: source.x, z: source.z, tx: target.x, tz: target.z, sentry });
    if (target.health > 0) return;
    const spec = ENEMIES[target.type];
    this.kills++;
    this.combo++;
    this.comboTime = FIELD.streakTime;
    const points = spec.score + Math.min(5, Math.floor(this.combo / 3)) * 30;
    this.score += points;
    this.loot.push({ id: ++this.counter, x: target.x, z: Math.max(target.z, this.front + 0.35), value: spec.cash, age: 0 });
    this.events.push({ type: 'kill', x: target.x, z: target.z, points, combo: this.combo, variant: target.type });
  }

  autoFire(source, dt, range, interval, damage, sentry = false) {
    source.cooldown = Math.max(0, source.cooldown - dt);
    let target;
    let nearest = range;
    for (const enemy of this.enemies) {
      const gap = distance(source, enemy);
      if (enemy.health > 0 && gap < nearest) {
        target = enemy;
        nearest = gap;
      }
    }
    if (target && source.cooldown === 0) {
      source.cooldown = interval;
      this.shoot(source, target, damage, sentry);
      return true;
    }
    return false;
  }

  collect(dt) {
    this.loot = this.loot.filter(drop => {
      drop.age += dt;
      const gap = distance(drop, this.player);
      if (gap > FIELD.pickupRadius || drop.age < 0.22) return true;
      if (gap > 0.66) {
        const speed = Math.min(1, dt * 11 / gap);
        drop.x += (this.player.x - drop.x) * speed;
        drop.z += (this.player.z - drop.z) * speed;
        return true;
      }
      this.cash += drop.value;
      this.events.push({ type: 'cash', x: drop.x, z: drop.z, value: drop.value });
      return false;
    });
  }

  build(pad) {
    if (!pad || pad.built || this.cash < pad.cost || (pad.id === 'forward' && !this.expanded)) return false;
    this.cash -= pad.cost;
    pad.built = true;
    if (pad.id === 'expand') this.integrity = Math.min(FIELD.integrity, this.integrity + 25);
    this.events.push({ type: 'build', x: pad.x, z: pad.z, pad: pad.id, label: pad.label });
    return true;
  }

  advanceEnemy(enemy, dt) {
    const spec = ENEMIES[enemy.type];
    const playerGap = distance(enemy, this.player);
    const chasePlayer = playerGap < 2.9 && enemy.z >= this.front - 1.35;
    const goal = chasePlayer ? this.player : { x: enemy.x, z: this.front - 0.62 };
    const dx = goal.x - enemy.x;
    const dz = goal.z - enemy.z;
    const gap = Math.hypot(dx, dz);
    enemy.cooldown = Math.max(0, enemy.cooldown - dt);
    enemy.flash = Math.max(0, enemy.flash - dt);
    enemy.moving = 0;
    if (gap > 0.25) enemy.angle = Math.atan2(dx, dz);
    const stop = chasePlayer ? 0.88 : 0.18;
    if (gap > stop) {
      const stride = Math.min(enemy.speed * dt, gap - stop);
      enemy.x += dx / gap * stride;
      enemy.z += dz / gap * stride;
      enemy.moving = 1;
    } else if (enemy.cooldown === 0) {
      enemy.cooldown = 1.06;
      if (chasePlayer) this.player.health = Math.max(0, this.player.health - spec.damage * 2);
      else this.integrity = Math.max(0, this.integrity - spec.damage);
      this.events.push({ type: 'damage', x: enemy.x, z: enemy.z, player: chasePlayer });
    }
  }

  step(dt, input) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.clock += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (this.comboTime === 0) this.combo = 0;
    const { player } = this;
    const length = Math.hypot(input.x, input.z);
    const stride = FIELD.speed * dt / Math.max(1, length);
    player.moving = Math.min(1, length);
    player.x = clamp(player.x + input.x * stride, -FIELD.halfWidth, FIELD.halfWidth);
    player.z = clamp(player.z + input.z * stride, this.front + 0.35, FIELD.backZ);
    while (this.formation[this.spawnIndex]?.at <= this.clock) this.spawn(this.formation[this.spawnIndex++]);
    this.collect(dt);
    for (const pad of this.pads) {
      if (distance(player, pad) < 1.05) this.build(pad);
      if (pad.built && (pad.id === 'turret' || pad.id === 'forward')) this.autoFire(pad, dt, 19, 0.44, 24, true);
    }
    const upgraded = this.pads[1].built;
    if (!this.autoFire(player, dt, FIELD.range, upgraded ? 0.18 : FIELD.gunInterval, upgraded ? 30 : FIELD.gunDamage) && length > 0.05) {
      player.angle = Math.atan2(input.x, input.z);
    }
    this.enemies = this.enemies.filter(enemy => enemy.health > 0);
    for (const enemy of this.enemies) this.advanceEnemy(enemy, dt);
    if (player.health === 0 || this.integrity === 0) {
      this.phase = 'gameover';
      this.events.push({ type: 'end', win: false });
    } else if (this.spawnIndex === this.formation.length && this.enemies.length === 0) {
      if (this.wave === STAGES[this.level].waves.length - 1) {
        this.phase = 'victory';
        this.events.push({ type: 'end', win: true });
      } else {
        this.wave++;
        this.spawnIndex = 0;
        this.clock = -3.1;
        this.formation = waveFormation(this.level, this.wave);
        this.events.push({ type: 'wave', wave: this.wave + 1 });
      }
    }
  }
}

export function runSelfTests() {
  const cases = {};
  function check(name, detail, test) {
    try { cases[name] = { pass: Boolean(test(new Game())), detail }; }
    catch (error) { cases[name] = { pass: false, detail: error.message }; }
  }
  check('stageFormations', 'Ten stages have three populated and ordered waves each.', () =>
    STAGES.length === 10 && STAGES.every((stage, level) => stage.waves.length === 3 && stage.waves.every((_, wave) => {
      const formation = waveFormation(level, wave);
      return formation.length > 0 && formation.every((entry, index) => ENEMIES[entry.type] && (!index || entry.at >= formation[index - 1].at));
    })));
  check('movementAndClock', 'Live updates move the player. Paused updates preserve position and tick.', game => {
    game.start();
    game.step(0.05, { x: 1, z: 0 });
    const { x } = game.player;
    game.phase = 'paused';
    game.step(0.05, { x: 1, z: 0 });
    return x > 0 && game.player.x === x && game.tick === 1;
  });
  check('autoFireAndLoot', 'Auto-fire awards points and loot. Moving into loot adds cash.', game => {
    game.start();
    game.spawn({ x: 0, type: 'runner' });
    game.enemies[0].z = game.player.z - 0.3;
    const cash = game.cash;
    game.step(0.05, { x: 0, z: 0 });
    for (let index = 0; index < 10; index++) game.step(0.05, { x: 0, z: 0 });
    return game.kills === 1 && game.score === 150 && game.cash === cash + ENEMIES.runner.cash;
  });
  check('sentryPurchase', 'Standing on a funded pad builds one sentry and charges once.', game => {
    game.start();
    const pad = game.pads[0];
    game.cash = pad.cost;
    Object.assign(game.player, { x: pad.x, z: pad.z });
    game.step(0.05, { x: 0, z: 0 });
    game.step(0.05, { x: 0, z: 0 });
    return pad.built && game.cash === 0 && game.events.filter(event => event.type === 'build').length === 1;
  });
  check('safeZone', 'Expansion moves the defense line, repairs it and unlocks the forward pad.', game => {
    game.start();
    game.cash = 300;
    game.integrity = 60;
    return !game.build(game.pads[3]) && game.build(game.pads[2]) && game.front === FIELD.expandedZ &&
      game.integrity === 85 && game.build(game.pads[3]);
  });
  check('roundOutcomes', 'Clearing the final wave wins. Depleting the defense line loses.', game => {
    game.start();
    game.wave = 2;
    game.spawnIndex = game.formation.length;
    game.step(0.05, { x: 0, z: 0 });
    const won = game.phase === 'victory';
    game.start();
    game.integrity = 0;
    game.step(0.05, { x: 0, z: 0 });
    return won && game.phase === 'gameover';
  });
  return cases;
}
