import * as THREE from '../vendor/three.module.min.js';
import { COLORS, FLIGHT } from './config.js';
import { clamp } from './game.js';

const { sin, cos, PI } = Math;
const TAU = PI * 2;
const lit = (color, options = {}) => new THREE.MeshPhongMaterial({
  color, specular: '#263f50', shininess: 16, ...options,
});
const basic = (color, options = {}) => new THREE.MeshBasicMaterial({ color, ...options });

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function ridgeGeometry(width, height, lean, seed, regular = false) {
  const rng = seeded(seed);
  const slices = regular ? 10 : 12;
  const bands = regular ? 4 : 7;
  const points = [];
  const heights = [];
  const vertices = [];
  const colors = [];
  const snow = new THREE.Color(COLORS.snow);
  const ice = new THREE.Color(COLORS.ice);
  const rock = new THREE.Color(COLORS.rock);
  const tint = new THREE.Color();
  const edges = Array.from({ length: slices }, () => regular ? 0.92 + rng() * 0.14 : 0.64 + rng() * 0.69);
  for (let row = 0; row <= bands; row++) {
    const band = row / bands;
    for (let col = 0; col < slices; col++) {
      const angle = (col + (row % 2) * 0.38) * TAU / slices;
      const radius = width * (regular ? band : band ** 1.22) * edges[col];
      const y = -height * (band + (regular || row === 0 || row === bands ? 0 : (rng() - 0.5) * 0.13));
      points.push([radius * cos(angle) + lean * band, y, radius * sin(angle) * (regular ? 1 : 0.86)]);
      heights.push(band);
    }
  }
  const triangle = (a, b, c) => {
    const band = (heights[a] + heights[b] + heights[c]) / 3;
    const exposed = band > 0.26 && rng() < band * (regular ? 0.54 : 0.87);
    tint.copy(exposed ? rock : snow).lerp(ice, rng() * (exposed ? 0.27 : 0.65));
    for (const index of [a, b, c]) {
      vertices.push(...points[index]);
      colors.push(tint.r, tint.g, tint.b);
    }
  };
  for (let row = 0; row < bands; row++) {
    for (let col = 0; col < slices; col++) {
      const a = row * slices + col;
      const b = row * slices + (col + 1) % slices;
      if (row > 0) triangle(a, b, a + slices);
      triangle(b, b + slices, a + slices);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function createTerrain(scene) {
  const terrain = new THREE.Group();
  scene.add(terrain);
  const rock = lit(0xffffff, { vertexColors: true, side: THREE.DoubleSide, specular: '#12202c' });
  const rng = seeded(93);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 21; i++) {
      const height = 56 + rng() * 155;
      const width = 21 + rng() * 50;
      const x = side * (25 + width * 0.52 + rng() * 49);
      const y = height - 27;
      const z = -168 + i * 12.5 + rng() * 18;
      mesh(terrain, ridgeGeometry(width, height, side * (width * 0.42 + 7), i * 81 + (side + 2) * 19), rock, x, y, z);
    }
  }

  const skyline = new THREE.Group();
  terrain.add(skyline);
  const summits = [
    [-78, 177, -116, 40], [-52, 159, -124, 51], [-24, 167, -138, 46],
    [6, 156, -137, 40], [30, 178, -141, 46], [52, 166, -103, 40], [68, 187, -89, 52],
    [-38, 169, -53, 28], [31, 155, -43, 30], [-31, 124, -31, 24], [31, 113, -19, 27],
  ];
  summits.forEach(([x, y, z, width], i) => {
    mesh(skyline, ridgeGeometry(width, y + 8, Math.sign(x) * width * 0.25, 159 + i * 13),
      rock, x, y, z);
  });

  const snowFade = document.createElement('canvas');
  snowFade.width = snowFade.height = 64;
  const context = snowFade.getContext('2d');
  const falloff = context.createRadialGradient(32, 32, 9, 32, 32, 32);
  falloff.addColorStop(0, '#ffffff');
  falloff.addColorStop(0.53, '#a0a0a0');
  falloff.addColorStop(1, '#000000');
  context.fillStyle = falloff;
  context.fillRect(0, 0, 64, 64);
  const ground = mesh(terrain, new THREE.PlaneGeometry(650, 650),
    lit('#e4f3fa', { alphaMap: new THREE.CanvasTexture(snowFade), transparent: true, depthWrite: false }),
    0, -0.42, 0);
  ground.rotation.x = -PI / 2;
  ground.renderOrder = -1;

  const drifts = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 18),
    basic('#d1e9f6', { transparent: true, opacity: 0.35, depthWrite: false }), 85);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < drifts.count; i++) {
    const x = (rng() - 0.5) * 126;
    const z = (rng() - 0.5) * 155;
    dummy.position.set(x, -0.40 + i * 0.0001, z);
    dummy.rotation.set(-PI / 2, 0, rng() * TAU);
    dummy.scale.set(1.5 + rng() * 5, 0.35 + rng() * 1.2, 1);
    dummy.updateMatrix();
    drifts.setMatrixAt(i, dummy.matrix);
  }
  terrain.add(drifts);

  const pineGeom = new THREE.ConeGeometry(1, 1, 6);
  const trees = new THREE.InstancedMesh(pineGeom, lit('#ffffff'), 390);
  dummy.rotation.set(0, 0, 0);
  const snowColor = new THREE.Color(COLORS.snow);
  const treeColor = new THREE.Color();
  for (let i = 0; i < 130; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * (29 + rng() * 39);
    const z = -138 + rng() * 233;
    const height = 1.25 + rng() * 3.8;
    const rotation = rng() * TAU;
    for (let tier = 0; tier < 3; tier++) {
      const radius = height * (0.31 - 0.065 * tier);
      dummy.position.set(x, height * (0.29 + tier * 0.22), z);
      dummy.scale.set(radius, height * 0.52, radius);
      dummy.rotation.y = rotation;
      dummy.updateMatrix();
      const index = i * 3 + tier;
      trees.setMatrixAt(index, dummy.matrix);
      treeColor.set(COLORS.pine).lerp(snowColor, 0.13 + tier * 0.19 + rng() * 0.19);
      trees.setColorAt(index, treeColor);
    }
  }
  terrain.add(trees);
}

function ribbon(vertices, from, to, width) {
  const x = new THREE.Vector3(width, 0, 0);
  const z = new THREE.Vector3(0, 0, width);
  for (const offset of [x, z]) {
    const a = from.clone().sub(offset);
    const b = from.clone().add(offset);
    const c = to.clone().add(offset);
    const d = to.clone().sub(offset);
    for (const point of [a, b, c, a, c, d]) vertices.push(...point.toArray());
  }
}

function ribbonGeometry(vertices) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  return geometry;
}

function createDiver(scene) {
  const rig = new THREE.Group();
  const body = new THREE.Group();
  const canopy = new THREE.Group();
  scene.add(rig);
  rig.add(body, canopy);
  const sphere = new THREE.SphereGeometry(1, 20, 14);
  const coral = lit(COLORS.coral, { shininess: 39 });
  const white = lit(COLORS.snow, { shininess: 35 });
  const black = lit(COLORS.ink);
  const glass = lit('#16455f', { specular: '#c2efff', shininess: 85 });
  const brass = lit(COLORS.amber, { specular: '#eebb72', shininess: 58 });

  function oval(parent, material, xyz, scale, roll = 0) {
    const item = mesh(parent, sphere, material, ...xyz);
    item.scale.set(...scale);
    item.rotation.z = roll;
    return item;
  }

  oval(body, coral, [0, 0.03, 0], [0.45, 0.65, 0.26]);
  oval(body, black, [0, 0.03, 0.19], [0.34, 0.51, 0.21]);
  oval(body, coral, [0, 0.08, 0.32], [0.27, 0.42, 0.10]);
  mesh(body, new THREE.BoxGeometry(0.41, 0.12, 0.08), white, 0, -0.04, 0.385);
  oval(body, white, [0, 0.72, -0.04], [0.33, 0.34, 0.34]);
  oval(body, glass, [0, 0.76, -0.24], [0.31, 0.19, 0.19]);
  oval(body, brass, [0.235, 0.7, 0.07], [0.10, 0.12, 0.18]);

  const arms = [];
  const legs = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(side * 0.32, 0.36, 0);
    body.add(arm);
    arms.push(arm);
    oval(arm, coral, [side * 0.25, 0, 0], [0.32, 0.128, 0.14]);
    oval(arm, white, [side * 0.48, 0.13, -0.04], [0.15, 0.24, 0.12], side * -0.48);
    oval(arm, black, [side * 0.54, 0.31, -0.06], [0.125, 0.13, 0.115]);
    const leg = new THREE.Group();
    leg.position.set(side * 0.19, -0.44, 0.015);
    body.add(leg);
    legs.push(leg);
    oval(leg, black, [0, -0.23, 0], [0.16, 0.36, 0.17]);
    oval(leg, coral, [0, -0.54, 0.12], [0.14, 0.28, 0.155], side * 0.1);
    oval(leg, black, [0, -0.72, 0.20], [0.15, 0.15, 0.24]);
  }

  const sailPoint = (u, v) => {
    const cell = Math.abs(sin((u + 1) * 5 * PI));
    return new THREE.Vector3(u * 3.7, 2.45 + 1.82 * (1 - u * u) + sin(v * PI) * (0.32 + cell * 0.13),
      (v - 0.5) * (2.13 - 0.55 * u * u) + 0.50 * u * u);
  };
  const sailColors = [coral, coral, white, white, coral, coral, coral, white, white, coral];
  const seams = [];
  for (let cell = 0; cell < 10; cell++) {
    const positions = [];
    const indices = [];
    for (let i = 0; i <= 5; i++) {
      for (let j = 0; j <= 8; j++) {
        positions.push(...sailPoint(-1 + (cell + i / 5) / 5, j / 8).toArray());
        if (i > 0 && j > 0) {
          const a = i * 9 + j;
          indices.push(a, a - 1, a - 10, a, a - 10, a - 9);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const material = sailColors[cell].clone();
    material.side = THREE.DoubleSide;
    mesh(canopy, geometry, material);
    const points = Array.from({ length: 9 }, (_, i) =>
      sailPoint(-1 + cell / 5, i / 8).add(new THREE.Vector3(0, 0.014, 0)));
    for (let i = 1; i < points.length; i++) ribbon(seams, points[i - 1], points[i], 0.012);
  }
  mesh(canopy, ribbonGeometry(seams), basic('#ffe1c9', { side: THREE.DoubleSide }));

  const cables = [];
  for (const side of [-1, 1]) {
    for (const u of [0.23, 0.49, 0.74, 1]) {
      for (const v of [0.06, 0.92]) {
        ribbon(cables, new THREE.Vector3(side * 0.31, 0.39, 0.05), sailPoint(side * u, v), 0.009);
      }
    }
  }
  mesh(canopy, ribbonGeometry(cables), basic('#4e6677', { side: THREE.DoubleSide }));
  return { rig, body, canopy, arms, legs };
}

function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
  gradient.addColorStop(0, '#ffffff');
  gradient.addColorStop(0.22, 'rgba(255,255,255,.72)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function createGate(ring, radius, texture) {
  const gate = new THREE.Group();
  gate.position.set(ring.x, ring.y, ring.z);
  const frame = mesh(gate, new THREE.TorusGeometry(radius, 0.135, 10, 80),
    lit(COLORS.amber, { specular: '#fff0b3', shininess: 70, emissive: '#f98021', emissiveIntensity: 0.22 }));
  frame.rotation.x = -PI / 2;
  const inner = mesh(gate, new THREE.TorusGeometry(radius - 0.22, 0.04, 6, 64), basic('#ffdc91'));
  inner.rotation.x = -PI / 2;
  const outer = mesh(gate, new THREE.RingGeometry(radius, radius + 0.33, 72),
    basic('#ffb953', { transparent: true, opacity: 0.19, side: THREE.DoubleSide, depthWrite: false }));
  outer.rotation.x = -PI / 2;
  const bolt = new THREE.BoxGeometry(0.34, 0.29, 0.48);
  const light = new THREE.SpriteMaterial({ map: texture, color: '#ffad43', opacity: 0.82,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const bracket = lit('#485164', { specular: '#b7d6e9', shininess: 52 });
  for (let i = 0; i < 8; i++) {
    const angle = i * TAU / 8;
    const x = cos(angle) * radius;
    const z = sin(angle) * radius;
    mesh(gate, bolt, bracket, x, 0, z).rotation.y = -angle;
    const lamp = new THREE.Sprite(light);
    lamp.position.set(x, 0.16, z);
    lamp.scale.setScalar(1.50);
    gate.add(lamp);
  }
  gate.userData = { frame, inner, outer, light };
  return gate;
}

function createPad(course) {
  const pad = new THREE.Group();
  pad.position.set(course.target[0], 0, course.target[1]);
  const radius = course.pad;
  const red = lit('#ee503e');
  const white = lit('#f4fcff');
  const black = lit('#243e51');
  mesh(pad, new THREE.CylinderGeometry(radius, radius + 0.35, 0.26, 64), black, 0, -0.19);
  for (const [size, material, height] of [[1, red, -0.055], [0.79, white, -0.045],
    [0.62, red, -0.035], [0.43, white, -0.025], [FLIGHT.bullseye / radius, red, -0.013]]) {
    mesh(pad, new THREE.CircleGeometry(radius * size, 64), material, 0, height).rotation.x = -PI / 2;
  }
  for (let i = 0; i < 8; i++) {
    const angle = i * TAU / 8;
    const x = cos(angle) * (radius + 1.25);
    const z = sin(angle) * (radius + 1.25);
    mesh(pad, new THREE.CylinderGeometry(0.085, 0.11, 0.75, 8), black, x, 0.15, z);
    mesh(pad, new THREE.SphereGeometry(0.14, 8, 6), basic(COLORS.amber), x, 0.57, z);
  }
  for (const side of [-1, 1]) {
    mesh(pad, new THREE.CylinderGeometry(0.05, 0.09, 3.4, 8), black, side * (radius + 2.25), 1.36, -2);
    mesh(pad, new THREE.PlaneGeometry(1.22, 0.63), basic(COLORS.coral, { side: THREE.DoubleSide }),
      side * (radius + 2.25) + 0.57, 2.7, -2);
  }
  return pad;
}

function disposeGroup(group) {
  const geometries = new Set();
  const materials = new Set();
  group.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.material) materials.add(object.material);
  });
  geometries.forEach(item => item.dispose());
  materials.forEach(item => item.dispose());
  group.clear();
}

export function createRenderer(canvas, effects) {
  // Keep the drawing buffer single-sampled for software WebGL at portrait capture sizes.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.22;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.sky);
  new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
    texture.colorSpace = THREE.SRGBColorSpace;
    scene.background = texture;
  });
  scene.fog = new THREE.FogExp2(COLORS.fog, 0.0067);
  scene.add(new THREE.HemisphereLight('#e4f6ff', '#6e96ad', 2.1));
  const sun = new THREE.DirectionalLight('#fff2d5', 2.7);
  sun.position.set(-40, 72, 24);
  scene.add(sun);
  const rim = new THREE.DirectionalLight('#8fdcff', 1.35);
  rim.position.set(27, 12, -45);
  scene.add(rim);

  createTerrain(scene);
  const peakMaterial = lit(0xffffff, { vertexColors: true, side: THREE.DoubleSide, specular: '#12202c' });
  const diver = createDiver(scene);
  const cloud = glowTexture();
  const courseGroup = new THREE.Group();
  scene.add(courseGroup);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.15, 520);
  const eye = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const nextEye = new THREE.Vector3();
  const nextAim = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const size = new THREE.Vector2();

  const shade = mesh(scene, new THREE.PlaneGeometry(9, 9), basic('#274963', {
    transparent: true, opacity: 0.4, alphaMap: cloud, depthWrite: false,
  }), 0, 0.018);
  shade.rotation.x = -PI / 2;

  const rng = seeded(47);
  const flakes = Array.from({ length: 145 }, () => ({
    x: (rng() - 0.5) * 84, y: (rng() - 0.55) * 64, z: (rng() - 0.5) * 56, speed: 0.5 + rng(),
  }));
  const snowBuffer = new THREE.BufferGeometry();
  snowBuffer.setAttribute('position', new THREE.BufferAttribute(new Float32Array(flakes.length * 3), 3));
  const snow = new THREE.Points(snowBuffer, new THREE.PointsMaterial({
    color: '#f3fbff', size: 0.24, map: cloud, transparent: true, opacity: 0.72, depthWrite: false,
  }));
  snow.frustumCulled = false;
  scene.add(snow);

  const sparks = [];
  const sparkGeo = new THREE.OctahedronGeometry(0.15);
  const sparkMaterials = [basic(COLORS.amber), basic(COLORS.coral), basic(COLORS.frost), basic(COLORS.snow)];
  const sparkMeshes = Array.from({ length: 96 }, () => {
    const object = mesh(scene, sparkGeo, sparkMaterials[0]);
    object.visible = false;
    return object;
  });
  const popups = [];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let time = 0;
  let shake = 0;
  let deploy = 0;
  let gates = [];
  let lastCourse;
  let lastTitle;
  let lastElapsed = 0;
  let canvasWidth = 0;
  let canvasHeight = 0;
  let pixelRatio = 0;
  let ready = false;

  function setCourse(course) {
    disposeGroup(courseGroup);
    gates = course.rings.map(ring => createGate(ring, course.radius, cloud));
    courseGroup.add(...gates, createPad(course));
    course.peaks.forEach((peak, i) => {
      const material = peakMaterial.clone();
      mesh(courseGroup, ridgeGeometry(peak.width, 32, Math.sign(peak.x) * 14.4, 77 + i, true),
        material, peak.x, peak.y, peak.z);
    });
    lastCourse = course;
  }

  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio || 1, 1.65, Math.sqrt(1050000 / (width * height)));
    if (canvasWidth === width && canvasHeight === height && ratio === pixelRatio) return;
    renderer.setDrawingBufferSize(width, height, ratio);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    canvasWidth = width;
    canvasHeight = height;
    pixelRatio = ratio;
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  function pointOnScreen(x, y, z) {
    renderer.getSize(size);
    projected.set(x, y, z).project(camera);
    return { x: (projected.x + 1) * size.x / 2, y: (1 - projected.y) * size.y / 2, visible: Math.abs(projected.z) <= 1 };
  }

  function event(effect) {
    if (effect.type === 'jump') {
      deploy = shake = 0;
      sparks.length = 0;
      popups.splice(0).forEach(popup => popup.label.remove());
      return;
    }
    if (!['ring', 'miss', 'crash', 'land', 'chute'].includes(effect.type)) return;
    const burst = effect.type === 'miss' ? 0 : effect.type === 'ring' ? 25 : 36;
    if (burst) shake = reduced ? 0 : effect.type === 'crash' || effect.type === 'land' ? 0.55 : 0.19;
    for (let i = 0; i < burst; i++) {
      const angle = rng() * TAU;
      const speed = 2 + rng() * 7;
      sparks.push({
        x: effect.x, y: effect.y + 0.7, z: effect.z, life: 0.45 + rng() * 0.55,
        vx: cos(angle) * speed, vz: sin(angle) * speed, vy: rng() * 7 - 2,
        color: effect.type === 'crash' ? i % 2 : i % 4,
      });
    }
    if (sparks.length > sparkMeshes.length) sparks.splice(0, sparks.length - sparkMeshes.length);

    const label = document.createElement('span');
    label.className = 'flight-pop ' + effect.type;
    if (effect.points) label.textContent = `+${effect.points}${effect.combo > 1 ? '  /  ×' + effect.combo : ''}`;
    else if (effect.type === 'chute') label.textContent = 'CHUTE OPEN';
    else if (effect.type === 'miss') label.textContent = 'MISSED';
    else return;
    effects.append(label);
    popups.push({ label, age: 0, x: effect.x, y: effect.y + 1, z: effect.z });
  }

  function render(game, dt) {
    time += dt;
    const title = game.phase === 'title';
    if (!lastCourse) {
      setCourse(game.course);
      // Wait for parallel shader compilation before drawing the first frame.
      renderer.compileAsync(scene, camera).then(() => { ready = true; });
    }
    if (!ready) return;
    if (game.course !== lastCourse) setCourse(game.course);
    const p = game.player;
    const x = title ? sin(time * 0.63) * 2.5 : p.x;
    const y = title ? 146 + sin(time * 1.1) * 0.42 : p.y;
    const z = title ? -1 : p.z;
    const grounded = !title && game.chute && y < 0.1;
    const showChute = title || (game.chute && y > 0.05);
    deploy = THREE.MathUtils.damp(deploy, showChute ? 1 : 0, 7, dt);
    diver.rig.position.set(x, y + (game.chute ? 1.15 : 0.1), z);
    diver.rig.rotation.set(0, title ? -0.34 + sin(time * 0.53) * 0.12 : -p.vx * 0.018,
      title ? sin(time * 0.8) * 0.10 : -p.vx * 0.021);
    diver.rig.scale.setScalar(title ? 1.33 : 1);
    diver.body.rotation.x = grounded || showChute ? 0.18 : -1.13 + p.vz * 0.017;
    for (const [i, side] of [-1, 1].entries()) {
      diver.arms[i].rotation.z = side * (showChute ? 1.05 : -0.22 + sin(time * 4 + i) * 0.08);
      diver.legs[i].rotation.z = side * (showChute ? 0.12 : 0.5);
      diver.legs[i].rotation.x = showChute ? sin(time * 2 + i) * 0.16 : 0.38;
    }
    diver.canopy.visible = showChute && deploy > 0.02;
    diver.canopy.scale.set(deploy, Math.max(0.18, deploy), deploy);
    diver.canopy.rotation.z = sin(time * 1.3) * 0.035;
    shade.visible = !title && y < 22;
    shade.position.set(x, 0.018, z);
    shade.material.opacity = clamp((24 - y) / 24, 0, 1) * 0.47;

    courseGroup.visible = !title;
    gates.forEach((gate, i) => {
      gate.visible = i >= game.cursor;
      const active = i === game.cursor;
      gate.userData.frame.material.emissiveIntensity = active ? 0.69 + sin(time * 5) * 0.19 : 0.16;
      gate.userData.light.opacity = active ? 0.86 : 0.43;
      gate.userData.outer.material.opacity = active ? 0.27 : 0.10;
    });

    const nearGround = !title && game.chute;
    const cameraX = title ? 10.8 : x * 0.72;
    const widthCompensation = clamp(0.53 / camera.aspect, 1, 1.35);
    nextEye.set(cameraX, y + (title ? 6.3 : nearGround ? 14 : 12.5),
      (title ? z : z * 0.77) + (title ? 26 : nearGround ? 21 : 19) * widthCompensation);
    nextAim.set(title ? 0 : x * 0.45, y - (title ? 0.2 : nearGround ? 4.8 : 8.3), title ? -6 : z * 0.45 - 4);
    if (lastTitle !== title || game.elapsed < lastElapsed) {
      eye.copy(nextEye);
      aim.copy(nextAim);
    } else {
      eye.lerp(nextEye, 1 - Math.exp(-dt * 6));
      aim.lerp(nextAim, 1 - Math.exp(-dt * 6.5));
    }
    lastElapsed = game.elapsed;
    lastTitle = title;
    shake *= Math.exp(-dt * 7);
    camera.position.copy(eye);
    camera.position.x += sin(time * 115) * shake;
    camera.position.y += cos(time * 91) * shake;
    camera.lookAt(aim);
    camera.updateMatrixWorld();

    const snowPositions = snowBuffer.attributes.position;
    flakes.forEach((flake, i) => {
      const lift = (flake.y + 40 + time * flake.speed * (showChute ? 2.5 : 8.5)) % 68 - 36;
      snowPositions.setXYZ(i, x + flake.x + sin(time + i) * 1.7, y + lift, z + flake.z);
    });
    snowPositions.needsUpdate = true;

    for (let i = sparks.length - 1; i >= 0; i--) {
      const spark = sparks[i];
      spark.life -= dt;
      if (spark.life <= 0) { sparks.splice(i, 1); continue; }
      spark.vy -= dt * 7;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.z += spark.vz * dt;
    }
    sparkMeshes.forEach((object, i) => {
      const spark = sparks[i];
      object.visible = Boolean(spark);
      if (spark) {
        object.material = sparkMaterials[spark.color];
        object.position.set(spark.x, spark.y, spark.z);
        object.scale.setScalar(Math.min(1, spark.life * 4));
        object.rotation.set(time * 3 + i, time * 5, i);
      }
    });
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.age += dt;
      if (popup.age >= 1.25) {
        popup.label.remove();
        popups.splice(i, 1);
        continue;
      }
      const point = pointOnScreen(popup.x, popup.y, popup.z);
      popup.label.style.transform = `translate(${point.x}px, ${point.y - 28 - popup.age * 30}px) translateX(-50%)`;
      popup.label.style.opacity = point.visible ? Math.min(1, (1.25 - popup.age) * 4) : 0;
    }
    renderer.render(scene, camera);
  }

  return { render, event, pointOnScreen };
}
