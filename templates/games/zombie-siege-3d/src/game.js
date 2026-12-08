import { ENEMIES, PADS, RULES, STAGES } from './config.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const origin = { x: 0, z: 0 };
const padDistance = 1.15;

export function createGame(stage = 0) {
  return {
    phase: 'ready', result: null, stage, tick: 0, elapsed: 0,
    player: { x: 0, z: 3.8, angle: Math.PI, moving: false, target: null },
    core: RULES.coreHealth, wall: RULES.wallHealth, wallMax: RULES.wallHealth,
    supply: STAGES[stage].supply, score: 0, kills: 0, combo: 0, comboTime: 0,
    pads: PADS.map(pad => ({ ...pad, level: 0, charge: 0, cooldown: 0 })),
    enemies: [], drops: [], events: [], wave: 0, spawned: 0, timer: 2.5,
    breakTime: null, cooldown: 0, burstCooldown: 0, serial: 0,
  };
}

export function dispatch(game, action) {
  const { type } = typeof action === 'string' ? { type: action } : (action ?? {});
  if (type === 'select_stage' && game.phase === 'ready' && Number.isInteger(action.level)
      && action.level >= 1 && action.level <= STAGES.length) {
    Object.assign(game, createGame(action.level - 1));
  } else if ((type === 'start' && game.phase === 'ready') || type === 'restart'
      || (type === 'next_level' && game.phase === 'win' && game.stage < STAGES.length - 1)) {
    Object.assign(game, createGame(game.stage + Number(type === 'next_level')), { phase: 'playing' });
  } else if (type === 'title') {
    Object.assign(game, createGame(game.stage));
  } else if (type === 'pause' && game.phase === 'playing') {
    game.phase = 'paused';
  } else if (type === 'resume' && game.phase === 'paused') {
    game.phase = 'playing';
  } else if (type === 'move' && game.phase === 'playing' && Number.isFinite(action.x) && Number.isFinite(action.z)) {
    const radius = Math.hypot(action.x, action.z);
    const factor = radius > RULES.arena ? RULES.arena / radius : 1;
    game.player.target = { x: action.x * factor, z: action.z * factor };
  } else if (type === 'stop' && game.phase === 'playing') {
    game.player.target = null;
  } else if (type === 'build' && game.phase === 'playing') {
    const pad = game.pads.find(candidate => distance(candidate, game.player) < padDistance);
    return !!pad && upgrade(game, pad);
  } else if ((type === 'fire' || type === 'pulse') && game.phase === 'playing' && game.burstCooldown <= 0) {
    const targets = game.enemies.filter(enemy => distance(enemy, game.player) <= 6.1);
    if (!targets.length) return false;
    game.burstCooldown = 7;
    game.events.push({ type: 'pulse', x: game.player.x, z: game.player.z, color: 0x63edff });
    for (const enemy of targets) hit(game, enemy, 36);
  } else {
    return false;
  }
  return true;
}

function upgrade(game, pad) {
  const cost = pad.cost[pad.level];
  if (cost === undefined || game.supply < cost) return false;
  game.supply -= cost;
  pad.level++;
  pad.charge = 0;
  if (pad.id === 'wall') {
    game.wallMax += 28;
    game.wall = Math.min(game.wallMax, game.wall + 46);
    game.core = Math.min(RULES.coreHealth, game.core + 14);
  }
  game.events.push({ type: 'build', x: pad.x, z: pad.z, color: pad.color, text: 'LV ' + pad.level });
  return true;
}

function spawn(game, wave) {
  const index = game.spawned++;
  const kind = wave.types[index];
  const lane = wave.lanes[index % wave.lanes.length];
  const angle = lane * Math.PI / 4 + Math.sin(index * 4.6 + game.stage) * .19;
  const { hp } = ENEMIES[kind];
  game.enemies.push({
    id: game.serial++, kind, x: Math.cos(angle) * RULES.spawnRadius, z: Math.sin(angle) * RULES.spawnRadius,
    angle: angle + Math.PI, hp, maxHp: hp, cooldown: 0, flash: 0,
  });
}

function hit(game, enemy, damage) {
  if (enemy.hp <= 0) return;
  enemy.hp -= damage;
  enemy.flash = .12;
  game.events.push({ type: 'hit', x: enemy.x, z: enemy.z, color: ENEMIES[enemy.kind].color });
  if (enemy.hp > 0) return;
  game.kills++;
  game.combo = game.comboTime > 0 ? Math.min(8, game.combo + 1) : 1;
  game.comboTime = RULES.comboWindow;
  const points = ENEMIES[enemy.kind].points * game.combo;
  game.score += points;
  // Recover salvage inside the perimeter so collecting it stays practical.
  const radius = Math.hypot(enemy.x, enemy.z);
  const factor = Math.min(1, 6.7 / (radius || 1));
  game.drops.push({ id: game.serial++, x: enemy.x * factor, z: enemy.z * factor, value: RULES.dropValue });
  game.events.push({ type: 'kill', x: enemy.x, z: enemy.z, color: ENEMIES[enemy.kind].color,
    text: '+' + points + (game.combo >= 3 ? '  ×' + game.combo : '') });
}

function shoot(game, source, range, damage, y, color) {
  let target;
  for (const enemy of game.enemies) {
    if (enemy.hp <= 0) continue;
    const gap = distance(enemy, source);
    if (gap < range) {
      range = gap;
      target = enemy;
    }
  }
  if (!target) return false;
  source.angle = Math.atan2(target.x - source.x, target.z - source.z);
  game.events.push({ type: 'shot', x: source.x, z: source.z, y, tx: target.x, tz: target.z, color });
  hit(game, target, damage);
  return true;
}

function movePlayer(player, dt) {
  player.moving = false;
  if (!player.target) return;
  const gap = distance(player, player.target);
  if (gap < .05) return;
  const dx = (player.target.x - player.x) / gap;
  const dz = (player.target.z - player.z) / gap;
  const stride = Math.min(gap, RULES.moveSpeed * dt);
  const next = { x: player.x + dx * stride, z: player.z + dz * stride };
  if (distance(next, origin) < 1.37) {
    // Slide around the reactor rather than walking through it.
    const radial = Math.hypot(player.x, player.z);
    const turn = (player.z * dx - player.x * dz) >= 0 ? 1 : -1;
    next.x = player.x + turn * player.z / radial * stride;
    next.z = player.z - turn * player.x / radial * stride;
  }
  player.x = next.x;
  player.z = next.z;
  player.angle = Math.atan2(dx, dz);
  player.moving = true;
}

function updateDefenses(game, dt) {
  game.cooldown -= dt;
  if (game.cooldown <= 0 && shoot(game, game.player, RULES.rifleRange, RULES.rifleDamage, 1.11, 0xffda94)) {
    game.cooldown = RULES.rifleDelay;
  }
  for (const pad of game.pads) {
    const cost = pad.cost[pad.level];
    if (distance(game.player, pad) < padDistance && game.supply >= cost) {
      pad.charge += dt;
      if (pad.charge >= RULES.buildTime) upgrade(game, pad);
    } else {
      pad.charge = 0;
    }
    if (!pad.level) continue;
    pad.cooldown -= dt;
    if (pad.cooldown > 0) continue;
    if (pad.id === 'tower' && shoot(game, pad, 10 + pad.level, 13 + 8 * pad.level, 1.85, pad.color)) {
      pad.cooldown = .47 - .065 * pad.level;
    }
    if (pad.id === 'trap') {
      const victims = game.enemies.filter(enemy => enemy.hp > 0 && Math.abs(distance(enemy, origin) - RULES.wallRadius) < 2.05);
      for (const enemy of victims) hit(game, enemy, 9 + 7 * pad.level);
      if (victims.length) {
        game.events.push({ type: 'trap', x: 0, z: 0, color: pad.color });
        pad.cooldown = 2.7 - .35 * pad.level;
      }
    }
  }
}

function updateEnemies(game, dt) {
  for (const enemy of game.enemies) {
    if (enemy.hp <= 0) continue;
    const { speed, damage } = ENEMIES[enemy.kind];
    const radius = distance(enemy, origin);
    const atWall = game.wall > 0 && radius >= RULES.wallRadius - .15;
    const stop = atWall ? RULES.wallRadius : RULES.coreRadius;
    enemy.cooldown -= dt;
    enemy.flash = Math.max(0, enemy.flash - dt);
    enemy.walking = radius > stop + .05;
    if (enemy.walking) {
      const stride = Math.min(radius - stop, speed * dt);
      enemy.x -= enemy.x / radius * stride;
      enemy.z -= enemy.z / radius * stride;
    } else if (enemy.cooldown <= 0) {
      const target = atWall ? 'wall' : 'core';
      game[target] = Math.max(0, game[target] - damage);
      enemy.cooldown = 1.15;
      game.events.push({ type: 'breach', x: enemy.x, z: enemy.z, color: 0xff7357 });
    }
  }
  game.enemies = game.enemies.filter(enemy => enemy.hp > 0);
}

function collect(game, dt) {
  game.drops = game.drops.filter(drop => {
    const gap = distance(drop, game.player);
    if (gap > RULES.pickupRadius) return true;
    if (gap > .45) {
      const step = Math.min(1, 9 * dt / gap);
      drop.x += (game.player.x - drop.x) * step;
      drop.z += (game.player.z - drop.z) * step;
      return true;
    }
    game.supply += drop.value;
    game.events.push({ type: 'collect', x: drop.x, z: drop.z, color: 0xffcc84, text: '+' + drop.value });
    return false;
  });
}

export function update(game, dt) {
  if (game.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
  dt = Math.min(dt, .05);
  game.tick++;
  game.elapsed += dt;
  game.comboTime = Math.max(0, game.comboTime - dt);
  game.burstCooldown = Math.max(0, game.burstCooldown - dt);
  if (!game.comboTime) game.combo = 0;
  const stage = STAGES[game.stage];
  const wave = stage.waves[game.wave];
  game.timer -= dt;
  if (game.timer <= 0 && game.spawned < wave.types.length) {
    spawn(game, wave);
    game.timer = wave.interval;
  }
  movePlayer(game.player, dt);
  collect(game, dt);
  updateDefenses(game, dt);
  updateEnemies(game, dt);
  if (game.core <= 0) {
    game.phase = game.result = 'loss';
  } else if (game.spawned === wave.types.length && !game.enemies.length) {
    if (game.wave === stage.waves.length - 1) {
      game.phase = game.result = 'win';
      game.score += Math.ceil(game.core) * 10;
    } else {
      game.breakTime = game.breakTime === null ? 4.2 : game.breakTime - dt;
      if (game.breakTime <= 0) {
        game.wave++;
        game.spawned = 0;
        game.timer = .25;
        game.breakTime = null;
      }
    }
  }
}

export function runSelfTests() {
  const game = createGame();
  const check = (pass, detail) => ({ pass: !!pass, detail });
  const stages = check(STAGES.length === 10 && STAGES.every(stage => stage.waves.every(wave =>
    wave.types.length && wave.types.every(type => ENEMIES[type]) && wave.lanes.every(lane => lane >= 0 && lane < 8))),
  'Ten stages contain valid enemy mixes and approach lanes.');
  dispatch(game, 'start');
  update(game, .016);
  dispatch(game, 'pause');
  update(game, .016);
  const clock = check(game.tick === 1 && game.phase === 'paused', 'The live clock stops when paused.');
  dispatch(game, 'resume');
  const originalX = game.player.x;
  dispatch(game, { type: 'move', x: 500, z: 0 });
  update(game, .05);
  const movement = check(game.player.x > originalX && game.player.target.x === RULES.arena, 'Movement advances toward a bounded target.');
  Object.assign(game.player, { x: PADS[0].x, z: PADS[0].z, target: null });
  const supply = game.supply;
  for (let frame = 0; frame < 12; frame++) update(game, .05);
  const construction = check(game.pads[0].level === 1 && game.supply === supply - PADS[0].cost[0], 'Standing on a build zone purchases a sentry.');
  game.enemies.push({ id: 90, x: game.player.x + .2, z: game.player.z, kind: 'shambler', hp: 10, cooldown: 0 });
  dispatch(game, 'pulse');
  for (let frame = 0; frame < 18; frame++) update(game, .05);
  const combat = check(game.kills === 1 && game.score === 100 && game.supply === supply - PADS[0].cost[0] + RULES.dropValue,
    'Defeating a zombie awards points and collectible salvage.');
  game.wave = STAGES[0].waves.length - 1;
  game.spawned = STAGES[0].waves.at(-1).types.length;
  update(game, .016);
  const won = game.result === 'win' && dispatch(game, 'next_level') && game.stage === 1 && game.tick === 0;
  game.core = 0;
  update(game, .016);
  const outcomes = check(won && game.result === 'loss', 'Victory advances the campaign and core depletion ends the siege.');
  return { stages, clock, movement, construction, combat, outcomes };
}
