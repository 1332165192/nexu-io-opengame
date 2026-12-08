import * as THREE from '../vendor/three.module.min.js';
import { ENEMIES, FIELD, PALETTE } from './config.js';

const box = new THREE.BoxGeometry(1, 1, 1);
const cylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
const sphere = new THREE.SphereGeometry(0.5, 10, 7);
const ring = new THREE.RingGeometry(0.86, 1, 40);
const plane = new THREE.PlaneGeometry(1, 1);
const materials = new Map();

function material(color, metalness = 0.12, emissive = 0) {
  const signature = [color, metalness, emissive].join('/');
  if (!materials.has(signature)) {
    materials.set(signature, new THREE.MeshStandardMaterial({
      color, metalness, roughness: 0.48, emissive: color, emissiveIntensity: emissive,
    }));
  }
  return materials.get(signature);
}

function piece(parent, geometry, color, x, y, z, w, h, d, metalness, emissive) {
  const mesh = new THREE.Mesh(geometry, material(color, metalness, emissive));
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  parent.add(mesh);
  return mesh;
}

const block = (parent, color, ...values) => piece(parent, box, color, ...values);
const tube = (parent, color, ...values) => piece(parent, cylinder, color, ...values);

function graphic(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function roadTexture() {
  return graphic(512, 512, ctx => {
    ctx.fillStyle = '#63696b';
    ctx.fillRect(0, 0, 512, 512);
    let seed = 1077;
    const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
    for (let index = 0; index < 10500; index++) {
      ctx.fillStyle = index % 2 ? '#17232637' : '#c3b59e34';
      ctx.fillRect(random() * 512, random() * 512, random() * 4 + 1, random() * 2 + 1);
    }
    for (let index = 0; index < 24; index++) {
      let x = random() * 512;
      let y = random() * 512;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let step = 0; step < 5; step++) ctx.lineTo(x += random() * 11 - 4, y += random() * 10);
      ctx.strokeStyle = '#23292c7e';
      ctx.stroke();
    }
  });
}

function shadowTexture() {
  return graphic(64, 64, ctx => {
    const fade = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    fade.addColorStop(0, '#000b');
    fade.addColorStop(0.55, '#0006');
    fade.addColorStop(1, '#0000');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 64, 64);
  });
}

function shadow(parent, texture, x, z, width, depth) {
  const mesh = new THREE.Mesh(plane, texture);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, 0.028, z);
  mesh.scale.set(width, depth, 1);
  parent.add(mesh);
}

function billboard(texture, width, height, x, y, z) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false, fog: false, toneMapped: false }));
  sprite.position.set(x, y, z);
  sprite.scale.set(width, height, 1);
  return sprite;
}

function actor(style, shadowMaterial, human = false) {
  const root = new THREE.Group();
  shadow(root, shadowMaterial, 0, 0, 2.4, 1.8);
  const body = new THREE.Group();
  root.add(body);
  const { skin, coat, scale } = style;
  body.scale.setScalar(scale);
  const trousers = human ? 0x253c48 : 0x454445;
  const legs = [-1, 1].map(side => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.25, 0.95, 0);
    body.add(leg);
    block(leg, trousers, 0, -0.35, 0, 0.34, 0.7, 0.34);
    block(leg, 0x242a2e, 0, -0.76, 0.10, 0.37, 0.25, 0.57);
    return leg;
  });
  block(body, trousers, 0, 0.98, 0, 0.84, 0.25, 0.47);
  block(body, coat, 0, 1.42, 0, 1.03, 0.77, 0.58);
  block(body, human ? 0x263942 : 0x423a35, 0, 1.39, 0.31, 0.67, 0.48, 0.12);
  block(body, skin, 0, 2.01, 0.04, 0.61, 0.57, 0.59);
  if (human) {
    block(body, 0x182831, 0, 2.30, 0.01, 0.72, 0.22, 0.67);
    block(body, 0x83e1dc, 0, 2.095, 0.36, 0.47, 0.105, 0.08, 0.4, 0.5);
    block(body, 0x233e45, 0, 1.46, -0.43, 0.73, 0.79, 0.37);
    block(body, 0xe3aa63, 0, 1.60, -0.63, 0.49, 0.11, 0.06, 0.2, 0.25);
    block(body, coat, -0.62, 1.47, 0.10, 0.28, 0.52, 0.43).rotation.x = -0.72;
    block(body, coat, 0.63, 1.49, 0.25, 0.30, 0.42, 0.60).rotation.x = -0.7;
    block(body, 0x18232a, 0.36, 1.44, 0.68, 0.32, 0.29, 1.08, 0.58);
    block(body, 0x788e95, 0.36, 1.44, 1.32, 0.13, 0.13, 0.5, 0.65);
  } else {
    block(body, 0x514e42, 0, 2.29, 0.02, 0.62, 0.15, 0.6);
    for (const side of [-1, 1]) {
      block(body, 0xffb779, side * 0.15, 2.09, 0.35, 0.105, 0.074, 0.035, 0, 0.8);
      block(body, coat, side * 0.63, 1.48, 0.21, 0.29, 0.65, 0.30).rotation.x = -1.19;
      block(body, skin, side * 0.65, 1.53, 0.59, 0.24, 0.23, 0.46).rotation.y = side * 0.12;
    }
    block(body, 0x423731, 0.03, 1.94, 0.35, 0.25, 0.08, 0.04);
  }
  return { root, body, legs };
}

function barrier() {
  const group = new THREE.Group();
  for (const side of [-1, 1]) {
    for (let index = 0; index < 2; index++) {
      const x = side * (4.47 + index * 1.85);
      block(group, PALETTE.concrete, x, 0.24, 0, 1.78, 0.48, 0.88);
      block(group, 0xa1a09a, x, 0.64, 0, 1.74, 0.53, 0.56);
      block(group, 0x302c29, x, 0.71, 0.291, 1.63, 0.24, 0.02);
      for (let stripe = 0; stripe < 4; stripe++) {
        block(group, PALETTE.amber, x - 0.62 + stripe * 0.4, 0.71, 0.31, 0.18, 0.26, 0.025).rotation.z = -0.43;
      }
    }
    block(group, PALETTE.metal, side * 3.45, 0.59, 0, 0.24, 1.18, 0.26);
    block(group, PALETTE.amber, side * 3.45, 1.22, 0, 0.26, 0.17, 0.26, 0.25, 1.3);
  }
  for (let x = -3; x <= 3; x += 0.43) block(group, PALETTE.amber, x, 0.026, 0, 0.25, 0.023, 0.105, 0.1, 0.4);
  return group;
}

function sentry() {
  const base = new THREE.Group();
  tube(base, PALETTE.metal, 0, 0.15, 0, 1.14, 0.30, 1.14, 0.6);
  tube(base, 0x6f868d, 0, 0.43, 0, 0.67, 0.30, 0.67, 0.6);
  const head = new THREE.Group();
  head.position.y = 0.82;
  base.add(head);
  block(head, 0x426e71, 0, 0, 0, 0.87, 0.52, 0.76, 0.55);
  block(head, PALETTE.mint, 0, 0.08, 0.397, 0.32, 0.09, 0.045, 0.2, 1);
  for (const side of [-1, 1]) {
    block(head, 0x64777c, side * 0.38, 0.06, 0.28, 0.25, 0.25, 0.90, 0.68);
    block(head, 0x283139, side * 0.38, 0.06, 0.83, 0.12, 0.13, 0.36, 0.6);
  }
  return { base, head };
}

function batchScenery(scene, root) {
  const groups = new Map();
  root.updateMatrixWorld(true);
  root.traverse(mesh => {
    if (!mesh.isMesh || mesh.material.transparent) return;
    const signature = mesh.geometry.id + '/' + mesh.material.id;
    if (!groups.has(signature)) groups.set(signature, []);
    groups.get(signature).push(mesh);
  });
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue;
    const { geometry, material } = meshes[0];
    const batch = new THREE.InstancedMesh(geometry, material, meshes.length);
    meshes.forEach((mesh, index) => {
      batch.setMatrixAt(index, mesh.matrixWorld);
      mesh.removeFromParent();
    });
    scene.add(batch);
  }
}

function padLabel(label, cost, color, state) {
  return graphic(320, 104, ctx => {
    const ink = '#' + color.toString(16).padStart(6, '0');
    ctx.fillStyle = '#101918ee';
    ctx.beginPath();
    ctx.roundRect(8, 8, 304, 88, 20);
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px system-ui';
    ctx.fillStyle = '#eef2e9';
    ctx.fillText(label, 160, 45);
    ctx.font = 'bold 24px system-ui';
    ctx.fillStyle = ink;
    ctx.fillText(state === 'built' ? 'ONLINE' : '$' + cost, 160, 76);
  });
}

export class GameRenderer {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x26313d);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x535861, 0.017);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.resize();
    });
    this.camera = new THREE.OrthographicCamera(-9, 9, 16, -16, 0.1, 145);
    this.scene.add(new THREE.HemisphereLight(0xf4e6cf, 0x56717d, 2.20));
    const sun = new THREE.DirectionalLight(0xffbe82, 3.0);
    sun.position.set(-9, 15, -18);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0x80c5e9, 1.15);
    rim.position.set(8, 8, 8);
    this.scene.add(rim);
    this.softShadow = new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    this.dynamic = new THREE.Group();
    this.scene.add(this.dynamic);
    this.enemyMeshes = new Map();
    this.dropMeshes = new Map();
    this.enemyPool = { walker: [], runner: [], brute: [] };
    this.dropPool = [];
    this.actor = actor({ skin: 0xdba774, coat: PALETTE.player, scale: 1.1 }, this.softShadow, true);
    this.scene.add(this.actor.root);
    this.titleActors = Array.from({ length: 13 }, (_, index) => {
      const view = actor(ENEMIES[index % 5 === 0 ? 'brute' : index % 3 ? 'walker' : 'runner'], this.softShadow);
      this.scene.add(view.root);
      return view;
    });
    this.barricade = barrier();
    this.scene.add(this.barricade);
    this.padViews = [];
    this.fx = [];
    this.time = 0;
    this.shake = 0;
    this.vector = new THREE.Vector3();
    this.setupRoad();
    this.resize();
  }

  setupRoad() {
    const scenery = new THREE.Group();
    this.scene.add(scenery);
    const roadMap = roadTexture();
    roadMap.wrapS = roadMap.wrapT = THREE.RepeatWrapping;
    roadMap.repeat.set(2, 10);
    const asphalt = block(scenery, PALETTE.road, 0, -0.095, -6, 14.2, 0.18, 50);
    asphalt.material = new THREE.MeshStandardMaterial({ color: 0x7a8589, map: roadMap, roughness: 0.83 });
    block(scenery, PALETTE.ground, 0, -0.38, -6.5, 66, 0.44, 49);
    for (const side of [-1, 1]) {
      block(scenery, PALETTE.shoulder, side * 7.65, -0.09, -6, 1.12, 0.16, 50);
      block(scenery, PALETTE.paint, side * 6.83, 0.006, -6, 0.095, 0.013, 50);
      block(scenery, 0x5f6260, side * 8.18, 0.14, -7, 0.25, 0.20, 48);
      for (let index = 0; index < 10; index++) {
        const z = 12 - index * 4.7;
        block(scenery, 0x7a7e78, side * 8.25, 0.22, z, 0.26, 0.55, 0.21);
        block(scenery, index % 2 ? 0x59605a : 0x676456, side * (9.4 + (index % 4) * 0.61), 0.03, z - 1.15, 0.36 + (index % 3) * 0.47, 0.22, 1.28).rotation.y = index * 1.2;
      }
      for (const z of [-28, -14, 7]) {
        block(scenery, 0x374148, side * 8.65, 2.1, z, 0.16, 4.3, 0.18);
        block(scenery, 0x505c61, side * 8.00, 4.12, z, 1.4, 0.14, 0.18);
        block(scenery, PALETTE.amber, side * 7.43, 4.05, z, 0.45, 0.12, 0.29, 0.2, 1);
      }
      this.wreck(scenery, side * 8.3, side < 0 ? -7.9 : -16.6, side < 0 ? -0.33 : 0.22, side < 0 ? 0xa25334 : 0x3d6c70);
    }
    for (let z = 16; z >= -30; z -= 4) block(scenery, 0xceaf74, 0, 0.009, z, 0.13, 0.015, 1.65);
    for (const [x, z, size] of [[-6.1, 9, 1.2], [6.1, 8.6, 1], [-6.1, -3.2, 0.73], [6.1, -8.9, 0.9]]) {
      shadow(scenery, this.softShadow, x, z, size * 2.1, size * 1.65);
      block(scenery, 0x4b5c54, x, size * 0.38, z, size, size * 0.76, size * 0.77, 0.4);
      block(scenery, 0x71816b, x, size * 0.76, z, size * 1.02, size * 0.15, size * 0.8, 0.4);
      block(scenery, PALETTE.amber, x, size * 0.4, z + size * 0.4, size * 0.35, size * 0.1, 0.035);
    }
    const stencil = graphic(512, 128, ctx => {
      ctx.font = '900 44px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#b0a892a6';
      ctx.fillText('S A F E   Z O N E', 256, 78);
      ctx.fillRect(36, 91, 440, 4);
    });
    const legend = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ map: stencil, transparent: true, depthWrite: false }));
    legend.rotation.x = -Math.PI / 2;
    legend.position.set(0, 0.018, 9.2);
    legend.scale.set(6.2, 1.55, 1);
    scenery.add(legend);
    batchScenery(this.scene, scenery);
  }

  wreck(scenery, x, z, angle, color) {
    const car = new THREE.Group();
    scenery.add(car);
    car.rotation.y = angle;
    car.position.set(x, 0, z);
    shadow(car, this.softShadow, 0, 0, 3.7, 5.6);
    block(car, color, 0, 0.54, 0, 1.95, 0.69, 4.1, 0.56);
    block(car, 0x27353b, 0, 1.05, -0.25, 1.61, 0.54, 1.88, 0.6);
    block(car, color, 0, 1.34, -0.36, 1.61, 0.16, 1.43, 0.55);
    block(car, 0x889a99, 0, 0.48, 2.1, 1.94, 0.15, 0.14, 0.7);
    for (const side of [-1, 1]) {
      block(car, 0xf6d094, side * 0.65, 0.64, 2.08, 0.39, 0.19, 0.09, 0.3, 0.48);
      for (const axle of [-1.39, 1.38]) {
        tube(car, 0x20262b, side * 0.93, 0.35, axle, 0.76, 0.34, 0.76).rotation.z = Math.PI / 2;
      }
    }
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    const aspect = width / height;
    const halfWidth = Math.max(8.35, 12.9 * aspect);
    const halfHeight = halfWidth / aspect;
    Object.assign(this.camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight });
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    this.renderer.setSize(width, height, false);
  }

  setupPads(pads) {
    this.padViews = pads.map(pad => {
      const root = new THREE.Group();
      root.position.set(pad.x, 0, pad.z);
      this.scene.add(root);
      shadow(root, this.softShadow, 0, 0, 3.4, 3.3);
      tube(root, PALETTE.metal, 0, 0.09, 0, 2.04, 0.17, 2.04, 0.5);
      tube(root, 0x44605e, 0, 0.20, 0, 1.81, 0.08, 1.81, 0.48);
      const halo = piece(root, ring, pad.color, 0, 0.25, 0, 0.90, 0.90, 1, 0.1, 0.9);
      halo.rotation.x = -Math.PI / 2;
      const tower = sentry();
      root.add(tower.base);
      const labels = Object.fromEntries(['open', 'built'].map(state => {
        const tag = billboard(padLabel(pad.label, pad.cost, pad.color, state), 2.5, 0.81, 0, 0.66, 1.06);
        root.add(tag);
        return [state, tag];
      }));
      return { root, halo, labels, tower };
    });
  }

  placeActor(view, state, time, speed = 1) {
    view.root.position.set(state.x, 0, state.z);
    view.body.rotation.y = state.angle;
    view.body.position.y = Math.abs(Math.sin(time * 11 * speed)) * 0.10 * state.moving;
    view.legs[0].rotation.x = Math.sin(time * 11 * speed) * 0.66 * state.moving;
    view.legs[1].rotation.x = -view.legs[0].rotation.x;
    view.body.rotation.z = state.flash > 0 ? 0.12 : Math.sin(time * 4) * 0.023;
  }

  syncActors(game, title) {
    this.titleActors.forEach((view, index) => {
      view.root.visible = title;
      if (title) this.placeActor(view, {
        x: (index % 4 - 1.5) * 2.35 + Math.sin(index * 4) * 0.49,
        z: -7.7 - Math.floor(index / 4) * 4.0 + Math.sin(this.time * 0.91 + index) * 0.4,
        angle: Math.sin(index) * 0.32, moving: 0.52,
      }, this.time + index * 0.27);
    });
    this.placeActor(this.actor, title ? { x: -0.4, z: 5.2, angle: 2.63 + Math.sin(this.time) * 0.12, moving: 0.14 } : game.player, this.time);
    const active = new Set(game.enemies);
    for (const [enemy, view] of this.enemyMeshes) {
      if (active.has(enemy)) continue;
      this.dynamic.remove(view.root);
      this.enemyPool[enemy.type].push(view);
      this.enemyMeshes.delete(enemy);
    }
    for (const enemy of game.enemies) {
      if (!this.enemyMeshes.has(enemy)) {
        const view = this.enemyPool[enemy.type].pop() || actor(ENEMIES[enemy.type], this.softShadow);
        this.dynamic.add(view.root);
        this.enemyMeshes.set(enemy, view);
      }
      this.placeActor(this.enemyMeshes.get(enemy), enemy, this.time + enemy.id * 0.41, enemy.type === 'runner' ? 1.45 : 1);
    }
  }

  syncLoot(loot) {
    const active = new Set(loot);
    for (const [drop, mesh] of this.dropMeshes) {
      if (active.has(drop)) continue;
      this.dynamic.remove(mesh);
      this.dropPool.push(mesh);
      this.dropMeshes.delete(drop);
    }
    for (const drop of loot) {
      if (!this.dropMeshes.has(drop)) {
        const mesh = this.dropPool.pop() || new THREE.Group();
        if (mesh.children.length === 0) {
          block(mesh, 0x58b797, 0, 0, 0, 0.48, 0.39, 0.22, 0.43, 0.43);
          block(mesh, 0xd0ffc2, 0, 0, 0.12, 0.14, 0.39, 0.04, 0.16, 0.85);
        }
        this.dynamic.add(mesh);
        this.dropMeshes.set(drop, mesh);
      }
      const mesh = this.dropMeshes.get(drop);
      mesh.position.set(drop.x, 0.48 + Math.sin(this.time * 5 + drop.id) * 0.14, drop.z);
      mesh.rotation.set(0.23, this.time * 2.9 + drop.id, 0.13);
    }
  }

  addEffects(events) {
    for (const event of events) {
      if (event.type === 'shot') {
        this.fx.push({ ...event, life: 0.105, max: 0.105 });
        continue;
      }
      if (!['kill', 'cash', 'build', 'damage'].includes(event.type)) continue;
      const color = event.type === 'kill' ? '#ffb35d' : event.type === 'damage' ? '#ff6555' : '#91f4c4';
      const count = event.type === 'build' ? 22 : event.type === 'kill' ? 12 : 6;
      for (let index = 0; index < count; index++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 0.55 + Math.random() * 2.7;
        const life = 0.22 + Math.random() * 0.42;
        this.fx.push({ type: 'particle', x: event.x, z: event.z, y: 0.8, vx: Math.sin(angle) * speed,
          vz: Math.cos(angle) * speed, vy: 1.2 + Math.random() * 3, color, life, max: life });
      }
      const label = event.type === 'kill' ? '+' + event.points + (event.combo > 2 ? '  ×' + event.combo : '') :
        event.type === 'cash' ? '+$' + event.value : event.type === 'build' ? event.label + ' ONLINE' : '';
      if (label) this.fx.push({ ...event, type: 'pop', label, color, life: 0.95, max: 0.95 });
      this.shake = Math.max(this.shake, event.type === 'damage' ? 0.28 : event.type === 'build' ? 0.19 : event.variant === 'brute' ? 0.15 : 0);
    }
  }

  project(x, y, z) {
    this.vector.set(x, y, z).project(this.camera);
    return [(this.vector.x * 0.5 + 0.5) * this.width, (0.5 - this.vector.y * 0.5) * this.height];
  }

  drawEffects(dt, title) {
    if (this.effects.width !== this.width || this.effects.height !== this.height) {
      this.effects.width = this.width;
      this.effects.height = this.height;
    }
    const ctx = this.effects.getContext('2d');
    ctx.clearRect(0, 0, this.width, this.height);
    for (let index = 0; index < 21; index++) {
      const x = (index * 91.7 + this.time * (9 + index % 3)) % (this.width + 32) - 16;
      const y = (index * 107.9 - this.time * (13 + index % 5)) % this.height;
      ctx.globalAlpha = 0.13 + (Math.sin(this.time * 2 + index) + 1) * 0.20;
      ctx.fillStyle = index % 3 ? '#ffc276' : '#fff0c4';
      ctx.fillRect(x, y < 0 ? y + this.height : y, index % 4 ? 2 : 3, 2);
    }
    const age = this.time * 2.9 % 1;
    if (title && age < 0.29) {
      const [x, y] = this.project(-0.12, 1.44, 4.1);
      ctx.globalAlpha = (0.29 - age) * 2.4;
      ctx.fillStyle = '#ffb55c';
      ctx.beginPath();
      ctx.arc(x, y, 7 + age * 23, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const effect of this.fx) {
      effect.life -= dt;
      if (effect.life <= 0) continue;
      const fraction = effect.life / effect.max;
      ctx.globalAlpha = fraction;
      if (effect.type === 'shot') {
        const dx = effect.tx - effect.x;
        const dz = effect.tz - effect.z;
        const gap = Math.hypot(dx, dz) || 1;
        const [x, y] = this.project(effect.x + dx / gap * 0.8, effect.sentry ? 0.9 : 1.45, effect.z + dz / gap * 0.8);
        const [tx, ty] = this.project(effect.tx, 1.4, effect.tz);
        ctx.strokeStyle = effect.sentry ? '#9dfbe0' : '#ffbe64';
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.fillStyle = '#fff3c4';
        ctx.beginPath();
        ctx.arc(x, y, 4 + fraction * 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (effect.type === 'particle') {
        effect.x += effect.vx * dt;
        effect.z += effect.vz * dt;
        effect.y = Math.max(0.1, effect.y + effect.vy * dt);
        effect.vy -= 8 * dt;
        const [x, y] = this.project(effect.x, effect.y, effect.z);
        ctx.fillStyle = effect.color;
        ctx.fillRect(x, y, 1.5 + fraction * 3, 1.5 + fraction * 2);
      } else {
        const [x, y] = this.project(effect.x, 2.2 + (1 - fraction) * 1.8, effect.z);
        ctx.font = '800 15px system-ui';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#161d22';
        ctx.fillStyle = effect.color;
        ctx.strokeText(effect.label, x, y);
        ctx.fillText(effect.label, x, y);
      }
    }
    ctx.globalAlpha = 1;
    this.fx = this.fx.filter(effect => effect.life > 0);
  }

  render(game, dt, events, reducedMotion) {
    const title = game.phase === 'title';
    if (game.phase !== 'paused') this.time += dt;
    if (!this.width || !this.height) return;
    if (this.padViews.length === 0) this.setupPads(game.pads);
    this.addEffects(events);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const shake = reducedMotion ? 0 : this.shake;
    const focus = title ? -8.8 : -6.4 + Math.min(0, game.player.z) * 0.39;
    this.camera.position.set(2.3 + Math.sin(this.time * 74) * shake, 26, focus + 30 + Math.cos(this.time * 63) * shake);
    this.camera.lookAt(0, 0, focus);
    this.barricade.position.z = game.front;
    this.syncActors(game, title);
    this.syncLoot(game.loot);
    game.pads.forEach((pad, index) => {
      const { root, halo, labels, tower } = this.padViews[index];
      const locked = pad.id === 'forward' && !game.expanded;
      root.visible = !locked;
      halo.scale.setScalar(0.88 + Math.sin(this.time * 3.3 + index) * 0.035);
      tower.base.visible = pad.built && (pad.id === 'turret' || pad.id === 'forward');
      tower.head.rotation.y = pad.angle;
      Object.entries(labels).forEach(([state, tag]) => { tag.visible = !title && state === (pad.built ? 'built' : 'open'); });
    });
    this.renderer.render(this.scene, this.camera);
    this.drawEffects(game.phase === 'paused' ? 0 : dt, title);
  }

  resetEffects() { this.fx.length = 0; this.shake = 0; }
}
