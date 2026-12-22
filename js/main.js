// ルマンド開封チャレンジ - リアル3D版（three.js）
// 実物どおりの開け方：上端ギザギザの谷間（右寄り）から細いフィルム帯を縦（上→下）へピリピリ裂き、
// 本体スリーブを残したまま片側を開けて、繊細なクレープ生地を欠けさせずに取り出す。
import * as THREE from 'three';
import * as Ranking from './ranking.js';

// ---------------------------------------------------------------------------
// 寸法定数（bag ローカル座標: x=左右, y=下(-3.15)〜上(+3.15), z=皿面からの高さ）
// ---------------------------------------------------------------------------
const BAG_HALF_LEN = 3.15;          // 個包装全長 6.30
const NECK_END = 2.42;              // 首の絞り〜圧着シール境界
const HW_BODY = 0.43;               // 胴体の半幅（全幅 0.86）
const HW_NECK = 0.39;               // 首元のくびれ半幅
const HW_FIN = 0.49;                // 上下端シールのフレア半幅
const HZ_BODY = 0.37;               // ピロー胴体の膨らみ高さ

const IDEAL_TEAR_X = 0.205;         // 右肩に沿う理想の縦裂きライン（右端から約27%の細帯）
const IDEAL_TEAR_U = 0.5 + IDEAL_TEAR_X / (2 * HW_BODY); // 約 0.738

const STICK_LEN = 4.28;             // ルマンド本体長さ
const STICK_HALF = STICK_LEN / 2;
const STICK_RX = 0.305;             // 本体半幅
const STICK_RZ = 0.155;             // 本体半厚
const STICK_BASE_Z = 0.175;         // 袋内での本体中心高さ

const TEAR_SPEED_OK = 3.0;          // 縦裂きの安全スピード上限
const PULL_TOTAL = 3.2;             // STEP 2 の引き出しストローク
const PULL_SPEED_OK = 2.4;
const PULL_SPEED_SNAG = 0.82;
const GAUGE_MAX = 6.0;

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
// three.js レンダラー ＆ 室内ソフトボックス環境マップ（IBL）
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe7dcd0);
scene.fog = new THREE.Fog(0xe7dcd0, 17, 36);

function createStudioEnvironment(rend) {
  const pmrem = new THREE.PMREMGenerator(rend);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x75695f);

  const panel = (w, h, col, pos, rx = 0, ry = 0) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
    );
    m.position.copy(pos);
    m.rotation.set(rx, ry, 0);
    envScene.add(m);
  };
  // ガラス皿・OPPセロファン・金帯にシャープなハイライトを落とす室内照明パネル
  panel(9, 14, new THREE.Color(4.5, 4.3, 4.0), new THREE.Vector3(2.0, 8.2, 2.4), Math.PI / 2.15, 0.18);
  panel(2.6, 15, new THREE.Color(6.0, 5.8, 5.5), new THREE.Vector3(-3.4, 6.8, -0.8), Math.PI / 2.7, -0.4);
  panel(12, 8, new THREE.Color(2.1, 2.2, 2.45), new THREE.Vector3(-7.0, 3.2, 4.0), 0, Math.PI / 2.4);
  panel(12, 8, new THREE.Color(2.0, 1.75, 1.45), new THREE.Vector3(7.0, 2.6, -3.0), 0, -Math.PI / 2.3);
  panel(24, 24, new THREE.Color(0.62, 0.48, 0.35), new THREE.Vector3(0, -5.0, 0), -Math.PI / 2, 0);

  const tex = pmrem.fromScene(envScene, 0.03).texture;
  pmrem.dispose();
  return tex;
}
scene.environment = createStudioEnvironment(renderer);
scene.environmentIntensity = 0.88;

const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
const camTarget = new THREE.Vector3(0, 0.2, 0);
const camDir = new THREE.Vector3(0.0, 0.92, 0.39).normalize();
const camDirGoal = camDir.clone();
let camFocusY = -0.1;
let camSpanY = 7.7;
let camFocusYGoal = -0.1;
let camSpanYGoal = 7.7;

scene.add(new THREE.HemisphereLight(0xfff8f0, 0x765a44, 0.8));
const keyLight = new THREE.DirectionalLight(0xfffaf2, 2.15);
keyLight.position.set(3.0, 9.5, 4.0);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -6.0;
keyLight.shadow.camera.right = 6.0;
keyLight.shadow.camera.top = 7.0;
keyLight.shadow.camera.bottom = -7.0;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.normalBias = 0.012;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xf0f3ff, 0.65);
fillLight.position.set(-5.0, 5.5, -2.5);
scene.add(fillLight);

// ---------------------------------------------------------------------------
// 木目テーブル ＆ 艶のある白いガラス・陶器デザートプレート（添付写真3枚目の皿の質感）
// ---------------------------------------------------------------------------
function makeRealisticWood() {
  const c = document.createElement('canvas');
  const b = document.createElement('canvas');
  c.width = b.width = 1024;
  c.height = b.height = 1024;
  const g = c.getContext('2d');
  const bg = b.getContext('2d');

  const base = g.createLinearGradient(0, 0, 1024, 1024);
  base.addColorStop(0, '#c79b70');
  base.addColorStop(0.5, '#bd8f63');
  base.addColorStop(1, '#b18256');
  g.fillStyle = base;
  g.fillRect(0, 0, 1024, 1024);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, 1024, 1024);

  for (let i = 0; i < 200; i++) {
    const y0 = (i / 200) * 1024 + (Math.random() - 0.5) * 8;
    const dark = Math.random() < 0.55;
    const a = 0.03 + Math.random() * 0.07;
    g.strokeStyle = dark ? `rgba(86,48,22,${a})` : `rgba(235,200,160,${a * 0.8})`;
    g.lineWidth = 1.2 + Math.random() * 5;
    const phase = Math.random() * Math.PI * 2;
    const amp = 4 + Math.random() * 13;
    const freq = 0.004 + Math.random() * 0.006;
    g.beginPath(); bg.beginPath();
    for (let x = 0; x <= 1024; x += 24) {
      const yy = y0 + Math.sin(x * freq + phase) * amp;
      if (x === 0) { g.moveTo(x, yy); bg.moveTo(x, yy); }
      else { g.lineTo(x, yy); bg.lineTo(x, yy); }
    }
    g.stroke();
    bg.strokeStyle = dark ? 'rgba(60,60,60,0.15)' : 'rgba(185,185,185,0.12)';
    bg.lineWidth = g.lineWidth * 0.7;
    bg.stroke();
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 3);
  const bump = new THREE.CanvasTexture(b);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(3, 3);
  return { map, bump };
}

{
  const wood = makeRealisticWood();
  const table = new THREE.Mesh(
    new THREE.PlaneGeometry(50, 50),
    new THREE.MeshPhysicalMaterial({
      map: wood.map,
      bumpMap: wood.bump,
      bumpScale: 0.007,
      roughness: 0.54,
      clearcoat: 0.16,
      clearcoatRoughness: 0.45,
    })
  );
  table.rotation.x = -Math.PI / 2;
  table.position.y = -0.055;
  table.receiveShadow = true;
  scene.add(table);
}

// 放射フルートレリーフ入りの艶やかな白磁・ガラス皿（こぼれたクレープ片がよく映える）
function createFlutedPlate() {
  const b = document.createElement('canvas');
  const c = document.createElement('canvas');
  b.width = c.width = 512;
  b.height = c.height = 512;
  const cg = c.getContext('2d');
  const bg = b.getContext('2d');

  const rg = cg.createRadialGradient(256, 256, 30, 256, 256, 256);
  rg.addColorStop(0.0, '#f7f2eb');
  rg.addColorStop(0.72, '#efe7dc');
  rg.addColorStop(0.92, '#fcf9f4');
  rg.addColorStop(1.0, '#e5dccf');
  cg.fillStyle = rg;
  cg.fillRect(0, 0, 512, 512);

  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, 512, 512);
  // 皿のリムに入る緩やかな放射フルート凹凸
  bg.save();
  bg.translate(256, 256);
  const flutes = 28;
  for (let i = 0; i < flutes; i++) {
    const a = (i / flutes) * Math.PI * 2;
    bg.save();
    bg.rotate(a);
    const g2 = bg.createLinearGradient(0, -14, 0, 14);
    g2.addColorStop(0, 'rgba(65,65,65,0.28)');
    g2.addColorStop(0.5, 'rgba(205,205,205,0.32)');
    g2.addColorStop(1, 'rgba(65,65,65,0.28)');
    bg.fillStyle = g2;
    bg.fillRect(145, -14, 108, 28);
    bg.restore();
  }
  bg.restore();

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const bump = new THREE.CanvasTexture(b);

  // 浅い皿の断面回転体（中央はフラット y=0 で袋とこぼれ片が自然に乗る）
  const pts = [
    new THREE.Vector2(0.0, -0.045),
    new THREE.Vector2(2.6, -0.045),
    new THREE.Vector2(3.75, 0.08),
    new THREE.Vector2(3.85, 0.13),
    new THREE.Vector2(3.72, 0.145),
    new THREE.Vector2(2.55, 0.004),
    new THREE.Vector2(0.0, 0.0),
  ];
  const geo = new THREE.LatheGeometry(pts, 72);
  // 上面から平面投影UVを付与
  const pos = geo.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = 0.5 + pos.getX(i) / 7.8;
    uvs[i * 2 + 1] = 0.5 + pos.getZ(i) / 7.8;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();

  const mat = new THREE.MeshPhysicalMaterial({
    map,
    bumpMap: bump,
    bumpScale: 0.01,
    roughness: 0.14,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    reflectivity: 0.9,
  });
  const plate = new THREE.Mesh(geo, mat);
  plate.scale.set(0.92, 1, 1.08); // 上品なオーバルプレート
  plate.receiveShadow = true;
  plate.castShadow = true;
  return plate;
}
scene.add(createFlutedPlate());

// 袋直下のソフトな接地シャドウ
function makeContactShadow() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 256, 8, 64, 256, 60);
  grd.addColorStop(0, 'rgba(42,24,14,0.28)');
  grd.addColorStop(0.65, 'rgba(42,24,14,0.11)');
  grd.addColorStop(1, 'rgba(42,24,14,0)');
  g.save();
  g.scale(1, 4.1);
  g.fillStyle = grd;
  g.beginPath();
  g.arc(64, 62.4, 60, 0, Math.PI * 2);
  g.fill();
  g.restore();
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1.45, 6.6),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.005;
  return m;
}
scene.add(makeContactShadow());

// ---------------------------------------------------------------------------
// ルマンド本体（折りクレープ形状 ＋ ココアクリーム ＋ 3D欠け変形＆内層クレープ露出）
// ---------------------------------------------------------------------------
const stickCanvas = document.createElement('canvas');
stickCanvas.width = 512;
stickCanvas.height = 1024;
const stickBaseCanvas = document.createElement('canvas');
stickBaseCanvas.width = 512;
stickBaseCanvas.height = 1024;
let stickTex = null;
let stickBumpTex = null;

function initStickTextures() {
  const g = stickBaseCanvas.getContext('2d');
  const bCanvas = document.createElement('canvas');
  bCanvas.width = 512; bCanvas.height = 1024;
  const bg = bCanvas.getContext('2d');

  // 実物の淡いミルキー・ココアベージュ色
  g.fillStyle = '#ba8768';
  g.fillRect(0, 0, 512, 1024);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, 512, 1024);

  const folds = g.createLinearGradient(0, 0, 512, 0);
  const stops = [
    [0.00, 'rgba(148,98,68,0.45)'],
    [0.12, 'rgba(225,182,150,0.42)'],
    [0.25, 'rgba(136,86,57,0.48)'],
    [0.38, 'rgba(224,181,148,0.40)'],
    [0.50, 'rgba(162,110,78,0.34)'],
    [0.63, 'rgba(226,183,150,0.42)'],
    [0.76, 'rgba(136,86,57,0.48)'],
    [0.88, 'rgba(224,180,148,0.38)'],
    [1.00, 'rgba(148,98,68,0.45)'],
  ];
  for (const [p, col] of stops) folds.addColorStop(p, col);
  g.fillStyle = folds;
  g.fillRect(0, 0, 512, 1024);

  for (let i = 0; i < 250; i++) {
    const light = Math.random() < 0.52;
    g.strokeStyle = light
      ? `rgba(232,193,162,${0.08 + Math.random() * 0.15})`
      : `rgba(132,83,55,${0.08 + Math.random() * 0.15})`;
    g.lineWidth = 2 + Math.random() * 6.5;
    const x0 = Math.random() * 512;
    const y0 = Math.random() * 1024;
    const dx = (Math.random() - 0.35) * 85;
    const dy = 70 + Math.random() * 165;
    g.beginPath(); bg.beginPath();
    for (let t = 0; t <= 1; t += 0.125) {
      const xx = x0 + dx * t + Math.sin(t * 7 + i) * 5.5;
      const yy = y0 + dy * t;
      if (t === 0) { g.moveTo(xx, yy); bg.moveTo(xx, yy); }
      else { g.lineTo(xx, yy); bg.lineTo(xx, yy); }
    }
    g.stroke();
    bg.strokeStyle = light ? 'rgba(205,205,205,0.18)' : 'rgba(60,60,60,0.18)';
    bg.lineWidth = g.lineWidth;
    bg.stroke();
  }

  resetStickCoatCanvas();
  stickTex = new THREE.CanvasTexture(stickCanvas);
  stickTex.colorSpace = THREE.SRGBColorSpace;
  stickTex.anisotropy = 8;
  stickBumpTex = new THREE.CanvasTexture(bCanvas);
}

function resetStickCoatCanvas() {
  const ctx = stickCanvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 1024);
  ctx.drawImage(stickBaseCanvas, 0, 0);
  if (stickTex) stickTex.needsUpdate = true;
}

function stickCrossPoint(theta, y) {
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  const sx = Math.sign(ct) * Math.pow(Math.abs(ct), 0.72);
  const sz = Math.sign(st) * Math.pow(Math.abs(st), 0.78);
  let x = sx * STICK_RX;
  let z = sz * STICK_RZ;

  const ax = Math.abs(x) / STICK_RX;
  if (st > 0) {
    const doubleRidge = 0.048 * Math.exp(-Math.pow((ax - 0.72) / 0.24, 2))
                      - 0.036 * Math.exp(-Math.pow(ax / 0.34, 2))
                      + 0.016 * Math.exp(-Math.pow((x / STICK_RX - 0.16) / 0.18, 2));
    z += doubleRidge * st;
  } else {
    z += 0.012 * Math.cos(ax * Math.PI * 2) * (-st);
  }

  const wave = 0.012 * Math.sin(y * 8.5 + theta * 2.0)
             + 0.008 * Math.sin(y * 16.0 - x * 14.0)
             + 0.005 * Math.cos(y * 27.0 + theta * 5.0);
  x += ct * wave;
  z += st * wave * 0.85;
  return { x, z };
}

function makeCrepeCrossSectionTextures() {
  const c = document.createElement('canvas');
  const b = document.createElement('canvas');
  c.width = b.width = 512;
  c.height = b.height = 512;
  const g = c.getContext('2d');
  const bg = b.getContext('2d');

  g.fillStyle = '#3c1f0c';
  g.fillRect(0, 0, 512, 512);
  bg.fillStyle = '#181818';
  bg.fillRect(0, 0, 512, 512);

  const layers = 9;
  for (let l = 0; l < layers; l++) {
    const yn = 76 + (l / (layers - 1)) * 360;
    const amp = 18 + (l % 3) * 10;
    const phase = l * 1.15;
    g.strokeStyle = '#261104';
    g.lineWidth = 22;
    g.lineCap = 'round';
    g.beginPath();
    for (let x = 52; x <= 460; x += 12) {
      const t = (x - 52) / 408;
      const yy = yn + Math.sin(t * Math.PI * 2.2 + phase) * amp + Math.sin(t * Math.PI * 5 + l) * 6;
      if (x === 52) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
    // バター感のある淡い黄金色の内層クレープ生地（添付写真3枚目の欠け断面の色）
    g.strokeStyle = l % 2 === 0 ? '#d8a65c' : '#c69045';
    g.lineWidth = 12;
    g.stroke();
    g.strokeStyle = '#edd093';
    g.lineWidth = 4.5;
    g.stroke();

    bg.strokeStyle = '#e6e6e6';
    bg.lineWidth = 11;
    bg.lineCap = 'round';
    bg.beginPath();
    for (let x = 52; x <= 460; x += 12) {
      const t = (x - 52) / 408;
      const yy = yn + Math.sin(t * Math.PI * 2.2 + phase) * amp + Math.sin(t * Math.PI * 5 + l) * 6;
      if (x === 52) bg.moveTo(x, yy); else bg.lineTo(x, yy);
    }
    bg.stroke();
  }
  g.strokeStyle = '#cfa05a';
  g.lineWidth = 15;
  g.strokeRect(32, 46, 448, 420);
  g.strokeStyle = '#ba8768';
  g.lineWidth = 24;
  g.strokeRect(14, 24, 484, 464);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, bump: new THREE.CanvasTexture(b) };
}

const STICK_SEG_R = 56;
const STICK_SEG_Y = 96;
let stickSideVertCount = 0;

function createRealisticStickMesh(coatMat, endMat) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let j = 0; j <= STICK_SEG_Y; j++) {
    const v = j / STICK_SEG_Y;
    const y = -STICK_HALF + v * STICK_LEN;
    for (let i = 0; i <= STICK_SEG_R; i++) {
      const u = i / STICK_SEG_R;
      const theta = u * Math.PI * 2;
      const p = stickCrossPoint(theta, y);
      positions.push(p.x, y, p.z);
      uvs.push(u, v);
    }
  }
  stickSideVertCount = positions.length / 3;

  const stride = STICK_SEG_R + 1;
  for (let j = 0; j < STICK_SEG_Y; j++) {
    for (let i = 0; i < STICK_SEG_R; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const sideIndexCount = indices.length;

  for (const dir of [1, -1]) {
    const y = dir * STICK_HALF;
    const centerIdx = positions.length / 3;
    positions.push(0, y - dir * 0.012, 0);
    uvs.push(0.5, 0.5);
    const ringStart = positions.length / 3;
    for (let i = 0; i <= STICK_SEG_R; i++) {
      const theta = (i / STICK_SEG_R) * Math.PI * 2;
      const p = stickCrossPoint(theta, y);
      positions.push(p.x, y, p.z);
      uvs.push(0.5 + (p.x / (STICK_RX * 1.15)) * 0.5, 0.5 + (p.z / (STICK_RZ * 1.35)) * 0.5);
    }
    for (let i = 0; i < STICK_SEG_R; i++) {
      if (dir > 0) indices.push(centerIdx, ringStart + i, ringStart + i + 1);
      else indices.push(centerIdx, ringStart + i + 1, ringStart + i);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.addGroup(0, sideIndexCount, 0);
  geo.addGroup(sideIndexCount, indices.length - sideIndexCount, 1);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, [coatMat, endMat]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// 添付写真3枚目のように、ルマンドの角・肩が本当に3Dで欠けて中の淡い黄金クレープ生地が見える処理
function chipStick3DAndTexture(localX, localY, severity = 1) {
  if (!stick) return;
  const cx = THREE.MathUtils.clamp(localX, -STICK_RX, STICK_RX);
  const cy = THREE.MathUtils.clamp(localY, -STICK_HALF + 0.06, STICK_HALF - 0.06);

  // 1) 3D頂点を内側へ窪ませてリアルな「欠け跡」を作る
  const pos = stick.geometry.attributes.position;
  const rx = 0.13 + Math.min(0.14, severity * 0.04);
  const ry = 0.16 + Math.min(0.20, severity * 0.05);
  let touched = false;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    if (vz < -0.02) continue; // 上面〜肩側が欠ける
    const nd = Math.hypot((vx - cx) / rx, (vy - cy) / ry);
    if (nd < 1.0) {
      const dent = (1 - nd * nd) * Math.min(0.085, 0.028 + severity * 0.018);
      const jag = 0.78 + 0.42 * Math.sin(vx * 45 + vy * 37);
      pos.setX(i, vx * (1 - dent * 1.15 * jag));
      pos.setZ(i, Math.max(-0.04, vz - dent * 1.25 * jag));
      touched = true;
    }
  }
  if (touched) {
    pos.needsUpdate = true;
    stick.geometry.computeVertexNormals();
  }

  // 2) 欠けた部分のテクスチャに淡いバター黄金色のクレープ内層と白い割れ縁を描く
  const ctx = stickCanvas.getContext('2d');
  const theta = Math.atan2(0.11, cx || 0.18); // 上面右肩付近は theta ∈ (0, π)
  const u = ((theta < 0 ? theta + Math.PI * 2 : theta) / (Math.PI * 2));
  const v = THREE.MathUtils.clamp((cy + STICK_HALF) / STICK_LEN, 0.02, 0.98);
  const px = u * 512;
  const py = (1 - v) * 1024;
  const rw = (16 + Math.random() * 20) * Math.min(1.7, 0.75 + severity * 0.35);
  const rh = (24 + Math.random() * 36) * Math.min(1.7, 0.75 + severity * 0.35);

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate((Math.random() - 0.5) * 0.5);
  ctx.beginPath();
  const pts = 9;
  for (let k = 0; k < pts; k++) {
    const a = (k / pts) * Math.PI * 2;
    const rad = 0.68 + 0.38 * Math.sin(k * 2.7 + cy * 9);
    const x = Math.cos(a) * rw * rad;
    const y = Math.sin(a) * rh * rad;
    if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#e0be7c'; // 内層の淡い薄焼きクレープ色
  ctx.fill();
  // 内部のクレープ重なり筋
  ctx.save();
  ctx.clip();
  for (let l = -3; l <= 3; l++) {
    ctx.strokeStyle = l % 2 === 0 ? '#b9833e' : '#f1d9a0';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-rw, l * 8);
    ctx.quadraticCurveTo(0, l * 8 + 5, rw, l * 8 - 3);
    ctx.stroke();
  }
  ctx.restore();
  // ココアコーティングの割れた白い断面縁
  ctx.strokeStyle = '#dcbaa0';
  ctx.lineWidth = 3.2;
  ctx.stroke();
  ctx.restore();
  if (stickTex) stickTex.needsUpdate = true;
}

initStickTextures();
const stickCoatMat = new THREE.MeshPhysicalMaterial({
  map: stickTex,
  bumpMap: stickBumpTex,
  bumpScale: 0.011,
  roughness: 0.45,
  metalness: 0.0,
  clearcoat: 0.25,
  clearcoatRoughness: 0.48,
  sheen: 0.2,
  sheenColor: new THREE.Color(0xf2d4bd),
});
const endTex = makeCrepeCrossSectionTextures();
const stickEndMat = new THREE.MeshStandardMaterial({
  map: endTex.map,
  bumpMap: endTex.bump,
  bumpScale: 0.025,
  roughness: 0.78,
});

// ---------------------------------------------------------------------------
// 個包装フィルムテクスチャ（表は継ぎ目のない透明唐草＋紫＆金帯＋赤紫ラベンダー圧着端）
// ---------------------------------------------------------------------------
function drawArabesqueWindow(g, x0, y0, w, h) {
  g.save();
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.clip();

  g.strokeStyle = 'rgba(255,255,255,0.9)';
  g.fillStyle = 'rgba(255,255,255,0.86)';
  g.lineCap = 'round';
  g.lineJoin = 'round';

  const cols = 4;
  const rows = 5;
  const cw = w / cols;
  const ch = h / rows;
  for (let r = -1; r <= rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = x0 + (c + 0.5) * cw;
      const cy = y0 + (r + 0.5) * ch;
      const sx = c % 2 === 0 ? 1 : -1;
      const sy = r % 2 === 0 ? 1 : -1;
      g.save();
      g.translate(cx, cy);
      g.scale(sx, sy);

      g.lineWidth = 4.2;
      g.beginPath();
      g.moveTo(-cw * 0.46, -ch * 0.42);
      g.bezierCurveTo(-cw * 0.05, -ch * 0.48, -cw * 0.35, ch * 0.12, 0, ch * 0.18);
      g.bezierCurveTo(cw * 0.34, ch * 0.24, cw * 0.44, -ch * 0.22, cw * 0.16, -ch * 0.30);
      g.bezierCurveTo(-cw * 0.02, -ch * 0.34, -cw * 0.06, -ch * 0.10, cw * 0.09, -ch * 0.08);
      g.stroke();

      g.lineWidth = 3.0;
      g.beginPath();
      g.moveTo(0, ch * 0.18);
      g.bezierCurveTo(-cw * 0.28, ch * 0.32, -cw * 0.42, ch * 0.02, -cw * 0.22, -ch * 0.08);
      g.bezierCurveTo(-cw * 0.10, -ch * 0.13, -cw * 0.05, ch * 0.02, -cw * 0.16, ch * 0.04);
      g.stroke();

      g.beginPath();
      g.moveTo(cw * 0.18, ch * 0.19);
      g.bezierCurveTo(cw * 0.45, ch * 0.36, cw * 0.48, ch * 0.50, cw * 0.20, ch * 0.46);
      g.stroke();

      for (const [tx, ty, rot] of [[-cw * 0.32, -ch * 0.26, 0.5], [cw * 0.32, ch * 0.05, -0.8], [0, -ch * 0.38, 1.4]]) {
        g.save();
        g.translate(tx, ty);
        g.rotate(rot);
        g.beginPath();
        g.moveTo(0, -11);
        g.quadraticCurveTo(7, -2, 0, 8);
        g.quadraticCurveTo(-7, -2, 0, -11);
        g.fill();
        g.restore();
      }
      g.restore();
    }
  }
  g.lineWidth = 3.5;
  g.beginPath();
  g.moveTo(x0, y0 + 6); g.lineTo(x0 + w, y0 + 6);
  g.moveTo(x0, y0 + h - 6); g.lineTo(x0 + w, y0 + h - 6);
  g.stroke();
  g.restore();
}

function makeWrapperTextures() {
  const W_TEX = 1024;
  const H_TEX = 2048;
  const c = document.createElement('canvas');
  const b = document.createElement('canvas');
  c.width = b.width = W_TEX;
  c.height = b.height = H_TEX;
  const g = c.getContext('2d');
  const bg = b.getContext('2d');

  g.clearRect(0, 0, W_TEX, H_TEX);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, W_TEX, H_TEX);

  // 1) 透明OPPセロファン窓（表面は継ぎ目のないクリアフィルム）
  const winTop = Math.round(H_TEX * 0.165);
  const winBot = Math.round(H_TEX * 0.835);
  const filmGrad = g.createLinearGradient(0, 0, W_TEX, 0);
  filmGrad.addColorStop(0.0, 'rgba(240,232,250,0.32)');
  filmGrad.addColorStop(0.16, 'rgba(255,255,255,0.12)');
  filmGrad.addColorStop(0.5, 'rgba(255,255,255,0.09)');
  filmGrad.addColorStop(0.84, 'rgba(255,255,255,0.12)');
  filmGrad.addColorStop(1.0, 'rgba(240,232,250,0.32)');
  g.fillStyle = filmGrad;
  g.fillRect(0, winTop, W_TEX, winBot - winTop);

  // 2) 上下端の半透明オーキッド・ラベンダー〜ピンクパープルのヒートシール部（添付写真1・3枚目）
  const drawCrimpedEnd = (yStart, yEnd, isTop) => {
    const grd = g.createLinearGradient(0, yStart, 0, yEnd);
    if (isTop) {
      grd.addColorStop(0.0, 'rgba(186,112,214,0.88)');
      grd.addColorStop(0.72, 'rgba(178,104,210,0.82)');
      grd.addColorStop(1.0, 'rgba(178,104,210,0.45)');
    } else {
      grd.addColorStop(0.0, 'rgba(178,104,210,0.45)');
      grd.addColorStop(0.28, 'rgba(178,104,210,0.82)');
      grd.addColorStop(1.0, 'rgba(186,112,214,0.88)');
    }
    g.fillStyle = grd;
    g.fillRect(0, yStart, W_TEX, yEnd - yStart);

    // 圧着シール端の細かい縦リブ凹凸
    const crimpY0 = isTop ? yStart : yEnd - Math.round(H_TEX * 0.082);
    const crimpH = Math.round(H_TEX * 0.082);
    for (let x = 0; x < W_TEX; x += 10) {
      g.fillStyle = 'rgba(130,52,168,0.22)';
      g.fillRect(x, crimpY0, 4, crimpH);
      g.fillStyle = 'rgba(255,235,255,0.24)';
      g.fillRect(x + 5, crimpY0, 3, crimpH);
      bg.fillStyle = '#a8a8a8';
      bg.fillRect(x, crimpY0, 4, crimpH);
      bg.fillStyle = '#585858';
      bg.fillRect(x + 5, crimpY0, 4, crimpH);
    }
  };
  drawCrimpedEnd(0, winTop + 16, true);
  drawCrimpedEnd(winBot - 16, H_TEX, false);

  // 3) 白い唐草模様（上下の透明窓）
  const bandTop = Math.round(H_TEX * 0.392);
  const bandBot = Math.round(H_TEX * 0.608);
  drawArabesqueWindow(g, 24, winTop + 10, W_TEX - 48, bandTop - (winTop + 10));
  drawArabesqueWindow(g, 24, bandBot, W_TEX - 48, (winBot - 10) - bandBot);

  // 4) 中央のロイヤルパープル帯 ＋ 上下のメタリックゴールド帯
  const goldH = Math.round(H_TEX * 0.019);
  const drawGoldBand = (y) => {
    const gg = g.createLinearGradient(0, 0, W_TEX, 0);
    gg.addColorStop(0.0, '#9d7720');
    gg.addColorStop(0.24, '#e7c65a');
    gg.addColorStop(0.48, '#fff1a8');
    gg.addColorStop(0.72, '#d8b044');
    gg.addColorStop(1.0, '#966f1b');
    g.fillStyle = gg;
    g.fillRect(0, y, W_TEX, goldH);
    g.fillStyle = 'rgba(70,32,8,0.34)';
    g.fillRect(0, y, W_TEX, 2);
    g.fillRect(0, y + goldH - 2, W_TEX, 2);
  };
  drawGoldBand(bandTop);
  drawGoldBand(bandBot - goldH);

  const pTop = bandTop + goldH;
  const pH = (bandBot - goldH) - pTop;
  const pg = g.createLinearGradient(0, 0, W_TEX, 0);
  pg.addColorStop(0.0, 'rgba(68,26,128,0.98)');
  pg.addColorStop(0.3, 'rgba(98,45,172,0.98)');
  pg.addColorStop(0.5, 'rgba(112,56,188,0.99)');
  pg.addColorStop(0.7, 'rgba(98,45,172,0.98)');
  pg.addColorStop(1.0, 'rgba(68,26,128,0.98)');
  g.fillStyle = pg;
  g.fillRect(0, pTop, W_TEX, pH);

  // 中央紫帯のロゴ＆白い飾り罫
  g.save();
  g.translate(W_TEX * 0.5, (bandTop + bandBot) * 0.5);
  g.rotate(-Math.PI / 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.font = '800 42px "Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
  g.fillText('クレープクッキー', 0, -106);

  const lg = g.createLinearGradient(0, -55, 0, 45);
  lg.addColorStop(0, '#fff3ad');
  lg.addColorStop(0.5, '#ebd06b');
  lg.addColorStop(1, '#c89e31');
  g.fillStyle = 'rgba(28,8,62,0.55)';
  g.font = '900 106px "Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
  g.fillText('ルマンド', 4, -8);
  g.fillStyle = lg;
  g.fillText('ルマンド', 0, -12);

  g.strokeStyle = 'rgba(255,255,255,0.9)';
  g.lineWidth = 4;
  for (const s of [-1, 1]) {
    g.save();
    g.scale(s, 1);
    g.beginPath();
    g.moveTo(0, 74);
    g.bezierCurveTo(45, 52, 130, 54, 155, 84);
    g.bezierCurveTo(170, 102, 128, 118, 92, 100);
    g.bezierCurveTo(55, 82, 22, 92, 0, 96);
    g.stroke();
    g.beginPath();
    g.moveTo(0, 86);
    g.bezierCurveTo(38, 112, 105, 126, 138, 108);
    g.stroke();
    g.restore();
  }
  g.restore();

  // 5) OPPフィルムの微細なシワと首元の絞りヒダ（バンプマップ）
  for (let i = 0; i < 150; i++) {
    const x = Math.random() * W_TEX;
    const y = Math.random() * H_TEX;
    const len = 70 + Math.random() * 240;
    const ang = (Math.random() - 0.5) * 0.35 + Math.PI / 2;
    bg.strokeStyle = Math.random() < 0.5 ? 'rgba(196,196,196,0.16)' : 'rgba(64,64,64,0.16)';
    bg.lineWidth = 2 + Math.random() * 5.5;
    bg.beginPath();
    bg.moveTo(x, y);
    bg.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    bg.stroke();
  }
  for (const ny of [winTop, winBot]) {
    for (let k = -6; k <= 6; k++) {
      bg.strokeStyle = k % 2 === 0 ? 'rgba(218,218,218,0.34)' : 'rgba(48,48,48,0.34)';
      bg.lineWidth = 5;
      bg.beginPath();
      bg.moveTo(W_TEX * 0.5 + k * 28, ny - 55);
      bg.lineTo(W_TEX * 0.5 + k * 66, ny + 55);
      bg.stroke();
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return { map, bump: new THREE.CanvasTexture(b) };
}

const wrapTex = makeWrapperTextures();
const wrapperTopMat = new THREE.MeshPhysicalMaterial({
  map: wrapTex.map,
  bumpMap: wrapTex.bump,
  bumpScale: 0.012,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  roughness: 0.13,
  metalness: 0.08,
  clearcoat: 1.0,
  clearcoatRoughness: 0.06,
  reflectivity: 0.94,
});
const wrapperBottomMat = new THREE.MeshPhysicalMaterial({
  map: wrapTex.map,
  bumpMap: wrapTex.bump,
  bumpScale: 0.008,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  roughness: 0.22,
  metalness: 0.05,
  clearcoat: 0.75,
});

// ---------------------------------------------------------------------------
// パラメトリック3D個包装：
//   1) bottomWrapMesh : 下側フィルム
//   2) sleeveMesh     : 左〜中央の本体筒スリーブ（裂いた後もルマンドを包んだまま残る！）
//   3) stripMesh      : 右寄りのギザギザ谷間から縦に裂かれて右下へ垂れ下がる細いフィルム帯！
// ---------------------------------------------------------------------------
const NY = 132;
const NX_SLEEVE = 26;
const NX_STRIP = 14;

function smoothstep(a, b, x) {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function bagHalfWidth(y) {
  const ay = Math.abs(y);
  if (ay <= 2.02) return HW_BODY;
  if (ay <= 2.28) return THREE.MathUtils.lerp(HW_BODY, HW_NECK, smoothstep(2.02, 2.28, ay));
  return THREE.MathUtils.lerp(HW_NECK, HW_FIN, smoothstep(2.28, BAG_HALF_LEN, ay));
}

function bagHeightZ(y) {
  const ay = Math.abs(y);
  if (ay <= 1.96) return HZ_BODY;
  return THREE.MathUtils.lerp(HZ_BODY, 0.02, smoothstep(1.96, NECK_END, ay));
}

function bagEdgeZ(y) {
  return THREE.MathUtils.lerp(0.105, 0.028, smoothstep(1.96, NECK_END, Math.abs(y)));
}

// ピンキング（ギザギザ）端：11山の谷間がちょうど u ≈ 0.727 (9/11 - 0.5/11) 付近に来る
function endZigzagOffset(uNorm) {
  const teeth = 11;
  const ph = uNorm * teeth;
  const tri = 1 - Math.abs(((ph % 1) * 2) - 1);
  return tri * 0.06;
}

function closedTopPoint(u, yBase) {
  const hw = bagHalfWidth(yBase);
  const hz = bagHeightZ(yBase);
  const ez = bagEdgeZ(yBase);
  const x = (2 * u - 1) * hw;
  const arch = Math.pow(Math.max(0, Math.sin(u * Math.PI)), 0.78);
  const z = ez + hz * arch;
  return { x, z, hw, hz, ez };
}

function createGridGeometry(nx, ny) {
  const count = (nx + 1) * (ny + 1);
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const indices = [];
  const stride = nx + 1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(indices);
  return geo;
}

const bag = new THREE.Group();
bag.rotation.x = -Math.PI / 2;
bag.position.y = 0.012;
scene.add(bag);

let stick = null;
let bottomWrapMesh = null;
let sleeveMesh = null;
let stripMesh = null;

function buildSceneMeshes() {
  [stick, bottomWrapMesh, sleeveMesh, stripMesh].forEach((m) => {
    if (!m) return;
    m.parent?.remove(m);
    m.geometry?.dispose();
  });
  resetStickCoatCanvas();

  stick = createRealisticStickMesh(stickCoatMat, stickEndMat);
  stick.position.set(0, 0, STICK_BASE_Z);
  stick.rotation.set(0, 0, 0);
  bag.add(stick);

  // 裏面（下側）フィルム（背面の合掌貼り重ね目は裏側にある）
  const botGeo = createGridGeometry(20, NY);
  {
    const pos = botGeo.attributes.position;
    const uv = botGeo.attributes.uv;
    let k = 0, uk = 0;
    for (let j = 0; j <= NY; j++) {
      const vn = j / NY;
      const yBase = -BAG_HALF_LEN + vn * BAG_HALF_LEN * 2;
      const hw = bagHalfWidth(yBase);
      const ez = bagEdgeZ(yBase);
      for (let i = 0; i <= 20; i++) {
        const un = i / 20;
        const x = (-1 + 2 * un) * hw;
        const zig = j === 0 ? endZigzagOffset(un) : j === NY ? -endZigzagOffset(un) : 0;
        const y = yBase + zig;
        const z = 0.01 + (ez - 0.01) * Math.pow(Math.abs(un - 0.5) * 2, 1.8);
        pos.array[k++] = x;
        pos.array[k++] = y;
        pos.array[k++] = z;
        uv.array[uk++] = un;
        uv.array[uk++] = vn;
      }
    }
    botGeo.computeVertexNormals();
  }
  bottomWrapMesh = new THREE.Mesh(botGeo, wrapperBottomMat);
  bottomWrapMesh.renderOrder = 1;
  bag.add(bottomWrapMesh);

  sleeveMesh = new THREE.Mesh(createGridGeometry(NX_SLEEVE, NY), wrapperTopMat);
  stripMesh = new THREE.Mesh(createGridGeometry(NX_STRIP, NY), wrapperTopMat);
  sleeveMesh.renderOrder = 2;
  stripMesh.renderOrder = 3;
  bag.add(sleeveMesh, stripMesh);

  updateWrapperDeformation();
}

// ---------------------------------------------------------------------------
// 開封ガイド表示（上端ギザギザの右寄り谷間 ▼ と理想の細帯ライン）
// ---------------------------------------------------------------------------
const guide = new THREE.Group();
{
  const pts = [
    new THREE.Vector3(IDEAL_TEAR_X, BAG_HALF_LEN + 0.04, HZ_BODY + 0.07),
    new THREE.Vector3(IDEAL_TEAR_X, -BAG_HALF_LEN - 0.04, HZ_BODY + 0.07),
  ];
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color: 0xfff8e7, dashSize: 0.1, gapSize: 0.09, transparent: true, opacity: 0.72 })
  );
  line.computeLineDistances();
  guide.add(line);

  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(-0.12, 0.15);
  arrowShape.lineTo(0.12, 0.15);
  arrowShape.lineTo(0, -0.09);
  arrowShape.closePath();
  const arrow = new THREE.Mesh(
    new THREE.ShapeGeometry(arrowShape),
    new THREE.MeshBasicMaterial({ color: 0xffe082, side: THREE.DoubleSide })
  );
  arrow.position.set(IDEAL_TEAR_X, BAG_HALF_LEN + 0.30, 0.12);
  arrow.name = 'arrow';
  guide.add(arrow);
}
bag.add(guide);

// ---------------------------------------------------------------------------
// リアルな不規則クレープ破片（添付写真3枚目の淡い黄金クレープ片＆ミルキーココア片）
// ---------------------------------------------------------------------------
function makeWaferShardGeometries() {
  return [0, 1, 2].map((seed) => {
    const shape = new THREE.Shape();
    const n = 7;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const r = (0.048 + 0.024 * Math.sin(k * 2.3 + seed * 1.9)) * (k % 2 === 0 ? 1.2 : 0.82);
      const x = Math.cos(a) * r * 1.25;
      const y = Math.sin(a) * r * 0.88;
      if (k === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.011, bevelEnabled: false, curveSegments: 2 });
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      p.setZ(i, p.getZ(i) + (x * x * 1.7 + y * 0.12) * 0.8);
    }
    geo.computeVertexNormals();
    return geo;
  });
}
const shardGeos = makeWaferShardGeometries();
const flakeMats = [
  new THREE.MeshStandardMaterial({ color: 0xe6c785, roughness: 0.74, side: THREE.DoubleSide }), // 淡いバター黄金クレープ片
  new THREE.MeshStandardMaterial({ color: 0xd6ad66, roughness: 0.76, side: THREE.DoubleSide }), // 焼き色クレープ片
  new THREE.MeshStandardMaterial({ color: 0xba8768, roughness: 0.52, side: THREE.DoubleSide }), // ミルキーココア掛け片
  new THREE.MeshStandardMaterial({ color: 0xa67355, roughness: 0.58, side: THREE.DoubleSide }), // ココア層片
];
const crumbs = [];
const MAX_CRUMBS = 460;

function spawnCrumb(worldPos, big = false) {
  const geo = shardGeos[(Math.random() * shardGeos.length) | 0];
  const mat = flakeMats[(Math.random() * flakeMats.length) | 0];
  const m = new THREE.Mesh(geo, mat);
  const s = (big ? 1.55 : 0.6) + Math.random() * (big ? 1.35 : 0.75);
  m.scale.set(s * (0.8 + Math.random() * 0.5), s * (0.75 + Math.random() * 0.55), s * 0.85);
  m.position.copy(worldPos);
  m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
  m.castShadow = true;
  m.receiveShadow = true;
  // 右側の裂け目から皿の上へこぼれ落ちる初速
  m.userData.v = new THREE.Vector3(
    0.25 + (Math.random() - 0.35) * 1.6,
    0.55 + Math.random() * 1.3,
    (Math.random() - 0.5) * 1.5
  );
  m.userData.w = new THREE.Vector3((Math.random() - 0.5) * 13, (Math.random() - 0.5) * 13, (Math.random() - 0.5) * 13);
  m.userData.flutter = Math.random() * Math.PI * 2;
  m.userData.h = 0.012 + Math.random() * 0.012;
  scene.add(m);
  crumbs.push(m);
  if (crumbs.length > MAX_CRUMBS) scene.remove(crumbs.shift());
}

function clearCrumbs() {
  crumbs.forEach((c) => scene.remove(c));
  crumbs.length = 0;
}

function updateCrumbs(dt, tSec) {
  for (const c of crumbs) {
    if (c.userData.rest) continue;
    const v = c.userData.v;
    v.y -= 8.0 * dt;
    v.x += Math.sin(tSec * 9 + c.userData.flutter) * 0.38 * dt;
    v.multiplyScalar(1 - 0.85 * dt);
    c.position.addScaledVector(v, dt);
    c.rotation.x += c.userData.w.x * dt;
    c.rotation.y += c.userData.w.y * dt;
    c.rotation.z += c.userData.w.z * dt;
    const rDish = Math.hypot(c.position.x / 0.92, c.position.z / 1.08);
    const dishY = rDish > 2.55 ? Math.min(0.12, (rDish - 2.55) * 0.09) : 0.0;
    const floorY = dishY + c.userData.h;
    if (c.position.y <= floorY) {
      c.position.y = floorY;
      v.y *= -0.14;
      v.x *= 0.42;
      v.z *= 0.42;
      c.rotation.x = Math.PI / 2 + (Math.random() - 0.5) * 0.16;
      c.rotation.y = (Math.random() - 0.5) * 0.2;
      c.userData.rest = true;
    }
  }
}

// ---------------------------------------------------------------------------
// サウンド（OPPフィルムのピリピリ裂け音・クレープ欠け音）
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
function tone(freq, dur, gain = 0.12, type = 'sine') {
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
  phase: 'idle',            // idle | tear | opening | pull | finish | result
  damage: 0,
  pendingCrumbs: 0,
  startTime: 0,
  endTime: 0,
  dragging: false,
  path: [],                 // [{ y, x }] 上(+3.15)から下(-3.15)への裂け目軌跡
  tearY: BAG_HALF_LEN + 0.01,
  peelAngle: 0.56,          // 右下へ引き剥がす帯の角度(rad): ~32°右向き（添付写真3枚目の帯の角度）
  stripSnapped: false,      // 途中で右端へ抜けてちぎれたか
  openedRatio: 1.0,         // 何割まで縦に開けられたか
  lastTime: 0,
  speed: 0,
  driftA: 0, driftF: 0, driftP: 0,
  pull: 0,
  pullLastScreenY: 0,
  pullLastX: 0,
  snags: [],
  inSnag: false,
  straightness: 1,
  lastSound: 0,
  lastChip: 0,
  warnedInward: 0,
  warnedOutward: 0,
  warnedFast: 0,
};

function integrity() {
  return Math.max(0, 100 - state.damage);
}

function addDamage(amount, worldPos, big = false, chipPos = null) {
  if (amount <= 0) return;
  state.damage += amount;
  state.pendingCrumbs += amount;
  let spawned = 0;
  while (state.pendingCrumbs >= 0.34 && spawned < 11) {
    state.pendingCrumbs -= 0.34;
    spawnCrumb(worldPos, big && Math.random() < 0.5);
    spawned++;
  }
  const now = performance.now();
  if (chipPos && Math.abs(chipPos.y) < STICK_HALF && now - state.lastChip > 95 && amount > 0.14) {
    chipStick3DAndTexture(chipPos.x, chipPos.y, amount);
    state.lastChip = now;
  }
  if (now - state.lastSound > 80) {
    noise(0.048, 3300 + Math.random() * 1700, 0.22, 3.0);
    state.lastSound = now;
  }
}

function driftAtY(y) {
  const d = BAG_HALF_LEN - y;
  // OPPフィルムは外側の端へ逃げやすいリアルな性質＋ランダムうねり
  return 0.025 * Math.sin(d * 0.9) + state.driftA * (Math.sin(state.driftF * d + state.driftP) - Math.sin(state.driftP));
}

function tearXAtY(y) {
  const path = state.path;
  if (!path.length) return IDEAL_TEAR_X;
  if (y >= path[0].y) return path[0].x;
  for (let i = 1; i < path.length; i++) {
    if (path[i].y <= y) {
      const a = path[i - 1];
      const b = path[i];
      const t = (a.y - y) / Math.max(1e-6, a.y - b.y);
      return a.x + (b.x - a.x) * t;
    }
  }
  return path[path.length - 1].x;
}

// ---------------------------------------------------------------------------
// 3D 個包装メッシュ更新：
//   ・sleeveMesh（左側〜裂け目までの本体筒）は観音開きせず、そのままルマンドを包んで残る！
//   ・stripMesh（裂け目〜右端までの細帯）だけが裂け目先端で折り返し、右下のお皿の上へ垂れ下がる！
// ---------------------------------------------------------------------------
function updateWrapperDeformation() {
  if (!sleeveMesh || !stripMesh) return;
  const sPos = sleeveMesh.geometry.attributes.position;
  const sUv = sleeveMesh.geometry.attributes.uv;
  const rPos = stripMesh.geometry.attributes.position;
  const rUv = stripMesh.geometry.attributes.uv;

  const tipY = THREE.MathUtils.clamp(state.tearY, -BAG_HALF_LEN, BAG_HALF_LEN);
  const tipX = tearXAtY(tipY);
  const tipHw = bagHalfWidth(tipY);
  const tipU = THREE.MathUtils.clamp(0.5 + tipX / (2 * tipHw), 0.14, 0.995);

  // 剥がれたリボン帯が伸びていく方向（右下方向: 添付写真3枚目のアングル）
  const alpha = state.peelAngle;
  const dirX = Math.sin(alpha);
  const dirY = -Math.cos(alpha);
  const normX = Math.cos(alpha);
  const normY = Math.sin(alpha);

  // 途中でちぎれた後はリボン片が少し右横のお皿の上に落ちる
  const snapSlideX = state.stripSnapped ? 0.22 : 0.0;
  const snapSlideY = state.stripSnapped ? -0.14 : 0.0;

  let ks = 0, us = 0, kr = 0, ur = 0;

  for (let j = 0; j <= NY; j++) {
    const vn = j / NY;
    const yBase = -BAG_HALF_LEN + vn * BAG_HALF_LEN * 2;
    const hw = bagHalfWidth(yBase);
    const isTorn = yBase >= state.tearY;

    let uSplit;
    if (isTorn) {
      const xSplit = tearXAtY(yBase);
      uSplit = THREE.MathUtils.clamp(0.5 + xSplit / (2 * hw), 0.14, 0.992);
    } else {
      // 未開封領域ではスリーブと帯が tipU でピタッと閉じた1本の筒になる（ちぎれた後はスリーブ単独で100%閉じる）
      uSplit = state.stripSnapped ? 1.0 : tipU;
    }

    // 1) sleeveMesh（左端 u=0 〜 裂け目 u=uSplit）：袋としてその場に残る！
    for (let i = 0; i <= NX_SLEEVE; i++) {
      const t = i / NX_SLEEVE;
      const u = uSplit * t;
      const cp = closedTopPoint(u, yBase);
      const zig = j === 0 ? endZigzagOffset(u) : j === NY ? -endZigzagOffset(u) : 0;
      const y = yBase + zig;

      // 裂けた切り口（t → 1）のフィルム端だけがテンション解放でほんの1〜2mmだけ浮く（観音開きにはならない）
      const tornMask = isTorn ? smoothstep(0, 0.2, yBase - state.tearY) : 0;
      const edgeRelaxZ = tornMask * 0.022 * Math.pow(t, 5);
      const edgeRelaxX = -tornMask * 0.015 * Math.pow(t, 6);

      sPos.array[ks++] = cp.x + edgeRelaxX;
      sPos.array[ks++] = y;
      sPos.array[ks++] = cp.z + edgeRelaxZ;
      sUv.array[us++] = u;
      sUv.array[us++] = vn;
    }

    // 2) stripMesh（裂け目 u=uSplit 〜 右端 u=1）：裂け目から右下へ折り返してピリピリ剥がれる細い帯！
    for (let i = 0; i <= NX_STRIP; i++) {
      const t = i / NX_STRIP; // 0=裂け目側, 1=右外縁
      const u = THREE.MathUtils.lerp(uSplit, 1.0, t);
      const cp = closedTopPoint(u, yBase);
      const zig = j === 0 ? endZigzagOffset(u) : j === NY ? -endZigzagOffset(u) : 0;
      const yClosed = yBase + zig;

      if (!isTorn) {
        if (state.stripSnapped) {
          const cpSnap = closedTopPoint(1.0, tipY);
          rPos.array[kr++] = cpSnap.x + snapSlideX;
          rPos.array[kr++] = tipY + snapSlideY;
          rPos.array[kr++] = cpSnap.z;
        } else {
          rPos.array[kr++] = cp.x;
          rPos.array[kr++] = yClosed;
          rPos.array[kr++] = cp.z;
        }
      } else {
        const d = yBase - state.tearY; // 裂け目先端からの剥がれ長さ
        const stripW = Math.max(0.015, (1.0 - uSplit) * 2 * hw);
        // 裂け目先端での接続基準点
        const cpHinge = closedTopPoint(THREE.MathUtils.lerp(tipU, 1.0, t), tipY);

        // 折り返しヒンジ（半径 ~0.055 で180°折り返し、右下方向へ皿の上に垂れる）
        const bendLen = 0.18;
        const bendT = smoothstep(0, bendLen, d);
        const across = (t - 0.35) * stripW;
        const ribbonDist = Math.max(0, d - bendLen * 0.42) + zig;

        // 剥がれた帯はわずかに自然なカール・ねじれを伴いながらお皿の上に横たわる
        const twist = Math.sin(d * 1.35) * 0.16 * bendT;
        const xFlat = (tipX + stripW * 0.32 + snapSlideX) + dirX * ribbonDist + normX * across * Math.cos(twist);
        const yFlat = (tipY + snapSlideY) + dirY * ribbonDist + normY * across * Math.cos(twist);
        const archOver = Math.sin(Math.min(1, d / bendLen) * Math.PI) * 0.085;
        const plateWave = 0.032 + 0.018 * Math.sin(d * 2.6 + t * 1.4) + Math.abs(Math.sin(twist)) * 0.03;
        const zFlat = THREE.MathUtils.lerp(cpHinge.z + archOver, plateWave, smoothstep(0.06, 0.65, d));

        const xHinge = cpHinge.x + snapSlideX;
        const yHinge = tipY + d * 0.12 + snapSlideY;
        const zHinge = cpHinge.z + archOver;

        rPos.array[kr++] = THREE.MathUtils.lerp(xHinge, xFlat, bendT);
        rPos.array[kr++] = THREE.MathUtils.lerp(yHinge, yFlat, bendT);
        rPos.array[kr++] = THREE.MathUtils.lerp(zHinge, zFlat, bendT);
      }

      rUv.array[ur++] = u;
      rUv.array[ur++] = vn;
    }
  }

  sPos.needsUpdate = true;
  sUv.needsUpdate = true;
  rPos.needsUpdate = true;
  rUv.needsUpdate = true;
  sleeveMesh.geometry.computeVertexNormals();
  stripMesh.geometry.computeVertexNormals();
}

// ---------------------------------------------------------------------------
// ポインター入力
// ---------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const tmpPlane = new THREE.Plane();
const tmpN = new THREE.Vector3();
const tmpP = new THREE.Vector3();

function pointerToLocal(ev, zLocal = 0.25) {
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

function localToWorld(x, y, z = 0.30) {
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
      ? p.y > BAG_HALF_LEN - 1.15 && p.x > -0.25 && p.x < HW_FIN + 0.45
      : Math.hypot((p.x - last.x) * 0.85, p.y - last.y) < 1.1;
    if (!near) {
      toast(state.path.length === 0 ? '上端右寄りのギザギザ（▼）から下へ引いてね' : '裂け目の続きから下へ引いてね');
      return;
    }
    if (!state.startTime) state.startTime = performance.now();
    if (state.path.length === 0) {
      const startX = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(IDEAL_TEAR_X, p.x, 0.45),
        0.05,
        HW_FIN - 0.10
      );
      state.path.push({ y: BAG_HALF_LEN, x: startX });
      state.tearY = BAG_HALF_LEN;
    }
    state.dragging = true;
    state.lastTime = performance.now();
    canvas.setPointerCapture(ev.pointerId);
  } else if (state.phase === 'pull') {
    state.dragging = true;
    state.pullLastScreenY = ev.clientY;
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
  if (state.phase === 'tear') tearStripMove(p, dt);
  else if (state.phase === 'pull') slideOutStickMove(ev, p, dt);
});

const endDrag = () => { state.dragging = false; };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ---------------------------------------------------------------------------
// STEP 1：ギザギザ谷間から細い帯を縦（上 → 下）へピリピリ裂く
// ---------------------------------------------------------------------------
function tearStripMove(p, dt) {
  const last = state.path[state.path.length - 1];
  if (p.y >= last.y - 0.006) {
    state.speed *= 0.85;
    return;
  }
  const targetY = Math.max(-BAG_HALF_LEN, p.y);
  const total = last.y - targetY;
  const steps = Math.max(1, Math.ceil(total / 0.028));
  const instSpeed = total / dt;
  state.speed = state.speed * 0.62 + instSpeed * 0.38;

  // 右下へ引っ張る手の角度に応じて剥がれリボンの向きも自然に追従
  const pullDx = THREE.MathUtils.clamp(p.x - IDEAL_TEAR_X, -0.25, 0.75);
  state.peelAngle = THREE.MathUtils.lerp(state.peelAngle, THREE.MathUtils.clamp(0.46 + pullDx * 0.38, 0.32, 0.82), 0.18);

  let prev = last;
  let snappedEarly = false;

  for (let s = 1; s <= steps; s++) {
    const y = last.y - (total * s) / steps;
    const dy = prev.y - y;
    const hw = bagHalfWidth(y);

    // 紫＆金帯の継ぎ目付近（|y| ≈ 0.62）でフィルムが少し外へ逃げやすい（ルマンドあるある！）
    const bandKick = Math.abs(Math.abs(y) - 0.62) < 0.14 ? 0.032 : 0;
    const jitter = (Math.random() - 0.5) * 0.009 * (1 + state.speed * 0.65);
    // ポインターが右外側に引っ張りすぎると裂け目も右端へ逃げる
    const desiredX = IDEAL_TEAR_X + (p.x - IDEAL_TEAR_X) * 0.58 + driftAtY(y) + bandKick + jitter;
    const maxDx = dy * 0.85 + 0.004;
    let x = THREE.MathUtils.clamp(desiredX, prev.x - maxDx, prev.x + maxDx);
    x = THREE.MathUtils.clamp(x, -0.18, hw - 0.012);

    const pt = { y, x };
    state.path.push(pt);
    state.tearY = y;

    const overStick = Math.abs(y) < STICK_HALF;
    const wp = localToWorld(Math.min(STICK_RX, Math.max(0.08, x)), y, 0.28);

    // 1) 速すぎると引っ張り衝撃で右肩のクレープがパリパリ欠ける
    if (state.speed > TEAR_SPEED_OK) {
      addDamage(
        dy * (state.speed - TEAR_SPEED_OK) * 4.4,
        wp,
        state.speed > TEAR_SPEED_OK + 1.3,
        overStick ? { x: STICK_RX * 0.82, y } : null
      );
      if (performance.now() - state.warnedFast > 1500) {
        toast('速すぎ！右肩のクレープが欠ける…');
        state.warnedFast = performance.now();
      }
    }

    // 2) 内側（中央側 x < 0.12）へ食い込むと、張ったフィルムがルマンドの表面を直撃してボロッと欠ける（添付写真3枚目！）
    if (overStick && x < 0.12) {
      const depth = 0.12 - x;
      addDamage(dy * (8 + depth * 46), wp, depth > 0.08, { x: Math.max(0, x + 0.06), y });
      if (x < 0.07 && performance.now() - state.warnedInward > 1500) {
        toast('内側へ食い込んでる！ルマンドが欠ける！');
        state.warnedInward = performance.now();
      }
    }

    // 3) 右外縁（x > hw - 0.085）へ寄りすぎると細帯が途中で横にちぎれる！
    if (x > hw - 0.085 && y > -2.2) {
      if (performance.now() - state.warnedOutward > 1300) {
        toast('端に切れそう！少し内側へ引いて！');
        state.warnedOutward = performance.now();
      }
      if (x >= hw - 0.022 && y > -1.9) {
        snappedEarly = true;
        break;
      }
    }

    prev = pt;
  }

  const now = performance.now();
  if (now - state.lastSound > 40) {
    noise(0.045, 2350 + state.speed * 360, 0.14 + Math.min(0.2, state.speed * 0.03), 1.0);
    state.lastSound = now;
  }

  updateWrapperDeformation();

  if (snappedEarly) {
    finishStripTear(true);
  } else if (prev.y <= -BAG_HALF_LEN + 0.03) {
    finishStripTear(false);
  }
}

function computeStraightness() {
  if (state.path.length < 2) return 0;
  let sum = 0;
  for (const pt of state.path) {
    sum += Math.abs(pt.x - IDEAL_TEAR_X);
  }
  const meanErr = sum / state.path.length;
  const lineQuality = THREE.MathUtils.clamp(1 - meanErr / 0.22, 0, 1);
  // 途中でフィルムがちぎれた場合は開けきった割合を掛け合わせる
  return lineQuality * (0.35 + 0.65 * state.openedRatio);
}

function finishStripTear(snapped) {
  state.dragging = false;
  state.phase = 'opening';
  state.stripSnapped = snapped;
  state.openedRatio = THREE.MathUtils.clamp((BAG_HALF_LEN - state.tearY) / (BAG_HALF_LEN * 2), 0.1, 1.0);
  if (!snapped) state.tearY = -BAG_HALF_LEN;
  state.straightness = computeStraightness();
  guide.visible = false;
  updateWrapperDeformation();

  if (snapped) {
    noise(0.14, 2900, 0.28, 1.4);
    tone(310, 0.18, 0.11, 'triangle');
    toast('あっ！途中でフィルムが横に切れた！慎重に引き出そう…', 2400);
  } else {
    tone(784, 0.11, 0.1, 'triangle');
    setTimeout(() => tone(1175, 0.16, 0.09, 'triangle'), 85);
    noise(0.16, 1800, 0.22, 0.8);
  }

  phaseText.textContent = 'STEP 2：開いた袋からそーっと引き出す';
  setTimeout(() => {
    state.phase = 'pull';
    camDirGoal.set(0.16, 0.80, 0.58).normalize();
    camFocusYGoal = 0.45;
    camSpanYGoal = 8.4;
    if (!snapped) toast('開いた隙間から上へスッと引き出そう！', 2200);
    setGauge(snapped ? PULL_SPEED_OK * 0.78 : PULL_SPEED_OK);
  }, snapped ? 1150 : 800);
}

// ---------------------------------------------------------------------------
// STEP 2：片側が裂けたスリーブからルマンドを欠けさせずに引き出す
// ---------------------------------------------------------------------------
function slideOutStickMove(ev, p, dt) {
  const rect = canvas.getBoundingClientRect();
  const dyPx = state.pullLastScreenY - ev.clientY;
  const dx = p.x - state.pullLastX;
  state.pullLastScreenY = ev.clientY;
  state.pullLastX = p.x;

  const progress = state.pull / PULL_TOTAL;
  // 途中でフィルムが切れていた場合、残った筒の縁にこすれやすい
  const sleeveTightness = 1 + (1 - state.openedRatio) * 2.4 + (1 - state.straightness) * 0.8;
  const rubY = THREE.MathUtils.clamp(state.tearY - stick.position.y, -STICK_HALF + 0.1, STICK_HALF - 0.1);
  const wp = localToWorld(stick.position.x + 0.2, stick.position.y + rubY * 0.5, stick.position.z + 0.12);

  if (Math.abs(dx) > 0.005 && progress < 0.9) {
    addDamage(Math.abs(dx) * 5.2 * sleeveTightness, wp, false, { x: STICK_RX * 0.8, y: rubY });
  }

  if (dyPx <= 0) {
    state.speed *= 0.82;
    return;
  }

  const step = Math.min((dyPx / Math.max(280, rect.height * 0.44)) * PULL_TOTAL, 0.45);
  state.speed = state.speed * 0.6 + (step / dt) * 0.4;
  const prevPull = state.pull;
  state.pull = Math.min(PULL_TOTAL, state.pull + step);

  const snag = state.snags.find((s) => state.pull >= s.from && state.pull <= s.to);
  const baseLim = state.stripSnapped ? PULL_SPEED_OK * 0.78 : PULL_SPEED_OK;
  const limit = snag ? PULL_SPEED_SNAG : baseLim;
  if (!!snag !== state.inSnag) {
    state.inSnag = !!snag;
    setGauge(limit);
    if (snag) {
      toast(state.stripSnapped ? '袋の口に引っかかってる！そーっと…' : 'フィルムの縁に当たりそう！そーっと…', 1400);
      tone(350, 0.12, 0.08, 'sine');
    }
  }
  if (state.speed > limit) {
    addDamage(
      step * (state.speed - limit) * (snag ? 9.5 : 4.2) * (state.stripSnapped ? 1.25 : 1),
      wp,
      snag || state.stripSnapped,
      { x: STICK_RX * 0.82, y: (Math.random() - 0.3) * STICK_LEN * 0.7 }
    );
  }

  // 右側が開いたスリーブから、上＋わずかに右方向へ滑らかに引き出される動き
  const u = state.pull / PULL_TOTAL;
  stick.position.y = u * 2.55;
  stick.position.x = smoothstep(0.15, 1.0, u) * 0.32;
  stick.position.z = STICK_BASE_Z + smoothstep(0.1, 1.0, u) * 0.78;
  stick.rotation.z = -smoothstep(0.2, 1.0, u) * 0.08;

  if (Math.random() < 0.25) noise(0.035, 1300, 0.06, 1.4);
  if (prevPull < PULL_TOTAL && state.pull >= PULL_TOTAL) finishSlideOut();
}

function finishSlideOut() {
  state.dragging = false;
  state.phase = 'finish';
  state.endTime = performance.now();
  gauge.classList.add('hidden');
  phaseText.textContent = '開封かんせい！';
  [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.25, 0.1, 'triangle'), i * 110));
  stick.userData.finishT = 0;
  setTimeout(showResult, 1750);
}

// ---------------------------------------------------------------------------
// スコア計算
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
// UI 制御
// ---------------------------------------------------------------------------
let toastTimer = 0;
function toast(msg, ms = 1600) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function setGauge(limit) {
  gauge.classList.remove('hidden');
  gaugeZone.style.width = `${(limit / GAUGE_MAX) * 100}%`;
  gaugeLabel.textContent = limit < 1.2 ? '引っかかり注意！そーっと…' : 'スピード';
  gauge.classList.toggle('snag', limit < 1.2);
}

function show(el) {
  [startScreen, resultScreen, rankingScreen].forEach((e) => e.classList.toggle('hidden', e !== el));
}
function hideAll() {
  [startScreen, resultScreen, rankingScreen].forEach((e) => e.classList.add('hidden'));
}

function startGame() {
  clearCrumbs();
  Object.assign(state, {
    phase: 'tear',
    damage: 0,
    pendingCrumbs: 0,
    startTime: 0,
    endTime: 0,
    dragging: false,
    path: [],
    tearY: BAG_HALF_LEN + 0.01,
    peelAngle: 0.56,
    stripSnapped: false,
    openedRatio: 1.0,
    speed: 0,
    pull: 0,
    inSnag: false,
    straightness: 1,
    warnedInward: 0,
    warnedOutward: 0,
    warnedFast: 0,
    driftA: 0.05 + Math.random() * 0.065,
    driftF: 1.35 + Math.random() * 1.4,
    driftP: Math.random() * Math.PI * 2,
  });
  const a = 0.45 + Math.random() * 0.75;
  const b = a + 0.85 + Math.random() * 0.75;
  state.snags = [{ from: a, to: a + 0.42 }, { from: b, to: b + 0.42 }];

  buildSceneMeshes();
  guide.visible = true;
  camDirGoal.set(0.0, 0.93, 0.37).normalize();
  camFocusYGoal = -0.2;
  camSpanYGoal = 7.7;
  phaseText.textContent = 'STEP 1：ギザギザから縦に細く裂く';
  setGauge(TEAR_SPEED_OK);
  hud.classList.remove('hidden');
  hideAll();
  toast('▼ 上端のギザギザから下へ、細い帯をピリピリ縦に裂こう！', 2800);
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
const renderMute = () => {
  muteBtn.textContent = muted ? '🔇' : '🔊';
  muteBtn.setAttribute('aria-label', muted ? '音をオンにする' : '音をオフにする');
};
renderMute();
muteBtn.addEventListener('click', () => {
  muted = !muted;
  localStorage.setItem('rumando-muted', muted ? '1' : '0');
  if (!muted) ensureAudio();
  renderMute();
});
if (Ranking.isEmbedded) {
  $('signin-link').href = Ranking.standaloneUrl();
}

// ---------------------------------------------------------------------------
// レンダーループ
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
  const k = 1 - Math.exp(-dt * 3.2);
  camFocusY += (camFocusYGoal - camFocusY) * k;
  camSpanY += (camSpanYGoal - camSpanY) * k;
  camDir.lerp(camDirGoal, k).normalize();

  const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  // 右下へ垂れるフィルム帯も画面内にしっかり収まる横幅を確保
  const needW = 3.25;
  const dist = Math.max((camSpanY / 2) / tanH, (needW / 2) / (tanH * camera.aspect)) * 1.12;
  camTarget.set(0.18, 0.2, -camFocusY);
  camera.position.copy(camTarget).addScaledVector(camDir, dist);
  camera.lookAt(camTarget);
}

let prevT = performance.now();
let idleT = 0;
function loop(t) {
  const dt = Math.min(0.05, (t - prevT) / 1000);
  prevT = t;
  const tSec = t / 1000;
  resize();
  updateCamera(dt);
  updateCrumbs(dt, tSec);

  if (state.phase === 'idle') {
    idleT += dt;
    bag.rotation.z = Math.sin(idleT * 0.55) * 0.06;
    camDirGoal.set(Math.sin(idleT * 0.4) * 0.12, 0.89, 0.44).normalize();
  } else {
    bag.rotation.z *= 0.9;
  }

  const arrow = guide.getObjectByName('arrow');
  if (arrow) arrow.position.y = BAG_HALF_LEN + 0.28 - Math.sin(t / 220) * 0.065;

  if (state.phase === 'finish' && stick) {
    stick.userData.finishT += dt;
    const ft = stick.userData.finishT;
    stick.rotation.y = Math.min(0.5, ft * 0.35);
    stick.position.z = STICK_BASE_Z + 0.78 + Math.sin(ft * 2.0) * 0.04;
  }

  if (state.phase === 'tear' || state.phase === 'pull' || state.phase === 'opening') {
    const integ = integrity();
    integrityBar.style.width = `${integ}%`;
    integrityBar.style.background = integ > 80 ? '#4ca866' : integ > 50 ? '#d89b30' : '#c94a42';
    integrityText.textContent = `${integ.toFixed(1)}%`;
    const elapsed = state.startTime ? (performance.now() - state.startTime) / 1000 : 0;
    timeText.textContent = `${elapsed.toFixed(1)}秒`;
    if (!state.dragging) state.speed *= 0.9;
    gaugeNeedle.style.left = `${Math.min(100, (state.speed / GAUGE_MAX) * 100)}%`;
  }

  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

buildSceneMeshes();
guide.visible = false;
requestAnimationFrame(loop);
