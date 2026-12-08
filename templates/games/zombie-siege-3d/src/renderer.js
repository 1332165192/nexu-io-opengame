import * as THREE from '../vendor/three.module.min.js';
import { ENEMIES, FIELD, PADS, PALETTE } from './config.js';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);
const box = new THREE.BoxGeometry(1, 1, 1);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 16);
const hex = new THREE.CylinderGeometry(1, 1, 1, 6);
const oct = new THREE.OctahedronGeometry(1);
const flatRing = new THREE.RingGeometry(0.93, 1, 64);
flatRing.rotateX(-Math.PI / 2);
const material = (color, metalness = 0.32, roughness = 0.48) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness });
const glow = color => new THREE.MeshBasicMaterial({ color });
const steel = material(PALETTE.steel);
const panel = material(PALETTE.panel);
const black = material(0x151e28);
const rubber = material(0x202731, 0.1, 0.85);
const teal = glow(PALETTE.light);
const amber = glow(PALETTE.amber);
const red = glow(PALETTE.danger);
const gold = material(PALETTE.scrap, 0.53, 0.28);
const violet = glow(PADS[2].color);
const dangerFlash = material(0xff985e, 0, 0.4);
const offWhite = material(0xe1e7e5, 0.12, 0.42);

function part(parent, geometry, surface, x, y, z, sx, sy, sz, shadow = false) {
  const object = new THREE.Mesh(geometry, surface);
  object.position.set(x, y, z);
  object.scale.set(sx, sy, sz);
  object.castShadow = shadow;
  object.receiveShadow = shadow;
  parent.add(object);
  return object;
}

function group(parent, x = 0, y = 0, z = 0) {
  const object = new THREE.Group();
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function ring(parent, surface, radius, y = 0.035) {
  return part(parent, flatRing, surface, 0, y, 0, radius, 1, radius);
}

function radial(parent, angle, radius, y = 0) {
  const object = group(parent, Math.sin(angle) * radius, y, Math.cos(angle) * radius);
  object.rotation.y = angle;
  return object;
}

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function makeGround(scene) {
  const ground = group(scene);
  const asphalt = material(0x252f3b, 0.08, 0.91);
  const deck = material(PALETTE.concrete, 0.22, 0.68);
  const line = material(0x606974, 0.07, 0.9);
  const rust = material(0x745447, 0.28, 0.76);
  const slab = part(ground, box, asphalt, 0, -0.44, 2, 58, 0.36, 54);
  slab.receiveShadow = true;
  const raised = part(ground, cylinder, deck, 0, -0.16, 0, 13.35, 0.31, 13.35);
  raised.receiveShadow = true;
  ring(ground, steel, 13.12);
  ring(ground, line, 12.75);
  ring(ground, black, 10.3);
  ring(ground, black, 5.1);
  for (let i = 0; i < 16; i++) {
    const edge = radial(ground, i * TAU / 16, 13);
    if ((i + 2) % 4 !== 0) {
      part(edge, box, steel, 0, 0.22, 0.4, 3.6, 0.53, 0.59, true);
      part(edge, box, panel, 0, 0.48, 0.39, 3.42, 0.11, 0.46);
    }
    part(edge, box, rubber, 1.94, 0.38, 0, 0.5, 0.83, 0.73, true);
    part(edge, box, i % 4 === 0 ? teal : amber, 1.94, 0.81, 0, 0.31, 0.08, 0.44);
    const stripe = radial(ground, (i + 0.5) * TAU / 16, 8.1);
    part(stripe, box, line, 0, 0.017, 0, 0.045, 0.02, 4.65);
  }
  const random = seeded(8741);
  for (let i = 0; i < 102; i++) {
    const angle = random() * TAU;
    const radius = 13.6 + random() * 15;
    const shard = radial(ground, angle, radius, -0.24);
    shard.rotation.y += random() * Math.PI;
    const size = 0.18 + random() * 1.35;
    part(shard, i % 4 ? box : oct, [black, rust, line][i % 3], 0, 0, 0, size, size * 0.29, size * 0.54);
  }
  for (const [x, z, turn] of [[-11, -11, 0.4], [12, -9, -0.3], [-13, 8, 0.4], [10, 12, 0.1], [5, -17, -0.6]]) {
    const supply = group(ground, x, 0, z);
    supply.rotation.y = turn;
    part(supply, box, black, 0, 0.42, 0, 2.3, 1.12, 1.3, true);
    part(supply, box, rust, 0, 0.58, 0, 2.12, 0.9, 1.24);
    for (const rib of [-0.76, 0, 0.76]) part(supply, box, panel, rib, 0.61, 0, 0.095, 0.94, 1.29);
    part(supply, box, amber, 0.76, 0.83, 0.66, 0.22, 0.09, 0.025);
  }
}

function makeCore(scene) {
  const root = group(scene);
  const shields = [];
  ring(root, teal, 2.03);
  ring(root, steel, 2.8);
  part(root, hex, black, 0, 0.23, 0, 1.94, 0.45, 1.94, true);
  part(root, hex, panel, 0, 0.55, 0, 1.64, 0.27, 1.64, true);
  part(root, hex, steel, 0, 1.04, 0, 1.29, 0.88, 1.29, true);
  part(root, hex, teal, 0, 1.53, 0, 1.31, 0.11, 1.31);
  part(root, hex, panel, 0, 1.65, 0, 1.49, 0.18, 1.49, true);
  part(root, hex, black, 0, 1.84, 0, 0.81, 0.29, 0.81);
  part(root, cylinder, teal, 0, 2.16, 0, 0.25, 0.55, 0.25);
  for (let i = 0; i < 6; i++) {
    const vent = radial(root, i * TAU / 6 + Math.PI / 6, 1.15, 1.07);
    part(vent, box, black, 0, 0, 0, 0.82, 0.43, 0.22);
    for (const x of [-0.26, 0, 0.26]) part(vent, box, teal, x, 0, 0.13, 0.085, 0.25, 0.035);
    const shield = radial(root, i * TAU / 6 + Math.PI / 6, 3.05, 0.36);
    part(shield, box, steel, 0, 0, 0, 1.55, 0.88, 0.38, true);
    part(shield, box, panel, 0, 0.32, 0, 1.66, 0.25, 0.46, true);
    part(shield, box, amber, 0, 0.26, 0.25, 1.34, 0.065, 0.035);
    shields.push(shield);
  }
  const radar = group(root, 0, 2.46, 0);
  part(radar, cylinder, black, 0, 0.13, 0, 0.23, 0.25, 0.23);
  part(radar, box, panel, 0, 0.34, 0, 1.42, 0.24, 0.25).rotation.z = 0.18;
  part(radar, box, teal, 0.04, 0.37, 0.14, 1.15, 0.07, 0.055).rotation.z = 0.18;
  const beacon = part(root, oct, teal, 0, 2.04, 0, 0.35, 0.6, 0.35);
  return { radar, beacon, shields };
}

function makePad(scene, data) {
  const root = group(scene, data.x, 0, data.z);
  const color = glow(data.color);
  part(root, hex, black, 0, 0.052, 0, 1.15, 0.13, 1.15, true);
  const halo = ring(root, color, 1.45, 0.03);
  const device = group(root, 0, 0.14, 0);
  const top = group(device, 0, 0.83, 0);
  const bolts = [];
  for (let i = 0; i < 6; i++) {
    const bracket = radial(root, i * TAU / 6, 1.12, 0.12);
    part(bracket, box, panel, 0, 0, 0, 0.34, 0.12, 0.32);
    const bolt = part(bracket, box, color, 0, 0.07, 0, 0.17, 0.03, 0.21);
    bolts.push(bolt);
  }
  if (data.id === 'tower') {
    part(device, hex, steel, 0, 0.39, 0, 0.59, 0.89, 0.59, true);
    part(device, cylinder, color, 0, 0.69, 0, 0.64, 0.085, 0.64);
    part(top, box, panel, 0, 0.26, 0, 0.9, 0.46, 0.78, true);
    for (const x of [-0.29, 0.29]) part(top, box, black, x, 0.25, 0.62, 0.21, 0.19, 1.21, true);
    part(top, box, color, 0, 0.29, 0.4, 0.24, 0.1, 0.025);
  } else if (data.id === 'wall') {
    part(device, box, panel, 0, 0.23, 0, 1.34, 0.46, 0.86, true);
    part(device, box, black, 0, 0.47, 0, 1.46, 0.14, 0.92);
    for (const x of [-0.45, 0, 0.45]) part(device, box, color, x, 0.31, 0.44, 0.22, 0.085, 0.034);
  } else {
    for (const x of [-0.4, 0, 0.4]) {
      part(device, box, panel, x, 0.07, 0, 0.31, 0.17, 1.28, true);
      part(device, box, color, x, 0.17, 0, 0.13, 0.035, 1.04);
    }
  }
  return { root, halo, device, top, bolts, center: part(root, oct, color, 0, 0.51, 0, 0.24, 0.37, 0.24) };
}

const uniform = material(0xc87739, 0.18, 0.68);
const armor = material(0x4d6874);
const flesh = material(0xa58470, 0, 0.73);
const enemySkin = Object.fromEntries(Object.entries(ENEMIES).map(([id, spec]) => [id, material(spec.color, 0, 0.76)]));
const enemyClothes = { walker: material(0x454f46), runner: material(0x6c4e3d), brute: material(0x62404a) };

function makeFigure(scene, type) {
  const defender = type === 'defender';
  const root = group(scene);
  const body = group(root);
  const skin = defender ? flesh : enemySkin[type];
  const clothing = defender ? uniform : enemyClothes[type];
  const legs = [];
  const arms = [];
  const skinParts = [];
  for (const x of [-0.17, 0.17]) {
    const leg = group(body, x, 0.67, 0);
    part(leg, box, clothing, 0, -0.24, 0, 0.24, 0.48, 0.25, true);
    part(leg, box, rubber, 0, -0.52, 0.07, 0.24, 0.22, 0.4, true);
    legs.push(leg);
    const arm = group(body, x * 2.02, 1.33, 0);
    part(arm, box, clothing, 0, -0.15, 0, 0.22, 0.35, 0.23, true);
    skinParts.push(part(arm, box, skin, 0, -0.38, 0, 0.18, 0.25, 0.19, true));
    arms.push(arm);
  }
  part(body, box, clothing, 0, 1.01, 0, 0.53, 0.59, 0.34, true);
  part(body, box, defender ? armor : rubber, 0, 0.91, 0.135, 0.42, 0.27, 0.14);
  skinParts.push(part(body, box, skin, 0, 1.51, 0.03, 0.34, 0.36, 0.33, true));
  if (defender) {
    part(body, box, armor, 0, 1.66, 0.018, 0.42, 0.16, 0.4, true);
    part(body, box, black, 0, 1.55, 0.211, 0.31, 0.11, 0.045);
    part(body, box, teal, 0, 1.55, 0.24, 0.25, 0.043, 0.022);
    part(body, box, armor, 0, 1.15, -0.23, 0.39, 0.42, 0.22);
    part(body, box, teal, 0.09, 1.22, -0.355, 0.13, 0.055, 0.024);
    part(body, box, black, 0.22, 1.16, 0.48, 0.22, 0.2, 0.98, true);
    part(body, box, panel, 0.22, 1.15, 0.93, 0.15, 0.14, 0.39);
    ring(root, teal, 0.79);
  } else {
    for (const x of [-0.086, 0.086]) part(body, box, amber, x, 1.54, 0.202, 0.047, 0.043, 0.027);
    if (type === 'brute') {
      for (const x of [-0.33, 0.33]) part(body, box, panel, x, 1.36, -0.02, 0.29, 0.21, 0.42, true);
    }
    root.scale.setScalar(ENEMIES[type].scale);
  }
  return { root, body, arms, legs, skin, skinParts };
}

function animateFigure(model, entity, time, defender) {
  model.root.position.set(entity.x, 0.02, entity.z);
  model.root.rotation.y = entity.yaw;
  const moving = defender ? entity.moving : true;
  const stride = moving ? Math.sin(time * (defender ? 12 : 7.4) + (entity.seed || 0)) : 0;
  model.body.position.y = moving ? Math.abs(stride) * 0.14 : Math.sin(time * 3) * 0.025;
  model.body.rotation.z = stride * (defender ? 0.08 : 0.15);
  for (let i = 0; i < 2; i++) {
    model.legs[i].rotation.x = stride * (i ? 0.71 : -0.71);
    model.arms[i].rotation.x = (defender ? -0.89 : -1.23) + stride * (i ? -0.24 : 0.27);
  }
  for (const part of model.skinParts) part.material = entity.hit > 0 ? dangerFlash : model.skin;
}

export class SiegeRenderer {
  constructor(canvas, popupLayer) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.38;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.night);
    this.scene.fog = new THREE.FogExp2(PALETTE.night, 0.018);
    this.sky = new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.cropSky();
    });
    this.camera = new THREE.PerspectiveCamera(43, 1, 0.2, 115);
    this.scene.add(new THREE.HemisphereLight(0xc3e1ff, 0x93706a, 2.2));
    const sun = new THREE.DirectionalLight(0xffc285, 3.65);
    sun.position.set(-15, 20, -10);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, far: 65 });
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.00027;
    sun.shadow.normalBias = 0.022;
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0x81baff, 1.55);
    rim.position.set(8, 11, 16);
    this.scene.add(rim);
    makeGround(this.scene);
    this.core = makeCore(this.scene);
    this.pads = PADS.map(pad => makePad(this.scene, pad));
    this.defender = makeFigure(this.scene, 'defender');
    this.enemies = new Map();
    this.drops = new Map();
    this.effects = [];
    this.popupLayer = popupLayer;
    this.projected = new THREE.Vector3();
    this.random = seeded(527);
    this.shake = 0;
    this.time = 0;
    this.width = 1;
    this.height = 1;
    this.preview = Array.from({ length: 13 }, (_, id) => ({
      type: id % 6 === 0 ? 'brute' : id % 3 === 0 ? 'runner' : 'walker',
      id: -1 - id, seed: this.random() * TAU, angle: (id / 13) * TAU + this.random() * 0.18
    }));
    this.embers = Array.from({ length: 27 }, () => ({
      mesh: part(this.scene, oct, amber, 0, 0, 0, 0.045, 0.045, 0.045),
      angle: this.random() * TAU, radius: 6 + this.random() * 16, height: this.random() * 5
    }));
  }

  cropSky() {
    if (!this.sky.image) return;
    const aspect = this.width / this.height;
    const imageAspect = this.sky.image.width / this.sky.image.height;
    this.sky.repeat.set(Math.min(1, aspect / imageAspect), Math.min(1, imageAspect / aspect));
    this.sky.offset.set((1 - this.sky.repeat.x) / 2, (1 - this.sky.repeat.y) * 0.16);
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.cropSky();
  }

  project(x, y, z) {
    const point = this.projected.set(x, y, z).project(this.camera);
    return { x: (point.x + 1) * this.width / 2, y: (1 - point.y) * this.height / 2 };
  }

  reset() {
    for (const map of [this.enemies, this.drops]) {
      for (const item of map.values()) this.scene.remove(item.root);
      map.clear();
    }
    for (const effect of this.effects) this.removeEffect(effect);
    this.effects.length = 0;
    this.shake = 0;
  }

  removeEffect(effect) {
    if (effect.mesh) this.scene.remove(effect.mesh);
    if (effect.dispose) effect.mesh.material.dispose();
    if (effect.label) effect.label.remove();
  }

  burst(x, z, color, count, altitude = 0.4) {
    for (let i = 0; i < count; i++) {
      const angle = this.random() * TAU;
      const speed = 1.5 + this.random() * 6;
      const size = 0.043 + this.random() * 0.11;
      const mesh = part(this.scene, oct, color, x, altitude, z, size, size * 1.5, size);
      this.effects.push({
        mesh, life: 0.25 + this.random() * 0.39, size, velocity: new THREE.Vector3(
          Math.sin(angle) * speed, 1.4 + this.random() * 4.6, Math.cos(angle) * speed)
      });
    }
  }

  beam(event) {
    const height = event.type === 'tower' ? 1.21 : 1.13;
    const delta = new THREE.Vector3(event.tx - event.x, 0.8 - height, event.tz - event.z);
    const length = delta.length();
    if (length < 0.01) return;
    const color = event.type === 'tower' ? teal : amber;
    const mesh = part(this.scene, box, color, event.x + delta.x / 2, height + delta.y / 2,
      event.z + delta.z / 2, 0.05, length, 0.05);
    mesh.quaternion.setFromUnitVectors(UP, delta.normalize());
    this.effects.push({ mesh, life: 0.074 });
    this.burst(event.x + delta.x * 0.19, event.z + delta.z * 0.19, color, 2, height);
  }

  ripple(x, z, color, size) {
    const surface = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending
    });
    const mesh = part(this.scene, flatRing, surface, x, 0.09, z, 0.5, 1, 0.5);
    this.effects.push({ mesh, life: 0.68, radius: size, dispose: true });
  }

  popup(x, z, text, style) {
    const label = document.createElement('span');
    label.className = 'popup ' + style;
    label.textContent = text;
    this.popupLayer.append(label);
    this.effects.push({ label, x, z, life: 0.92 });
  }

  ingest(events) {
    for (const event of events) {
      const { x, z, type } = event;
      switch (type) {
        case 'shot':
        case 'tower': this.beam(event); break;
        case 'hit': this.burst(x, z, amber, 3, 0.95); break;
        case 'kill':
          this.burst(x, z, amber, 9, 0.68);
          this.popup(x, z, '+' + event.points + (event.combo >= 3 ? '  /  ' + event.combo + '×' : ''), 'points');
          this.shake = Math.max(this.shake, 0.065);
          break;
        case 'collect':
          this.burst(x, z, teal, 5);
          this.popup(x, z, '+' + event.value + ' SCRAP', 'loot');
          break;
        case 'build':
          this.burst(x, z, teal, 16);
          this.ripple(x, z, PALETTE.light, 3.8);
          this.popup(x, z, 'MK ' + event.rank + ' ONLINE', 'loot');
          this.shake = 0.15;
          break;
        case 'breach':
          this.burst(x, z, red, 10);
          this.shake = Math.max(this.shake, 0.22);
          break;
        case 'trap':
          this.burst(x, z, violet, 11);
          this.ripple(x, z, PADS[2].color, 4.2);
          break;
        case 'pulse':
          this.ripple(0, 0, PALETTE.light, 9.8);
          this.burst(0, 0, teal, 25, 1.5);
          this.shake = 0.29;
          break;
      }
    }
  }

  syncEnemies(enemies) {
    const visible = new Set();
    for (const enemy of enemies) {
      visible.add(enemy.id);
      if (!this.enemies.has(enemy.id)) this.enemies.set(enemy.id, makeFigure(this.scene, enemy.type));
      animateFigure(this.enemies.get(enemy.id), enemy, this.time, false);
    }
    for (const [id, item] of this.enemies) {
      if (visible.has(id)) continue;
      this.scene.remove(item.root);
      this.enemies.delete(id);
    }
  }

  syncDrops(drops) {
    const visible = new Set();
    for (const drop of drops) {
      visible.add(drop.id);
      if (!this.drops.has(drop.id)) {
        const root = group(this.scene, drop.x, 0, drop.z);
        const bit = part(root, oct, gold, 0, 0.35, 0, 0.25, 0.35, 0.25, true);
        part(root, oct, amber, 0, 0.35, 0, 0.12, 0.46, 0.12);
        ring(root, amber, 0.38);
        this.drops.set(drop.id, { root, bit });
      }
      const { root, bit } = this.drops.get(drop.id);
      root.rotation.y = this.time * 2.6 + drop.id;
      bit.position.y = 0.39 + Math.sin(this.time * 4.5 + drop.id) * 0.13;
    }
    for (const [id, item] of this.drops) {
      if (visible.has(id)) continue;
      this.scene.remove(item.root);
      this.drops.delete(id);
    }
  }

  draw(game, dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 0.92);
    const title = game.phase === 'title';
    const { camera, time } = this;
    const scale = Math.max(0.78, 0.69 / camera.aspect) * (title ? 1.04 : 1);
    const drift = title ? Math.sin(time * 0.34) * 1.65 : 0;
    const jitter = Math.sin(time * 162) * this.shake;
    const targetZ = title && camera.aspect < 0.8 ? 5.6 : 0.6;
    camera.position.set((title ? 3.2 : 0) + drift + jitter, 22 * scale, 27 * scale + targetZ);
    camera.lookAt(jitter, 0.1, targetZ);
    camera.updateMatrixWorld();

    this.core.radar.rotation.y = time * 1.35;
    this.core.beacon.rotation.y = time * 0.8;
    this.core.beacon.position.y = 2.27 + Math.sin(time * 3.2) * 0.13;
    this.core.shields.forEach((shield, index) => {
      const rank = title ? 2 : game.pads[1].rank;
      shield.visible = index < rank * 2;
      shield.scale.y = 0.8 + rank * 0.22;
    });
    for (let i = 0; i < this.pads.length; i++) {
      const view = this.pads[i];
      const state = game.pads[i];
      const rank = title && i === 0 ? 2 : state.rank;
      view.device.visible = rank > 0;
      view.center.visible = rank === 0;
      view.center.rotation.y = time * 2.1;
      view.center.position.y = 0.51 + Math.sin(time * 3 + i) * 0.14;
      view.halo.scale.x = view.halo.scale.z = 1.32 + state.charge * 0.5;
      view.bolts.forEach((bolt, index) => { bolt.visible = rank === 0 || index < rank * 2; });
      const target = rank && i === 0 && !title ? game.closest(state, 10) : null;
      view.top.rotation.y = target ? Math.atan2(target.x - state.x, target.z - state.z) : time * 0.65;
    }
    const actors = title ? this.preview.map(enemy => {
      const angle = enemy.angle + Math.sin(time * 0.42 + enemy.seed) * 0.11;
      const radius = 8.3 + (enemy.id % 4 + 3) * 1.25 + Math.sin(time * 0.72 + enemy.seed) * 0.83;
      return { ...enemy, x: Math.sin(angle) * radius, z: Math.cos(angle) * radius, yaw: angle + Math.PI };
    }) : game.enemies;
    animateFigure(this.defender, title ? {
      x: 2.75 + Math.sin(time * 1.4) * 1.2, z: 4.5 + Math.cos(time) * 0.8,
      yaw: time * 0.54, moving: true
    } : game.player, time, true);
    this.syncEnemies(actors);
    this.syncDrops(game.drops);

    for (const ember of this.embers) {
      const height = (ember.height + time * 0.47) % 5;
      ember.mesh.position.set(Math.sin(ember.angle) * ember.radius + height * 0.24, height + 0.2,
        Math.cos(ember.angle) * ember.radius);
      ember.mesh.scale.setScalar(Math.sin(height / 5 * Math.PI) * 0.049);
    }
    this.effects = this.effects.filter(effect => {
      effect.life -= dt;
      if (effect.life <= 0) {
        this.removeEffect(effect);
        return false;
      }
      if (effect.velocity) {
        effect.velocity.y -= dt * 11;
        effect.mesh.position.addScaledVector(effect.velocity, dt);
        effect.mesh.scale.setScalar(effect.size * Math.min(1, effect.life * 4));
      }
      if (effect.radius) {
        const size = effect.radius * (1 - effect.life / 0.72);
        effect.mesh.scale.set(size, 1, size);
        effect.mesh.material.opacity = effect.life;
      }
      if (effect.label) {
        const point = this.project(effect.x, 1.6 + (1 - effect.life) * 1.5, effect.z);
        effect.label.style.transform = 'translate(' + point.x + 'px,' + point.y + 'px) translateX(-50%)';
        effect.label.style.opacity = Math.min(1, effect.life * 4);
      }
      return true;
    });
    this.renderer.render(this.scene, camera);
  }
}
