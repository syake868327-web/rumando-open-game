// ルマンド開封チャレンジ - 3D ゲーム本体（three.js）
import * as THREE from 'three';
import * as Ranking from './ranking.js';

// ---------------------------------------------------------------------------
// 定数（袋のローカル座標系: x=横, y=縦(上が開封口), z=厚み）
// ---------------------------------------------------------------------------
const W = 1.5;                 // 袋シェイプの横幅
const HALF = W / 2;
const BEVEL = 0.16;            // 押し出しのベベル（ふくらみ）
const BODY_TOP = 1.85;
const BODY_BOTTOM = -1.85;
const BODY_VIS_TOP = BODY_TOP + BEVEL;   // 見た目上の本体上端
const SEAL_TOP = 2.45;
const SEAL_BOTTOM = -2.45;
const SEAL_CENTER = (BODY_VIS_TOP + SEAL_TOP) / 2; // 理想の切り口
const BODY_DEPTH = 0.3;
const BODY_BEVEL_T = 0.2;
const MID_Z = BODY_DEPTH / 2;          // 袋の中心面 (0.15)
const SEAL_DEPTH = 0.03;
const STICK_LEN = 3.5;
const STICK_TOP = STICK_LEN / 2;
const PULL_TOTAL = STICK_LEN + 0.45;

const TEAR_SPEED_OK = 2.5;     // これ以上速く破るとポロポロ
const PULL_SPEED_OK = 2.6;
const PULL_SPEED_SNAG = 0.9;
const GAUGE_MAX = 6;

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const canvas = $('game');
const hud = $('hud');
const integrityBar = $('integrity-bar');
const integrityText = $('integrity-text');
const timeText = $('time-text');
const phaseText = $('phase-text');
const gauge = $('gauge');
const gaugeZone = $('gauge-zone');
const gaugeNeedle = $('gauge-needle');
const gaugeLabel = $('gauge-label');
const toastEl = $('toast');
const startScreen = $('start-screen');
const resultScreen = $('result-screen');
const rankingScreen = $('ranking-screen');

// ---------------------------------------------------------------------------
// three.js 基本セットアップ
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf4e8d8);
scene.fog = new THREE.Fog(0xf4e8d8, 18, 40);

const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
const camTarget = new THREE.Vector3(0, 0.2, 0);
const camDir = new THREE.Vector3(0, 0.93, 0.37).normalize();
let camFocusY = 0;        // 袋ローカル y の注視点
let camSpanY = 5.6;       // 見せたい縦幅
let camFocusYGoal = 0;
let camSpanYGoal = 5.6;

scene.add(new THREE.HemisphereLight(0xfff6ea, 0x8a6a50, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.1);
sun.position.set(3, 9, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -6;
sun.shadow.camera.right = 6;
sun.shadow.camera.top = 8;
sun.shadow.camera.bottom = -8;
sun.shadow.bias = -0.0005;
scene.add(sun);
const rim = new THREE.DirectionalLight(0xd9c2ff, 0.6);
rim.position.set(-5, 4, -6);
scene.add(rim);

// テーブル
function makeWoodTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#c99a6b';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 90; i++) {
    const y = Math.random() * 512;
    g.strokeStyle = `rgba(${110 + Math.random() * 40},${70 + Math.random() * 30},${40},${0.08 + Math.random() * 0.12})`;
    g.lineWidth = 1 + Math.random() * 3;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x * 0.02 + i) * 4);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 4);
  return t;
}
const table = new THREE.Mesh(
  new THREE.PlaneGeometry(60, 60),
  new THREE.MeshStandardMaterial({ map: makeWoodTexture(), roughness: 0.75 })
);
table.rotation.x = -Math.PI / 2;
table.receiveShadow = true;
scene.add(table);

// ---------------------------------------------------------------------------
// テクスチャ（オリジナルのパッケージデザイン）
// ---------------------------------------------------------------------------
function makeBagTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 1024;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0, '#3c1667');
  grad.addColorStop(0.35, '#7a3fc0');
  grad.addColorStop(0.5, '#9a63dc');
  grad.addColorStop(0.65, '#7a3fc0');
  grad.addColorStop(1, '#3c1667');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 1024);
  // ゴールドの帯
  g.fillStyle = '#e8c36a';
  g.fillRect(40, 0, 6, 1024);
  g.fillRect(466, 0, 6, 1024);
  g.fillStyle = 'rgba(232,195,106,0.5)';
  g.fillRect(56, 0, 2, 1024);
  g.fillRect(454, 0, 2, 1024);
  // きらきら
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(255,255,255,${0.15 + Math.random() * 0.3})`;
    const x = 70 + Math.random() * 372;
    const y = Math.random() * 1024;
    g.beginPath();
    g.arc(x, y, 1 + Math.random() * 2.5, 0, Math.PI * 2);
    g.fill();
  }
  // 縦書き風ラベル（回転して長辺方向に配置）
  g.save();
  g.translate(256, 512);
  g.rotate(-Math.PI / 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.font = '900 120px "Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif';
  g.fillText('クレープ', 4, -44);
  g.fillStyle = '#fffaf0';
  g.fillText('クレープ', 0, -48);
  g.font = '700 64px "Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif';
  g.fillStyle = '#f3d98e';
  g.fillText('ココアクリーム', 0, 62);
  g.font = 'italic 700 34px Georgia,serif';
  g.fillStyle = 'rgba(255,250,240,0.85)';
  g.fillText('~ crêpe cookie ~', 0, 128);
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  // ExtrudeGeometry のキャップ UV = (x, y) ワールド単位 → 0..1 に変換
  const wv = W + BEVEL * 2;
  const hv = (BODY_TOP + BEVEL) * 2;
  t.repeat.set(1 / wv, 1 / hv);
  t.offset.set(0.5, 0.5);
  return t;
}

function makeSealTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#8d5fc4';
  g.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 128; x += 8) {
    g.fillStyle = 'rgba(40,10,70,0.45)';
    g.fillRect(x, 0, 3, 128);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(x + 4, 0, 1, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 4);
  return t;
}

function makeStickTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#6a3a1c';
  g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 140; i++) {
    g.strokeStyle = Math.random() < 0.35 ? 'rgba(232,196,140,0.55)' : 'rgba(60,30,12,0.5)';
    g.lineWidth = 1 + Math.random() * 2;
    const x = Math.random() * 256;
    g.beginPath();
    g.moveTo(x, 0);
    for (let y = 0; y <= 512; y += 32) g.lineTo(x + Math.sin(y * 0.05 + i) * 6, y);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const bagMat = new THREE.MeshPhysicalMaterial({
  map: makeBagTexture(), roughness: 0.28, metalness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.25,
});
const sealMat = new THREE.MeshStandardMaterial({
  map: makeSealTexture(), roughness: 0.35, metalness: 0.6, side: THREE.DoubleSide,
});
const stickMat = new THREE.MeshStandardMaterial({ map: makeStickTexture(), roughness: 0.85 });
const crumbMats = [
  new THREE.MeshStandardMaterial({ color: 0x5e3216, roughness: 0.9 }),
  new THREE.MeshStandardMaterial({ color: 0xd9b07a, roughness: 0.9 }),
  new THREE.MeshStandardMaterial({ color: 0x7b4523, roughness: 0.9 }),
];

// ---------------------------------------------------------------------------
// 袋のジオメトリ生成
// ---------------------------------------------------------------------------
const N_SAMPLES = 61;
const XS = Array.from({ length: N_SAMPLES }, (_, i) => -HALF + (W * i) / (N_SAMPLES - 1));
const zig = (i, base, dir) => base - dir * (i % 2 === 0 ? 0 : 0.06);

function bandShape(lower, upper) {
  const s = new THREE.Shape();
  const lo = XS.map((_, i) => lower(i));
  const hi = XS.map((_, i) => Math.max(lo[i] + 0.003, upper(i)));
  s.moveTo(XS[0], lo[0]);
  for (let i = 1; i < N_SAMPLES; i++) s.lineTo(XS[i], lo[i]);
  for (let i = N_SAMPLES - 1; i >= 0; i--) s.lineTo(XS[i], hi[i]);
  s.closePath();
  return s;
}

function bodyGeometry(upper) {
  const shape = bandShape(() => BODY_BOTTOM, upper);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: BODY_DEPTH, bevelEnabled: true, bevelThickness: BODY_BEVEL_T,
    bevelSize: BEVEL, bevelSegments: 5, curveSegments: 4,
  });
  geo.computeVertexNormals();
  return geo;
}

function thinGeometry(lower, upper, depth = SEAL_DEPTH) {
  const geo = new THREE.ExtrudeGeometry(bandShape(lower, upper), { depth, bevelEnabled: false });
  geo.translate(0, 0, MID_Z - depth / 2);
  return geo;
}

function makeStickGeometry() {
  const geo = new THREE.CylinderGeometry(0.55, 0.55, STICK_LEN, 32, 60, false);
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const ang = Math.atan2(v.z, v.x);
    const r = Math.hypot(v.x, v.z);
    if (r > 0.01) {
      const k = 1 + 0.035 * Math.sin(v.y * 26 + ang * 2) + 0.025 * Math.sin(ang * 7);
      v.x *= k; v.z *= k;
    }
    // 端を少し丸める
    const endT = Math.max(0, Math.abs(v.y) - (STICK_LEN / 2 - 0.12)) / 0.12;
    v.x *= 1 - 0.15 * endT * endT;
    v.z *= 0.42 * (1 - 0.15 * endT * endT);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// シーングラフ
// ---------------------------------------------------------------------------
const bag = new THREE.Group();
bag.rotation.x = -Math.PI / 2;
bag.position.y = BODY_BEVEL_T + 0.01;
scene.add(bag);

let bodyMesh, topSealMesh, bottomSealMesh, sealRemainMesh, stick;
let flyingPiece = null;

const stickGeo = makeStickGeometry();

function shadowed(mesh) {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function disposeMesh(m) {
  if (!m) return;
  m.parent?.remove(m);
  m.geometry?.dispose();
}

function buildBag() {
  [bodyMesh, topSealMesh, bottomSealMesh, sealRemainMesh, stick].forEach(disposeMesh);
  if (flyingPiece) { flyingPiece.parent?.remove(flyingPiece); flyingPiece = null; }
  bodyMesh = shadowed(new THREE.Mesh(bodyGeometry(() => BODY_TOP), bagMat));
  topSealMesh = shadowed(new THREE.Mesh(
    thinGeometry(() => BODY_TOP, (i) => zig(i, SEAL_TOP, 1)), sealMat));
  bottomSealMesh = shadowed(new THREE.Mesh(
    thinGeometry((i) => zig(i, SEAL_BOTTOM, -1), () => BODY_BOTTOM), sealMat));
  sealRemainMesh = null;
  bag.add(bodyMesh, topSealMesh, bottomSealMesh);
  stick = shadowed(new THREE.Mesh(stickGeo, stickMat));
  stick.position.set(0, 0, MID_Z);
  stick.rotation.set(0, 0, 0);
  bag.add(stick);
}

// 開封ガイド（点線 + 矢印）
const guide = new THREE.Group();
{
  const pts = [new THREE.Vector3(-HALF - 0.1, SEAL_CENTER, MID_Z + 0.03), new THREE.Vector3(HALF + 0.1, SEAL_CENTER, MID_Z + 0.03)];
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.08, gapSize: 0.06, transparent: true, opacity: 0.9 })
  );
  line.computeLineDistances();
  guide.add(line);
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(0, 0.12); arrowShape.lineTo(0.22, 0); arrowShape.lineTo(0, -0.12); arrowShape.lineTo(0.05, 0);
  arrowShape.closePath();
  const arrow = new THREE.Mesh(new THREE.ShapeGeometry(arrowShape), new THREE.MeshBasicMaterial({ color: 0xffd34d }));
  arrow.position.set(-HALF - 0.45, SEAL_CENTER, MID_Z + 0.05);
  arrow.name = 'arrow';
  guide.add(arrow);
  // ノッチ（切り込み）
  const notch = new THREE.Shape();
  notch.moveTo(-HALF - 0.02, SEAL_CENTER + 0.07);
  notch.lineTo(-HALF + 0.12, SEAL_CENTER);
  notch.lineTo(-HALF - 0.02, SEAL_CENTER - 0.07);
  notch.closePath();
  const notchMesh = new THREE.Mesh(new THREE.ShapeGeometry(notch), new THREE.MeshBasicMaterial({ color: 0xf4e8d8 }));
  notchMesh.position.z = MID_Z + 0.025;
  guide.add(notchMesh);
}
bag.add(guide);

// 破れ目の線
const tearLineMat = new THREE.LineBasicMaterial({ color: 0xffffff });
const tearLineShadowMat = new THREE.LineBasicMaterial({ color: 0x2a0c45 });
const tearLine = new THREE.Line(new THREE.BufferGeometry(), tearLineMat);
const tearLine2 = new THREE.Line(new THREE.BufferGeometry(), tearLineShadowMat);
bag.add(tearLine, tearLine2);

// ---------------------------------------------------------------------------
// くず（パーティクル）
// ---------------------------------------------------------------------------
const crumbGeo = new THREE.IcosahedronGeometry(0.045, 0);
const crumbs = [];
const MAX_CRUMBS = 500;

function spawnCrumb(worldPos, big = false) {
  const m = new THREE.Mesh(crumbGeo, crumbMats[(Math.random() * crumbMats.length) | 0]);
  const s = (big ? 1.8 : 0.6) + Math.random() * (big ? 1.4 : 0.9);
  m.scale.set(s, s * (0.5 + Math.random() * 0.6), s);
  m.position.copy(worldPos);
  m.castShadow = true;
  m.userData.v = new THREE.Vector3((Math.random() - 0.5) * 2.2, 1.2 + Math.random() * 2.2, (Math.random() - 0.5) * 2.2);
  m.userData.w = new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10);
  m.userData.r = 0.03 * s;
  scene.add(m);
  crumbs.push(m);
  if (crumbs.length > MAX_CRUMBS) {
    const old = crumbs.shift();
    scene.remove(old);
  }
}

function clearCrumbs() {
  crumbs.forEach((c) => scene.remove(c));
  crumbs.length = 0;
}

function updateCrumbs(dt) {
  for (const c of crumbs) {
    const v = c.userData.v;
    if (c.userData.rest) continue;
    v.y -= 9.8 * dt;
    c.position.addScaledVector(v, dt);
    c.rotation.x += c.userData.w.x * dt;
    c.rotation.y += c.userData.w.y * dt;
    if (c.position.y < c.userData.r) {
      c.position.y = c.userData.r;
      v.y *= -0.3;
      v.x *= 0.6; v.z *= 0.6;
      c.userData.w.multiplyScalar(0.5);
      if (Math.abs(v.y) < 0.2 && v.lengthSq() < 0.05) c.userData.rest = true;
    }
  }
}

// ---------------------------------------------------------------------------
// サウンド（WebAudio で生成）
// ---------------------------------------------------------------------------
let audio = null;
let muted = localStorage.getItem('rumando-muted') === '1';
let noiseBuf = null;
function ensureAudio() {
  if (audio || muted) return;
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    noiseBuf = audio.createBuffer(1, audio.sampleRate * 0.5, audio.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch { audio = null; }
}
function noise(dur, freq, gain, q = 1) {
  if (!audio || muted) return;
  const src = audio.createBufferSource();
  src.buffer = noiseBuf;
  const f = audio.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = audio.createGain();
  const t = audio.currentTime;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(audio.destination);
  src.start(t, Math.random() * 0.3, dur);
}
function tone(freq, dur, gain = 0.15, type = 'sine') {
  if (!audio || muted) return;
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.type = type; o.frequency.value = freq;
  const t = audio.currentTime;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(audio.destination);
  o.start(t); o.stop(t + dur);
}

// ---------------------------------------------------------------------------
// ゲーム状態
// ---------------------------------------------------------------------------
const state = {
  phase: 'idle', // idle | tear | opening | pull | finish | result
  damage: 0,
  pendingCrumbs: 0,
  startTime: 0,
  endTime: 0,
  dragging: false,
  path: [],
  tearX: -HALF,
  lastTime: 0,
  speed: 0,
  driftA: 0, driftF: 0, driftP: 0,
  pull: 0,
  pullLastY: 0,
  pullLastX: 0,
  snags: [],
  inSnag: false,
  straightness: 1,
  lastSound: 0,
  warnedDeep: false,
  warnedEdge: false,
  warnedFast: 0,
};

function integrity() {
  return Math.max(0, 100 - state.damage);
}

function addDamage(amount, worldPos, big = false) {
  if (amount <= 0) return;
  state.damage += amount;
  state.pendingCrumbs += amount;
  let spawned = 0;
  while (state.pendingCrumbs >= 0.35 && spawned < 12) {
    state.pendingCrumbs -= 0.35;
    spawnCrumb(worldPos, big && Math.random() < 0.4);
    spawned++;
  }
  const now = performance.now();
  if (now - state.lastSound > 90) {
    noise(0.06, 2500 + Math.random() * 1500, 0.25, 3);
    state.lastSound = now;
  }
}

function drift(x) {
  const u = x + HALF;
  return state.driftA * (Math.sin(state.driftF * u + state.driftP) - Math.sin(state.driftP));
}

// ---------------------------------------------------------------------------
// 入力
// ---------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const tmpPlane = new THREE.Plane();
const tmpN = new THREE.Vector3();
const tmpP = new THREE.Vector3();

function pointerToLocal(ev, zLocal = MID_Z) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  bag.updateMatrixWorld();
  tmpN.set(0, 0, 1).transformDirection(bag.matrixWorld);
  tmpP.set(0, 0, zLocal);
  bag.localToWorld(tmpP);
  tmpPlane.setFromNormalAndCoplanarPoint(tmpN, tmpP);
  const hit = raycaster.ray.intersectPlane(tmpPlane, new THREE.Vector3());
  return hit ? bag.worldToLocal(hit) : null;
}

function localToWorld(x, y, z = MID_Z) {
  return bag.localToWorld(new THREE.Vector3(x, y, z));
}

canvas.addEventListener('pointerdown', (ev) => {
  ensureAudio();
  if (audio?.state === 'suspended') audio.resume();
  const p = pointerToLocal(ev);
  if (!p) return;
  if (state.phase === 'tear') {
    const last = state.path[state.path.length - 1];
    const near = state.path.length === 0
      ? p.x < -HALF + 0.6 && Math.abs(p.y - SEAL_CENTER) < 0.7
      : Math.hypot(p.x - last.x, (p.y - last.y) * 0.8) < 0.7;
    if (!near) {
      toast(state.path.length === 0 ? '左の切り込み（▶）から右へなぞってね' : '破れ目の続きからなぞってね');
      return;
    }
    if (!state.startTime) state.startTime = performance.now();
    if (state.path.length === 0) state.path.push({ x: -HALF, y: SEAL_CENTER });
    state.dragging = true;
    state.lastTime = performance.now();
    canvas.setPointerCapture(ev.pointerId);
  } else if (state.phase === 'pull') {
    state.dragging = true;
    state.pullLastY = p.y;
    state.pullLastX = p.x;
    state.lastTime = performance.now();
    canvas.setPointerCapture(ev.pointerId);
  }
});

canvas.addEventListener('pointermove', (ev) => {
  if (!state.dragging) return;
  const p = pointerToLocal(ev);
  if (!p) return;
  const now = performance.now();
  const dt = Math.max(0.004, (now - state.lastTime) / 1000);
  state.lastTime = now;
  if (state.phase === 'tear') tearMove(p, dt);
  else if (state.phase === 'pull') pullMove(p, dt);
});

const endDrag = () => {
  state.dragging = false;
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ---------------------------------------------------------------------------
// 開封フェーズ
// ---------------------------------------------------------------------------
function tearMove(p, dt) {
  const last = state.path[state.path.length - 1];
  if (p.x <= last.x + 0.005) {
    state.speed *= 0.85;
    return;
  }
  const targetX = Math.min(HALF, p.x);
  // 1回の移動を細かく分割して処理
  const total = targetX - last.x;
  const steps = Math.max(1, Math.ceil(total / 0.02));
  const instSpeed = total / dt;
  state.speed = state.speed * 0.6 + instSpeed * 0.4;
  let prev = last;
  for (let s = 1; s <= steps; s++) {
    const x = last.x + (total * s) / steps;
    const dx = x - prev.x;
    const jitter = (Math.random() - 0.5) * 0.012 * (1 + state.speed);
    let y = p.y + drift(x) + jitter;
    // 破れの傾きには限界がある
    const maxDy = dx * 1.1 + 0.004;
    y = THREE.MathUtils.clamp(y, prev.y - maxDy, prev.y + maxDy);
    y = THREE.MathUtils.clamp(y, BODY_BOTTOM + 1.2, SEAL_TOP - 0.03);
    const pt = { x, y };
    state.path.push(pt);
    const wp = localToWorld(x, y, MID_Z + 0.2);

    // 速すぎ → クッキーに振動が伝わってポロポロ
    if (state.speed > TEAR_SPEED_OK) {
      addDamage(dx * (state.speed - TEAR_SPEED_OK) * 6, wp);
      if (performance.now() - state.warnedFast > 1500) { toast('はやすぎ！ポロポロ…'); state.warnedFast = performance.now(); }
    }
    // 本体まで裂けた
    if (y < BODY_VIS_TOP) {
      addDamage(dx * (BODY_VIS_TOP - y) * 100, wp, true);
      if (!state.warnedDeep) { toast('袋の本体まで破れてる！'); state.warnedDeep = true; }
    }
    // クッキーまで届いた
    if (y < STICK_TOP) {
      addDamage(dx * (STICK_TOP - y) * 150, wp, true);
    }
    // 端に抜けそう
    if (y > SEAL_TOP - 0.06) {
      addDamage(dx * 25, wp);
      if (!state.warnedEdge) { toast('端に抜けそう！もう少し下を'); state.warnedEdge = true; }
    }
    prev = pt;
  }
  const now = performance.now();
  if (now - state.lastSound > 45) {
    noise(0.05, 1800 + state.speed * 400, 0.18 + Math.min(0.3, state.speed * 0.04), 0.8);
    state.lastSound = now;
  }
  updateTearLine();
  if (prev.x >= HALF - 0.001) finishTear();
}

function updateTearLine() {
  const pts = state.path.map((q) => new THREE.Vector3(q.x, q.y, q.y < BODY_VIS_TOP ? MID_Z + BODY_DEPTH / 2 + BODY_BEVEL_T * 0.9 : MID_Z + 0.03));
  const pts2 = state.path.map((q) => new THREE.Vector3(q.x, q.y - 0.02, q.y < BODY_VIS_TOP ? MID_Z + BODY_DEPTH / 2 + BODY_BEVEL_T * 0.9 : MID_Z + 0.03));
  tearLine.geometry.dispose();
  tearLine2.geometry.dispose();
  tearLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  tearLine2.geometry = new THREE.BufferGeometry().setFromPoints(pts2);
}

function tearAt(x) {
  const path = state.path;
  if (x <= path[0].x) return path[0].y;
  for (let i = 1; i < path.length; i++) {
    if (path[i].x >= x) {
      const a = path[i - 1];
      const b = path[i];
      const t = (x - a.x) / Math.max(1e-6, b.x - a.x);
      return a.y + (b.y - a.y) * t;
    }
  }
  return path[path.length - 1].y;
}

function computeStraightness() {
  let sum = 0;
  for (let i = 0; i < N_SAMPLES; i++) sum += Math.abs(tearAt(XS[i]) - SEAL_CENTER);
  const mean = sum / N_SAMPLES;
  return THREE.MathUtils.clamp(1 - mean / 0.3, 0, 1);
}

function finishTear() {
  state.dragging = false;
  state.phase = 'opening';
  state.straightness = computeStraightness();
  guide.visible = false;
  tearLine.visible = tearLine2.visible = false;
  tone(880, 0.12, 0.12, 'triangle');
  setTimeout(() => tone(1320, 0.18, 0.1, 'triangle'), 90);
  noise(0.25, 1500, 0.4, 0.6);

  const ty = XS.map((x) => tearAt(x));
  // 残る部分
  disposeMesh(bodyMesh);
  disposeMesh(topSealMesh);
  bodyMesh = shadowed(new THREE.Mesh(bodyGeometry((i) => Math.min(BODY_TOP, Math.max(BODY_BOTTOM + 0.5, ty[i] - BEVEL))), bagMat));
  bag.add(bodyMesh);
  if (ty.some((y) => y > BODY_TOP + 0.01)) {
    sealRemainMesh = shadowed(new THREE.Mesh(thinGeometry(() => BODY_TOP, (i) => Math.max(BODY_TOP, ty[i])), sealMat));
    bag.add(sealRemainMesh);
  }
  // 飛んでいく切れ端
  flyingPiece = new THREE.Group();
  const top = shadowed(new THREE.Mesh(thinGeometry((i) => Math.max(BODY_TOP, ty[i]), (i) => zig(i, SEAL_TOP, 1)), sealMat));
  flyingPiece.add(top);
  if (ty.some((y) => y < BODY_VIS_TOP)) {
    const chunk = shadowed(new THREE.Mesh(
      thinGeometry((i) => Math.min(BODY_TOP + BEVEL, ty[i]), () => BODY_TOP + BEVEL, BODY_DEPTH + BODY_BEVEL_T * 2), bagMat));
    flyingPiece.add(chunk);
  }
  bag.add(flyingPiece);
  flyingPiece.userData.t = 0;

  phaseText.textContent = 'STEP 2：中身を取り出す';
  setTimeout(() => {
    state.phase = 'pull';
    camFocusYGoal = 1.6;
    camSpanYGoal = 8.6;
    toast('上へゆっくり引っぱって取り出そう！', 2200);
    setGauge(PULL_SPEED_OK);
  }, 900);
}

// ---------------------------------------------------------------------------
// 取り出しフェーズ
// ---------------------------------------------------------------------------
function pullMove(p, dt) {
  const dy = p.y - state.pullLastY;
  const dx = p.x - state.pullLastX;
  state.pullLastY = p.y;
  state.pullLastX = p.x;
  const mouth = localToWorld(0, BODY_VIS_TOP + 0.05, MID_Z + 0.2);

  // 横ぶれ → 袋の口とこすれる
  const friction = 1 + (1 - state.straightness) * 1.5;
  if (Math.abs(dx) > 0.004) addDamage(Math.abs(dx) * 5 * friction, mouth);

  if (dy <= 0) {
    state.speed *= 0.8;
    return;
  }
  const step = Math.min(dy, 0.6);
  state.speed = state.speed * 0.6 + (step / dt) * 0.4;
  const prevPull = state.pull;
  state.pull = Math.min(PULL_TOTAL, state.pull + step);

  const snag = state.snags.find((s) => state.pull >= s.from && state.pull <= s.to);
  const limit = snag ? PULL_SPEED_SNAG : PULL_SPEED_OK;
  if (!!snag !== state.inSnag) {
    state.inSnag = !!snag;
    setGauge(limit);
    if (snag) { toast('引っかかってる！そーっと…', 1400); tone(330, 0.15, 0.1, 'square'); }
  }
  if (state.speed > limit) {
    addDamage(step * (state.speed - limit) * (snag ? 9 : 4), mouth, snag);
  }
  stick.position.y = state.pull;
  if (Math.random() < 0.3) noise(0.04, 900, 0.08, 1.5);
  if (prevPull < PULL_TOTAL && state.pull >= PULL_TOTAL) finishPull();
}

function finishPull() {
  state.dragging = false;
  state.phase = 'finish';
  state.endTime = performance.now();
  gauge.classList.add('hidden');
  phaseText.textContent = 'かんせい！';
  [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.25, 0.12, 'triangle'), i * 110));
  stick.userData.finishT = 0;
  setTimeout(showResult, 1700);
}

// ---------------------------------------------------------------------------
// スコア
// ---------------------------------------------------------------------------
function computeScore() {
  const timeMs = THREE.MathUtils.clamp(Math.round(state.endTime - state.startTime), 500, 3600000);
  const sec = timeMs / 1000;
  const timeBonus = THREE.MathUtils.clamp(1 - (sec - 6) / 24, 0, 1) * 1000;
  const integ = Math.round(integrity() * 10) / 10;
  const straight = Math.round(state.straightness * 1000) / 1000;
  const score = Math.min(10000, Math.max(0, Math.round(integ * 70 + straight * 2000 + timeBonus)));
  return { score, integrity: integ, straightness: straight, timeMs, timeBonus: Math.round(timeBonus) };
}

function rankTitle(score) {
  if (score >= 9500) return '伝説の開封師';
  if (score >= 9000) return '開封マイスター';
  if (score >= 8000) return 'ていねい職人';
  if (score >= 6500) return 'なかなかの腕前';
  if (score >= 4500) return 'ちょいポロ派';
  if (score >= 2500) return 'ポロポロ星人';
  return 'こなごなクラッシャー';
}

let lastResult = null;

function showResult() {
  state.phase = 'result';
  lastResult = computeScore();
  const r = lastResult;
  $('result-score').textContent = r.score.toLocaleString();
  $('result-title').textContent = rankTitle(r.score);
  $('result-integrity').textContent = `${r.integrity.toFixed(1)}%`;
  $('result-straight').textContent = `${Math.round(r.straightness * 100)}%`;
  $('result-time').textContent = `${(r.timeMs / 1000).toFixed(2)}秒`;
  $('submit-status').textContent = '';
  $('submit-status').className = 'status';
  $('signin-link').classList.add('hidden');
  $('submit-btn').disabled = false;
  const best = Number(localStorage.getItem('rumando-best') || 0);
  if (r.score > best) localStorage.setItem('rumando-best', String(r.score));
  $('result-best').textContent = r.score > best ? '自己ベスト更新！' : `この端末の自己ベスト: ${best.toLocaleString()}`;
  const text = `ルマンド開封チャレンジで ${r.score.toLocaleString()}点！【${rankTitle(r.score)}】完全度${r.integrity.toFixed(1)}% #ルマンド開封チャレンジ`;
  $('share-x').href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(location.origin + location.pathname)}`;
  show(resultScreen);
}

// ---------------------------------------------------------------------------
// UI ヘルパー
// ---------------------------------------------------------------------------
let toastTimer = 0;
function toast(msg, ms = 1500) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function setGauge(limit) {
  gauge.classList.remove('hidden');
  gaugeZone.style.width = `${(limit / GAUGE_MAX) * 100}%`;
  gaugeLabel.textContent = limit < 1.5 ? 'そーっと！' : 'スピード';
  gauge.classList.toggle('snag', limit < 1.5);
}

function show(el) {
  [startScreen, resultScreen, rankingScreen].forEach((e) => e.classList.toggle('hidden', e !== el));
}
function hideAll() {
  [startScreen, resultScreen, rankingScreen].forEach((e) => e.classList.add('hidden'));
}

function startGame() {
  clearCrumbs();
  buildBag();
  Object.assign(state, {
    phase: 'tear', damage: 0, pendingCrumbs: 0, startTime: 0, endTime: 0, dragging: false,
    path: [], speed: 0, pull: 0, inSnag: false, straightness: 1,
    warnedDeep: false, warnedEdge: false, warnedFast: 0,
    driftA: 0.09 + Math.random() * 0.12,
    driftF: 2 + Math.random() * 2.5,
    driftP: Math.random() * Math.PI * 2,
  });
  const a = 0.5 + Math.random() * 1.0;
  const b = a + 0.9 + Math.random() * 1.0;
  state.snags = [{ from: a, to: a + 0.45 }, { from: b, to: b + 0.45 }];
  guide.visible = true;
  tearLine.visible = tearLine2.visible = true;
  tearLine.geometry.dispose();
  tearLine2.geometry.dispose();
  tearLine.geometry = new THREE.BufferGeometry();
  tearLine2.geometry = new THREE.BufferGeometry();
  camFocusYGoal = 0;
  camSpanYGoal = 5.6;
  phaseText.textContent = 'STEP 1：切り口から開ける';
  setGauge(TEAR_SPEED_OK);
  hud.classList.remove('hidden');
  hideAll();
  toast('▶ の切り込みから右へ、点線にそってなぞろう！', 2600);
}

// ---------------------------------------------------------------------------
// ランキング UI
// ---------------------------------------------------------------------------
let currentUser = null;
Ranking.warmup();
Ranking.onUserChange((u) => {
  currentUser = u;
  const box = $('user-box');
  if (u) {
    box.classList.remove('hidden');
    $('user-name').textContent = u.displayName || 'ログイン中';
  } else {
    box.classList.add('hidden');
  }
});

async function openRanking() {
  show(rankingScreen);
  const list = $('ranking-list');
  const status = $('ranking-status');
  list.innerHTML = '';
  status.textContent = '読み込み中…';
  try {
    const rows = await Ranking.fetchRanking(50);
    const uid = currentUser?.uid;
    status.textContent = rows.length ? '' : 'まだ記録がありません。最初の開封師になろう！';
    rows.forEach((r, i) => {
      const li = document.createElement('li');
      if (r.ownerId === uid) li.classList.add('me');
      const rank = document.createElement('span'); rank.className = 'rank'; rank.textContent = `${i + 1}`;
      const name = document.createElement('span'); name.className = 'name'; name.textContent = r.name;
      const integ = document.createElement('span'); integ.className = 'integ'; integ.textContent = `${Number(r.integrity).toFixed(1)}%`;
      const score = document.createElement('span'); score.className = 'score'; score.textContent = Number(r.score).toLocaleString();
      li.append(rank, name, integ, score);
      list.append(li);
    });
  } catch (e) {
    console.error(e);
    status.textContent = 'ランキングを読み込めませんでした。時間をおいて再度お試しください。';
  }
}

const nameInput = $('name-input');
nameInput.value = localStorage.getItem('rumando-name') || '';

async function submit() {
  if (!lastResult) return;
  const status = $('submit-status');
  const name = nameInput.value.trim().replace(/[\u0000-\u001f<>]/g, '');
  if (name.length < 1 || name.length > 16) {
    status.textContent = 'ニックネームは1〜16文字で入力してね';
    status.className = 'status error';
    return;
  }
  localStorage.setItem('rumando-name', name);
  $('submit-btn').disabled = true;
  status.textContent = '登録中…';
  status.className = 'status';
  try {
    const res = await Ranking.submitScore({ name, ...lastResult, timeBonus: undefined });
    if (res.updated) {
      status.textContent = 'ランキングに登録しました！';
      status.className = 'status ok';
    } else {
      status.textContent = `登録済みの自己ベスト（${res.best.toLocaleString()}点）の方が高いので更新しませんでした`;
      status.className = 'status';
    }
  } catch (e) {
    console.error(e);
    if (e.message === 'SIGNIN_POPUP') {
      status.textContent = 'ログインできませんでした。新しいタブで開いてログインしてください。';
      const link = $('signin-link');
      link.href = Ranking.standaloneUrl();
      link.classList.remove('hidden');
    } else {
      status.textContent = '登録に失敗しました。もう一度お試しください。';
    }
    status.className = 'status error';
    $('submit-btn').disabled = false;
  }
}

$('start-btn').addEventListener('click', startGame);
$('retry-btn').addEventListener('click', startGame);
$('ranking-btn').addEventListener('click', openRanking);
$('result-ranking-btn').addEventListener('click', openRanking);
$('ranking-close').addEventListener('click', () => {
  if (state.phase === 'result') show(resultScreen);
  else show(startScreen);
});
$('submit-btn').addEventListener('click', submit);
$('logout-btn').addEventListener('click', () => Ranking.signOutUser());
$('howto-btn').addEventListener('click', () => {
  document.getElementById('howto').scrollIntoView({ behavior: 'smooth' });
});
const muteBtn = $('mute-btn');
const renderMute = () => { muteBtn.textContent = muted ? '🔇' : '🔊'; muteBtn.setAttribute('aria-label', muted ? '音をオンにする' : '音をオフにする'); };
renderMute();
muteBtn.addEventListener('click', () => {
  muted = !muted;
  localStorage.setItem('rumando-muted', muted ? '1' : '0');
  if (!muted) ensureAudio();
  renderMute();
});
if (Ranking.isEmbedded) {
  // 埋め込みプレビューではポップアップが使えないことがある
  $('signin-link').href = Ranking.standaloneUrl();
}

// ---------------------------------------------------------------------------
// ループ
// ---------------------------------------------------------------------------
function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
  }
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function updateCamera(dt) {
  const k = 1 - Math.exp(-dt * 3);
  camFocusY += (camFocusYGoal - camFocusY) * k;
  camSpanY += (camSpanYGoal - camSpanY) * k;
  const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const needW = 3.0;
  const dist = Math.max((camSpanY / 2) / tanH, (needW / 2) / (tanH * camera.aspect)) * 1.18;
  // 袋ローカル y → ワールド -z
  camTarget.set(0, 0.2, -camFocusY);
  camera.position.copy(camTarget).addScaledVector(camDir, dist);
  camera.lookAt(camTarget);
}

let prevT = performance.now();
let idleSpin = 0;
function loop(t) {
  const dt = Math.min(0.05, (t - prevT) / 1000);
  prevT = t;
  resize();
  updateCamera(dt);
  updateCrumbs(dt);

  if (state.phase === 'idle') {
    idleSpin += dt;
    bag.rotation.z = Math.sin(idleSpin * 0.6) * 0.12;
  } else {
    bag.rotation.z *= 0.9;
  }

  const arrow = guide.getObjectByName('arrow');
  if (arrow) arrow.position.x = -HALF - 0.45 + Math.sin(t / 220) * 0.06;

  if (flyingPiece) {
    flyingPiece.userData.t += dt;
    const ft = flyingPiece.userData.t;
    flyingPiece.position.set(ft * 1.6, ft * 2.2, ft * 2.5 - ft * ft * 2.5);
    flyingPiece.rotation.set(ft * 3, 0, ft * 2);
    if (ft > 1.4) {
      flyingPiece.traverse((o) => o.geometry?.dispose());
      flyingPiece.parent?.remove(flyingPiece);
      flyingPiece = null;
    }
  }

  if (state.phase === 'finish' && stick) {
    stick.userData.finishT += dt;
    const ft = stick.userData.finishT;
    stick.position.z = MID_Z + Math.min(1.2, ft * 1.5);
    stick.rotation.y = ft * 2.5;
  }

  // HUD
  if (state.phase === 'tear' || state.phase === 'pull' || state.phase === 'opening') {
    const integ = integrity();
    integrityBar.style.width = `${integ}%`;
    integrityBar.style.background = integ > 80 ? '#5cc46a' : integ > 50 ? '#f2b33d' : '#e2574c';
    integrityText.textContent = `${integ.toFixed(1)}%`;
    const elapsed = state.startTime ? (performance.now() - state.startTime) / 1000 : 0;
    timeText.textContent = `${elapsed.toFixed(1)}秒`;
    if (!state.dragging) state.speed *= 0.9;
    gaugeNeedle.style.left = `${Math.min(100, (state.speed / GAUGE_MAX) * 100)}%`;
  }

  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

buildBag();
guide.visible = false;
requestAnimationFrame(loop);
