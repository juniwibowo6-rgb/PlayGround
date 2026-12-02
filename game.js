import * as THREE from './vendor/three.module.js';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';

/* Nestbound — a pocket-sized pond brawl.
   Every model is procedural, so the pond boots instantly. The other
   players are pond AI with personalities, guards, raiders and flockmates. */

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const dist2D = (a, b) => Math.hypot(a.x - b.x, (a.z ?? a.y) - (b.z ?? b.y));
const damp = (current, target, speed, dt) => lerp(current, target, 1 - Math.exp(-speed * dt));
const UP = new THREE.Vector3(0, 1, 0);

const canvas = $('pond');

const state = {
  resources: { reed: 12, pebble: 8, feather: 3 },
  nestLevel: 1,
  nestHealth: 100,
  nestMax: 100,
  rivalHealth: 160,
  rivalMax: 160,
  teammates: [],
  styleIndex: 0,
  sound: true,
  ended: false,
  won: false,
  shake: 0,
  peckDamage: 13,
  peckCooldown: 0,
  raidTimer: 19,
  playTime: 0,
  lastThornHint: -10,
};

const UPGRADES = {
  1: { reed: 10, pebble: 6, feather: 0, name: 'Woven retreat', detail: 'Pebbled rim & feather crown', preview: '🪺' },
  2: { reed: 18, pebble: 12, feather: 4, name: 'Reed palace', detail: 'Lantern-lit and legendary', preview: '🏡' },
  3: null,
};

const STYLES = [
  { color: 0xf2c56b, accent: 0xe7a94f, label: 'SUNNY' },
  { color: 0xe8e2d5, accent: 0xd2c5ac, label: 'IVORY' },
  { color: 0xd88b72, accent: 0xb85f53, label: 'CORAL' },
  { color: 0x91bba0, accent: 0x659684, label: 'MINT' },
  { color: 0xb397d3, accent: 0x896cb8, label: 'LILAC' },
];

const TEAM_DEFS = [
  { name: 'Pip', color: 0xb397d3, accent: 0x896cb8 },
  { name: 'Juniper', color: 0x91bba0, accent: 0x659684 },
];

/* ------------------------------------------------------------------ */
/* Renderer & stage                                                    */
/* ------------------------------------------------------------------ */
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a2630);
scene.fog = new THREE.FogExp2(0x0c2b31, 0.015);

const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 120);
const CAM_TARGET = new THREE.Vector3(0.4, 0.2, 0.1);
const clock = new THREE.Clock();

const hemi = new THREE.HemisphereLight(0xd7f2d8, 0x173a36, 2.15);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffe0ac, 3.1);
sun.position.set(-13, 22, 9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -20;
sun.shadow.camera.right = 20;
sun.shadow.camera.top = 20;
sun.shadow.camera.bottom = -20;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 55;
sun.shadow.bias = -0.0009;
sun.shadow.normalBias = 0.04;
scene.add(sun);

const rim = new THREE.DirectionalLight(0x79d6bc, 1.1);
rim.position.set(15, 9, -16);
scene.add(rim);

const warmFill = new THREE.PointLight(0xffc77e, 18, 14, 2);
warmFill.position.set(-4.6, 2.5, 4.3);
scene.add(warmFill);

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */
const mats = {};
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!mats[key]) mats[key] = new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.02, ...opts });
  return mats[key];
}
function basicMat(color, opacity = 1) {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1 });
}
function mesh(geo, material, pos, scale, parent) {
  const m = new THREE.Mesh(geo, material);
  if (pos) m.position.set(...pos);
  if (scale) m.scale.set(...scale);
  m.castShadow = true;
  m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}
function radialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, inner);
  g.addColorStop(0.45, inner.replace(/[\d.]+\)$/, '0.5)'));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const glowTex = radialTexture('rgba(255,250,208,1)', 'rgba(255,220,130,0)');
const whiteGlowTex = radialTexture('rgba(220,255,218,0.9)', 'rgba(150,255,200,0)');
const shadowTex = radialTexture('rgba(3,20,22,0.62)', 'rgba(3,20,22,0)');
const staticRoots = [];

function addShadowBlob(parent, x, y, z, sx, sz, opacity = 0.55) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: shadowTex, transparent: true, opacity, depthWrite: false, color: 0x062523,
  }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  m.scale.set(sx, sz, 1);
  m.renderOrder = 1;
  parent.add(m);
  return m;
}

// Batch hundreds of static shoreline/reeds/tree meshes into a few draw calls.
function mergeStaticRoots() {
  const buckets = new Map();
  for (const root of staticRoots) {
    root.updateWorldMatrix(true, true);
    root.traverse((node) => {
      if (!node.isMesh || !node.material) return;
      let geo = node.geometry.clone();
      geo.applyMatrix4(node.matrixWorld);
      if (geo.index) geo = geo.toNonIndexed();
      geo.clearGroups();
      const key = `${node.material.uuid}|${node.castShadow}|${node.receiveShadow}`;
      if (!buckets.has(key)) {
        buckets.set(key, { material: node.material, cast: node.castShadow, receive: node.receiveShadow, geos: [] });
      }
      buckets.get(key).geos.push(geo);
    });
  }
  for (const bucket of buckets.values()) {
    const merged = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
    if (!merged) continue;
    const batch = new THREE.Mesh(merged, bucket.material);
    // The merged scenery is decorative; skipping its shadow pass keeps the
    // pond smooth on phones while contact shadows still ground the actors.
    batch.castShadow = false;
    batch.receiveShadow = bucket.receive;
    batch.matrixAutoUpdate = false;
    scene.add(batch);
    for (const geo of bucket.geos) if (geo !== merged) geo.dispose();
  }
  for (const root of staticRoots) root.parent?.remove(root);
  staticRoots.length = 0;
}

// Merge one animated prop's child meshes in local space (resources, lily pads).
function mergeGroupByMaterial(group) {
  group.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map();
  const remove = [];
  group.traverse((node) => {
    if (!node.isMesh || !node.material || node.userData.noMerge || node === group) return;
    let geo = node.geometry.clone();
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, node.matrixWorld));
    if (geo.index) geo = geo.toNonIndexed();
    geo.clearGroups();
    const key = `${node.material.uuid}|${node.castShadow}|${node.receiveShadow}`;
    if (!buckets.has(key)) {
      buckets.set(key, { material: node.material, cast: node.castShadow, receive: node.receiveShadow, geos: [] });
    }
    buckets.get(key).geos.push(geo);
    remove.push(node);
  });
  for (const node of remove) node.parent?.remove(node);
  for (const bucket of buckets.values()) {
    const merged = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
    if (!merged) continue;
    const batch = new THREE.Mesh(merged, bucket.material);
    batch.castShadow = bucket.cast;
    batch.receiveShadow = bucket.receive;
    group.add(batch);
    for (const geo of bucket.geos) if (geo !== merged) geo.dispose();
  }
}

/* ------------------------------------------------------------------ */
/* Pond water — hand-tuned shader like a warm, glassy lagoon           */
/* ------------------------------------------------------------------ */
const waterUniforms = {
  uTime: { value: 0 },
  uDeep: { value: new THREE.Color(0x115c66) },
  uShallow: { value: new THREE.Color(0x63c0a8) },
  uFoam: { value: new THREE.Color(0xd6ecc4) },
};
const waterMat = new THREE.ShaderMaterial({
  uniforms: waterUniforms,
  transparent: true,
  side: THREE.DoubleSide,
  vertexShader: `
    uniform float uTime;
    varying vec2 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = uv;
      vec3 p = position;
      float wave = sin(p.x * 1.35 + uTime * 1.3) * 0.055
                 + sin(p.z * 1.8 - uTime * 1.05) * 0.045
                 + sin((p.x + p.z) * 2.6 + uTime * 0.8) * 0.018;
      p.y += wave;
      vec4 world = modelMatrix * vec4(p, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uDeep;
    uniform vec3 uShallow;
    uniform vec3 uFoam;
    varying vec2 vUv;
    varying vec3 vWorld;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main() {
      vec2 uv = vUv;
      float d = length(uv - 0.5) * 2.0;
      float n1 = sin(uv.x * 74.0 + uTime * 1.4 + sin(uv.y * 33.0 + uTime) * 2.2);
      float n2 = sin(uv.y * 61.0 - uTime * 1.1 + cos(uv.x * 27.0 - uTime * 0.7) * 2.0);
      float ripples = n1 * n2 * 0.5 + 0.5;
      float sparkle = smoothstep(0.86, 1.0, ripples);
      float caustic = pow(abs(sin(uv.x * 31.0 + uTime * 0.33 + sin(uv.y * 14.0)) * sin(uv.y * 24.0 - uTime * 0.27)), 4.0);
      vec3 col = mix(uShallow, uDeep, smoothstep(0.08, 0.92, d));
      col = mix(col, uShallow * 1.16, smoothstep(0.22, 0.0, d) * 0.3);
      col += vec3(0.25, 0.31, 0.13) * caustic * 0.42;
      col += vec3(0.15, 0.15, 0.08) * (n1 + n2) * 0.035;
      col += uFoam * sparkle * 0.16;
      float edge = smoothstep(0.80, 0.985, d);
      col = mix(col, vec3(0.63, 0.78, 0.58), edge * 0.27);
      float grain = hash(uv * 880.0) - 0.5;
      col += grain * 0.016;
      gl_FragColor = vec4(col, 0.965);
    }`,
});
const water = new THREE.Mesh(new THREE.CircleGeometry(10.7, 128), waterMat);
water.rotation.x = -Math.PI / 2;
water.position.y = 0.0;
water.receiveShadow = false;
scene.add(water);

/* pond bed visible through the water at the rim */
const bed = new THREE.Mesh(
  new THREE.CircleGeometry(10.95, 64),
  mat(0x15433f, { roughness: 1 })
);
bed.rotation.x = -Math.PI / 2;
bed.position.y = -0.38;
scene.add(bed);

/* large ground beneath everything so the horizon reads as a marsh */
const ground = new THREE.Mesh(new THREE.CircleGeometry(42, 64), mat(0x204b3b, { roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.72;
ground.receiveShadow = true;
scene.add(ground);

/* ------------------------------------------------------------------ */
/* Shoreline, grass and rocks                                          */
/* ------------------------------------------------------------------ */
const shore = new THREE.Group();
scene.add(shore);

for (let i = 0; i < 42; i++) {
  const a = (i / 42) * Math.PI * 2 + rand(-0.04, 0.04);
  const r = 10.45 + rand(0.1, 0.75);
  const blob = mesh(
    new THREE.SphereGeometry(1, 9, 6),
    mat(i % 4 === 0 ? 0x8d8f61 : i % 3 === 0 ? 0xa3a172 : 0x778b62),
    [Math.cos(a) * r, rand(-0.16, 0.04), Math.sin(a) * r],
    [rand(1.2, 2.1), rand(0.19, 0.42), rand(0.8, 1.45)],
    shore
  );
  blob.rotation.y = rand(0, Math.PI);
}
for (let i = 0; i < 34; i++) {
  const a = (i / 34) * Math.PI * 2 + rand(-0.06, 0.06);
  const r = 12.1 + rand(0.3, 1.1);
  const blob = mesh(
    new THREE.SphereGeometry(1, 8, 6),
    mat(i % 3 === 0 ? 0x3e6a48 : i % 3 === 1 ? 0x315c42 : 0x4b7751),
    [Math.cos(a) * r, rand(0.0, 0.3), Math.sin(a) * r],
    [rand(1.8, 3), rand(0.32, 0.72), rand(1.4, 2.3)],
    shore
  );
  blob.rotation.y = rand(0, Math.PI);
}

/* rocks and grass tufts on the bank */
const rockGeo = new THREE.DodecahedronGeometry(0.5, 0);
const grassMat = mat(0x568659, { roughness: 0.9 });
for (let i = 0; i < 24; i++) {
  const a = (i / 24) * Math.PI * 2 + rand(-0.1, 0.1);
  const r = rand(10.1, 12.5);
  const rock = mesh(rockGeo, mat(i % 2 ? 0x768078 : 0x68746c), [Math.cos(a) * r, 0.2, Math.sin(a) * r], [rand(0.4, 1.1), rand(0.3, 0.75), rand(0.4, 0.9)], shore);
  rock.rotation.set(rand(0, 1), rand(0, 3), rand(0, 1));
}
for (let i = 0; i < 68; i++) {
  const a = (i / 68) * Math.PI * 2 + rand(-0.12, 0.12);
  const r = rand(11.0, 13.4);
  const tuft = new THREE.Group();
  tuft.position.set(Math.cos(a) * r, 0.18, Math.sin(a) * r);
  for (let j = 0; j < 3; j++) {
    const blade = mesh(new THREE.ConeGeometry(0.07, rand(0.55, 1.0), 4), grassMat, [rand(-0.15, 0.15), 0.3, rand(-0.15, 0.15)], null, tuft);
    blade.rotation.z = rand(-0.45, 0.45);
    blade.rotation.x = rand(-0.3, 0.3);
  }
  shore.add(tuft);
}

/* shoreline pebbles get a little warmth */
for (let i = 0; i < 18; i++) {
  const a = rand(0, Math.PI * 2);
  const r = rand(10.2, 11.2);
  mesh(new THREE.DodecahedronGeometry(rand(0.09, 0.24), 0), mat(0xd6c39a), [Math.cos(a) * r, 0.08, Math.sin(a) * r], null, shore);
}
staticRoots.push(shore);

/* ------------------------------------------------------------------ */
/* Trees, reeds, flowers, lily pads                                    */
/* ------------------------------------------------------------------ */
function createTree(x, z, s = 1, palette = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0.1, z);
  g.scale.setScalar(s);
  const trunkMat = mat(palette ? 0x5b4735 : 0x6a513d, { roughness: 0.95 });
  const leafColors = palette ? [0x3f7650, 0x4d8958, 0x5c9862] : [0x4d8151, 0x5a9259, 0x6ca263];
  const trunk = mesh(new THREE.CylinderGeometry(0.24, 0.4, 3.2, 7), trunkMat, [0, 1.2, 0], null, g);
  trunk.rotation.z = rand(-0.08, 0.08);
  const crown = new THREE.Group();
  crown.position.y = 3.1;
  g.add(crown);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rand(-0.4, 0.4);
    const blob = mesh(
      new THREE.IcosahedronGeometry(rand(0.85, 1.25), 1),
      mat(leafColors[i % 3], { roughness: 0.88 }),
      [Math.cos(a) * rand(0.3, 0.95), rand(-0.2, 0.7), Math.sin(a) * rand(0.3, 0.95)],
      null,
      crown
    );
    blob.rotation.set(rand(0, 1), rand(0, 3), rand(0, 1));
  }
  mesh(new THREE.IcosahedronGeometry(1.15, 1), mat(leafColors[2]), [0, 0.45, 0], [1, 0.85, 1], crown);
  scene.add(g);
  staticRoots.push(g);
  return g;
}

createTree(-13.8, -6.5, 1.25, 0);
createTree(-12.2, -11.0, 1.0, 1);
createTree(-6.8, -14.0, 1.35, 0);
createTree(2.4, -15.2, 1.1, 0);
createTree(10.5, -12.0, 1.2, 1);
createTree(14.2, -3.5, 0.9, 0);
createTree(13.4, 8.0, 1.05, 1);
createTree(-14.5, 6.0, 0.8, 0);

/* willow curtain behind the rival nest */
function createWillow(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  mesh(new THREE.CylinderGeometry(0.3, 0.55, 5, 7), mat(0x664c39), [0, 1.9, 0], [1, 1, 1], g);
  const crown = new THREE.Group();
  crown.position.y = 4.4;
  g.add(crown);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const leaf = mesh(new THREE.IcosahedronGeometry(rand(0.75, 1.1), 1), mat(i % 2 ? 0x5f8d56 : 0x739b60), [Math.cos(a) * 1.6, rand(-0.3, 0.5), Math.sin(a) * 1.6], null, crown);
    leaf.scale.y = rand(0.65, 1.2);
  }
  const strandMat = mat(0x5f8b58, { roughness: 0.9 });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const len = rand(1.4, 2.8);
    const strand = mesh(new THREE.CylinderGeometry(0.02, 0.055, len, 4), strandMat, [Math.cos(a) * rand(1.2, 2.3), 4.1 - len / 2, Math.sin(a) * rand(1.2, 2.3)], null, g);
    strand.rotation.z = rand(-0.25, 0.25);
    strand.rotation.x = rand(-0.2, 0.2);
  }
  scene.add(g);
  staticRoots.push(g);
}
createWillow(-9.6, -10.4);

function createReedCluster(x, z, s = 1, collectible = false) {
  const g = new THREE.Group();
  g.position.set(x, 0.04, z);
  g.scale.setScalar(s);
  const stemMat = mat(0x6d9b55, { roughness: 0.9 });
  const headMat = mat(0x9a7450, { roughness: 0.95 });
  const n = collectible ? 5 : Math.floor(rand(3, 6));
  for (let i = 0; i < n; i++) {
    const h = rand(0.75, 1.6);
    const stem = mesh(new THREE.CylinderGeometry(0.018, 0.026, h, 4), stemMat, [rand(-0.25, 0.25), h / 2, rand(-0.25, 0.25)], null, g);
    stem.rotation.z = rand(-0.16, 0.16);
    const head = mesh(new THREE.CapsuleGeometry(0.06, 0.3, 2, 6), headMat, [stem.position.x, h + 0.1, stem.position.z], null, g);
    head.rotation.z = stem.rotation.z;
  }
  const leafMat = mat(0x84b668, { side: THREE.DoubleSide, roughness: 0.8 });
  for (let i = 0; i < 3; i++) {
    const leaf = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.9), leafMat);
    leaf.position.set(rand(-0.2, 0.2), 0.5, rand(-0.2, 0.2));
    leaf.rotation.set(rand(-0.3, 0.3), rand(0, 3), rand(-0.5, 0.5));
    g.add(leaf);
  }
  scene.add(g);
  staticRoots.push(g);
  return g;
}
for (let i = 0; i < 22; i++) {
  const a = rand(0, Math.PI * 2);
  const r = rand(9.4, 12.8);
  createReedCluster(Math.cos(a) * r, Math.sin(a) * r, rand(0.8, 1.4));
}

/* lily pads */
function createLilyPad(x, z, s = 1, flower = false, tone = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0.07, z);
  g.rotation.y = rand(0, Math.PI * 2);
  g.scale.setScalar(s);
  const padMat = mat(tone ? 0x4f8d55 : 0x5e9b5b, { side: THREE.DoubleSide, roughness: 0.7 });
  const pad = new THREE.Mesh(new THREE.CircleGeometry(0.44, 22), padMat);
  pad.rotation.x = -Math.PI / 2;
  pad.receiveShadow = true;
  g.add(pad);
  const notch = new THREE.Mesh(new THREE.CircleGeometry(0.45, 5, 0, 0.46), mat(0x2e6d49, { side: THREE.DoubleSide }));
  notch.rotation.x = -Math.PI / 2;
  notch.position.y = 0.006;
  g.add(notch);
  if (flower) {
    const stem = mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.28, 4), mat(0x5a8a4c), [0, 0.14, 0], null, g);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const petal = mesh(new THREE.SphereGeometry(0.1, 7, 5), mat(0xf5d9d0, { roughness: 0.6 }), [Math.cos(a) * 0.11, 0.3, Math.sin(a) * 0.11], [1, 0.45, 1.5], g);
      petal.rotation.y = -a;
      petal.rotation.z = 0.25;
    }
    mesh(new THREE.SphereGeometry(0.07, 8, 6), mat(0xf1c85b, { emissive: 0x5d4408, emissiveIntensity: 0.4 }), [0, 0.33, 0], null, g);
  }
  scene.add(g);
  mergeGroupByMaterial(g);
  return g;
}
const pads = [];
for (let i = 0; i < 18; i++) {
  const a = rand(0, Math.PI * 2);
  const r = rand(2.3, 9.2);
  const g = createLilyPad(Math.cos(a) * r, Math.sin(a) * r, rand(0.65, 1.25), i % 5 === 0, i % 3);
  g.userData.phase = rand(0, 6.28);
  pads.push(g);
}

/* tiny floating petals and marsh flowers */
const petalGeo = new THREE.SphereGeometry(0.06, 6, 4);
for (let i = 0; i < 24; i++) {
  const a = rand(0, Math.PI * 2);
  const r = rand(3.5, 9.5);
  const petal = mesh(petalGeo, mat(i % 3 === 0 ? 0xf3cfc2 : i % 3 === 1 ? 0xf1e2ad : 0xd8e3bd), [Math.cos(a) * r, 0.1, Math.sin(a) * r], [1, 0.25, 1.4], scene);
  staticRoots.push(petal);
}

/* a tiny weathered jetty on the far bank */
const dock = new THREE.Group();
dock.position.set(6.8, 0.1, -9.1);
dock.rotation.y = 0.55;
for (let i = 0; i < 7; i++) {
  mesh(new THREE.BoxGeometry(0.38, 0.1, 1.7), mat(i % 2 ? 0x8a6b4e : 0x967454), [i * 0.36 - 1.1, 0.05, 0], null, dock);
}
for (const x of [-1.2, 1.2]) {
  mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.2, 6), mat(0x624b37), [x, -0.3, 0.62], null, dock);
  mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.2, 6), mat(0x624b37), [x, -0.3, -0.62], null, dock);
}
scene.add(dock);
staticRoots.push(dock);

/* fireflies / pollen motes */
const moteCount = 90;
const moteGeo = new THREE.BufferGeometry();
const motePos = new Float32Array(moteCount * 3);
for (let i = 0; i < moteCount; i++) {
  const a = rand(0, Math.PI * 2);
  const r = rand(2, 15);
  motePos[i * 3] = Math.cos(a) * r;
  motePos[i * 3 + 1] = rand(0.7, 6);
  motePos[i * 3 + 2] = Math.sin(a) * r;
}
moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({
  color: 0xffe9ad, size: 0.12, map: glowTex, transparent: true, opacity: 0.75,
  blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
}));
scene.add(motes);

/* ------------------------------------------------------------------ */
/* Juice: ripples, sparkles, floating text                             */
/* ------------------------------------------------------------------ */
const rippleRingGeo = new THREE.RingGeometry(0.5, 0.56, 28);
const ripples = [];
function spawnRipple(x, z, color = 0xc6e7cf, size = 1, life = 1.1) {
  let r = ripples.find((item) => !item.alive);
  if (!r) {
    const m = new THREE.Mesh(rippleRingGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
    }));
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = 2;
    scene.add(m);
    r = { mesh: m, alive: false };
    ripples.push(r);
  }
  r.mesh.material.color.set(color);
  r.mesh.position.set(x, 0.045, z);
  r.mesh.scale.setScalar(0.25 * size);
  r.life = r.maxLife = life;
  r.size = size;
  r.mesh.visible = true;
  r.alive = true;
}

const particles = [];
const particleGeo = new THREE.SphereGeometry(0.07, 6, 4);
function spawnBurst(pos, color, count = 10, power = 2.4, y = 0.45) {
  for (let i = 0; i < count; i++) {
    let p = particles.find((item) => !item.alive);
    if (!p) {
      if (particles.length > 120) break;
      const m = new THREE.Mesh(particleGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 }));
      scene.add(m);
      p = { mesh: m, alive: false };
      particles.push(p);
    }
    p.mesh.material.color.set(color);
    p.mesh.visible = true;
    p.mesh.position.set(pos.x + rand(-0.25, 0.25), pos.y + y + rand(-0.1, 0.25), pos.z + rand(-0.25, 0.25));
    p.mesh.scale.setScalar(rand(0.5, 1.4));
    p.vel = new THREE.Vector3(rand(-1, 1) * power, rand(1.1, 2.5), rand(-1, 1) * power);
    p.life = p.maxLife = rand(0.45, 0.95);
    p.alive = true;
  }
}

const floatTexts = [];
function floatingText(position, text, color = '#f7e8aa', size = 1) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const ctx = c.getContext('2d');
  ctx.font = '800 52px "DM Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(10,38,38,0.9)';
  ctx.strokeText(text, 128, 48);
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 48);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sprite.position.copy(position);
  sprite.position.y += 1.1;
  sprite.scale.set(2.1 * size, 0.8 * size, 1);
  sprite.renderOrder = 20;
  scene.add(sprite);
  floatTexts.push({ sprite, life: 1.2, maxLife: 1.2 });
}

function updateEffects(dt) {
  for (const r of ripples) {
    if (!r.alive) continue;
    r.life -= dt;
    if (r.life <= 0) { r.alive = false; r.mesh.visible = false; continue; }
    const t = 1 - r.life / r.maxLife;
    r.mesh.scale.setScalar((0.3 + t * 2.2) * r.size);
    r.mesh.material.opacity = (1 - t) * 0.48;
  }
  for (const p of particles) {
    if (!p.alive) continue;
    p.life -= dt;
    if (p.life <= 0) { p.alive = false; p.mesh.visible = false; continue; }
    p.vel.y -= 4.5 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.material.opacity = clamp(p.life / p.maxLife, 0, 1);
    p.mesh.scale.multiplyScalar(1 - dt * 0.8);
  }
  for (let i = floatTexts.length - 1; i >= 0; i--) {
    const f = floatTexts[i];
    f.life -= dt;
    f.sprite.position.y += dt * 1.35;
    f.sprite.material.opacity = clamp(f.life / f.maxLife, 0, 1);
    if (f.life <= 0) {
      scene.remove(f.sprite);
      f.sprite.material.map.dispose();
      f.sprite.material.dispose();
      floatTexts.splice(i, 1);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Cute low-poly ducks                                                 */
/* ------------------------------------------------------------------ */
const shadowBlobGeo = new THREE.PlaneGeometry(1, 1);

function createDuck({ name, color, accent, scale = 1, player = false, labelColor = '#f8efce', role = 'npc' }) {
  const group = new THREE.Group();
  const bobNode = new THREE.Group();
  group.add(bobNode);

  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.0 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.68 });
  const creamMat = mat(0xf5e8cb, { roughness: 0.7 });
  const beakMat = mat(0xef9a42, { roughness: 0.5 });
  const eyeMat = mat(0x172225, { roughness: 0.35 });
  const footMat = mat(0xd97c34, { roughness: 0.6 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 22, 15), bodyMat);
  body.scale.set(0.94, 0.72, 1.24);
  body.position.set(0, 0.42, -0.02);
  body.castShadow = true;
  bobNode.add(body);

  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.41, 18, 12), creamMat);
  chest.scale.set(0.82, 0.62, 0.7);
  chest.position.set(0, 0.43, 0.36);
  bobNode.add(chest);

  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.56, 7), accentMat);
  tail.rotation.x = -Math.PI / 2;
  tail.rotation.z = 0.2;
  tail.position.set(0, 0.52, -0.8);
  bobNode.add(tail);

  const neck = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.25, 4, 10), bodyMat);
  neck.position.set(0, 0.65, 0.34);
  neck.rotation.x = -0.24;
  bobNode.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.35, 20, 14), bodyMat);
  head.position.set(0, 0.9, 0.48);
  head.castShadow = true;
  bobNode.add(head);

  const cheekL = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), creamMat);
  cheekL.scale.set(0.8, 0.55, 0.45);
  cheekL.position.set(-0.24, 0.84, 0.71);
  bobNode.add(cheekL);
  const cheekR = cheekL.clone();
  cheekR.position.x *= -1;
  bobNode.add(cheekR);

  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.42, 8), beakMat);
  beak.rotation.x = Math.PI / 2;
  beak.scale.set(1.1, 0.7, 1);
  beak.position.set(0, 0.83, 0.92);
  bobNode.add(beak);

  const eyeGeo = new THREE.SphereGeometry(0.057, 8, 6);
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
  eyeL.position.set(-0.17, 0.98, 0.72);
  bobNode.add(eyeL);
  const eyeR = eyeL.clone();
  eyeR.position.x = 0.17;
  bobNode.add(eyeR);
  const glintGeo = new THREE.SphereGeometry(0.02, 6, 4);
  const glintMat = basicMat(0xffffff);
  const glintL = new THREE.Mesh(glintGeo, glintMat);
  glintL.position.set(-0.155, 1.0, 0.762);
  bobNode.add(glintL);
  const glintR = glintL.clone();
  glintR.position.x = 0.155;
  bobNode.add(glintR);

  const wingGeo = new THREE.SphereGeometry(0.34, 12, 9);
  const wingL = new THREE.Mesh(wingGeo, accentMat);
  wingL.scale.set(0.36, 0.54, 0.9);
  wingL.position.set(-0.43, 0.5, 0.03);
  wingL.rotation.z = -0.22;
  bobNode.add(wingL);
  const wingR = wingL.clone();
  wingR.position.x = 0.43;
  wingR.rotation.z = 0.22;
  bobNode.add(wingR);

  const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.3, 6), accentMat);
  tuft.position.set(0, 1.25, 0.4);
  tuft.rotation.x = -0.35;
  tuft.rotation.z = 0.15;
  bobNode.add(tuft);

  const foot = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 5), footMat);
  foot.scale.set(1.4, 0.25, 1.5);
  foot.position.set(0, 0.1, 0.32);
  bobNode.add(foot);

  group.scale.setScalar(scale);
  group.userData = { bobNode, body, head, wingL, wingR, beak, tuft, bodyMat, accentMat };

  const blob = addShadowBlob(scene, 0, 0.05, 0, 1.8, 1.9, 0.42);
  blob.renderOrder = 0;

  const props = group.userData;
  return { group, bobNode, bodyMat, accentMat, name, role, player, bobBlob: blob, moving: 0, phase: rand(0, 6.28), peck: 0,
    head: props.head, wingL: props.wingL, wingR: props.wingR, tuft: props.tuft, beak: props.beak, body: props.body };
}

function makeLabel(text, color = '#f7efd9', bg = 'rgba(10,36,38,0.72)') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 72;
  const ctx = c.getContext('2d');
  ctx.font = '600 28px "DM Sans", sans-serif';
  const width = Math.min(232, ctx.measureText(text).width + 34);
  ctx.fillStyle = bg;
  const x = (256 - width) / 2;
  ctx.beginPath();
  ctx.roundRect(x, 10, width, 46, 15);
  ctx.fill();
  ctx.strokeStyle = 'rgba(210,236,207,0.26)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(1.55, 0.44, 1);
  return sprite;
}

/* ------------------------------------------------------------------ */
/* Nests — the heart of the pond                                       */
/* ------------------------------------------------------------------ */
const ownNestPos = new THREE.Vector2(-4.4, 4.6);
const rivalNestPos = new THREE.Vector2(-5.7, -3.3);
const ownNest = new THREE.Group();
ownNest.position.set(ownNestPos.x, 0, ownNestPos.y);
scene.add(ownNest);
const rivalNest = new THREE.Group();
rivalNest.position.set(rivalNestPos.x, 0, rivalNestPos.y);
scene.add(rivalNest);

function disposeGroup(group) {
  while (group.children.length) {
    const child = group.children.pop();
    child.traverse?.((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material && !Object.values(mats).includes(node.material)) {
        if (Array.isArray(node.material)) node.material.forEach((m) => m.dispose());
        else node.material.dispose();
      }
    });
  }
}

function buildPlatform(parent, radius, isRival) {
  const plat = mesh(new THREE.CylinderGeometry(radius, radius * 1.08, 0.26, 18), mat(isRival ? 0x5d5a42 : 0x7a7750, { roughness: 1 }), [0, 0.02, 0], null, parent);
  plat.receiveShadow = true;
  for (let i = 0; i < 12; i++) {
    const a = rand(0, Math.PI * 2);
    const r = rand(radius * 0.5, radius * 1.25);
    const bit = mesh(new THREE.DodecahedronGeometry(rand(0.07, 0.2), 0), mat(isRival ? 0x67614a : 0x8e8b62), [Math.cos(a) * r, 0.13, Math.sin(a) * r], null, parent);
    bit.scale.y = 0.45;
  }
}

function addTwigRim(parent, radius, y, count, darkness = 0) {
  const twigMat = mat(darkness ? 0x49362c : 0x76573b, { roughness: 0.95 });
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rand(-0.04, 0.04);
    const twig = mesh(new THREE.CylinderGeometry(0.045, 0.06, rand(0.8, 1.2), 5), twigMat, [Math.cos(a) * radius, y + rand(-0.03, 0.08), Math.sin(a) * radius], null, parent);
    twig.rotation.z = rand(0.18, 0.38);
    twig.rotation.y = -a + Math.PI / 2;
    twig.rotation.x = rand(-0.15, 0.15);
  }
  const bowl = mesh(
    new THREE.CylinderGeometry(radius * 0.94, radius * 0.58, 0.5, 18, 1, true),
    mat(darkness ? 0x533c2d : 0x856142, { roughness: 0.98, side: THREE.DoubleSide }),
    [0, y - 0.22, 0],
    null,
    parent
  );
  bowl.castShadow = true;
}

function addEgg(parent, x, z, colorMat) {
  const egg = mesh(new THREE.SphereGeometry(0.17, 12, 9), colorMat, [x, 0.42, z], [0.85, 1.15, 0.85], parent);
  egg.rotation.z = rand(-0.18, 0.18);
}

function addPennant(parent, x, z, color) {
  const pole = mesh(new THREE.CylinderGeometry(0.025, 0.035, 2.1, 5), mat(0x6f5137), [x, 1.3, z], null, parent);
  const flag = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.9, 3), mat(color, { side: THREE.DoubleSide, emissive: color, emissiveIntensity: 0.12 }));
  flag.rotation.z = -Math.PI / 2;
  flag.rotation.y = Math.PI / 2;
  flag.position.set(x + 0.44, 2.06, z);
  parent.add(flag);
  return flag;
}

const nestFlavor = { ownFlag: null, lantern: null, rivalGem: null, rivalBones: [] };

function rebuildOwnNest() {
  disposeGroup(ownNest);
  const level = state.nestLevel;
  buildPlatform(ownNest, 1.85 + level * 0.14, false);
  addTwigRim(ownNest, 1.22 + level * 0.09, 0.3, 24 + level * 5, 0);
  const bowlMat = mat(0x4b3829, { roughness: 1 });
  mesh(new THREE.CylinderGeometry(1.08, 0.8, 0.12, 18), bowlMat, [0, 0.25, 0], null, ownNest);
  const eggMat = mat(level >= 3 ? 0xfff0c7 : 0xf5ead0, { roughness: 0.55, emissive: level >= 3 ? 0x58451a : 0x000000, emissiveIntensity: 0.2 });
  addEgg(ownNest, -0.32, -0.05, eggMat);
  addEgg(ownNest, 0.34, 0.1, eggMat);
  if (level >= 2) {
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * Math.PI * 2;
      const stone = mesh(new THREE.DodecahedronGeometry(rand(0.09, 0.18), 0), mat(i % 3 ? 0xc8c1a1 : 0xa8b8a0), [Math.cos(a) * 1.48, 0.18, Math.sin(a) * 1.48], [1, 0.55, 1], ownNest);
      stone.rotation.y = rand(0, 3);
    }
    for (let i = 0; i < 7; i++) {
      const a = rand(0, Math.PI * 2);
      const f = mesh(new THREE.ConeGeometry(0.06, 0.55, 4), mat(i % 2 ? 0xf3e6c9 : 0xd8e6c2), [Math.cos(a) * 1.56, 0.44, Math.sin(a) * 1.56], null, ownNest);
      f.rotation.z = rand(-0.6, 0.6);
      f.rotation.x = rand(-0.3, 0.3);
    }
    nestFlavor.ownFlag = addPennant(ownNest, 1.32, -0.5, 0xd8b76a);
  }
  if (level >= 3) {
    for (const [x, z] of [[-1.35, 1.3], [1.35, 1.3], [-1.35, -1.3], [1.35, -1.3]]) {
      const post = mesh(new THREE.CylinderGeometry(0.05, 0.07, 2.15, 6), mat(0x7b5c3e), [x * 0.85, 1.2, z * 0.85], null, ownNest);
      post.rotation.z = -x * 0.06;
    }
    const roof = mesh(new THREE.ConeGeometry(2.15, 0.8, 4), mat(0xc8a45d, { roughness: 0.85, side: THREE.DoubleSide, emissive: 0x2d2209, emissiveIntensity: 0.15 }), [0, 2.23, 0], null, ownNest);
    roof.rotation.y = Math.PI / 4;
    const glow = new THREE.PointLight(0xffc77c, 20, 7, 2);
    glow.position.set(0, 1.9, 0);
    ownNest.add(glow);
    const lantern = new THREE.Group();
    lantern.position.set(1.35, 1.55, 0.95);
    mesh(new THREE.SphereGeometry(0.16, 9, 7), new THREE.MeshBasicMaterial({ color: 0xffda8f }), [0, 0, 0], null, lantern);
    mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.28, 4), mat(0x5c4833), [0, 0.22, 0], null, lantern);
    ownNest.add(lantern);
    nestFlavor.lantern = lantern;
    addPennant(ownNest, -1.45, -0.9, 0x9ed1a2);
  }
  ownNest.userData.baseY = 0;
}

function rebuildRivalNest() {
  disposeGroup(rivalNest);
  buildPlatform(rivalNest, 2.0, true);
  addTwigRim(rivalNest, 1.4, 0.3, 30, 1);
  mesh(new THREE.CylinderGeometry(1.2, 0.84, 0.12, 18), mat(0x3d2c24, { roughness: 1 }), [0, 0.25, 0], null, rivalNest);
  for (let i = 0; i < 4; i++) {
    const a = rand(0, Math.PI * 2);
    const r = rand(0.2, 0.7);
    const bone = mesh(new THREE.CapsuleGeometry(0.05, 0.5, 2, 5), mat(0xd9d2b6), [Math.cos(a) * r, 0.42, Math.sin(a) * r], null, rivalNest);
    bone.rotation.z = rand(-1, 1);
  }
  const gem = mesh(new THREE.OctahedronGeometry(0.23, 0), new THREE.MeshStandardMaterial({
    color: 0xd86262, emissive: 0x9b2020, emissiveIntensity: 1.1, roughness: 0.3, metalness: 0.3,
  }), [0, 1.55, 0], null, rivalNest);
  gem.userData.baseY = 1.55;
  nestFlavor.rivalGem = gem;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const spike = mesh(new THREE.ConeGeometry(0.11, rand(0.7, 1.15), 5), mat(0x5d4936), [Math.cos(a) * 1.62, 0.55, Math.sin(a) * 1.62], null, rivalNest);
    spike.rotation.z = rand(-0.35, 0.35);
    spike.rotation.x = rand(-0.35, 0.35);
  }
  addPennant(rivalNest, 1.35, -0.6, 0xb34b4b);
  addShadowBlob(rivalNest, 0, 0.08, 0, 5.4, 5.4, 0.35);
}
rebuildOwnNest();
rebuildRivalNest();
addShadowBlob(ownNest, 0, 0.08, 0, 5.2, 5.2, 0.32);

function makeHealthSprite() {
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 96;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sprite.scale.set(3.0, 0.9, 1);
  sprite.renderOrder = 15;
  return { sprite, canvas: c, tex, last: -1 };
}
const rivalHealth = makeHealthSprite();
rivalHealth.sprite.position.set(0, 3.15, 0);
rivalNest.add(rivalHealth.sprite);
function drawHealthSprite() {
  const h = rivalHealth;
  const pct = clamp(state.rivalHealth / state.rivalMax, 0, 1);
  if (Math.abs(pct - h.last) < 0.002) return;
  h.last = pct;
  const ctx = h.canvas.getContext('2d');
  ctx.clearRect(0, 0, 320, 96);
  ctx.font = '600 21px "DM Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(8,30,32,0.82)';
  ctx.beginPath();
  ctx.roundRect(22, 12, 276, 64, 13);
  ctx.fill();
  ctx.strokeStyle = 'rgba(238,190,160,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#f2dcc0';
  ctx.fillText("BRAMBLE'S NEST", 160, 34);
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  ctx.beginPath();
  ctx.roundRect(42, 47, 236, 12, 6);
  ctx.fill();
  ctx.fillStyle = pct > 0.35 ? '#e48d68' : '#f2605c';
  ctx.beginPath();
  ctx.roundRect(42, 47, 236 * pct, 12, 6);
  ctx.fill();
  h.tex.needsUpdate = true;
}
drawHealthSprite();

/* ------------------------------------------------------------------ */
/* Collectible resources                                               */
/* ------------------------------------------------------------------ */
mergeStaticRoots();
const resourceNodes = [];
const resourceColors = { reed: 0xb9e58d, pebble: 0xdde3d7, feather: 0xf4cf8e };

function resourceGlow(color, y = 0.28, scale = 1.5) {
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color, transparent: true, opacity: 0.17,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glow.scale.set(scale, scale, 1);
  glow.position.y = y;
  return glow;
}

function makeResource(kind, x, z) {
  const group = new THREE.Group();
  group.position.set(x, 0.03, z);
  if (kind === 'reed') {
    const stemMat = mat(0x77a95a, { roughness: 0.8, emissive: 0x1a3010, emissiveIntensity: 0.35 });
    const headMat = mat(0xa98556, { roughness: 0.9, emissive: 0x322310, emissiveIntensity: 0.25 });
    for (let i = 0; i < 6; i++) {
      const h = rand(0.7, 1.25);
      const stem = mesh(new THREE.CylinderGeometry(0.02, 0.028, h, 4), stemMat, [rand(-0.22, 0.22), h / 2, rand(-0.22, 0.22)], null, group);
      stem.rotation.z = rand(-0.18, 0.18);
      const head = mesh(new THREE.CapsuleGeometry(0.065, 0.28, 2, 6), headMat, [stem.position.x, h, stem.position.z], null, group);
      head.rotation.z = stem.rotation.z;
    }
    group.add(resourceGlow(0xb9e58d, 0.45, 1.3));
  } else if (kind === 'pebble') {
    const stoneMat = mat(0xd6d8ca, { roughness: 0.82, emissive: 0x242a22, emissiveIntensity: 0.2 });
    for (let i = 0; i < 4; i++) {
      const a = rand(0, Math.PI * 2);
      const r = rand(0, 0.3);
      const stone = mesh(new THREE.DodecahedronGeometry(rand(0.15, 0.26), 0), i === 0 ? stoneMat : mat(0xb3bbae), [Math.cos(a) * r, rand(0.12, 0.22), Math.sin(a) * r], [1, 0.68, 0.9], group);
      stone.rotation.set(rand(0, 2), rand(0, 2), rand(0, 2));
    }
    group.add(resourceGlow(0xdde3d7, 0.32, 1.15));
  } else {
    const featherMat = mat(0xf5d698, { roughness: 0.55, emissive: 0x8f681b, emissiveIntensity: 0.55, side: THREE.DoubleSide });
    const feather = new THREE.Group();
    const quill = mesh(new THREE.CylinderGeometry(0.012, 0.008, 0.7, 4), featherMat, [0, 0.06, 0], null, feather);
    quill.rotation.z = -0.1;
    for (let i = 0; i < 5; i++) {
      const vane = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 5), featherMat);
      vane.scale.set(0.26, 1, 0.1);
      vane.position.set((i % 2 ? 1 : -1) * 0.075, 0.14 + i * 0.085, 0);
      vane.rotation.z = (i % 2 ? -1 : 1) * 0.5;
      feather.add(vane);
    }
    feather.position.y = 0.38;
    feather.rotation.z = -0.5;
    group.add(feather);
    group.add(resourceGlow(0xf4cf8e, 0.38, 1.45));
    group.userData.feather = feather;
  }
  scene.add(group);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.26, 0.36, 24),
    new THREE.MeshBasicMaterial({
      color: kind === 'reed' ? 0xb9e58d : kind === 'pebble' ? 0xcfd9c9 : 0xf4cf8e,
      transparent: true, opacity: 0.34, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.015;
  ring.renderOrder = 2;
  ring.userData.noMerge = true;
  group.add(ring);
  group.userData.ring = ring;
  const node = { kind, group, x, z, alive: true, respawn: 0, phase: rand(0, 6.28) };
  resourceNodes.push(node);
  return node;
}

function freeWaterPoint(minR = 2.4, maxR = 9.25) {
  for (let tries = 0; tries < 40; tries++) {
    const a = rand(0, Math.PI * 2);
    const r = rand(minR, maxR);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (Math.hypot(x - ownNestPos.x, z - ownNestPos.y) < 2.8) continue;
    if (Math.hypot(x - rivalNestPos.x, z - rivalNestPos.y) < 3.0) continue;
    if (Math.hypot(x + 1.5, z - 3.2) < 1.6) continue;
    if (resourceNodes.some((n) => Math.hypot(n.x - x, n.z - z) < 1.1)) continue;
    return { x, z };
  }
  return { x: rand(-3, 3), z: rand(-3, 3) };
}

for (let i = 0; i < 16; i++) { const p = freeWaterPoint(); makeResource('reed', p.x, p.z); }
for (let i = 0; i < 12; i++) { const p = freeWaterPoint(); makeResource('pebble', p.x, p.z); }
for (let i = 0; i < 6; i++) { const p = freeWaterPoint(2.8, 8.8); makeResource('feather', p.x, p.z); }

function collectResource(node) {
  if (!node.alive) return;
  node.alive = false;
  node.group.visible = false;
  node.respawn = node.kind === 'feather' ? 22 : node.kind === 'pebble' ? 15 : 13;
  state.resources[node.kind] += 1;
  updateResources();
  spawnBurst(node.group.position, resourceColors[node.kind], 12, 2.2);
  spawnRipple(node.x, node.z, resourceColors[node.kind], 0.8, 0.7);
  floatingText(node.group.position, `+1 ${node.kind.toUpperCase()}`, `#${resourceColors[node.kind].toString(16).padStart(6, '0')}`, 0.78);
  playSound('pickup');
}

function updateResourceNodes(dt, t) {
  for (const node of resourceNodes) {
    if (!node.alive) {
      node.respawn -= dt;
      if (node.respawn <= 0) {
        node.alive = true;
        node.group.visible = true;
        node.x = freeWaterPoint().x;
        node.z = freeWaterPoint().z;
        node.group.position.set(node.x, 0.03, node.z);
        spawnRipple(node.x, node.z, resourceColors[node.kind], 0.7, 0.8);
      }
      continue;
    }
    node.group.position.y = 0.03 + Math.sin(t * 2 + node.phase) * 0.035;
    node.group.rotation.y = Math.sin(t * 0.8 + node.phase) * 0.14;
    if (node.group.userData.ring) {
      const ring = node.group.userData.ring;
      const p = 1 + Math.sin(t * 2.4 + node.phase) * 0.18;
      ring.scale.setScalar(p);
      ring.material.opacity = 0.24 + Math.sin(t * 2.4 + node.phase) * 0.1;
    }
    if (node.group.userData.feather) {
      node.group.userData.feather.rotation.y += dt * 0.7;
      node.group.userData.feather.position.y = 0.4 + Math.sin(t * 2.6 + node.phase) * 0.09;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Ducks in the pond                                                   */
/* ------------------------------------------------------------------ */
const playerSpawn = new THREE.Vector3(-1.5, 0.04, 3.2);
const playerDuck = createDuck({ name: 'You', color: STYLES[0].color, accent: STYLES[0].accent, scale: 1.08, player: true, labelColor: '#fff1b8', role: 'player' });
playerDuck.group.position.copy(playerSpawn);
playerDuck.group.rotation.y = 2.4;
scene.add(playerDuck.group);
const playerLabel = makeLabel('YOU', '#fff2ba');
playerLabel.position.set(0, 2.15, 0);
playerDuck.group.add(playerLabel);
const playerMarker = new THREE.Mesh(
  new THREE.RingGeometry(0.74, 0.84, 32),
  new THREE.MeshBasicMaterial({ color: 0xf3d47e, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false })
);
playerMarker.rotation.x = -Math.PI / 2;
playerMarker.position.y = 0.06;
scene.add(playerMarker);

const rivals = [];
function addRival(name, color, accent, x, z, role = 'guard', labelColor = '#f5d0c5') {
  const d = createDuck({ name, color, accent, scale: 1.02, labelColor, role });
  d.group.position.set(x, 0.04, z);
  d.group.rotation.y = rand(0, 6.28);
  scene.add(d.group);
  const label = makeLabel(name.toUpperCase(), labelColor, 'rgba(48,22,26,0.68)');
  label.position.set(0, 2.02, 0);
  d.group.add(label);
  d.home = new THREE.Vector3(x, 0, z);
  d.cooldown = rand(0.4, 1.2);
  d.stun = 0;
  d.hp = 38;
  d.maxHp = 38;
  d.role = role;
  d.label = label;
  rivals.push(d);
  return d;
}

const bramble = addRival('Bramble', 0x486f5f, 0x2f5049, rivalNestPos.x + 2.0, rivalNestPos.y + 1.1, 'leader', '#ffd9b0');
const sable = addRival('Sable', 0x83918c, 0x5e6c68, rivalNestPos.x - 1.6, rivalNestPos.y + 1.8, 'guard', '#f5d0c5');
const moss = addRival('Moss', 0x6d8e63, 0x4a6c45, rivalNestPos.x + 0.4, rivalNestPos.y + 2.4, 'guard', '#d9efc1');

const flock = [];
let allyIndex = 0;
function recruitAlly() {
  if (state.teammates.length >= 2) { toast('Your flock is already full'); return false; }
  if (state.resources.feather < 2) { toast('Need 2 feathers to recruit a flockmate'); playSound('deny'); return false; }
  state.resources.feather -= 2;
  const def = TEAM_DEFS[allyIndex++ % TEAM_DEFS.length];
  const d = createDuck({ name: def.name, color: def.color, accent: def.accent, scale: 0.94, labelColor: '#e3f2cd', role: 'ally' });
  d.group.position.set(playerDuck.group.position.x + rand(-0.8, 0.8), 0.04, playerDuck.group.position.z + rand(0.8, 1.6));
  scene.add(d.group);
  const label = makeLabel(def.name.toUpperCase(), '#e3f2cd', 'rgba(20,52,42,0.68)');
  label.position.set(0, 1.85, 0);
  d.group.add(label);
  d.cooldown = 0;
  d.peckAnim = 0;
  d.slot = state.teammates.length + 1;
  d.def = def;
  state.teammates.push(d.name);
  flock.push(d);
  updateResources();
  updateCrew();
  spawnBurst(d.group.position, def.color, 18, 2.6);
  spawnRipple(d.group.position.x, d.group.position.z, def.color, 1.1, 1.1);
  floatingText(d.group.position, `${def.name.toUpperCase()} JOINED!`, '#e9f1c2', 1.1);
  toast(`${def.name} joined your flock!`);
  playSound('join');
  return true;
}

/* ------------------------------------------------------------------ */
/* 3D helpers for health / engagement                                  */
/* ------------------------------------------------------------------ */
const guardHealthBars = new Map();
function makeGuardBar(duck) {
  const group = new THREE.Group();
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.12), basicMat(0x132729, 0.75));
  bg.renderOrder = 12;
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(1.14, 0.07), basicMat(0xe48c72, 0.95));
  fill.position.z = 0.01;
  fill.renderOrder = 13;
  group.add(bg, fill);
  group.position.set(0, 1.7, 0);
  duck.group.add(group);
  guardHealthBars.set(duck, { group, fill });
}
for (const d of rivals) makeGuardBar(d);

const raiders = [];
function spawnRaider() {
  if (state.ended) return;
  const d = createDuck({ name: 'Rook', color: 0xa4594e, accent: 0x713b36, scale: 1.0, labelColor: '#ffc3ac', role: 'raider' });
  const angle = rand(0, Math.PI * 2);
  d.group.position.set(rivalNestPos.x + Math.cos(angle) * 1.8, 0.04, rivalNestPos.y + Math.sin(angle) * 1.8);
  scene.add(d.group);
  const label = makeLabel('RAIDER', '#ffc3ac', 'rgba(56,20,20,0.78)');
  label.position.set(0, 1.95, 0);
  d.group.add(label);
  d.hp = 34;
  d.maxHp = 34;
  d.cooldown = 1.2;
  d.stun = 0;
  d.role = 'raider';
  makeGuardBar(d);
  raiders.push(d);
  spawnRipple(d.group.position.x, d.group.position.z, 0xd47a64, 1.2, 1);
  toast('Rook is raiding your nest — peck to chase them off!');
  playSound('alarm');
}

function removeRival(d) {
  scene.remove(d.group);
  const idx = rivals.indexOf(d);
  if (idx >= 0) rivals.splice(idx, 1);
  const ridx = raiders.indexOf(d);
  if (ridx >= 0) raiders.splice(ridx, 1);
  guardHealthBars.delete(d);
}

/* ------------------------------------------------------------------ */
/* HUD                                                                 */
/* ------------------------------------------------------------------ */
const ui = {
  reed: $('reedCount'), pebble: $('pebbleCount'), feather: $('featherCount'),
  nestLevel: $('nestLevel'), healthText: $('healthText'), healthFill: $('healthFill'),
  nestStyle: $('nestStyle'), nestDetail: $('nestDetail'), nextLevel: $('nextLevel'),
  reedCost: $('reedCost'), pebbleCost: $('pebbleCost'), upgrade: $('upgradeButton'),
  crewCount: $('crewCount'), crewList: $('crewList'), team: $('teamButton'), styleCycle: $('styleCycle'),
  swatchLabel: $('swatchLabel'), objectiveTitle: $('objectiveTitle'), objectiveSub: $('objectiveSub'),
  objectiveProgress: $('objectiveProgress'), toast: $('toast'), modal: $('modalBackdrop'),
  modalTitle: $('modalTitle'), modalCopy: $('modalCopy'), modalIcon: $('modalIcon'),
  playAgain: $('playAgain'), sound: $('soundToggle'), soundLabel: $('soundToggle')?.querySelector('span'),
  nestPreviewIcon: document.querySelector('.preview-nest'),
  rivalPct: $('rivalPct'), rivalFill: $('rivalFill'), raidBadge: $('raidBadge'), raidText: $('raidText'),
};

let toastTimer = 0;
function toast(text) {
  ui.toast.textContent = text;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 2600);
}

function updateResources() {
  for (const key of ['reed', 'pebble', 'feather']) {
    if (ui[key]) ui[key].textContent = state.resources[key];
  }
  updateUpgradeButton();
}

function updateUpgradeButton() {
  const cost = UPGRADES[state.nestLevel];
  if (!cost) {
    ui.upgrade.querySelector('b').textContent = 'Nest fully upgraded';
    ui.upgrade.querySelector('small').textContent = 'A LEGENDARY REED PALACE';
    ui.upgrade.querySelector('.upgrade-cost').innerHTML = '<i>✦ MAX</i>';
    ui.upgrade.disabled = true;
    ui.upgrade.style.opacity = '0.7';
    return;
  }
  ui.upgrade.disabled = false;
  ui.upgrade.style.opacity = '1';
  ui.upgrade.querySelector('b').textContent = state.nestLevel === 1 ? 'Build your nest' : 'Raise the roof';
  ui.upgrade.querySelector('small').innerHTML = `UPGRADE TO LEVEL <span id="nextLevel">0${state.nestLevel + 1}</span>`;
  ui.reedCost.textContent = cost.reed;
  ui.pebbleCost.textContent = cost.pebble;
  const costEl = ui.upgrade.querySelector('.upgrade-cost');
  if (costEl.children.length > 2) costEl.children[2].remove();
  if (cost.feather > 0) {
    const feather = document.createElement('i');
    feather.innerHTML = `✦ <b>${cost.feather}</b>`;
    costEl.appendChild(feather);
  }
}

function updateCrew() {
  const count = 1 + state.teammates.length;
  ui.crewCount.textContent = `${count} / 3`;
  ui.team.querySelector('small').textContent = state.teammates.length >= 2 ? 'Flock at full strength' : 'Recruit a pond pal';
  ui.crewList.innerHTML = `<div class="crew-member"><span class="crew-avatar player-avatar">🦆</span><span><b>You</b><small>nest guardian</small></span><i class="online-status"></i></div>`;
  for (const name of state.teammates) {
    const def = TEAM_DEFS.find((d) => d.name === name);
    const color = def ? `#${def.color.toString(16).padStart(6, '0')}` : '#9ae1b8';
    ui.crewList.insertAdjacentHTML('beforeend', `<div class="crew-member"><span class="crew-avatar" style="background:${color}33;color:${color}">🦆</span><span><b>${name}</b><small>flockmate</small></span><i class="online-status"></i></div>`);
  }
}

function updateNestUI() {
  ui.nestLevel.textContent = `0${state.nestLevel}`;
  const pct = clamp(state.nestHealth / state.nestMax, 0, 1);
  ui.healthText.textContent = `${Math.ceil(pct * 100)}%`;
  ui.healthFill.style.width = `${pct * 100}%`;
  ui.healthFill.style.background = pct < 0.3 ? 'linear-gradient(90deg,#d67c5f,#e3b96e)' : 'linear-gradient(90deg,#83c7a2,#bddd94)';
  const next = UPGRADES[state.nestLevel];
  if (next) {
    ui.nestStyle.textContent = state.nestLevel === 1 ? 'Starter nest' : UPGRADES[state.nestLevel - 1].name;
    ui.nestDetail.textContent = state.nestLevel === 1 ? 'A cozy little beginning' : UPGRADES[state.nestLevel - 1].detail;
    ui.nextLevel.textContent = `0${state.nestLevel + 1}`;
    ui.nestPreviewIcon.textContent = state.nestLevel === 1 ? '🪹' : state.nestLevel === 2 ? '🪺' : '🏡';
  } else {
    ui.nestStyle.textContent = 'Reed palace';
    ui.nestDetail.textContent = 'Lantern-lit and legendary';
    ui.nextLevel.textContent = 'MAX';
    ui.nestPreviewIcon.textContent = '🏡';
  }
  updateUpgradeButton();
  const progress = 1 - state.rivalHealth / state.rivalMax;
  ui.objectiveProgress.style.width = `${clamp(progress * 100, 4, 100)}%`;
  if (ui.rivalFill) {
    const remaining = clamp(state.rivalHealth / state.rivalMax, 0, 1);
    ui.rivalFill.style.width = `${remaining * 100}%`;
    ui.rivalPct.textContent = `${Math.ceil(remaining * 100)}%`;
    const riadSoon = state.raidTimer <= 6 && !state.ended;
    ui.raidBadge.textContent = state.ended ? 'POND SETTLED' : raiders.length ? 'RAIDER LOOSE' : riadSoon ? 'INCOMING!' : `RAID ${Math.max(0, Math.ceil(state.raidTimer))}S`;
    ui.raidText.textContent = state.ended ? 'the water settles' : raiders.length ? 'defend your nest!' : `raid in ${Math.max(0, Math.ceil(state.raidTimer))}s`;
  }
  if (state.rivalHealth <= 0) {
    ui.objectiveTitle.textContent = 'Pond conquered.';
    ui.objectiveSub.textContent = 'Bramble’s nest is driftwood.';
  } else if (state.rivalHealth < state.rivalMax * 0.45) {
    ui.objectiveTitle.textContent = 'Finish the rumble.';
    ui.objectiveSub.textContent = 'Bramble’s nest is nearly gone!';
  } else if (state.raidTimer < 6) {
    ui.objectiveTitle.textContent = 'Guard the nest!';
    ui.objectiveSub.textContent = 'A raider is paddling in…';
  } else {
    ui.objectiveTitle.textContent = 'Ruffle their feathers.';
    ui.objectiveSub.textContent = 'Collect · build · take the rival nest';
  }
}

function updateStyleUI() {
  const style = STYLES[state.styleIndex];
  ui.swatchLabel.textContent = style.label;
  ui.swatchLabel.style.color = `#${style.color.toString(16).padStart(6, '0')}`;
  document.querySelectorAll('.swatch').forEach((el, i) => {
    el.classList.toggle('active', i === state.styleIndex);
  });
  if (playerDuck.bodyMat) playerDuck.bodyMat.color.set(style.color);
  if (playerDuck.accentMat) playerDuck.accentMat.color.set(style.accent);
}

function changeStyle(index = (state.styleIndex + 1) % STYLES.length) {
  state.styleIndex = index;
  updateStyleUI();
  spawnBurst(playerDuck.group.position, STYLES[index].color, 14, 1.9);
  playSound('style');
  toast(`${STYLES[index].label.charAt(0) + STYLES[index].label.slice(1).toLowerCase()} feathers equipped`);
}

function tryUpgrade() {
  if (state.ended) return;
  const cost = UPGRADES[state.nestLevel];
  if (!cost) { toast('Your nest is already legendary'); return; }
  if (state.resources.reed < cost.reed || state.resources.pebble < cost.pebble || state.resources.feather < cost.feather) {
    const missing = [];
    if (state.resources.reed < cost.reed) missing.push(`${cost.reed - state.resources.reed} reed`);
    if (state.resources.pebble < cost.pebble) missing.push(`${cost.pebble - state.resources.pebble} pebble`);
    if (state.resources.feather < cost.feather) missing.push(`${cost.feather - state.resources.feather} feather`);
    toast(`Collect ${missing.join(' + ')} to upgrade`);
    playSound('deny');
    return;
  }
  state.resources.reed -= cost.reed;
  state.resources.pebble -= cost.pebble;
  state.resources.feather -= cost.feather;
  state.nestLevel += 1;
  state.nestMax = 100 + (state.nestLevel - 1) * 26;
  state.nestHealth = state.nestMax;
  state.peckDamage += 5;
  rebuildOwnNest();
  updateResources();
  updateNestUI();
  updateStyleUI();
  spawnBurst(ownNest.position, 0xf2d88e, 30, 3.2, 0.8);
  spawnRipple(ownNestPos.x, ownNestPos.y, 0xf0d694, 2, 1.5);
  floatingText(ownNest.position, `NEST LV.${state.nestLevel}`, '#f5dfa0', 1.2);
  toast(`Nest upgraded to level ${state.nestLevel}!`);
  playSound('upgrade');
}

/* ------------------------------------------------------------------ */
/* Sound design — tiny synthesized blips, no assets                    */
/* ------------------------------------------------------------------ */
let audioCtx = null;
let audioUnlocked = false;
function ensureAudio() {
  audioUnlocked = true;
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
function tone(freq, duration, type = 'sine', volume = 0.04, slide = 0) {
  if (!state.sound) return;
  const ctx = ensureAudio();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), ctx.currentTime + duration);
  gain.gain.setValueAtTime(volume, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + duration);
}
function playSound(name) {
  if (!state.sound || !audioUnlocked) return;
  if (name === 'pickup') { tone(620, 0.12, 'sine', 0.035, 280); setTimeout(() => tone(880, 0.1, 'sine', 0.025, 80), 45); }
  else if (name === 'peck') { tone(180, 0.09, 'triangle', 0.045, -70); }
  else if (name === 'hit') { tone(120, 0.14, 'square', 0.03, -50); }
  else if (name === 'upgrade') { [392, 523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, 0.24, 'sine', 0.035, 50), i * 85)); }
  else if (name === 'join') { [523, 659, 880].forEach((f, i) => setTimeout(() => tone(f, 0.2, 'triangle', 0.03), i * 75)); }
  else if (name === 'style') { tone(740, 0.12, 'sine', 0.025, 180); }
  else if (name === 'deny') { tone(240, 0.12, 'square', 0.025, -80); }
  else if (name === 'alarm') { [440, 330, 440].forEach((f, i) => setTimeout(() => tone(f, 0.18, 'triangle', 0.03), i * 120)); }
  else if (name === 'win') { [392, 523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.35, 'sine', 0.04), i * 110)); }
  else if (name === 'lose') { [330, 262, 196].forEach((f, i) => setTimeout(() => tone(f, 0.4, 'triangle', 0.035), i * 140)); }
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */
const keys = new Set();
const joy = { x: 0, y: 0, active: false };
const joyEl = $('joystick');
const knobEl = $('joyKnob');
let joyPointer = null;

function setJoyFromEvent(e) {
  const rect = joyEl.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let dx = e.clientX - cx;
  let dy = e.clientY - cy;
  const max = rect.width * 0.32;
  const len = Math.hypot(dx, dy);
  if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
  joy.x = dx / max;
  joy.y = dy / max;
  joy.active = true;
  knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
}
joyEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  joyPointer = e.pointerId;
  joyEl.setPointerCapture(e.pointerId);
  setJoyFromEvent(e);
  ensureAudio();
});
joyEl.addEventListener('pointermove', (e) => {
  if (joyPointer !== e.pointerId) return;
  setJoyFromEvent(e);
});
function releaseJoy(e) {
  if (joyPointer !== null && e.pointerId !== joyPointer) return;
  joyPointer = null;
  joy.active = false;
  joy.x = joy.y = 0;
  knobEl.style.transform = 'translate(0px, 0px)';
}
joyEl.addEventListener('pointerup', releaseJoy);
joyEl.addEventListener('pointercancel', releaseJoy);
joyEl.addEventListener('pointerleave', (e) => { if (joyPointer === null) releaseJoy(e); });

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys.add(k);
  ensureAudio();
  if (k === ' ' && !e.repeat) playerPeck();
  if (k === 'e' && !e.repeat) tryUpgrade();
  if (k === 't' && !e.repeat) recruitAlly();
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());

$('peckTouch').addEventListener('pointerdown', (e) => { e.preventDefault(); ensureAudio(); playerPeck(); });
$('teamTouch').addEventListener('pointerdown', (e) => { e.preventDefault(); ensureAudio(); recruitAlly(); });
canvas.addEventListener('pointerdown', (e) => { ensureAudio(); playerPeck(); });
ui.team.addEventListener('click', () => { ensureAudio(); recruitAlly(); });
ui.upgrade.addEventListener('click', () => { ensureAudio(); tryUpgrade(); });
ui.styleCycle.addEventListener('click', () => { ensureAudio(); changeStyle(); });
ui.sound.addEventListener('click', () => {
  state.sound = !state.sound;
  ui.soundLabel.textContent = state.sound ? 'SOUND ON' : 'SOUND OFF';
  ui.sound.firstChild.textContent = state.sound ? '♫ ' : '♪ ';
  if (state.sound) playSound('style');
});
document.querySelectorAll('.swatch').forEach((el, i) => {
  el.addEventListener('click', () => { ensureAudio(); changeStyle(i); });
});
ui.playAgain.addEventListener('click', () => { ensureAudio(); resetGame(); });

/* ------------------------------------------------------------------ */
/* Minimap                                                             */
/* ------------------------------------------------------------------ */
const miniCanvas = $('minimap');
const miniCtx = miniCanvas.getContext('2d');
function drawMinimap() {
  const w = miniCanvas.width;
  const h = miniCanvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) * 0.46;
  const scale = Math.min(w, h) / 23;
  miniCtx.clearRect(0, 0, w, h);
  const grad = miniCtx.createRadialGradient(cx, cy, 4, cx, cy, radius);
  grad.addColorStop(0, '#3b897c');
  grad.addColorStop(0.7, '#21665f');
  grad.addColorStop(1, '#6b8054');
  miniCtx.fillStyle = grad;
  miniCtx.beginPath();
  miniCtx.arc(cx, cy, radius, 0, Math.PI * 2);
  miniCtx.fill();
  miniCtx.strokeStyle = 'rgba(207,231,205,.25)';
  miniCtx.lineWidth = 1;
  miniCtx.stroke();
  // nests
  miniCtx.fillStyle = '#f0d38d';
  miniCtx.beginPath();
  miniCtx.arc(cx + ownNestPos.x * scale, cy + ownNestPos.y * scale, 4.4, 0, Math.PI * 2);
  miniCtx.fill();
  miniCtx.strokeStyle = '#fff3c8';
  miniCtx.stroke();
  miniCtx.fillStyle = '#e17663';
  miniCtx.beginPath();
  miniCtx.arc(cx + rivalNestPos.x * scale, cy + rivalNestPos.y * scale, 4.6, 0, Math.PI * 2);
  miniCtx.fill();
  miniCtx.strokeStyle = '#ffd7c5';
  miniCtx.stroke();
  // resource dots
  for (const n of resourceNodes) {
    if (!n.alive) continue;
    miniCtx.fillStyle = n.kind === 'feather' ? '#f2d190' : n.kind === 'reed' ? '#abd88d' : '#d8dece';
    miniCtx.beginPath();
    miniCtx.arc(cx + n.x * scale, cy + n.z * scale, 1.2, 0, Math.PI * 2);
    miniCtx.fill();
  }
  // allies
  for (const d of flock) {
    miniCtx.fillStyle = '#a7e3c0';
    miniCtx.beginPath();
    miniCtx.arc(cx + d.group.position.x * scale, cy + d.group.position.z * scale, 2, 0, Math.PI * 2);
    miniCtx.fill();
  }
  // player with little arrow
  const px = cx + playerDuck.group.position.x * scale;
  const py = cy + playerDuck.group.position.z * scale;
  miniCtx.save();
  miniCtx.translate(px, py);
  miniCtx.rotate(-playerDuck.group.rotation.y + Math.PI);
  miniCtx.fillStyle = '#fff4b8';
  miniCtx.beginPath();
  miniCtx.moveTo(0, -4.8);
  miniCtx.lineTo(3.3, 3.4);
  miniCtx.lineTo(0, 1.8);
  miniCtx.lineTo(-3.3, 3.4);
  miniCtx.closePath();
  miniCtx.fill();
  miniCtx.restore();
}

/* ------------------------------------------------------------------ */
/* Movement & combat                                                   */
/* ------------------------------------------------------------------ */
const camForward = new THREE.Vector3();
const camRight = new THREE.Vector3();
const moveDir = new THREE.Vector3();
const tempV = new THREE.Vector3();
const duckAngleTarget = new THREE.Vector3();

function smoothAngle(current, target, speed, dt) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return current + diff * (1 - Math.exp(-speed * dt));
}

function moveDuck(d, dir, speed, dt, radius = 9.7) {
  const len = Math.hypot(dir.x, dir.z);
  if (len < 0.001) { d.moving = damp(d.moving, 0, 8, dt); return false; }
  const nx = dir.x / len;
  const nz = dir.z / len;
  const nextX = d.group.position.x + nx * speed * dt;
  const nextZ = d.group.position.z + nz * speed * dt;
  const r = Math.hypot(nextX, nextZ);
  if (r > radius) {
    d.group.position.x = (nextX / r) * radius;
    d.group.position.z = (nextZ / r) * radius;
  } else {
    d.group.position.x = nextX;
    d.group.position.z = nextZ;
  }
  d.group.rotation.y = smoothAngle(d.group.rotation.y, Math.atan2(nx, nz), 10, dt);
  d.moving = damp(d.moving, 1, 7, dt);
  return true;
}

function steerDuck(d, target, speed, dt, stop = 1.4) {
  tempV.set(target.x - d.group.position.x, 0, target.z - d.group.position.z);
  const dist = tempV.length();
  if (dist < stop) { d.moving = damp(d.moving, 0, 9, dt); return dist; }
  tempV.multiplyScalar(1 / dist);
  moveDuck(d, tempV, speed, dt);
  return dist;
}

function updateDuckVisual(d, dt, t, moving) {
  const bob = Math.sin(t * 3.1 + d.phase) * 0.035 + Math.sin(t * 1.4 + d.phase) * 0.018;
  d.bobNode.position.y = 0.015 + bob;
  d.bobNode.rotation.z = Math.sin(t * 2.2 + d.phase) * 0.032 + (d.moving || 0) * Math.sin(t * 10 + d.phase) * 0.028;
  d.bobNode.rotation.x = damp(d.bobNode.rotation.x, 0, 5, dt);
  if (d.peck > 0) {
    d.peck -= dt;
    const p = Math.sin((1 - Math.max(0, d.peck) / 0.26) * Math.PI);
    d.bobNode.rotation.x = -p * 0.45;
    d.bobNode.position.z = -p * 0.28;
    d.head.rotation.x = -p * 0.35;
  } else {
    d.head.rotation.x = damp(d.head.rotation.x, 0, 8, dt);
    d.bobNode.position.z = damp(d.bobNode.position.z, 0, 10, dt);
  }
  const flap = moving ? Math.sin(t * 10 + d.phase) * 0.14 : Math.sin(t * 1.8 + d.phase) * 0.035;
  d.wingL.rotation.z = -0.22 - flap;
  d.wingR.rotation.z = 0.22 + flap;
  d.tuft.rotation.z = 0.15 + Math.sin(t * 2 + d.phase) * 0.1;
  d.bobBlob.position.set(d.group.position.x, 0.047, d.group.position.z);
  d.bobBlob.material.opacity = 0.38 + (moving ? 0.08 : 0);
}

function playerPeck() {
  if (state.ended || state.peckCooldown > 0) return;
  state.peckCooldown = 0.38;
  playerDuck.peck = 0.26;
  playSound('peck');
  const px = playerDuck.group.position.x;
  const pz = playerDuck.group.position.z;
  const forward = new THREE.Vector3(Math.sin(playerDuck.group.rotation.y), 0, Math.cos(playerDuck.group.rotation.y));
  const strike = new THREE.Vector3(px + forward.x * 1.25, 0.2, pz + forward.z * 1.25);
  spawnRipple(strike.x, strike.z, 0xe8f1c1, 0.75, 0.55);

  let hitSomething = false;
  // The nest is the headline goal — give it priority when in reach.
  if (dist2D(playerDuck.group.position, rivalNestPos) < 3.4) {
    // Bramble's nest is wrapped in thorny bramble until your own nest is
    // sturdy enough to push through. This keeps the gather → build → raid loop.
    const thorned = state.nestLevel < 2;
    const amount = thorned ? Math.max(2, Math.round(state.peckDamage * 0.25)) : state.peckDamage;
    damageRival(amount, strike);
    if (thorned && state.rivalHealth > 0) {
      if (state.playTime - (state.lastThornHint || 0) > 6) {
        state.lastThornHint = state.playTime;
        toast('Thorns! Upgrade your nest to peck through Bramble’s bramble.');
        playSound('deny');
      }
    }
    hitSomething = true;
  }
  if (!hitSomething) {
    for (const d of raiders) {
      if (d.stun > 0) continue;
      if (dist2D(playerDuck.group.position, d.group.position) < 2.25) {
        damageGuard(d, 18, strike);
        hitSomething = true;
        break;
      }
    }
  }
  if (!hitSomething) {
    for (const d of rivals) {
      if (d.stun > 0) continue;
      if (dist2D(playerDuck.group.position, d.group.position) < 2.1) {
        damageGuard(d, 14, strike);
        hitSomething = true;
        break;
      }
    }
  }
  if (!hitSomething) {
    spawnBurst(strike, 0xdff0c5, 6, 1.3, 0.2);
  }
}

function damageGuard(d, amount, at) {
  d.hp -= amount;
  d.peck = 0.2;
  spawnBurst(d.group.position, 0xffe4b4, 12, 2.1);
  spawnRipple(d.group.position.x, d.group.position.z, 0xffe2b8, 1, 0.7);
  floatingText(d.group.position, `-${amount}`, '#ffd9a5', 0.7);
  state.shake = Math.max(state.shake, 0.18);
  playSound('hit');
  if (d.hp <= 0) {
    d.stun = 5.5;
    d.hp = d.maxHp;
    d.group.position.y = 0.36;
    spawnBurst(d.group.position, 0xf5e3a0, 22, 3.0);
    toast(`${d.name} needs a moment to re-fluff.`);
    if (d.role === 'raider') {
      removeRival(d);
      toast('Raider sent packing. Your nest is safe — for now.');
    }
  }
}

function damageRival(amount, at) {
  state.rivalHealth = Math.max(0, state.rivalHealth - amount);
  drawHealthSprite();
  updateNestUI();
  rivalNest.userData.shake = 0.32;
  state.shake = Math.max(state.shake, 0.3);
  spawnBurst(at || rivalNest.position, 0xe88362, 16, 2.5);
  spawnBurst(rivalNest.position, 0xd9b077, 10, 2.0, 0.6);
  floatingText(rivalNest.position, `-${amount}`, '#ffb49b', 1.0);
  playSound('hit');
  if (state.rivalHealth <= 0) winGame();
}

function damageOwnNest(amount, source) {
  if (state.ended) return;
  state.nestHealth = Math.max(0, state.nestHealth - amount);
  updateNestUI();
  ownNest.userData.shake = 0.3;
  state.shake = Math.max(state.shake, 0.34);
  spawnBurst(ownNest.position, 0xd48a61, 10, 2.1, 0.7);
  floatingText(ownNest.position, `-${amount}`, '#ff9f8f', 0.9);
  playSound('alarm');
  if (state.nestHealth <= 0) loseGame();
}

function guardAttack(guard) {
  if (state.ended) return;
  state.shake = Math.max(state.shake, 0.18);
  spawnBurst(playerDuck.group.position, 0xe7c88e, 7, 1.5);
  playSound('hit');
  if (Math.random() < 0.45) {
    const kinds = Object.keys(state.resources).filter((k) => state.resources[k] > 0);
    if (kinds.length) {
      const kind = kinds[Math.floor(Math.random() * kinds.length)];
      state.resources[kind] = Math.max(0, state.resources[kind] - 1);
      updateResources();
      toast(`${guard.name} made you drop a ${kind}!`);
    }
  }
}

function updatePlayer(dt, t) {
  if (state.ended) {
    playerDuck.moving = damp(playerDuck.moving, 0, 5, dt);
    updateDuckVisual(playerDuck, dt, t, false);
    return;
  }
  camera.getWorldDirection(camForward);
  camForward.y = 0;
  camForward.normalize();
  camRight.crossVectors(camForward, UP).normalize();
  moveDir.set(0, 0, 0);

  let ix = 0;
  let iz = 0;
  if (keys.has('w') || keys.has('arrowup')) iz += 1;
  if (keys.has('s') || keys.has('arrowdown')) iz -= 1;
  if (keys.has('d') || keys.has('arrowright')) ix += 1;
  if (keys.has('a') || keys.has('arrowleft')) ix -= 1;
  if (joy.active) { ix += joy.x; iz -= joy.y; }
  const inputLen = Math.hypot(ix, iz);
  if (inputLen > 0.08) {
    ix /= Math.max(1, inputLen);
    iz /= Math.max(1, inputLen);
    moveDir.addScaledVector(camForward, iz);
    moveDir.addScaledVector(camRight, ix);
  }
  const moving = moveDuck(playerDuck, moveDir, 4.35, dt, 9.55);
  updateDuckVisual(playerDuck, dt, t, moving);

  playerMarker.position.set(playerDuck.group.position.x, 0.065, playerDuck.group.position.z);
  playerMarker.rotation.z += dt * 0.6;
  const pulse = 1 + Math.sin(t * 3.2) * 0.07;
  playerMarker.scale.set(pulse, pulse, pulse);
  playerMarker.material.opacity = 0.4 + Math.sin(t * 3.2) * 0.12;

  if (moving) {
    playerDuck.wake = (playerDuck.wake || 0) - dt;
    if (playerDuck.wake <= 0) {
      playerDuck.wake = 0.34;
      spawnRipple(playerDuck.group.position.x, playerDuck.group.position.z, 0xc8e7c6, 0.55, 0.8);
    }
  }

  // Pick up anything you paddle over.
  for (const node of resourceNodes) {
    if (!node.alive) continue;
    if (Math.hypot(node.x - playerDuck.group.position.x, node.z - playerDuck.group.position.z) < 1.12) {
      collectResource(node);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Pond AI                                                             */
/* ------------------------------------------------------------------ */
function nearestTarget(from, list, maxDist) {
  let best = null;
  let bestDist = maxDist;
  for (const d of list) {
    const dd = dist2D(from, d.group.position);
    if (dd < bestDist) { best = d; bestDist = dd; }
  }
  return best;
}

function updateAlly(d, dt, t) {
  if (state.ended) {
    updateDuckVisual(d, dt, t, false);
    return;
  }
  const player = playerDuck.group.position;
  const rivalDist = dist2D(player, rivalNestPos);
  const raiderNearNest = raiders.find((r) => dist2D(r.group.position, ownNestPos) < 5.5);
  let target = null;
  let speed = 4.2;

  if (raiderNearNest) {
    target = raiderNearNest.group.position;
    if (dist2D(d.group.position, target) < 1.75) {
      d.moving = damp(d.moving, 0, 8, dt);
      if ((d.cooldown -= dt) <= 0) {
        d.cooldown = 1.25;
        d.peck = 0.22;
        damageGuard(raiderNearNest, 6, d.group.position);
      }
    }
  } else if (rivalDist < 8.2) {
    target = new THREE.Vector3(rivalNestPos.x, 0, rivalNestPos.y);
    const guard = nearestTarget(d.group.position, rivals.filter((r) => r.stun <= 0), 2.6);
    if (guard) {
      target = guard.group.position;
      if (dist2D(d.group.position, target) < 1.75) {
        d.moving = damp(d.moving, 0, 8, dt);
        if ((d.cooldown -= dt) <= 0) {
          d.cooldown = 1.4;
          d.peck = 0.22;
          damageGuard(guard, 5, d.group.position);
        }
        updateDuckVisual(d, dt, t, false);
        return;
      }
    } else if (dist2D(d.group.position, target) < 2.5) {
      d.moving = damp(d.moving, 0, 8, dt);
      if ((d.cooldown -= dt) <= 0) {
        d.cooldown = 1.35;
        d.peck = 0.22;
        const chip = state.nestLevel < 2 ? 2 : 4 + state.nestLevel;
        damageRival(chip, new THREE.Vector3(rivalNestPos.x, 0.3, rivalNestPos.y));
      }
      updateDuckVisual(d, dt, t, false);
      return;
    }
  } else {
    const angle = (d.slot * 2.2) + t * 0.28;
    target = new THREE.Vector3(
      player.x + Math.cos(angle) * 1.35,
      0,
      player.z + Math.sin(angle) * 1.35
    );
  }
  const dTo = target ? dist2D(d.group.position, target) : 0;
  if (target && dTo > 1.7) {
    steerDuck(d, target, speed, dt, 1.55);
    d.moving = damp(d.moving, 1, 6, dt);
  } else {
    d.moving = damp(d.moving, 0, 8, dt);
  }
  // flockmates also scoop up nearby goodies
  for (const node of resourceNodes) {
    if (!node.alive) continue;
    if (Math.hypot(node.x - d.group.position.x, node.z - d.group.position.z) < 0.9) collectResource(node);
  }
  updateDuckVisual(d, dt, t, d.moving > 0.2);
}

function updateRival(d, dt, t) {
  if (d.stun > 0) {
    d.stun -= dt;
    d.group.position.y = lerp(d.group.position.y, 0.3, dt * 3);
    // drift away from the action while stunned
    const away = new THREE.Vector3(d.group.position.x - playerDuck.group.position.x, 0, d.group.position.z - playerDuck.group.position.z);
    if (away.lengthSq() < 0.01) away.set(1, 0, 1);
    away.normalize();
    moveDuck(d, away, 1.5, dt);
    updateDuckVisual(d, dt, t, true);
    if (d.stun <= 0) {
      d.group.position.y = 0.04;
      d.group.position.set(d.home.x, 0.04, d.home.z);
      spawnRipple(d.home.x, d.home.z, 0xcfe5bd, 1, 0.9);
    }
    return;
  }
  const player = playerDuck.group.position;
  let target = null;
  let speed = d.role === 'leader' ? 3.9 : 3.5;
  const pd = dist2D(d.group.position, player);
  if (pd < 5.0) target = player;
  if (!target) {
    for (const ally of flock) {
      if (dist2D(d.group.position, ally.group.position) < 4.0) { target = ally.group.position; break; }
    }
  }
  if (target) {
    const dd = steerDuck(d, target, speed, dt, 1.45);
    d.moving = damp(d.moving, dd > 1.45 ? 1 : 0, 6, dt);
    if (dd < 1.7) {
      if ((d.cooldown -= dt) <= 0) {
        d.cooldown = 1.4;
        d.peck = 0.24;
        guardAttack(d);
      }
    }
  } else {
    const a = t * 0.55 + (d.role === 'leader' ? 0 : 2.4) + (d === sable ? 1.2 : d === moss ? 3.9 : 0);
    const orbit = new THREE.Vector3(
      rivalNestPos.x + Math.cos(a) * 2.4,
      0,
      rivalNestPos.y + Math.sin(a) * 2.4
    );
    steerDuck(d, orbit, 1.35, dt, 0.6);
    d.moving = damp(d.moving, 0.5, 4, dt);
  }
  updateDuckVisual(d, dt, t, d.moving > 0.2);
  const bar = guardHealthBars.get(d);
  if (bar) {
    const pct = clamp(d.hp / d.maxHp, 0, 1);
    bar.fill.scale.x = Math.max(0.03, pct);
    bar.fill.position.x = -(1 - pct) * 0.57;
    bar.group.quaternion.copy(d.group.quaternion).invert().multiply(camera.quaternion);
  }
}

function updateRaider(d, dt, t) {
  if (state.ended) { updateDuckVisual(d, dt, t, false); return; }
  const target = new THREE.Vector3(ownNestPos.x, 0, ownNestPos.y);
  const dd = steerDuck(d, target, 3.0, dt, 2.3);
  d.moving = damp(d.moving, dd > 2.3 ? 1 : 0, 6, dt);
  if (dd <= 2.5) {
    d.group.rotation.y = smoothAngle(d.group.rotation.y, Math.atan2(ownNestPos.x - d.group.position.x, ownNestPos.y - d.group.position.z), 5, dt);
    if ((d.cooldown -= dt) <= 0) {
      d.cooldown = 1.55;
      d.peck = 0.24;
      damageOwnNest(6, d);
    }
  }
  updateDuckVisual(d, dt, t, d.moving > 0.2);
  const bar = guardHealthBars.get(d);
  if (bar) {
    const pct = clamp(d.hp / d.maxHp, 0, 1);
    bar.fill.scale.x = Math.max(0.03, pct);
    bar.fill.position.x = -(1 - pct) * 0.57;
    bar.group.quaternion.copy(d.group.quaternion).invert().multiply(camera.quaternion);
  }
}

/* ------------------------------------------------------------------ */
/* Win / lose / reset                                                  */
/* ------------------------------------------------------------------ */
function winGame() {
  if (state.ended) return;
  state.ended = true;
  state.won = true;
  state.shake = 0.85;
  playSound('win');
  rivalNest.userData.dead = true;
  for (let i = 0; i < 5; i++) {
    setTimeout(() => spawnBurst(rivalNest.position, i % 2 ? 0xf4c784 : 0xe47460, 26, 3.6, 0.9), i * 110);
  }
  ui.modalIcon.textContent = '🏆';
  ui.modalTitle.textContent = 'Pond champion!';
  ui.modalCopy.textContent = `Bramble's nest is driftwood. You gathered, built and defended Willowmere — with ${state.teammates.length ? `your flock of ${1 + state.teammates.length}` : 'a very brave solo paddle'}.`;
  setTimeout(() => { ui.modal.hidden = false; }, 900);
  toast('Bramble’s nest has fallen!');
}

function loseGame() {
  if (state.ended) return;
  state.ended = true;
  state.won = false;
  playSound('lose');
  ui.modalIcon.textContent = '🪶';
  ui.modalTitle.textContent = 'Nest in ruins…';
  ui.modalCopy.textContent = 'Rook pecked your home apart. Gather faster, recruit a flockmate and repair the reed palace.';
  setTimeout(() => { ui.modal.hidden = false; }, 750);
  toast('Your nest was destroyed. The pond will remember.');
}

function resetGame() {
  state.resources = { reed: 12, pebble: 8, feather: 3 };
  state.nestLevel = 1;
  state.nestHealth = 100;
  state.nestMax = 100;
  state.rivalHealth = 160;
  state.rivalMax = 160;
  state.ended = false;
  state.won = false;
  state.peckDamage = 13;
  state.peckCooldown = 0;
  state.raidTimer = 19;
  state.teammates = [];
  state.shake = 0;
  state.playTime = 0;
  state.lastThornHint = -10;
  allyIndex = 0;
  ui.modal.hidden = true;
  partnerResetStyles();
  rebuildOwnNest();
  rebuildRivalNest();
  rivalNest.userData.dead = false;
  // clear team
  for (const d of flock) scene.remove(d.group);
  flock.length = 0;
  // clear raiders
  for (const d of [...raiders]) removeRival(d);
  // reset guards
  const guardHomes = [
    [bramble, rivalNestPos.x + 2.0, rivalNestPos.y + 1.1],
    [sable, rivalNestPos.x - 1.6, rivalNestPos.y + 1.8],
    [moss, rivalNestPos.x + 0.4, rivalNestPos.y + 2.4],
  ];
  for (const [d, x, z] of guardHomes) {
    d.group.position.set(x, 0.04, z);
    d.hp = d.maxHp;
    d.stun = 0;
    d.cooldown = 1;
    d.home.set(x, 0, z);
  }
  playerDuck.group.position.copy(playerSpawn);
  playerDuck.group.rotation.y = 2.4;
  playerDuck.peck = 0;
  for (const node of resourceNodes) {
    node.alive = true;
    node.group.visible = true;
    const p = freeWaterPoint();
    node.x = p.x;
    node.z = p.z;
    node.group.position.set(p.x, 0.03, p.z);
  }
  playerMarker.position.set(playerSpawn.x, 0.065, playerSpawn.z);
  updateResources();
  updateCrew();
  updateNestUI();
  updateStyleUI();
  drawHealthSprite();
  toast('A fresh pond, a fresh grudge. Go get ’em.');
}

function partnerResetStyles() {
  state.styleIndex = 0;
  updateStyleUI();
}

/* ------------------------------------------------------------------ */
/* Responsive framing                                                  */
/* ------------------------------------------------------------------ */
const baseCamPos = new THREE.Vector3();
function resize() {
  const w = Math.max(1, canvas.clientWidth);
  const h = Math.max(1, canvas.clientHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.8);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const portrait = w / h < 0.82;
  camera.fov = portrait ? 46 : 35;
  if (portrait) {
    baseCamPos.set(18.8, 23.2, 20.8).add(CAM_TARGET);
  } else if (w / h > 1.55) {
    baseCamPos.set(16.2, 18.4, 17.2).add(CAM_TARGET);
  } else {
    baseCamPos.set(17.2, 19.4, 18.1).add(CAM_TARGET);
  }
  camera.position.copy(baseCamPos);
  camera.lookAt(CAM_TARGET);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 200));

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */
let hudTimer = 0;
let miniTimer = 0;
let lastRaidWarning = -1;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.045);
  const t = (state.playTime += dt);
  waterUniforms.uTime.value = t;

  if (state.peckCooldown > 0) state.peckCooldown -= dt;

  if (!state.ended) {
    state.raidTimer -= dt;
    if (state.raidTimer <= 0 && raiders.length < 2) {
      spawnRaider();
      state.raidTimer = rand(25, 34);
      lastRaidWarning = state.raidTimer;
    } else if (state.raidTimer < 6 && lastRaidWarning < 0) {
      lastRaidWarning = 1;
      toast('Raider inbound! Get back to your nest.');
      playSound('alarm');
    }
    if (state.raidTimer > 6) lastRaidWarning = -1;
    updatePlayer(dt, t);
    for (const d of flock) updateAlly(d, dt, t);
    for (const d of rivals) updateRival(d, dt, t);
    for (const d of raiders) updateRaider(d, dt, t);
  } else {
    updatePlayer(dt, t);
    for (const d of flock) updateAlly(d, dt, t);
    for (const d of rivals) updateRival(d, dt, t);
    for (const d of raiders) updateRaider(d, dt, t);
  }

  updateResourceNodes(dt, t);
  updateEffects(dt);

  // living pond details
  for (const pad of pads) {
    pad.position.y = 0.065 + Math.sin(t * 1.2 + pad.userData.phase) * 0.012;
    pad.rotation.z = Math.sin(t * 0.6 + pad.userData.phase) * 0.018;
  }
  motes.rotation.y = t * 0.008;
  motes.position.y = Math.sin(t * 0.35) * 0.12;
  water.position.y = Math.sin(t * 0.7) * 0.008;

  if (nestFlavor.ownFlag) nestFlavor.ownFlag.rotation.z = -Math.PI / 2 + Math.sin(t * 2.1) * 0.1;
  if (nestFlavor.rivalGem) {
    nestFlavor.rivalGem.rotation.y = t * 1.2;
    nestFlavor.rivalGem.position.y = 1.55 + Math.sin(t * 2.4) * 0.08;
    nestFlavor.rivalGem.scale.setScalar(1 + Math.sin(t * 4) * 0.05);
  }
  if (nestFlavor.lantern) nestFlavor.lantern.rotation.y = t * 0.4;
  warmFill.intensity = 18 + Math.sin(t * 5.5) * 1.6;

  // nest hit reactions
  if (ownNest.userData.shake > 0) {
    ownNest.userData.shake -= dt;
    const s = Math.max(0, ownNest.userData.shake);
    ownNest.position.x = ownNestPos.x + Math.sin(t * 72) * s * 0.34;
    ownNest.position.z = ownNestPos.y + Math.cos(t * 63) * s * 0.24;
  } else {
    ownNest.position.x = damp(ownNest.position.x, ownNestPos.x, 12, dt);
    ownNest.position.z = damp(ownNest.position.z, ownNestPos.y, 12, dt);
  }
  if (rivalNest.userData.shake > 0) {
    rivalNest.userData.shake -= dt;
    const s = Math.max(0, rivalNest.userData.shake);
    rivalNest.position.x = rivalNestPos.x + Math.sin(t * 75) * s * 0.36;
    rivalNest.position.z = rivalNestPos.y + Math.cos(t * 66) * s * 0.26;
  } else {
    rivalNest.position.x = damp(rivalNest.position.x, rivalNestPos.x, 12, dt);
    rivalNest.position.z = damp(rivalNest.position.z, rivalNestPos.y, 12, dt);
  }
  if (rivalNest.userData.dead) {
    rivalNest.position.y = damp(rivalNest.position.y, -1.6, 1.2, dt);
    rivalNest.rotation.z = damp(rivalNest.rotation.z, 0.28, 1.3, dt);
  } else {
    rivalNest.position.y = damp(rivalNest.position.y, 0, 3, dt);
    rivalNest.rotation.z = damp(rivalNest.rotation.z, 0, 3, dt);
  }

  // HUD at a calm cadence
  hudTimer += dt;
  if (hudTimer > 0.28) {
    hudTimer = 0;
    updateNestUI();
  }
  miniTimer += dt;
  if (miniTimer > 0.12) {
    miniTimer = 0;
    drawMinimap();
  }

  // camera spring + impact shake
  camera.position.copy(baseCamPos);
  if (state.shake > 0.002) {
    camera.position.x += rand(-1, 1) * state.shake * 0.5;
    camera.position.y += rand(-1, 1) * state.shake * 0.28;
    camera.position.z += rand(-1, 1) * state.shake * 0.5;
    state.shake = Math.max(0, state.shake - dt * 2.2);
  }
  camera.lookAt(CAM_TARGET);
  renderer.render(scene, camera);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
resize();
updateResources();
updateCrew();
updateNestUI();
updateStyleUI();
drawMinimap();
drawHealthSprite();
playerMarker.position.set(playerSpawn.x, 0.065, playerSpawn.z);

document.querySelector('.footer-link')?.addEventListener('click', () => {
  toast('Paddle: WASD / joystick · Peck: SPACE · Upgrade: E · Team: T');
});

setTimeout(() => toast('Paddle over reeds, pebbles & feathers. Build, recruit, then raid Bramble.'), 2400);
setTimeout(() => {
  if (!state.teammates.length && !state.ended) toast('Tip: team up with a flockmate to peck harder.');
}, 13000);

animate();

// Exposed for lightweight QA / playful console tinkering.
window.__nestbound = {
  state, playerDuck, rivalNestPos, ownNestPos, rivals, flock, raiders, resourceNodes,
  renderer, scene, camera,
  tryUpgrade, recruitAlly, playerPeck, damageRival, damageOwnNest, spawnRaider, resetGame,
};

