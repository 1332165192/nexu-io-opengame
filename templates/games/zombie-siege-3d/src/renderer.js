import * as THREE from '../vendor/three.module.min.js';
import { ENEMIES, PALETTE, RULES } from './config.js';

const { ice, amber, steel, concrete, earth, warning } = PALETTE;
const box = new THREE.BoxGeometry(1, 1, 1);
const round = new THREE.CylinderGeometry(1, 1, 1, 12);
const hex = new THREE.CylinderGeometry(1, 1, 1, 6);
const orb = new THREE.IcosahedronGeometry(1, 0);
const materials = new Map();

function material(color, lit = 0) {
  const id = `${color}:${lit}`;
  if (!materials.has(id)) {
    materials.set(id, new THREE.MeshStandardMaterial({
      color, roughness: .46, metalness: .27, emissive: color, emissiveIntensity: lit,
    }));
  }
  return materials.get(id);
}

function part(parent, geometry, color, size, at, lit = 0) {
  const mesh = new THREE.Mesh(geometry, material(color, lit));
  mesh.position.set(...at);
  mesh.scale.set(...size);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function ring(parent, color, radius, width, y) {
  const mesh = new THREE.Mesh(new THREE.RingGeometry(radius - width, radius, 48),
    new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  parent.add(mesh);
  return mesh;
}

function group(parent, x = 0, z = 0) {
  const node = new THREE.Group();
  node.position.set(x, 0, z);
  parent.add(node);
  return node;
}

function terrain(scene) {
  const world = group(scene);
  const floor = part(world, box, earth, [32, .56, 34], [0, -.34, 0]);
  floor.castShadow = false;
  const footing = part(world, box, 0x26343a, [31.7, .45, 33.7], [0, -.79, 0]);
  footing.castShadow = false;
  const asphalt = part(world, box, 0x323e40, [12, .04, 33.8], [0, -.048, 0]);
  asphalt.castShadow = false;
  const slab = part(world, hex, concrete, [6.8, .24, 6.8], [0, -.04, 0]);
  slab.rotation.y = Math.PI / 6;
  ring(world, 0x748684, 5.88, .045, .09);
  ring(world, 0x334b50, 4.76, .06, .09);
  ring(world, 0x87938b, 2.42, .035, .09);

  const random = (index, salt) => (Math.sin(index * 127.1 + salt * 311.7) * 43758.5453) % 1 + 1;
  const rubble = new THREE.InstancedMesh(box, material(0xa2a294), 156);
  const marker = new THREE.Object3D();
  const tint = new THREE.Color();
  for (let i = 0; i < rubble.count; i++) {
    const theta = random(i, 1) * Math.PI * 2;
    const radius = 7.1 + (random(i, 2) % 1) * 10;
    marker.position.set(Math.cos(theta) * radius, .02, Math.sin(theta) * radius);
    marker.scale.set(.13 + random(i, 3) * .34, .035 + random(i, 4) * .05, .1 + random(i, 5) * .33);
    marker.rotation.y = theta;
    marker.updateMatrix();
    rubble.setMatrixAt(i, marker.matrix);
    rubble.setColorAt(i, tint.setHSL(.12 + .09 * (random(i, 6) % 1), .14, .16 + .17 * (random(i, 7) % 1)));
  }
  rubble.receiveShadow = true;
  world.add(rubble);

  for (const side of [-1, 1]) {
    for (const z of [-11.5, 11.5]) {
      const shoulder = part(world, box, 0x677170, [.065, .018, 9], [side * 5.86, -.011, z]);
      shoulder.castShadow = false;
      for (let i = 0; i < 4; i++) {
        const stripe = part(world, box, amber, [.43, .019, .075], [side * (4.25 + i * .42), -.005, z]);
        stripe.rotation.y = -.58;
        stripe.castShadow = false;
      }
    }
    for (let i = 0; i < 12; i++) {
      const z = side * (6.6 + i * .87);
      part(world, box, 0x857d62, [.075, .018, .51], [0, -.014, z]);
    }
    for (const z of [-9.5, 9.5]) {
      const barricade = group(world, side * 7.2, z);
      barricade.rotation.y = side * .28;
      part(barricade, box, steel, [2.7, .54, .44], [0, .27, 0]);
      part(barricade, box, concrete, [2.72, .1, .48], [0, .56, 0]);
      for (let i = -2; i <= 2; i++) {
        const stripe = part(barricade, box, amber, [.19, .29, .025], [i * .43, .34, .23]);
        stripe.rotation.z = -.42;
      }
    }
  }

  const wrecks = [[-10, -8, 1], [9, -10, 2], [-9, 7, 2], [10, 7, 1], [-9, -2, 1], [11, -2, 1]];
  for (const [x, z, count] of wrecks) {
    const pile = group(world, x, z);
    pile.rotation.y = x * .12;
    for (let i = 0; i < count; i++) {
      const body = i ? 0x705342 : 0x3d5958;
      part(pile, box, body, [1.7, .92, 2.5], [0, .47 + i * .93, 0]);
      for (const edge of [-1, 1]) {
        part(pile, box, steel, [1.76, .11, 2.56], [0, .47 + i * .93 + edge * .42, 0]);
        for (let slat = -2; slat <= 2; slat++) {
          part(pile, box, steel, [.045, .72, .06], [slat * .27, .47 + i * .93, edge * 1.26]);
        }
      }
    }
  }

  for (const [x, z] of [[-7.2, -6], [7.3, -6], [-7.3, 5.7], [7.2, 5.7]]) {
    const mast = group(world, x, z);
    part(mast, box, steel, [.16, 3.3, .16], [0, 1.65, 0]);
    part(mast, box, steel, [.92, .24, .34], [0, 3.19, 0]);
    part(mast, box, amber, [.69, .09, .36], [0, 3.14, 0], 1.7);
  }
}

function reactor(scene) {
  const node = group(scene);
  part(node, hex, steel, [1.65, .38, 1.65], [0, .25, 0]);
  part(node, hex, concrete, [1.31, .53, 1.31], [0, .61, 0]);
  part(node, hex, steel, [1.16, .74, 1.16], [0, 1, 0]);
  part(node, round, ice, [.76, .72, .76], [0, 1.13, 0], 1.45);
  part(node, hex, concrete, [1.07, .2, 1.07], [0, 1.55, 0]);
  const crystal = part(node, orb, ice, [.5, .68, .5], [0, 2, 0], 1.2);
  const halo = ring(node, ice, 1.92, .06, .11);
  for (let i = 0; i < 6; i++) {
    const rail = group(node);
    rail.rotation.y = i * Math.PI / 3;
    part(rail, box, concrete, [.23, .89, .25], [0, 1, .94]);
    part(rail, box, ice, [.1, .35, .07], [0, 1.06, 1.09], 1.45);
    part(rail, box, amber, [.23, .09, .31], [0, .35, 1.41], .75);
  }
  return { crystal, halo };
}

function walls(scene) {
  const nodes = [];
  for (let i = 0; i < 12; i++) {
    const angle = (i + .5) * Math.PI / 6;
    const node = group(scene, Math.sin(angle) * RULES.wallRadius, Math.cos(angle) * RULES.wallRadius);
    node.rotation.y = angle;
    part(node, box, steel, [1.85, .65, .48], [0, .35, 0]);
    part(node, box, concrete, [1.87, .15, .56], [0, .72, 0]);
    for (const x of [-.59, .59]) {
      part(node, box, 0x869491, [.24, .78, .14], [x, .39, .28]);
    }
    const lamp = part(node, box, ice, [.48, .085, .05], [0, .53, .3], 1);
    nodes.push({ node, lamp });
  }
  return nodes;
}

function actor(scene, kind) {
  const defender = kind === 'defender';
  const colors = defender ? [0x4f8592, 0xf0c18f] : [kind === 'brute' ? 0x634840 : 0x535843, ENEMIES[kind].color];
  const [suit, skin] = colors;
  const node = group(scene);
  node.scale.setScalar(defender ? 1.08 : ENEMIES[kind].scale);
  const torso = part(node, box, suit, [.61, .62, .4], [0, .86, 0]);
  part(node, box, defender ? steel : 0x383f36, [.51, .15, .43], [0, .55, 0]);
  const head = part(node, box, skin, [.43, .38, .4], [0, 1.39, .05]);
  const limbs = [-1, 1].map(sign => {
    const leg = group(node, sign * .17, 0);
    leg.position.y = .55;
    part(leg, box, defender ? steel : suit, [.22, .43, .24], [0, -.2, 0]);
    part(leg, box, 0x222e2e, [.23, .15, .35], [0, -.47, .07]);
    const arm = group(node, sign * .41, 0);
    arm.position.y = 1.04;
    part(arm, box, suit, [.21, .28, .23], [0, -.1, 0]);
    part(arm, box, skin, [.17, .27, .18], [0, -.33, 0]);
    return { leg, arm };
  });
  if (defender) {
    part(node, box, 0x345663, [.52, .23, .48], [0, 1.53, .025]);
    part(node, box, ice, [.36, .09, .025], [0, 1.42, .261], 1.5);
    part(node, box, steel, [.37, .51, .24], [0, .89, -.3]);
    part(node, box, ice, [.1, .29, .018], [0, .9, -.429], 1);
    part(node, box, steel, [.16, .16, .79], [.28, 1.03, .43]);
    part(node, box, concrete, [.21, .21, .24], [.28, 1.03, .78]);
    const selection = ring(node, ice, .7, .045, .035);
    selection.material.opacity = .82;
  } else {
    for (const x of [-.105, .105]) part(node, box, amber, [.067, .045, .018], [x, 1.43, .258], 1.5);
    part(node, box, 0x30402c, [.18, .043, .019], [0, 1.29, .259]);
  }
  return { node, limbs, head, torso, skin };
}

function animateActor(figure, data, time, walking, defender = false) {
  figure.node.position.set(data.x, .09, data.z);
  figure.node.rotation.y = data.angle;
  const stride = walking ? Math.sin(time * (defender ? 15 : 9.5) + (data.id ?? 0)) : 0;
  figure.node.position.y += Math.abs(stride) * .045;
  figure.limbs.forEach(({ leg, arm }, index) => {
    const swing = stride * (index ? 1 : -1);
    leg.rotation.x = swing * .68;
    const lunge = !walking && data.cooldown > .98 ? (data.cooldown - .98) * 3 : 0;
    arm.rotation.x = defender ? -.56 + swing * .23 : -1.19 - swing * .2 - lunge;
  });
  if (!defender) figure.head.material = data.flash > 0 ? material(0xffe8a1, .7) : material(figure.skin);
}

function padModel(scene, pad) {
  const node = group(scene, pad.x, pad.z);
  const edge = ring(node, pad.color, 1.06, .055, .123);
  const plate = part(node, hex, steel, [.92, .1, .92], [0, .13, 0]);
  plate.rotation.y = Math.PI / 6;
  const fill = ring(node, pad.color, .85, .12, .19);
  const top = group(node);
  const preview = part(node, box, pad.color, [.36, .065, .36], [0, .22, 0], .6);
  preview.rotation.y = Math.PI / 4;
  if (pad.id === 'tower') {
    part(top, hex, concrete, [.48, .22, .48], [0, .3, 0]);
    part(top, round, steel, [.24, 1.01, .24], [0, .82, 0]);
    part(top, box, concrete, [.62, .37, .47], [0, 1.41, 0]);
    for (const x of [-.23, .23]) {
      part(top, box, steel, [.16, .16, .61], [x, 1.44, .39]);
      part(top, box, ice, [.12, .11, .03], [x, 1.44, .71], 1.5);
    }
  } else if (pad.id === 'wall') {
    part(top, box, concrete, [.87, .55, .61], [0, .42, 0]);
    part(top, box, amber, [.72, .11, .065], [0, .51, .34], 1);
  } else {
    part(top, hex, warning, [.59, .11, .59], [0, .28, 0], .54);
    for (let i = 0; i < 4; i++) {
      const blade = part(top, box, concrete, [.13, .12, .92], [0, .37, 0]);
      blade.rotation.y = i * Math.PI / 4;
    }
  }
  const pips = Array.from({ length: RULES.maxUpgrade }, (_, index) =>
    part(node, box, pad.color, [.11, .07, .17], [(index - 1) * .21, .21, .69], 1.6));
  return { edge, fill, top, preview, pips };
}

function createAsh(scene) {
  const count = 65;
  const coords = new Float32Array(count * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(coords, 3).setUsage(THREE.DynamicDrawUsage));
  const cloud = new THREE.Points(geometry, new THREE.PointsMaterial({
    color: 0xffd099, size: 2, sizeAttenuation: false, opacity: .45, transparent: true, depthWrite: false,
  }));
  cloud.frustumCulled = false;
  scene.add(cloud);
  return time => {
    for (let i = 0; i < count; i++) {
      coords[i * 3] = (i * 7.179 + time * (.32 + (i % 5) * .08)) % 36 - 18;
      coords[i * 3 + 1] = (i * 1.141 + time * .21) % 5 + .35;
      coords[i * 3 + 2] = (i * 9.713) % 34 - 17 + Math.sin(time * .71 + i);
    }
    geometry.attributes.position.needsUpdate = true;
  };
}

function disposeEffect(node) {
  if (node.userData.ownsGeometry) node.geometry.dispose();
  node.material.dispose();
  node.removeFromParent();
}

export function createRenderer(canvas, labels, onFailure) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    onFailure();
    return null;
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x15242d);
  const bg = new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
    if (width) fitBackground();
  });
  const camera = new THREE.OrthographicCamera(-10, 10, 16, -16, .1, 110);
  const eye = new THREE.Vector3(15, 28, 34);
  const center = new THREE.Vector3(0, 0, 0);
  const projected = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const pixel = new THREE.Vector2();
  let width = 0;
  let height = 0;
  let shake = 0;
  let lastPlayer;
  const characters = new Map();
  const pickups = new Map();
  const effects = [];
  const padSprites = [];
  const light = new THREE.DirectionalLight(0xffd4a3, 3);
  light.position.set(-9, 15, -7);
  light.castShadow = true;
  Object.assign(light.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: .5, far: 42 });
  light.shadow.mapSize.set(768, 768);
  light.shadow.normalBias = .035;
  const fill = new THREE.DirectionalLight(0x8dcdff, .95);
  fill.position.set(9, 6, 10);
  scene.add(light, fill, new THREE.HemisphereLight(0xaacbdf, 0x786347, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.07;
  terrain(scene);
  const core = reactor(scene);
  const perimeter = walls(scene);
  const defender = actor(scene, 'defender');
  const echoes = Array.from({ length: 6 }, (_, id) => actor(scene, id === 4 ? 'brute' : 'shambler'));
  const driftAsh = createAsh(scene);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function fitBackground() {
    if (!bg.image) return;
    const ratio = (width / height) / (bg.image.width / bg.image.height);
    bg.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
    bg.offset.set((1 - bg.repeat.x) * .5, (1 - bg.repeat.y) * .5);
    bg.updateMatrix();
  }

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const aspect = width / height;
    const halfHeight = Math.max(13.6, (RULES.arena + .65) / aspect);
    Object.assign(camera, { left: -halfHeight * aspect, right: halfHeight * aspect, top: halfHeight, bottom: -halfHeight });
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setSize(width, height, false);
    fitBackground();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  function effect(event) {
    const { type, color, x, z } = event;
    if (type === 'shot') {
      const from = new THREE.Vector3(x, event.y, z);
      const to = new THREE.Vector3(event.tx, .9, event.tz);
      const node = new THREE.Mesh(round, new THREE.MeshBasicMaterial({ color, transparent: true }));
      const direction = to.clone().sub(from);
      node.scale.set(.021, direction.length(), .021);
      node.position.copy(from.lerp(to, .5));
      node.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      scene.add(node);
      effects.push({ node, left: .095, duration: .095 });
    }
    if (['pulse', 'build', 'trap'].includes(type)) {
      const node = ring(scene, color, 1, .11, .24);
      node.position.x = x;
      node.position.z = z;
      node.userData.ownsGeometry = true;
      effects.push({ node, left: .63, duration: .63, spread: type === 'build' ? 2.5 : 6.1 });
    }
    const counts = { hit: 3, kill: 9, build: 12, breach: 5, collect: 5, shot: 1 };
    for (let i = 0; i < (counts[type] ?? 0); i++) {
      const node = new THREE.Mesh(orb, new THREE.MeshBasicMaterial({ color, transparent: true }));
      const size = .045 + Math.random() * .095;
      node.scale.setScalar(size);
      node.position.set(x, event.y ?? .85, z);
      scene.add(node);
      const duration = .2 + Math.random() * .39;
      effects.push({ node, left: duration, duration, velocity: new THREE.Vector3((Math.random() - .5) * 4, 1 + Math.random() * 4, (Math.random() - .5) * 4) });
    }
    if (event.text) {
      const node = document.createElement('span');
      node.className = 'popup';
      node.textContent = event.text;
      node.style.color = '#' + color.toString(16).padStart(6, '0');
      labels.append(node);
      effects.push({ label: node, x, z, left: .83, duration: .83 });
    }
    if (type === 'breach' || type === 'pulse' || type === 'build') shake = Math.max(shake, type === 'pulse' ? .19 : .105);
  }

  function placeLabel(node, x, y, z) {
    projected.set(x, y, z).project(camera);
    node.style.transform = `translate(${(projected.x + 1) * width / 2}px,${(1 - projected.y) * height / 2}px) translate(-50%,-50%)`;
  }

  function clearEffect({ node, label }) {
    if (node) disposeEffect(node);
    label?.remove();
  }

  function advanceEffects(dt) {
    for (let i = effects.length - 1; i >= 0; i--) {
      const fx = effects[i];
      fx.left -= dt;
      if (fx.left <= 0) {
        clearEffect(fx);
        effects.splice(i, 1);
        continue;
      }
      const age = 1 - fx.left / fx.duration;
      if (fx.label) {
        placeLabel(fx.label, fx.x, 1.5 + age * 1.8, fx.z);
        fx.label.style.opacity = Math.min(1, fx.left / .23);
        continue;
      }
      if (fx.velocity) {
        fx.velocity.y -= dt * 9;
        fx.node.position.addScaledVector(fx.velocity, dt);
      }
      if (fx.spread) fx.node.scale.setScalar(.35 + age * fx.spread);
      fx.node.material.opacity = (1 - age) * .95;
    }
  }

  function syncField(game, time) {
    if (lastPlayer !== game.player) {
      for (const { visual, label } of padSprites) {
        visual.edge.parent.removeFromParent();
        visual.edge.geometry.dispose();
        visual.edge.material.dispose();
        visual.fill.geometry.dispose();
        visual.fill.material.dispose();
        label.remove();
      }
      padSprites.length = 0;
      for (const pad of game.pads) {
        const label = document.createElement('span');
        label.className = 'pad-label';
        label.style.setProperty('--pad-color', '#' + pad.color.toString(16).padStart(6, '0'));
        labels.append(label);
        padSprites.push({ visual: padModel(scene, pad), label });
      }
      for (const entry of characters.values()) entry.node.removeFromParent();
      for (const node of pickups.values()) node.removeFromParent();
      characters.clear();
      pickups.clear();
      for (const fx of effects) clearEffect(fx);
      effects.length = 0;
      shake = 0;
      lastPlayer = game.player;
    }
    const title = game.phase === 'ready';
    for (const [index, figure] of echoes.entries()) {
      figure.node.visible = title;
      if (!title) continue;
      const theta = index * Math.PI / 3 + time * .085 + .12;
      const radius = 7.1 + Math.sin(time * .8 + index) * .75;
      animateActor(figure, { id: index, x: Math.sin(theta) * radius, z: Math.cos(theta) * radius, angle: theta + 1.7 }, time, true);
    }
    animateActor(defender, title ? { ...game.player, angle: Math.PI + Math.sin(time * .8) * .6 } : game.player,
      time, game.player.moving, true);
    for (const enemy of game.enemies) {
      if (!characters.has(enemy.id)) characters.set(enemy.id, actor(scene, enemy.kind));
      animateActor(characters.get(enemy.id), enemy, time, enemy.walking);
    }
    const present = new Set(game.enemies.map(enemy => enemy.id));
    for (const [id, figure] of characters) {
      if (present.has(id)) continue;
      figure.node.removeFromParent();
      characters.delete(id);
    }
    const drops = new Set();
    for (const drop of game.drops) {
      drops.add(drop.id);
      if (!pickups.has(drop.id)) pickups.set(drop.id, part(scene, box, amber, [.32, .24, .32], [0, 0, 0], .95));
      const node = pickups.get(drop.id);
      node.position.set(drop.x, .37 + Math.sin(time * 5 + drop.id) * .11, drop.z);
      node.rotation.set(.35, time * 2.3 + drop.id, .24);
    }
    for (const [id, node] of pickups) {
      if (drops.has(id)) continue;
      node.removeFromParent();
      pickups.delete(id);
    }

    for (const [index, pad] of game.pads.entries()) {
      const { visual, label } = padSprites[index];
      visual.top.visible = pad.level > 0;
      visual.preview.visible = !pad.level;
      visual.pips.forEach((pip, level) => { pip.visible = level < pad.level; });
      visual.top.rotation.y = pad.id === 'trap' ? time * (1 + pad.level) : (pad.angle ?? 0);
      visual.edge.material.opacity = .65 + .24 * Math.sin(time * 3.5 + index);
      visual.fill.material.opacity = pad.charge ? .2 + .8 * pad.charge / RULES.buildTime : .22;
      const cost = pad.cost[pad.level];
      label.hidden = title;
      label.classList.toggle('charging', pad.charge > 0);
      label.classList.toggle('unaffordable', cost > game.supply);
      label.style.setProperty('--charge', Math.min(1, pad.charge / RULES.buildTime));
      const caption = `${pad.label} ${cost === undefined ? 'MAX' : '· ' + cost}`;
      if (label.textContent !== caption) label.textContent = caption;
      if (!title) placeLabel(label, pad.x, pad.level && pad.id === 'tower' ? 2.08 : .71, pad.z);
    }
    const wallLevel = game.pads[1].level;
    const ratio = game.wall / game.wallMax;
    perimeter.forEach(({ node, lamp }, i) => {
      node.scale.y = game.wall > 0 ? 1 + wallLevel * .2 : .24;
      node.rotation.z = game.wall ? 0 : (i % 2 ? -.08 : .08);
      lamp.material = material(ratio > .4 ? ice : warning, game.wall ? 1 : 0);
    });
    core.crystal.position.y = 2.04 + Math.sin(time * 2.5) * .14;
    core.crystal.rotation.set(.28, time * .88, .12);
    core.crystal.material = material(game.core > 28 ? ice : warning, 1.2);
    core.halo.material.opacity = .54 + Math.sin(time * 3) * .29;
  }

  function draw(game, dt, time, events) {
    if (!width || !height) return;
    const title = game.phase === 'ready';
    const motion = reducedMotion.matches ? 0 : 1;
    shake = Math.max(0, shake - dt * .62);
    const swing = motion * (title ? Math.sin(time * .38) * .7 : 0);
    camera.position.copy(eye);
    camera.position.x += swing + Math.sin(time * 100) * shake * motion;
    camera.position.y += Math.cos(time * 88) * shake * motion;
    camera.lookAt(center);
    camera.updateMatrixWorld();
    syncField(game, time);
    driftAsh(time * motion);
    for (const event of events) effect(event);
    if (game.phase !== 'paused') advanceEffects(dt);
    renderer.render(scene, camera);
  }

  function worldAt(x, y) {
    const bounds = canvas.getBoundingClientRect();
    pixel.set(((x - bounds.left) / bounds.width) * 2 - 1, 1 - ((y - bounds.top) / bounds.height) * 2);
    ray.setFromCamera(pixel, camera);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  }

  return { draw, worldAt };
}
