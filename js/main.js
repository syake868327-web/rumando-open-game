// ルマンド開封チャレンジ - リアル3D版（three.js）
// 縦方向（上端の背割りシール → 下端）へフィルムを裂いて観音開きにし、中のクレープクッキーを崩さず取り出す
import * as THREE from 'three';
import * as Ranking from './ranking.js';

// ---------------------------------------------------------------------------
// 寸法定数（bag ローカル座標: x=左右, y=下(-3.15)〜上(+3.15), z=テーブルからの高さ）
// ---------------------------------------------------------------------------
const BAG_HALF_LEN = 3.15;          // 全長 6.30（実物の細長いプロポーション）
const BODY_HALF_LEN = 2.18;         // 中身が入るピロー胴体部
const NECK_END = 2.42;              // 首の絞り〜シール部境界
const HW_BODY = 0.43;               // 胴体の半幅（幅 0.86）
const HW_NECK = 0.39;               // 首のくびれ半幅
const HW_FIN = 0.49;                // 上下端シールの広がり半幅（幅 0.98）
const HZ_BODY = 0.38;               // 胴体の厚み高さ

const STICK_LEN = 4.28;             // ルマンド本体の長さ
const STICK_HALF = STICK_LEN / 2;
const STICK_RX = 0.305;             // 本体の半幅
const STICK_RZ = 0.155;             // 本体の半厚
const STICK_BASE_Z = 0.175;         // 袋内での本体中心高さ

const TEAR_SPEED_OK = 3.0;          // 縦裂きの安全速度
const LIFT_TOTAL = 2.6;             // STEP 2 の引き上げストローク換算距離
const LIFT_SPEED_OK = 2.4;
const LIFT_SPEED_SNAG = 0.85;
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
// three.js レンダラー・スタジオ環境マップ（IBL）
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xeadccf);
scene.fog = new THREE.Fog(0xeadccf, 16, 36);

function createStudioEnvironment(rend) {
  const pmrem = new THREE.PMREMGenerator(rend);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x6e6259);

  const box = (w, h, col, pos, rotX = 0, rotY = 0) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
    );
    m.position.copy(pos);
    m.rotation.set(rotX, rotY, 0);
    envScene.add(m);
  };
  // HDR相当の明るいソフトボックス面光源でセロファンと金帯のリアルな反射を作る
  box(10, 14, new THREE.Color(4.2, 4.0, 3.7), new THREE.Vector3(2.2, 8.0, 2.5), Math.PI / 2.2, 0.2);
  box(3.2, 14, new THREE.Color(5.5, 5.3, 5.0), new THREE.Vector3(-3.8, 6.5, -1.0), Math.PI / 2.8, -0.45);
  box(12, 8, new THREE.Color(2.0, 2.1, 2.35), new THREE.Vector3(-7.0, 3.0, 4.0), 0, Math.PI / 2.4);
  box(12, 8, new THREE.Color(1.9, 1.6, 1.3), new THREE.Vector3(7.0, 2.5, -3.0), 0, -Math.PI / 2.3);
  box(24, 24, new THREE.Color(0.55, 0.38, 0.24), new THREE.Vector3(0, -5.0, 0), -Math.PI / 2, 0);

  const tex = pmrem.fromScene(envScene, 0.035).texture;
  pmrem.dispose();
  return tex;
}
scene.environment = createStudioEnvironment(renderer);
scene.environmentIntensity = 0.85;

const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
const camTarget = new THREE.Vector3(0, 0.18, 0);
const camDir = new THREE.Vector3(0.0, 0.92, 0.39).normalize();
const camDirGoal = camDir.clone();
let camFocusY = 0;
let camSpanY = 7.35;
let camFocusYGoal = 0;
let camSpanYGoal = 7.35;

scene.add(new THREE.HemisphereLight(0xfff7ee, 0x6f533e, 0.75));
const keyLight = new THREE.DirectionalLight(0xfffaf2, 2.2);
keyLight.position.set(3.2, 9.5, 4.2);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -5.5;
keyLight.shadow.camera.right = 5.5;
keyLight.shadow.camera.top = 6.5;
keyLight.shadow.camera.bottom = -6.5;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.normalBias = 0.012;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xeef2ff, 0.65);
fillLight.position.set(-5.0, 5.5, -2.5);
scene.add(fillLight);

// ---------------------------------------------------------------------------
// リアルな木目テーブル（アルベド + バンプ/ラフネス）
// ---------------------------------------------------------------------------
function makeRealisticWood() {
  const c = document.createElement('canvas');
  const b = document.createElement('canvas');
  c.width = b.width = 1024;
  c.height = b.height = 1024;
  const g = c.getContext('2d');
  const bg = b.getContext('2d');

  const base = g.createLinearGradient(0, 0, 1024, 1024);
  base.addColorStop(0, '#c89b6e');
  base.addColorStop(0.5, '#be8f61');
  base.addColorStop(1, '#b58456');
  g.fillStyle = base;
  g.fillRect(0, 0, 1024, 1024);

  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, 1024, 1024);

  // 緩やかな木目の年輪帯
  for (let i = 0; i < 220; i++) {
    const y0 = (i / 220) * 1024 + (Math.random() - 0.5) * 8;
    const dark = Math.random() < 0.55;
    const a = 0.03 + Math.random() * 0.075;
    g.strokeStyle = dark ? `rgba(88,50,24,${a})` : `rgba(235,198,156,${a * 0.85})`;
    g.lineWidth = 1.2 + Math.random() * 5.5;
    const phase = Math.random() * Math.PI * 2;
    const amp = 4 + Math.random() * 14;
    const freq = 0.004 + Math.random() * 0.006;
    g.beginPath();
    bg.beginPath();
    for (let x = 0; x <= 1024; x += 24) {
      const yy = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * 0.019 + i) * 2.2;
      if (x === 0) { g.moveTo(x, yy); bg.moveTo(x, yy); }
      else { g.lineTo(x, yy); bg.lineTo(x, yy); }
    }
    g.stroke();
    bg.strokeStyle = dark ? 'rgba(60,60,60,0.16)' : 'rgba(185,185,185,0.12)';
    bg.lineWidth = g.lineWidth * 0.7;
    bg.stroke();
  }
  // 導管（微細な木の繊維孔）
  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * 1024;
    const y = Math.random() * 1024;
    const len = 8 + Math.random() * 34;
    g.fillStyle = `rgba(74,40,18,${0.04 + Math.random() * 0.08})`;
    g.fillRect(x, y, len, 1);
    bg.fillStyle = 'rgba(40,40,40,0.22)';
    bg.fillRect(x, y, len, 1);
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 3);
  map.anisotropy = 8;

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
      bumpScale: 0.008,
      roughness: 0.52,
      clearcoat: 0.18,
      clearcoatRoughness: 0.45,
    })
  );
  table.rotation.x = -Math.PI / 2;
  table.receiveShadow = true;
  scene.add(table);
}

// 接地アンビエントシャドウ（袋の下の柔らかな落ち影）
function makeContactShadow() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 256, 8, 64, 256, 62);
  grd.addColorStop(0, 'rgba(38,20,10,0.34)');
  grd.addColorStop(0.65, 'rgba(38,20,10,0.14)');
  grd.addColorStop(1, 'rgba(38,20,10,0)');
  g.save();
  g.scale(1, 4.1);
  g.fillStyle = grd;
  g.beginPath();
  g.arc(64, 62.4, 62, 0, Math.PI * 2);
  g.fill();
  g.restore();
  const t = new THREE.CanvasTexture(c);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1.55, 6.7),
    new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.002;
  return m;
}
scene.add(makeContactShadow());

// ---------------------------------------------------------------------------
// ルマンド本体（折り重なるクレープ生地 + ココアクリーム掛け + 断面層）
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

  // ルマンド特有の淡いミルキー・ピンクベージュ系ココアクリーム色
  g.fillStyle = '#be8b6d';
  g.fillRect(0, 0, 512, 1024);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, 512, 1024);

  // 縦方向の折りひだに沿ったクリームの濃淡（谷は濃く、山は下の焼き色がわずかに透けて明るい）
  const folds = g.createLinearGradient(0, 0, 512, 0);
  const stops = [
    [0.00, 'rgba(155,103,73,0.45)'],
    [0.12, 'rgba(226,182,150,0.42)'],
    [0.24, 'rgba(138,88,58,0.48)'],
    [0.37, 'rgba(224,180,148,0.40)'],
    [0.50, 'rgba(165,112,80,0.35)'],
    [0.63, 'rgba(226,182,150,0.42)'],
    [0.76, 'rgba(138,88,58,0.48)'],
    [0.88, 'rgba(224,180,148,0.38)'],
    [1.00, 'rgba(155,103,73,0.45)'],
  ];
  for (const [p, col] of stops) folds.addColorStop(p, col);
  g.fillStyle = folds;
  g.fillRect(0, 0, 512, 1024);

  // クレープの斜め巻きシワとクリームの流れ模様
  for (let i = 0; i < 260; i++) {
    const light = Math.random() < 0.52;
    g.strokeStyle = light
      ? `rgba(232,193,162,${0.08 + Math.random() * 0.16})`
      : `rgba(136,86,57,${0.08 + Math.random() * 0.16})`;
    g.lineWidth = 2 + Math.random() * 7;
    const x0 = Math.random() * 512;
    const y0 = Math.random() * 1024;
    const dx = (Math.random() - 0.35) * 90;
    const dy = 70 + Math.random() * 170;
    g.beginPath();
    bg.beginPath();
    for (let t = 0; t <= 1; t += 0.125) {
      const xx = x0 + dx * t + Math.sin(t * 7 + i) * 6;
      const yy = y0 + dy * t;
      if (t === 0) { g.moveTo(xx, yy); bg.moveTo(xx, yy); }
      else { g.lineTo(xx, yy); bg.lineTo(xx, yy); }
    }
    g.stroke();
    bg.strokeStyle = light ? 'rgba(205,205,205,0.18)' : 'rgba(60,60,60,0.18)';
    bg.lineWidth = g.lineWidth;
    bg.stroke();
  }

  // 下層の薄焼きクレープの焼き色がほんのり透ける微細な斑
  for (let i = 0; i < 420; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 1024;
    const r = 3 + Math.random() * 11;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(216,158,104,0.14)');
    rg.addColorStop(1, 'rgba(216,158,104,0)');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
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

// ダメージを受けた箇所のココアクリームが剥げて下の黄金色クレープ層が覗く
function chipStickTexture(localY, intensity = 1) {
  const ctx = stickCanvas.getContext('2d');
  const v = THREE.MathUtils.clamp((localY + STICK_HALF) / STICK_LEN, 0.03, 0.97);
  const py = (1 - v) * 1024;
  const px = 128 + Math.random() * 256;
  const rw = (8 + Math.random() * 18) * Math.min(1.8, 0.6 + intensity * 0.4);
  const rh = (14 + Math.random() * 34) * Math.min(1.8, 0.6 + intensity * 0.4);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate((Math.random() - 0.5) * 0.7);
  ctx.fillStyle = '#c88745';
  ctx.beginPath();
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    const rad = 0.65 + Math.random() * 0.45;
    const x = Math.cos(a) * rw * rad;
    const y = Math.sin(a) * rh * rad;
    if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#7b461a';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = '#e7b679';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-rw * 0.4, -rh * 0.3);
  ctx.lineTo(rw * 0.3, rh * 0.35);
  ctx.stroke();
  ctx.restore();
  if (stickTex) stickTex.needsUpdate = true;
}

// 断面の多層クレープテクスチャ（ルマンド生地.jpg 手前の断面を再現）
function makeCrepeCrossSectionTextures() {
  const c = document.createElement('canvas');
  const b = document.createElement('canvas');
  c.width = b.width = 512;
  c.height = b.height = 512;
  const g = c.getContext('2d');
  const bg = b.getContext('2d');

  // 内部の暗い空隙
  g.fillStyle = '#381c0a';
  g.fillRect(0, 0, 512, 512);
  bg.fillStyle = '#181818';
  bg.fillRect(0, 0, 512, 512);

  // 幾重にも折り畳まれた薄焼きクレープの層
  const layers = 9;
  for (let l = 0; l < layers; l++) {
    const yn = 78 + (l / (layers - 1)) * 356;
    const amp = 18 + (l % 3) * 10;
    const phase = l * 1.15;
    // 影
    g.strokeStyle = '#241004';
    g.lineWidth = 22;
    g.lineCap = 'round';
    g.beginPath();
    for (let x = 52; x <= 460; x += 12) {
      const t = (x - 52) / 408;
      const fold = Math.sin(t * Math.PI * 2.2 + phase) * amp + Math.sin(t * Math.PI * 5 + l) * 6;
      const yy = yn + fold;
      if (x === 52) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();

    // 黄金色のクレープ生地
    g.strokeStyle = l % 2 === 0 ? '#cc8a46' : '#b77432';
    g.lineWidth = 12;
    g.stroke();
    g.strokeStyle = '#e5af70';
    g.lineWidth = 4.5;
    g.stroke();

    bg.strokeStyle = '#e6e6e6';
    bg.lineWidth = 11;
    bg.lineCap = 'round';
    bg.beginPath();
    for (let x = 52; x <= 460; x += 12) {
      const t = (x - 52) / 408;
      const fold = Math.sin(t * Math.PI * 2.2 + phase) * amp + Math.sin(t * Math.PI * 5 + l) * 6;
      const yy = yn + fold;
      if (x === 52) bg.moveTo(x, yy); else bg.lineTo(x, yy);
    }
    bg.stroke();
  }

  // 外周を包む薄いクレープ巻きとココアクリームの縁取り
  g.strokeStyle = '#c58442';
  g.lineWidth = 16;
  g.strokeRect(32, 46, 448, 420);
  g.strokeStyle = '#be8b6d';
  g.lineWidth = 24;
  g.strokeRect(14, 24, 484, 464);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const bump = new THREE.CanvasTexture(b);
  return { map, bump };
}

// ルマンド特有の断面プロファイル（両サイドがわずかにせり上がり中央に折り谷がある形状）
function stickCrossPoint(theta, y) {
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  // 角丸長方形ベース
  const sx = Math.sign(ct) * Math.pow(Math.abs(ct), 0.72);
  const sz = Math.sign(st) * Math.pow(Math.abs(st), 0.78);
  let x = sx * STICK_RX;
  let z = sz * STICK_RZ;

  // 上面（st > 0）にルマンド特有の2本の縦ひだ山と中央の折り溝を造形
  const ax = Math.abs(x) / STICK_RX;
  if (st > 0) {
    const doubleRidge = 0.048 * Math.exp(-Math.pow((ax - 0.72) / 0.24, 2))
                      - 0.036 * Math.exp(-Math.pow(ax / 0.34, 2))
                      + 0.016 * Math.exp(-Math.pow((x / STICK_RX - 0.16) / 0.18, 2));
    z += doubleRidge * st;
  } else {
    // 底面もわずかにクレープの重なり凹凸
    z += 0.012 * Math.cos(ax * Math.PI * 2) * (-st);
  }

  // 斜め方向に流れるクレープのさざ波凹凸
  const wave = 0.012 * Math.sin(y * 8.5 + theta * 2.0)
             + 0.008 * Math.sin(y * 16.0 - x * 14.0)
             + 0.005 * Math.cos(y * 27.0 + theta * 5.0);
  x += ct * wave;
  z += st * wave * 0.85;
  return { x, z };
}

function createRealisticStickMesh(coatMat, endMat) {
  const segR = 56;
  const segY = 96;
  const positions = [];
  const uvs = [];
  const indices = [];

  // 側面（open cylinder）
  for (let j = 0; j <= segY; j++) {
    const v = j / segY;
    const y = -STICK_HALF + v * STICK_LEN;
    for (let i = 0; i <= segR; i++) {
      const u = i / segR;
      const theta = u * Math.PI * 2;
      const p = stickCrossPoint(theta, y);
      positions.push(p.x, y, p.z);
      uvs.push(u, v);
    }
  }
  const stride = segR + 1;
  for (let j = 0; j < segY; j++) {
    for (let i = 0; i < segR; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const sideIndexCount = indices.length;

  // 両端のカット断面キャップ（クレープ多層断面マテリアル）
  for (const dir of [1, -1]) {
    const y = dir * STICK_HALF;
    const centerIdx = positions.length / 3;
    // わずかに内側へ窪ませてサクサク感を出す
    positions.push(0, y - dir * 0.012, 0);
    uvs.push(0.5, 0.5);
    const ringStart = positions.length / 3;
    for (let i = 0; i <= segR; i++) {
      const theta = (i / segR) * Math.PI * 2;
      const p = stickCrossPoint(theta, y);
      positions.push(p.x, y, p.z);
      uvs.push(0.5 + (p.x / (STICK_RX * 1.15)) * 0.5, 0.5 + (p.z / (STICK_RZ * 1.35)) * 0.5);
    }
    for (let i = 0; i < segR; i++) {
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

initStickTextures();
const stickCoatMat = new THREE.MeshPhysicalMaterial({
  map: stickTex,
  bumpMap: stickBumpTex,
  bumpScale: 0.012,
  roughness: 0.44,
  metalness: 0.0,
  clearcoat: 0.28,
  clearcoatRoughness: 0.46,
  sheen: 0.22,
  sheenColor: new THREE.Color(0xf3d5be),
});
const endTex = makeCrepeCrossSectionTextures();
const stickEndMat = new THREE.MeshStandardMaterial({
  map: endTex.map,
  bumpMap: endTex.bump,
  bumpScale: 0.025,
  roughness: 0.78,
});

// ---------------------------------------------------------------------------
// リアル個包装フィルムテクスチャ（透明窓＋白い唐草レース＋紫と金の帯＋薄紫圧着端）
// ---------------------------------------------------------------------------
function drawArabesqueWindow(g, x0, y0, w, h) {
  g.save();
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.clip();

  g.strokeStyle = 'rgba(255,255,255,0.88)';
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // 左右対称の繊細な唐草スクロール（添付画像の白いレース模様を再現）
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

      // 主幹S字スクロール
      g.lineWidth = 4.2;
      g.beginPath();
      g.moveTo(-cw * 0.46, -ch * 0.42);
      g.bezierCurveTo(-cw * 0.05, -ch * 0.48, -cw * 0.35, ch * 0.12, 0, ch * 0.18);
      g.bezierCurveTo(cw * 0.34, ch * 0.24, cw * 0.44, -ch * 0.22, cw * 0.16, -ch * 0.30);
      g.bezierCurveTo(-cw * 0.02, -ch * 0.34, -cw * 0.06, -ch * 0.10, cw * 0.09, -ch * 0.08);
      g.stroke();

      // 副渦巻き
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

      // ティアドロップ葉飾り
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

  // 窓の上下縁の細い白ライン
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

  // 1) ベース：透明セロファン窓（中身がリアルに透けて見える薄いグロス膜）
  const winTop = Math.round(H_TEX * 0.168);
  const winBot = Math.round(H_TEX * 0.832);
  const filmGrad = g.createLinearGradient(0, 0, W_TEX, 0);
  filmGrad.addColorStop(0.0, 'rgba(232,220,246,0.34)');
  filmGrad.addColorStop(0.18, 'rgba(248,244,255,0.14)');
  filmGrad.addColorStop(0.5, 'rgba(255,255,255,0.11)');
  filmGrad.addColorStop(0.82, 'rgba(248,244,255,0.14)');
  filmGrad.addColorStop(1.0, 'rgba(232,220,246,0.34)');
  g.fillStyle = filmGrad;
  g.fillRect(0, winTop, W_TEX, winBot - winTop);

  // 2) 上下のラベンダー色ピロー圧着シール部（添付画像の淡い藤色フィルム）
  const drawLavenderEnd = (yStart, yEnd, isTop) => {
    const grd = g.createLinearGradient(0, yStart, 0, yEnd);
    if (isTop) {
      grd.addColorStop(0.0, 'rgba(182,126,222,0.92)');
      grd.addColorStop(0.75, 'rgba(170,112,214,0.88)');
      grd.addColorStop(1.0, 'rgba(166,108,210,0.55)');
    } else {
      grd.addColorStop(0.0, 'rgba(166,108,210,0.55)');
      grd.addColorStop(0.25, 'rgba(170,112,214,0.88)');
      grd.addColorStop(1.0, 'rgba(182,126,222,0.92)');
    }
    g.fillStyle = grd;
    g.fillRect(0, yStart, W_TEX, yEnd - yStart);

    // 端の縦方向ヒートシール圧着リブ
    const crimpY0 = isTop ? yStart : yEnd - Math.round(H_TEX * 0.085);
    const crimpH = Math.round(H_TEX * 0.085);
    for (let x = 0; x < W_TEX; x += 10) {
      g.fillStyle = 'rgba(120,66,170,0.22)';
      g.fillRect(x, crimpY0, 4, crimpH);
      g.fillStyle = 'rgba(245,230,255,0.22)';
      g.fillRect(x + 5, crimpY0, 3, crimpH);
      bg.fillStyle = '#a6a6a6';
      bg.fillRect(x, crimpY0, 4, crimpH);
      bg.fillStyle = '#5c5c5c';
      bg.fillRect(x + 5, crimpY0, 4, crimpH);
    }
  };
  drawLavenderEnd(0, winTop + 18, true);
  drawLavenderEnd(winBot - 18, H_TEX, false);

  // 3) 透明窓の上の白い唐草模様（上下2窓）
  const bandTop = Math.round(H_TEX * 0.392);
  const bandBot = Math.round(H_TEX * 0.608);
  drawArabesqueWindow(g, 28, winTop + 12, W_TEX - 56, bandTop - (winTop + 12));
  drawArabesqueWindow(g, 28, bandBot, W_TEX - 56, (winBot - 12) - bandBot);

  // 4) 中央のロイヤルパープル帯 ＋ 上下のメタリックゴールド帯
  const goldH = Math.round(H_TEX * 0.019);
  const drawGoldBand = (y) => {
    const gg = g.createLinearGradient(0, 0, W_TEX, 0);
    gg.addColorStop(0.0, '#9e7620');
    gg.addColorStop(0.22, '#e6c45c');
    gg.addColorStop(0.45, '#fff0a6');
    gg.addColorStop(0.68, '#d9b146');
    gg.addColorStop(1.0, '#99701c');
    g.fillStyle = gg;
    g.fillRect(0, y, W_TEX, goldH);
    g.fillStyle = 'rgba(75,35,10,0.35)';
    g.fillRect(0, y, W_TEX, 2);
    g.fillRect(0, y + goldH - 2, W_TEX, 2);
  };
  drawGoldBand(bandTop);
  drawGoldBand(bandBot - goldH);

  const pTop = bandTop + goldH;
  const pH = (bandBot - goldH) - pTop;
  const pg = g.createLinearGradient(0, 0, W_TEX, 0);
  pg.addColorStop(0.0, 'rgba(66,24,126,0.98)');
  pg.addColorStop(0.25, 'rgba(95,43,168,0.98)');
  pg.addColorStop(0.5, 'rgba(110,54,186,0.99)');
  pg.addColorStop(0.75, 'rgba(95,43,168,0.98)');
  pg.addColorStop(1.0, 'rgba(66,24,126,0.98)');
  g.fillStyle = pg;
  g.fillRect(0, pTop, W_TEX, pH);

  // 中央紫帯のロゴ＆白唐草飾り（袋の長手方向に沿って配置）
  g.save();
  g.translate(W_TEX * 0.5, (bandTop + bandBot) * 0.5);
  g.rotate(-Math.PI / 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  // 小さな白サブタイトル
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.font = '800 44px "Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
  g.fillText('クレープクッキー', 0, -108);

  // ゴールドのメインロゴ「ルマンド」
  const lg = g.createLinearGradient(0, -55, 0, 45);
  lg.addColorStop(0, '#fff3ad');
  lg.addColorStop(0.5, '#ebd06b');
  lg.addColorStop(1, '#c89e31');
  g.fillStyle = 'rgba(30,8,65,0.55)';
  g.font = '900 108px "Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
  g.fillText('ルマンド', 4, -8);
  g.fillStyle = lg;
  g.fillText('ルマンド', 0, -12);

  // ロゴ下の白いシンメトリー飾り罫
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

  // 5) 合掌貼り（中央の縦背割りシール線: u = 0.5）— 縦開けの目印にもなるリアルな重ね目
  const seamGrad = g.createLinearGradient(W_TEX * 0.465, 0, W_TEX * 0.535, 0);
  seamGrad.addColorStop(0.0, 'rgba(110,52,175,0)');
  seamGrad.addColorStop(0.35, 'rgba(118,58,184,0.34)');
  seamGrad.addColorStop(0.5, 'rgba(92,38,156,0.52)');
  seamGrad.addColorStop(0.65, 'rgba(255,255,255,0.28)');
  seamGrad.addColorStop(1.0, 'rgba(110,52,175,0)');
  g.fillStyle = seamGrad;
  g.fillRect(W_TEX * 0.46, 0, W_TEX * 0.08, H_TEX);

  // 6) フィルムの自然なシワ・首元のギャザーをバンプマップに描く
  for (let i = 0; i < 160; i++) {
    const x = Math.random() * W_TEX;
    const y = Math.random() * H_TEX;
    const len = 80 + Math.random() * 260;
    const ang = (Math.random() - 0.5) * 0.35 + Math.PI / 2;
    bg.strokeStyle = Math.random() < 0.5 ? 'rgba(195,195,195,0.16)' : 'rgba(65,65,65,0.16)';
    bg.lineWidth = 2 + Math.random() * 6;
    bg.beginPath();
    bg.moveTo(x, y);
    bg.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    bg.stroke();
  }
  // 首元の絞りシワ
  for (const ny of [winTop, winBot]) {
    for (let k = -6; k <= 6; k++) {
      bg.strokeStyle = k % 2 === 0 ? 'rgba(215,215,215,0.32)' : 'rgba(50,50,50,0.32)';
      bg.lineWidth = 5;
      bg.beginPath();
      bg.moveTo(W_TEX * 0.5 + k * 28, ny - 55);
      bg.lineTo(W_TEX * 0.5 + k * 68, ny + 55);
      bg.stroke();
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const bump = new THREE.CanvasTexture(b);
  return { map, bump };
}

const wrapTex = makeWrapperTextures();
const wrapperTopMat = new THREE.MeshPhysicalMaterial({
  map: wrapTex.map,
  bumpMap: wrapTex.bump,
  bumpScale: 0.012,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  roughness: 0.16,
  metalness: 0.08,
  clearcoat: 1.0,
  clearcoatRoughness: 0.08,
  reflectivity: 0.9,
});
const wrapperBottomMat = new THREE.MeshPhysicalMaterial({
  map: wrapTex.map,
  bumpMap: wrapTex.bump,
  bumpScale: 0.008,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  roughness: 0.24,
  metalness: 0.05,
  clearcoat: 0.7,
});

// ---------------------------------------------------------------------------
// パラメトリック3D個包装メッシュ（縦裂きでリアルタイムに左右へ観音開き変形）
// ---------------------------------------------------------------------------
const NY = 128;   // 長手方向の分割（ギザギザ端〜胴体〜ギザギザ端）
const NX = 22;    // 片側フラップの横分割

function smoothstep(a, b, x) {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// 各 y 位置での袋の半幅（胴体→首のくびれ→上下端の扇状フレア）
function bagHalfWidth(y) {
  const ay = Math.abs(y);
  if (ay <= 2.02) return HW_BODY;
  if (ay <= 2.28) {
    const t = smoothstep(2.02, 2.28, ay);
    return THREE.MathUtils.lerp(HW_BODY, HW_NECK, t);
  }
  const t = smoothstep(2.28, BAG_HALF_LEN, ay);
  return THREE.MathUtils.lerp(HW_NECK, HW_FIN, t);
}

// 各 y 位置でのピロー膨らみ高さ
function bagHeightZ(y) {
  const ay = Math.abs(y);
  if (ay <= 1.96) return HZ_BODY;
  const t = smoothstep(1.96, NECK_END, ay);
  return THREE.MathUtils.lerp(HZ_BODY, 0.022, t);
}

// 各 y 位置での外縁のテーブルからの高さ
function bagEdgeZ(y) {
  const ay = Math.abs(y);
  const t = smoothstep(1.96, NECK_END, ay);
  return THREE.MathUtils.lerp(0.11, 0.03, t);
}

// 上下端のギザギザ（ピンキングカット）
function endZigzagOffset(uNorm) {
  const teeth = 11;
  const ph = uNorm * teeth;
  const tri = 1 - Math.abs(((ph % 1) * 2) - 1);
  return tri * 0.055;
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
bag.position.y = 0.008;
scene.add(bag);

let stick = null;
let bottomWrapMesh = null;
let leftFlapMesh = null;
let rightFlapMesh = null;

function buildSceneMeshes() {
  [stick, bottomWrapMesh, leftFlapMesh, rightFlapMesh].forEach((m) => {
    if (!m) return;
    m.parent?.remove(m);
    m.geometry?.dispose();
  });
  resetStickCoatCanvas();

  stick = createRealisticStickMesh(stickCoatMat, stickEndMat);
  stick.position.set(0, 0, STICK_BASE_Z);
  stick.rotation.set(0, 0, 0);
  bag.add(stick);

  // 底面フィルム（テーブルに敷かれる下半分）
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
        const z = 0.008 + (ez - 0.008) * Math.pow(Math.abs(un - 0.5) * 2, 1.8);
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

  leftFlapMesh = new THREE.Mesh(createGridGeometry(NX, NY), wrapperTopMat);
  rightFlapMesh = new THREE.Mesh(createGridGeometry(NX, NY), wrapperTopMat);
  leftFlapMesh.renderOrder = 2;
  rightFlapMesh.renderOrder = 2;
  bag.add(leftFlapMesh, rightFlapMesh);

  updateWrapperDeformation();
}

// ---------------------------------------------------------------------------
// 縦裂きガイド表示（上端センターから下向きの繊細なガイド）
// ---------------------------------------------------------------------------
const guide = new THREE.Group();
{
  const pts = [
    new THREE.Vector3(0, BAG_HALF_LEN + 0.04, HZ_BODY + 0.08),
    new THREE.Vector3(0, -BAG_HALF_LEN - 0.04, HZ_BODY + 0.08),
  ];
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color: 0xfff8e7, dashSize: 0.11, gapSize: 0.09, transparent: true, opacity: 0.72 })
  );
  line.computeLineDistances();
  guide.add(line);

  // 下向き矢印マーカー（▼）
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(-0.14, 0.16);
  arrowShape.lineTo(0.14, 0.16);
  arrowShape.lineTo(0, -0.10);
  arrowShape.closePath();
  const arrow = new THREE.Mesh(
    new THREE.ShapeGeometry(arrowShape),
    new THREE.MeshBasicMaterial({ color: 0xffe082, side: THREE.DoubleSide })
  );
  arrow.position.set(0, BAG_HALF_LEN + 0.34, 0.12);
  arrow.name = 'arrow';
  guide.add(arrow);
}
bag.add(guide);

// ---------------------------------------------------------------------------
// リアルな薄焼きクレープ片・ココア片パーティクル
// ---------------------------------------------------------------------------
function makeFlakeGeometry() {
  // わずかに反った薄いクレープ破片
  const g = new THREE.PlaneGeometry(0.11, 0.075, 3, 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    p.setZ(i, (x * x * 1.8 + y * y) * 0.9);
  }
  g.computeVertexNormals();
  return g;
}
const flakeGeo = makeFlakeGeometry();
const flakeMats = [
  new THREE.MeshStandardMaterial({ color: 0xd49653, roughness: 0.75, side: THREE.DoubleSide }), // 黄金クレープ層
  new THREE.MeshStandardMaterial({ color: 0xe3b176, roughness: 0.78, side: THREE.DoubleSide }), // 薄焼き内層
  new THREE.MeshStandardMaterial({ color: 0xbe8b6d, roughness: 0.55, side: THREE.DoubleSide }), // ココアクリーム片
  new THREE.MeshStandardMaterial({ color: 0x9f6b4c, roughness: 0.62, side: THREE.DoubleSide }), // 濃いココア片
];
const crumbs = [];
const MAX_CRUMBS = 480;

function spawnCrumb(worldPos, big = false) {
  const m = new THREE.Mesh(flakeGeo, flakeMats[(Math.random() * flakeMats.length) | 0]);
  const s = (big ? 1.35 : 0.55) + Math.random() * (big ? 1.15 : 0.75);
  m.scale.set(s * (0.7 + Math.random() * 0.7), s * (0.6 + Math.random() * 0.8), s);
  m.position.copy(worldPos);
  m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
  m.castShadow = true;
  m.userData.v = new THREE.Vector3(
    (Math.random() - 0.5) * 1.8,
    0.7 + Math.random() * 1.6,
    (Math.random() - 0.5) * 1.8
  );
  m.userData.w = new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
  m.userData.flutter = Math.random() * Math.PI * 2;
  m.userData.h = 0.006 + Math.random() * 0.01;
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
    // 薄いクレープ片ならではの空気抵抗でひらひら舞い落ちる
    v.y -= 7.6 * dt;
    v.x += Math.sin(tSec * 9 + c.userData.flutter) * 0.45 * dt;
    v.multiplyScalar(1 - 0.9 * dt);
    c.position.addScaledVector(v, dt);
    c.rotation.x += c.userData.w.x * dt;
    c.rotation.y += c.userData.w.y * dt;
    c.rotation.z += c.userData.w.z * dt;
    if (c.position.y <= c.userData.h) {
      c.position.y = c.userData.h;
      v.y *= -0.15;
      v.x *= 0.45;
      v.z *= 0.45;
      c.rotation.x = Math.PI / 2 + (Math.random() - 0.5) * 0.18;
      c.rotation.y = 0;
      c.userData.rest = true;
    }
  }
}

// ---------------------------------------------------------------------------
// サウンド（フィルムが裂けるシャリッ音・クレープのパリパリ音）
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
// ゲーム状態（path は上から下へ: { y: +3.15 → -3.15, x: 左右ズレ }）
// ---------------------------------------------------------------------------
const state = {
  phase: 'idle', // idle | tear | opening | pull | finish | result
  damage: 0,
  pendingCrumbs: 0,
  startTime: 0,
  endTime: 0,
  dragging: false,
  path: [],                 // [{ y, x }] y は降順（+3.15 → -3.15）
  tearY: BAG_HALF_LEN + 0.01,
  openBoost: 1.0,           // 縦に裂き終えたあと完全に観音開きになる係数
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
  warnedOffCenter: 0,
  warnedFast: 0,
};

function integrity() {
  return Math.max(0, 100 - state.damage);
}

function addDamage(amount, worldPos, big = false, stickLocalY = null) {
  if (amount <= 0) return;
  state.damage += amount;
  state.pendingCrumbs += amount;
  let spawned = 0;
  while (state.pendingCrumbs >= 0.32 && spawned < 12) {
    state.pendingCrumbs -= 0.32;
    spawnCrumb(worldPos, big && Math.random() < 0.45);
    spawned++;
  }
  const now = performance.now();
  if (stickLocalY !== null && Math.abs(stickLocalY) < STICK_HALF && now - state.lastChip > 85 && amount > 0.12) {
    chipStickTexture(stickLocalY, amount);
    state.lastChip = now;
  }
  if (now - state.lastSound > 80) {
    // サクッ・パリッという高域クラック音
    noise(0.045, 3400 + Math.random() * 1800, 0.22, 3.2);
    state.lastSound = now;
  }
}

function driftAtY(y) {
  const d = BAG_HALF_LEN - y;
  return state.driftA * (Math.sin(state.driftF * d + state.driftP) - Math.sin(state.driftP));
}

function tearXAtY(y) {
  const path = state.path;
  if (!path.length) return 0;
  if (y >= path[0].y) return path[0].x;
  for (let i = 1; i < path.length; i++) {
    // path[i].y は降順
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
// 3D フィルム観音開きメッシュのリアルタイム頂点更新
// ---------------------------------------------------------------------------
function updateWrapperDeformation() {
  if (!leftFlapMesh || !rightFlapMesh) return;
  const lPos = leftFlapMesh.geometry.attributes.position;
  const lUv = leftFlapMesh.geometry.attributes.uv;
  const rPos = rightFlapMesh.geometry.attributes.position;
  const rUv = rightFlapMesh.geometry.attributes.uv;

  let kl = 0, ul = 0, kr = 0, ur = 0;

  for (let j = 0; j <= NY; j++) {
    const vn = j / NY;
    const yBase = -BAG_HALF_LEN + vn * BAG_HALF_LEN * 2;
    const hw = bagHalfWidth(yBase);
    const hz = bagHeightZ(yBase);
    const ez = bagEdgeZ(yBase);

    const isTorn = yBase >= state.tearY;
    const seamX = isTorn || Math.abs(yBase - state.tearY) < 0.08
      ? THREE.MathUtils.clamp(tearXAtY(yBase), -hw * 0.78, hw * 0.78)
      : 0;

    // 裂け目の先端でV字に開き、通過した後ろ側ほど左右に大きくカールして観音開きになる
    const rawOpen = isTorn ? smoothstep(0, 0.95, yBase - state.tearY) * state.openBoost : 0;
    const openAmt = Math.min(1.28, rawOpen);

    // 左フラップ（外縁 -hw → 裂け目 seamX）
    const spanL = seamX - (-hw);
    for (let i = 0; i <= NX; i++) {
      const s = i / NX; // 0=左外縁, 1=中央裂け目
      const xClosed = -hw + spanL * s;
      const uTex = THREE.MathUtils.clamp((xClosed / hw) * 0.5 + 0.5, 0, 1);
      const zig = j === 0 ? endZigzagOffset(uTex) : j === NY ? -endZigzagOffset(uTex) : 0;
      const y = yBase + zig;

      // 閉じている時のピロー断面＋中央背割りフィン（合掌貼り）の立ち上がり
      const finLip = (1 - Math.min(1, openAmt * 2.5)) * 0.042 * Math.pow(s, 12);
      const zClosed = ez + hz * Math.sin(s * Math.PI * 0.5) + finLip;

      // 開いた時の外向きカール（左ヒンジ -hw を軸に外側テーブル面へ開く）
      const ang = openAmt * (1.75 + 0.42 * s);
      const radius = spanL * s;
      const xOpen = -hw - Math.sin(ang * 0.62) * radius * 0.88 + Math.cos(ang) * radius * 0.12;
      const zOpen = Math.max(0.014, ez * (1 - 0.55 * openAmt) + Math.sin(s * Math.PI) * 0.11 * openAmt + (1 - Math.cos(ang * 0.5)) * 0.03);

      const mix = smoothstep(0, 1, Math.min(1, openAmt));
      lPos.array[kl++] = THREE.MathUtils.lerp(xClosed, xOpen, mix);
      lPos.array[kl++] = y;
      lPos.array[kl++] = THREE.MathUtils.lerp(zClosed, zOpen, mix);

      lUv.array[ul++] = uTex;
      lUv.array[ul++] = vn;
    }

    // 右フラップ（裂け目 seamX → 外縁 +hw：左フラップと同じ +X 順で法線と接線空間を一致させる）
    const spanR = hw - seamX;
    for (let i = 0; i <= NX; i++) {
      const s = 1 - i / NX; // 1=中央裂け目, 0=右外縁
      const xClosed = hw - spanR * s;
      const uTex = THREE.MathUtils.clamp((xClosed / hw) * 0.5 + 0.5, 0, 1);
      const zig = j === 0 ? endZigzagOffset(uTex) : j === NY ? -endZigzagOffset(uTex) : 0;
      const y = yBase + zig;

      const finLip = (1 - Math.min(1, openAmt * 2.5)) * 0.042 * Math.pow(s, 12);
      const zClosed = ez + hz * Math.sin(s * Math.PI * 0.5) + finLip;

      const ang = openAmt * (1.75 + 0.42 * s);
      const radius = spanR * s;
      const xOpen = hw + Math.sin(ang * 0.62) * radius * 0.88 - Math.cos(ang) * radius * 0.12;
      const zOpen = Math.max(0.014, ez * (1 - 0.55 * openAmt) + Math.sin(s * Math.PI) * 0.11 * openAmt + (1 - Math.cos(ang * 0.5)) * 0.03);

      const mix = smoothstep(0, 1, Math.min(1, openAmt));
      rPos.array[kr++] = THREE.MathUtils.lerp(xClosed, xOpen, mix);
      rPos.array[kr++] = y;
      rPos.array[kr++] = THREE.MathUtils.lerp(zClosed, zOpen, mix);

      rUv.array[ur++] = uTex;
      rUv.array[ur++] = vn;
    }
  }

  lPos.needsUpdate = true;
  lUv.needsUpdate = true;
  rPos.needsUpdate = true;
  rUv.needsUpdate = true;
  leftFlapMesh.geometry.computeVertexNormals();
  rightFlapMesh.geometry.computeVertexNormals();
}

// ---------------------------------------------------------------------------
// 入力処理（袋ローカル平面へのレイキャスト）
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

function localToWorld(x, y, z = 0.32) {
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
      ? p.y > BAG_HALF_LEN - 1.15 && Math.abs(p.x) < 0.85
      : Math.hypot((p.x - last.x) * 1.1, p.y - last.y) < 0.95;
    if (!near) {
      toast(state.path.length === 0 ? '上端のシール中央（▼）から下へ引いてね' : '裂け目の続きから下へ引いてね');
      return;
    }
    if (!state.startTime) state.startTime = performance.now();
    if (state.path.length === 0) {
      state.path.push({ y: BAG_HALF_LEN, x: THREE.MathUtils.clamp(p.x * 0.35, -0.1, 0.1) });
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
  if (state.phase === 'tear') tearVerticalMove(p, dt);
  else if (state.phase === 'pull') liftStickMove(ev, p, dt);
});

const endDrag = () => { state.dragging = false; };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ---------------------------------------------------------------------------
// STEP 1：縦方向（上 → 下）へ背割りシールを裂いて開ける
// ---------------------------------------------------------------------------
function tearVerticalMove(p, dt) {
  const last = state.path[state.path.length - 1];
  // 下方向（p.y が小さくなる方向）へ進む
  if (p.y >= last.y - 0.006) {
    state.speed *= 0.85;
    return;
  }
  const targetY = Math.max(-BAG_HALF_LEN, p.y);
  const total = last.y - targetY; // 正の移動量
  const steps = Math.max(1, Math.ceil(total / 0.03));
  const instSpeed = total / dt;
  state.speed = state.speed * 0.62 + instSpeed * 0.38;

  let prev = last;
  for (let s = 1; s <= steps; s++) {
    const y = last.y - (total * s) / steps;
    const dy = prev.y - y;
    const hw = bagHalfWidth(y);
    // 中央帯や首元のシール段差でわずかにフィルムの抵抗変化
    const bandPull = Math.abs(Math.abs(y) - 0.62) < 0.12 ? 0.025 * Math.sin(y * 30) : 0;
    const jitter = (Math.random() - 0.5) * 0.01 * (1 + state.speed * 0.7);
    let x = p.x * 0.82 + driftAtY(y) + bandPull + jitter;

    const maxDx = dy * 0.95 + 0.005;
    x = THREE.MathUtils.clamp(x, prev.x - maxDx, prev.x + maxDx);
    x = THREE.MathUtils.clamp(x, -hw * 0.76, hw * 0.76);

    const pt = { y, x };
    state.path.push(pt);
    state.tearY = y;

    const wp = localToWorld(x * 0.7, y, 0.34);
    const overStick = Math.abs(y) < STICK_HALF;

    // 1) 速すぎるとフィルムの衝撃でクレープがパリパリ崩れる
    if (state.speed > TEAR_SPEED_OK) {
      addDamage(dy * (state.speed - TEAR_SPEED_OK) * 4.2, wp, false, overStick ? y : null);
      if (performance.now() - state.warnedFast > 1500) {
        toast('速すぎ！衝撃でパリパリ崩れる…');
        state.warnedFast = performance.now();
      }
    }

    // 2) 中央の背割りラインから左右に逸れると、指やフィルムが中のクレープひだを押し潰す
    const ax = Math.abs(x);
    if (overStick && ax > 0.11) {
      const severity = ax > 0.23 ? (ax - 0.11) * 34 : (ax - 0.11) * 11;
      addDamage(dy * severity, wp, ax > 0.23, y);
      if (ax > 0.22 && performance.now() - state.warnedOffCenter > 1500) {
        toast('横にズレてる！中のルマンドに当たってる！');
        state.warnedOffCenter = performance.now();
      }
    } else if (!overStick && ax > 0.24) {
      addDamage(dy * (ax - 0.24) * 14, wp, false, null);
    }

    prev = pt;
  }

  const now = performance.now();
  if (now - state.lastSound > 42) {
    // セロファンが縦に裂けるリアルなシャリッ音
    noise(0.048, 2200 + state.speed * 380, 0.14 + Math.min(0.22, state.speed * 0.03), 0.9);
    state.lastSound = now;
  }

  updateWrapperDeformation();
  if (prev.y <= -BAG_HALF_LEN + 0.02) finishVerticalTear();
}

function computeStraightness() {
  let sum = 0;
  const samples = 80;
  for (let i = 0; i <= samples; i++) {
    const y = -BAG_HALF_LEN + (BAG_HALF_LEN * 2 * i) / samples;
    sum += Math.abs(tearXAtY(y));
  }
  const mean = sum / (samples + 1);
  return THREE.MathUtils.clamp(1 - mean / 0.24, 0, 1);
}

function finishVerticalTear() {
  state.dragging = false;
  state.phase = 'opening';
  state.tearY = -BAG_HALF_LEN - 0.5;
  state.straightness = computeStraightness();
  guide.visible = false;

  tone(784, 0.11, 0.1, 'triangle');
  setTimeout(() => tone(1175, 0.16, 0.09, 'triangle'), 85);
  noise(0.18, 1700, 0.24, 0.7);

  phaseText.textContent = 'STEP 2：そーっと持ち上げて取り出す';
  setTimeout(() => {
    state.phase = 'pull';
    // 観音開きになった袋から持ち上げる立体感が見える斜めアングルへ
    camDirGoal.set(0.18, 0.76, 0.62).normalize();
    camFocusYGoal = -0.15;
    camSpanYGoal = 6.9;
    toast('ルマンドを上へそーっと持ち上げよう！', 2200);
    setGauge(LIFT_SPEED_OK);
  }, 850);
}

// ---------------------------------------------------------------------------
// STEP 2：観音開きになったフィルムからルマンドをそーっと持ち上げる
// ---------------------------------------------------------------------------
function liftStickMove(ev, p, dt) {
  const rect = canvas.getBoundingClientRect();
  // 画面上方向へのドラッグ量を取り出しストロークに換算
  const dyPx = state.pullLastScreenY - ev.clientY;
  const dx = p.x - state.pullLastX;
  state.pullLastScreenY = ev.clientY;
  state.pullLastX = p.x;

  const progress = state.pull / LIFT_TOTAL;
  const stickWorld = localToWorld(stick.position.x, (Math.random() - 0.5) * STICK_LEN * 0.7, stick.position.z + 0.1);

  // 横ぶれ → 裂け目が曲がっていた場合ほどフィルム端に擦れてポロポロ崩れる
  const flapTightness = 1 + (1 - state.straightness) * 2.0;
  if (Math.abs(dx) > 0.005 && progress < 0.85) {
    addDamage(Math.abs(dx) * 5.5 * flapTightness, stickWorld, false, (Math.random() - 0.5) * STICK_LEN * 0.8);
  }

  if (dyPx <= 0) {
    state.speed *= 0.82;
    return;
  }

  const step = Math.min((dyPx / Math.max(280, rect.height * 0.42)) * LIFT_TOTAL, 0.45);
  state.speed = state.speed * 0.6 + (step / dt) * 0.4;
  const prevPull = state.pull;
  state.pull = Math.min(LIFT_TOTAL, state.pull + step);

  const snag = state.snags.find((s) => state.pull >= s.from && state.pull <= s.to);
  const limit = snag ? LIFT_SPEED_SNAG : LIFT_SPEED_OK;
  if (!!snag !== state.inSnag) {
    state.inSnag = !!snag;
    setGauge(limit);
    if (snag) {
      toast('フィルムが貼りついてる！そーっと…', 1400);
      tone(360, 0.12, 0.08, 'sine');
    }
  }
  if (state.speed > limit) {
    const cy = (Math.random() - 0.5) * STICK_LEN * 0.8;
    addDamage(step * (state.speed - limit) * (snag ? 9.5 : 4.2), stickWorld, snag, cy);
  }

  const u = state.pull / LIFT_TOTAL;
  stick.position.z = STICK_BASE_Z + smoothstep(0, 1, u) * 1.35;
  stick.position.x = THREE.MathUtils.clamp(stick.position.x + dx * 0.25, -0.25, 0.25) * (1 - u * 0.5);
  stick.rotation.x = u * 0.18;

  if (Math.random() < 0.25) noise(0.035, 1200, 0.06, 1.4);
  if (prevPull < LIFT_TOTAL && state.pull >= LIFT_TOTAL) finishLift();
}

function finishLift() {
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
  gaugeLabel.textContent = limit < 1.3 ? '貼りつき注意！そーっと…' : 'スピード';
  gauge.classList.toggle('snag', limit < 1.3);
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
    openBoost: 1.0,
    speed: 0,
    pull: 0,
    inSnag: false,
    straightness: 1,
    warnedOffCenter: 0,
    warnedFast: 0,
    driftA: 0.065 + Math.random() * 0.085,
    driftF: 1.3 + Math.random() * 1.6,
    driftP: Math.random() * Math.PI * 2,
  });
  const a = 0.4 + Math.random() * 0.7;
  const b = a + 0.75 + Math.random() * 0.65;
  state.snags = [{ from: a, to: a + 0.38 }, { from: b, to: b + 0.38 }];

  buildSceneMeshes();
  guide.visible = true;
  camDirGoal.set(0.0, 0.93, 0.37).normalize();
  camFocusYGoal = 0;
  camSpanYGoal = 7.35;
  phaseText.textContent = 'STEP 1：上から下へ縦に開ける';
  setGauge(TEAR_SPEED_OK);
  hud.classList.remove('hidden');
  hideAll();
  toast('▼ 上端のつなぎ目から下へ、縦にまっすぐ引いて開けよう！', 2700);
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
  const needW = 2.55;
  const dist = Math.max((camSpanY / 2) / tanH, (needW / 2) / (tanH * camera.aspect)) * 1.12;
  camTarget.set(0, 0.2, -camFocusY);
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
    bag.rotation.z = Math.sin(idleT * 0.55) * 0.08;
    camDirGoal.set(Math.sin(idleT * 0.4) * 0.14, 0.88, 0.45).normalize();
  } else {
    bag.rotation.z *= 0.9;
  }

  if ((state.phase === 'opening' || state.phase === 'pull' || state.phase === 'finish') && state.openBoost < 1.24) {
    state.openBoost = Math.min(1.24, state.openBoost + dt * 0.45);
    updateWrapperDeformation();
  }

  const arrow = guide.getObjectByName('arrow');
  if (arrow) arrow.position.y = BAG_HALF_LEN + 0.30 - Math.sin(t / 220) * 0.07;

  if (state.phase === 'finish' && stick) {
    stick.userData.finishT += dt;
    const ft = stick.userData.finishT;
    // クレープ多層断面とココアクリームの艶が見える角度にゆったり披露
    stick.rotation.z = Math.sin(ft * 1.4) * 0.35;
    stick.rotation.y = Math.min(0.55, ft * 0.4);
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
