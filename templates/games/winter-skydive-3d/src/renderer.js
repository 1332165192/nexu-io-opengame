import * as THREE from '../vendor/three.module.min.js';
import { FLIGHT, PALETTES } from './config.js';
import { altitude } from './game.js';

const TAU = Math.PI * 2;
const vec = (x, y, z) => new THREE.Vector3(x, y, z);

function randomSource(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function standard(color, roughness = 0.67, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, ...extra });
}

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function mistTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const glow = ctx.createRadialGradient(32, 32, 1, 32, 32, 32);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.35, 'rgba(255,255,255,.65)');
  glow.addColorStop(0.7, 'rgba(255,255,255,.14)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function mountain(width, height, depth, seed, palette, ice = false) {
  const rng = randomSource(seed);
  const slices = ice ? 8 : 11;
  const levels = [0, 0.18, 0.37, 0.56, 0.72, 0.87];
  const angles = Array.from({ length: slices }, (_, i) => i * TAU / slices + rng() * 0.19);
  const ridges = angles.map(() => 0.72 + rng() * 0.39);
  const leanX = (rng() - 0.5) * width * 0.45;
  const leanZ = (rng() - 0.5) * depth * 0.45;
  const points = levels.map(level => angles.map((angle, i) => {
    const taper = (1 - level) ** 1.33 * ridges[i] * (0.79 + rng() * 0.37);
    return [
      leanX * level + Math.cos(angle) * width * taper,
      height * (level + (rng() - 0.5) * 0.13 * (1 - level)),
      leanZ * level + Math.sin(angle) * depth * taper,
    ];
  }));
  const tip = [leanX, height, leanZ];
  const vertices = [];
  const colors = [];
  const snow = new THREE.Color(ice ? 0xc9f7ff : palette.snow);
  const rock = new THREE.Color(ice ? 0x3986ae : palette.rock);
  function face(a, b, c, level, i) {
    const snowline = Math.max(0, Math.min(1, level * 1.65 + rng() * 0.47 - (ice ? 0.52 : 0.34)));
    const color = rock.clone().lerp(snow, snowline).multiplyScalar(0.84 + Math.sin(angles[i] + 1.3) * 0.17 + rng() * 0.18);
    vertices.push(...a, ...b, ...c);
    for (let vertex = 0; vertex < 3; vertex++) colors.push(color.r, color.g, color.b);
  }
  for (let layer = 0; layer < levels.length - 1; layer++) {
    for (let i = 0; i < slices; i++) {
      const next = (i + 1) % slices;
      face(points[layer][i], points[layer + 1][i], points[layer][next], levels[layer], i);
      face(points[layer][next], points[layer + 1][i], points[layer + 1][next], levels[layer + 1], i);
    }
  }
  for (let i = 0; i < slices; i++) face(points.at(-1)[i], tip, points.at(-1)[(i + 1) % slices], 1, i);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export class Renderer {
  constructor(canvas, reducedMotion = false) {
    this.reducedMotion = reducedMotion;
    this.engine = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.engine.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
    this.engine.outputColorSpace = THREE.SRGBColorSpace;
    this.engine.setClearColor(0xaad2e7);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.TextureLoader().load('./assets/bg.jpg');
    this.scene.background.colorSpace = THREE.SRGBColorSpace;
    this.scene.fog = new THREE.FogExp2(0xb4d4e7, 0.0045);
    this.camera = new THREE.PerspectiveCamera(59, 1, 0.2, 760);
    this.scene.add(new THREE.HemisphereLight(0xe1f5ff, 0x687ea4, 2.05));
    this.sun = new THREE.DirectionalLight(0xffefdb, 2.35);
    this.sun.position.set(-55, 80, 24);
    this.scene.add(this.sun);
    this.mist = mistTexture();
    this.course = new THREE.Group();
    this.scene.add(this.course);
    this.player = new THREE.Group();
    this.scene.add(this.player);
    this.makePlayer();
    this.makeWeather();
    this.bursts = [];
    this.shake = 0;
    this.chuteOpen = 0;
    this.time = 0;
    this.vector = new THREE.Vector3();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  resize() {
    const canvas = this.engine.domElement;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.engine.setSize(width, height, false);
  }

  makePlayer() {
    const orange = standard(0xf44920, 0.35);
    const amber = standard(0xff8d42, 0.32);
    const cream = standard(0xfff2dc, 0.42);
    const navy = standard(0x142438, 0.48);
    const gold = standard(0xfab646, 0.24, { metalness: 0.25 });
    const visor = standard(0x235373, 0.18, { metalness: 0.3 });
    const ball = new THREE.SphereGeometry(1, 16, 12);
    const body = this.body = new THREE.Group();
    this.player.add(body);
    const shape = (material, x, y, z, sx, sy, sz) => {
      const object = mesh(body, ball, material, x, y, z);
      object.scale.set(sx, sy, sz);
      return object;
    };
    const limb = (a, b, radius, material) => {
      const p = vec(...a);
      const q = vec(...b);
      const middle = p.clone().lerp(q, 0.5);
      const object = shape(material, ...middle.toArray(), radius, p.distanceTo(q) * 0.66, radius);
      object.quaternion.setFromUnitVectors(vec(0, 1, 0), q.sub(p).normalize());
    };
    shape(orange, 0, 0.07, 0, 0.55, 0.73, 0.39);
    shape(navy, 0, 0.1, 0.31, 0.41, 0.62, 0.24);
    shape(amber, 0, 0.21, 0.48, 0.29, 0.38, 0.09);
    shape(cream, 0, 0.72, -0.17, 0.37, 0.38, 0.34);
    shape(visor, 0, 0.73, -0.37, 0.345, 0.16, 0.18);
    shape(gold, 0, 0.97, -0.14, 0.1, 0.12, 0.23);
    for (const side of [-1, 1]) {
      limb([side * 0.38, 0.41, 0], [side * 0.83, 0.04, 0.01], 0.19, orange);
      limb([side * 0.81, 0.04, 0.01], [side * 1.19, 0.37, -0.13], 0.145, amber);
      shape(navy, side * 1.24, 0.42, -0.15, 0.16, 0.15, 0.14);
      limb([side * 0.26, -0.37, 0], [side * 0.49, -0.89, 0.18], 0.23, orange);
      limb([side * 0.49, -0.84, 0.18], [side * 0.62, -1.12, 0.59], 0.17, navy);
      shape(cream, side * 0.62, -1.16, 0.64, 0.19, 0.22, 0.23);
      limb([side * 0.28, 0.47, 0.43], [side * 0.28, -0.36, 0.48], 0.064, cream);
    }

    this.canopy = new THREE.Group();
    this.player.add(this.canopy);
    const canopyMaterials = [orange, cream, amber].map(material => {
      const result = material.clone();
      result.side = THREE.DoubleSide;
      return result;
    });
    const canopyPoint = (t, v) => [
      t * 4.25, 2.44 + (1 - t * t) * 1.36 + Math.sin(v * Math.PI) * 0.44, (v - 0.5) * (2.75 - t * t * 0.75),
    ];
    for (let i = 0; i < 12; i++) {
      const vertices = [];
      const left = i / 6 - 1;
      const right = (i + 1) / 6 - 1;
      for (let j = 0; j < 8; j++) {
        const a = canopyPoint(left, j / 8);
        const b = canopyPoint(right, j / 8);
        const c = canopyPoint(left, (j + 1) / 8);
        const d = canopyPoint(right, (j + 1) / 8);
        vertices.push(...a, ...c, ...b, ...b, ...c, ...d);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geometry.computeVertexNormals();
      mesh(this.canopy, geometry, canopyMaterials[i % 6 === 2 || i % 6 === 3 ? 1 : i % 3 === 0 ? 2 : 0]);
    }
    const cords = [];
    for (const t of [-1, -0.7, -0.35, 0.35, 0.7, 1]) {
      for (const v of [0.08, 0.91]) cords.push(Math.sign(t) * 0.55, 0.48, 0.06, ...canopyPoint(t, v));
    }
    const lines = new THREE.BufferGeometry();
    lines.setAttribute('position', new THREE.Float32BufferAttribute(cords, 3));
    this.canopy.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: 0xf1feff, transparent: true, opacity: 0.77 })));
  }

  makeWeather() {
    const rng = randomSource(81);
    this.flakes = Array.from({ length: 155 }, () => [rng(), rng(), rng()]);
    const geometry = new THREE.BufferGeometry();
    this.snowPositions = new THREE.BufferAttribute(new Float32Array(this.flakes.length * 3), 3);
    geometry.setAttribute('position', this.snowPositions);
    const snow = new THREE.Points(geometry, new THREE.PointsMaterial({
      color: 0xf3faff, size: 0.23, map: this.mist, transparent: true, depthWrite: false, opacity: 0.8,
    }));
    snow.frustumCulled = false;
    this.scene.add(snow);
    const shade = new THREE.MeshBasicMaterial({ color: 0x29456c, map: this.mist, transparent: true, depthWrite: false, opacity: 0.52 });
    this.shadow = mesh(this.scene, new THREE.PlaneGeometry(5, 3), shade);
    this.shadow.rotation.x = -Math.PI / 2;
  }

  load(game) {
    this.course.traverse(object => {
      if (object.geometry) object.geometry.dispose();
      if (object.isInstancedMesh) object.dispose();
      if (object.isMesh || object.isSprite) {
        for (const material of [object.material].flat()) material.dispose();
      }
    });
    this.course.clear();
    for (const burst of this.bursts) this.removeBurst(burst);
    this.bursts.length = 0;
    this.shake = this.chuteOpen = 0;
    const palette = PALETTES[game.stage.palette];
    this.scene.fog.color.setHex(palette.fog);
    this.sun.color.setHex(palette.light);
    const rng = randomSource(190 + game.index * 17);
    const terrain = standard(0xffffff, 0.96, { vertexColors: true, flatShading: true });
    const ice = standard(0xc8f0ff, 0.34, { vertexColors: true, flatShading: true });
    const floor = mesh(this.course, new THREE.PlaneGeometry(1400, 1280), standard(palette.snow), 0, -0.55, -350);
    floor.rotation.x = -Math.PI / 2;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 14; i++) {
        const distance = -38 + i * 42 + rng() * 30;
        const width = 19 + rng() * 24;
        const height = 49 + rng() * 65 - Math.max(0, distance - 165) * 0.11;
        mesh(this.course, mountain(width, height, 31 + rng() * 25, i * 31 + side + game.index, palette), terrain,
          side * (width + 20 + rng() * 39), -1, -distance);
        mesh(this.course, mountain(width * 1.8, height * 1.44, 55, 15 + i * 11 + side, palette), terrain,
          side * (85 + rng() * 120), -1, -distance - 18);
      }
    }
    for (let i = 0; i < 8; i++) {
      mesh(this.course, mountain(44 + rng() * 35, 75 + rng() * 52, 54, i + 53, palette), terrain,
        (i - 3.5) * 53, -1, -535 - rng() * 60);
    }
    for (let i = 0; i < 27; i++) {
      const cloud = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.mist, color: i % 3 === 0 ? palette.fog : 0xffffff, transparent: true, opacity: 0.29, depthWrite: false, fog: true,
      }));
      const side = i % 2 ? -1 : 1;
      cloud.position.set(side * (16 + rng() * 75), 12 + rng() * 83, 18 - i * 16);
      cloud.scale.set(40 + rng() * 92, 4 + rng() * 13, 1);
      this.course.add(cloud);
    }
    this.makeGates(game);
    for (const peak of game.peaks) {
      const base = altitude(peak.distance) - 15;
      const height = 26;
      mesh(this.course, mountain(peak.radius * 4.6, base + 10, 12, 3 + peak.distance, palette, true), ice,
        peak.x, -0.4, -peak.distance);
      mesh(this.course, mountain(peak.radius * 3.15, height, 8, Math.floor(peak.distance * 2), palette, true), ice,
        peak.x, base, -peak.distance);
      mesh(this.course, mountain(4.9, base + 14, 5, 49, palette, true), ice,
        peak.x + Math.sign(peak.x) * 4.8, -0.45, -peak.distance - 4);
    }
    this.makeLanding(game, rng);
  }

  makeGates(game) {
    const radius = game.stage.gate;
    const rim = new THREE.TorusGeometry(radius + 0.1, 0.135, 10, 56);
    const fine = new THREE.TorusGeometry(radius + 0.43, 0.027, 5, 56);
    const segment = new THREE.TorusGeometry(radius + 0.07, 0.102, 8, 10, Math.PI / 6);
    const luminous = standard(0xffc271, 0.27, { emissive: 0xff770d, emissiveIntensity: 0.55 });
    const crystal = standard(0xffffef, 0.31, { emissive: 0xffa52f, emissiveIntensity: 0.4 });
    const mist = new THREE.MeshBasicMaterial({ color: 0xffb561, transparent: true, opacity: 0.32, depthWrite: false });
    const bead = new THREE.OctahedronGeometry(0.14);
    this.gates = game.rings.map(ring => {
      const group = new THREE.Group();
      group.position.set(ring.x, altitude(ring.distance), -ring.distance);
      group.rotation.x = -0.21;
      this.course.add(group);
      mesh(group, rim, luminous);
      mesh(group, fine, mist);
      for (let i = 0; i < 4; i++) {
        mesh(group, segment, crystal, 0, 0, 0.09).rotation.z = i * TAU / 4 - Math.PI / 12;
        const angle = i * TAU / 4 + Math.PI / 4;
        mesh(group, bead, crystal, Math.cos(angle) * (radius + 0.43), Math.sin(angle) * (radius + 0.43), 0.06);
      }
      return group;
    });
  }

  makeLanding(game, rng) {
    const { radius, target } = game.stage;
    const ground = new THREE.Group();
    ground.position.set(target, 0, -FLIGHT.length);
    this.course.add(ground);
    const red = standard(0xfa5532, 0.4);
    const ivory = standard(0xfff1d1, 0.51);
    const dark = standard(0x244566, 0.49);
    for (const [size, material, y] of [[1.08, dark, 0.02], [1, red, 0.04], [0.76, ivory, 0.06], [0.59, red, 0.08], [0.43, ivory, 0.1], [0.32, red, 0.12]]) {
      mesh(ground, new THREE.CircleGeometry(radius * size, 64), material, 0, y).rotation.x = -Math.PI / 2;
    }
    const pole = new THREE.CylinderGeometry(0.047, 0.055, 2.5, 8);
    const banner = new THREE.BoxGeometry(0.88, 0.48, 0.035);
    for (const side of [-1, 1]) {
      for (const back of [-1, 1]) {
        mesh(ground, pole, dark, side * (radius + 1.2), 1.25, back * radius);
        mesh(ground, banner, red, side * (radius + 1.62), 2.18, back * radius);
      }
    }
    const count = 144;
    const tree = new THREE.ConeGeometry(1, 2, 7);
    const forest = new THREE.InstancedMesh(tree, standard(0xffffff), count * 3);
    const transform = new THREE.Object3D();
    const pineColors = [0x355777, 0x517c97, 0xbadcdf].map(color => new THREE.Color(color));
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      const x = side * (15 + 28 * rng());
      const z = 29 - rng() * (FLIGHT.length + 75);
      const scale = 0.55 + rng() * 0.95;
      for (let layer = 0; layer < 3; layer++) {
        const width = scale * (1.24 - layer * 0.27);
        transform.position.set(x, (1 + layer * 0.69) * scale, z);
        transform.scale.set(width, scale, width);
        transform.updateMatrix();
        forest.setMatrixAt(i * 3 + layer, transform.matrix);
        forest.setColorAt(i * 3 + layer, pineColors[layer]);
      }
    }
    this.course.add(forest);
  }

  pop(position, color, count) {
    if (this.reducedMotion) return;
    const geometry = new THREE.BufferGeometry();
    const frame = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    geometry.setAttribute('position', frame);
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({
      color, map: this.mist, size: 0.62, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    points.position.copy(position);
    points.frustumCulled = false;
    const vectors = Array.from({ length: count }, () => vec((Math.random() - 0.5) * 15, (Math.random() - 0.34) * 12, (Math.random() - 0.5) * 12));
    this.scene.add(points);
    this.bursts.push({ points, frame, vectors, life: 0 });
  }

  removeBurst(burst) {
    this.scene.remove(burst.points);
    burst.points.geometry.dispose();
    burst.points.material.dispose();
  }

  effect(event, game) {
    const { type, ring } = event;
    if (type === 'ring') {
      this.pop(vec(ring.x, altitude(ring.distance), -ring.distance), 0xffc076, 38);
      this.shake = Math.max(this.shake, 0.13);
    }
    if (type === 'chute') {
      this.pop(vec(game.x, altitude(game.distance) + 1, -game.distance), 0xe4f7ff, 25);
      this.shake = 0.24;
    }
    if (type === 'crash' || type === 'land') {
      this.pop(vec(game.x, altitude(game.distance), -game.distance), type === 'land' ? 0xffc369 : 0xe1f7ff, 55);
      this.shake = type === 'crash' ? 0.82 : 0.34;
    }
  }

  render(game, dt) {
    if (game.phase !== 'paused') this.time += dt;
    const time = this.time;
    const title = game.phase === 'title';
    const distance = title ? 14 + Math.sin(time * 0.42) * 3 : game.distance;
    const x = title ? Math.sin(time * 1.06) * 0.58 : game.x;
    const height = altitude(distance);
    const bank = title ? Math.sin(time * 1.1) * 0.25 - 0.21 : -game.velocity * 0.025;
    this.chuteOpen += ((game.deployed ? 1 : 0) - this.chuteOpen) * (1 - Math.exp(-dt * 7));
    this.canopy.visible = this.chuteOpen > 0.02;
    this.canopy.scale.setScalar(Math.max(0.02, this.chuteOpen));
    this.player.position.set(x, height + 0.94, -distance);
    this.player.rotation.z = bank;
    this.player.rotation.y = title ? -0.31 + Math.sin(time) * 0.1 : -game.velocity * 0.009;
    this.player.scale.setScalar(title ? 1.27 : 1);
    this.body.rotation.x = -0.82 * (1 - this.chuteOpen);
    this.gates.forEach((gate, i) => {
      gate.visible = game.rings[i].status === 'open' && game.rings[i].distance - distance < 185;
      gate.rotation.z = time * 0.16 + i * 0.16;
    });

    const shake = this.reducedMotion ? 0 : this.shake;
    const camX = title ? -0.9 : x * 0.58;
    this.camera.position.set(
      camX + Math.sin(time * 58) * shake,
      height + (title ? 4.15 : 5.8) + Math.cos(time * 79) * shake,
      -distance + (title ? 8.5 : 10.7),
    );
    this.camera.lookAt(camX * 0.9 + (title ? 1.15 : 0), height - (title ? 10.5 : 12.4), -distance - 26);
    this.shake *= Math.exp(-dt * 9);

    this.shadow.visible = height < 17;
    this.shadow.position.set(x, 0.17, -distance);
    this.shadow.material.opacity = Math.max(0, (1 - height / 17) * 0.48);
    const move = this.reducedMotion ? 0 : time;
    this.flakes.forEach(([u, v, w], i) => {
      this.snowPositions.setXYZ(i, camX + ((u + move * 0.012) % 1 - 0.5) * 72,
        height + ((v - move * 0.018 % 1 + 1) % 1 - 0.5) * 54,
        -distance + 3 - ((w - move * (title ? 0.031 : 0.23) % 1 + 1) % 1) * 100);
    });
    this.snowPositions.needsUpdate = true;
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i];
      burst.life += dt;
      if (burst.life >= 0.8) {
        this.removeBurst(burst);
        this.bursts.splice(i, 1);
        continue;
      }
      burst.points.material.opacity = 1 - burst.life / 0.8;
      burst.vectors.forEach((v, index) => burst.frame.setXYZ(index, v.x * burst.life, v.y * burst.life - 5 * burst.life ** 2, v.z * burst.life));
      burst.frame.needsUpdate = true;
    }
    this.engine.render(this.scene, this.camera);
  }
}
