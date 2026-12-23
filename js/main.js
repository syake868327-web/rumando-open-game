// ルマンド開封チャレンジ - リアル3D版（three.js）
// ・上端ギザギザの谷間から細いフィルム帯を縦（上→下）へ裂き、本体スリーブを残したまま片側を開封
// ・STEP 2ではルマンドを上下左右へ自由にドラッグして袋の外（お皿の上）へ取り出し
// ・途中までしか開けられなかった場合は閉じた袋の壁を貫通せず、無理に横へ引くと袋の口で折れたり粉々に砕け散る
import * as THREE from 'three';
import * as Ranking from './ranking.js';

// ---------------------------------------------------------------------------
// 寸法定数（bag ローカル座標: x=左右, y=下(-3.15)〜上(+3.15), z=皿面からの高さ）
// ---------------------------------------------------------------------------
const BAG_HALF_LEN = 3.15;          // 個包装全長 6.30
const BODY_CAVITY_BOT = -2.18;      // 中身が入る袋胴体の下端（圧着シール境界）
const BODY_CAVITY_TOP = 2.24;       // 中身が入る袋胴体の上端（首元の絞り境界）
const NECK_END = 2.42;              // 首の絞り〜圧着シール境界
const HW_BODY = 0.43;               // 胴体の半幅（全幅 0.86）
const HW_NECK = 0.39;               // 首元のくびれ半幅
const HW_FIN = 0.49;                // 上下端シールのフレア半幅
const HZ_BODY = 0.37;               // ピロー胴体の膨らみ高さ

const IDEAL_TEAR_X = 0.205;         // 右肩に沿う理想の縦裂きライン（右端から約27%の細帯）

const STICK_LEN = 4.28;             // ルマンド本体長さ
const STICK_HALF = STICK_LEN / 2;   // 2.14
const STICK_RX = 0.305;             // 本体半幅
const STICK_RZ = 0.155;             // 本体半厚
const STICK_BASE_Z = 0.175;         // 袋内での本体中心高さ

const TEAR_SPEED_OK = 3.0;          // 縦裂きの安全スピード上限
const MOVE_SPEED_OK = 2.6;          // 自由取り出し時の安全スピード上限
const MOVE_SPEED_TIGHT = 1.05;      // 閉じた筒の中を引き抜くときの慎重スピード上限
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
// three.js レンダラー ＆ 落ち着いた室内ライティング（白飛び・眩しさを抑えて見やすく）
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.88;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb8a99a);
scene.fog = new THREE.Fog(0xb8a99a, 18, 38);

function createStudioEnvironment(rend) {
  const pmrem = new THREE.PMREMGenerator(rend);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x524840);

  const panel = (w, h, col, pos, rx = 0, ry = 0) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
    );
    m.position.copy(pos);
    m.rotation.set(rx, ry, 0);
    envScene.add(m);
  };
  // 眩しすぎない落ち着いた室内ソフトボックス反射（セロファンの艶と金帯だけを上品に光らせる）
  panel(8, 13, new THREE.Color(2.3, 2.2, 2.05), new THREE.Vector3(2.2, 8.2, 2.4), Math.PI / 2.15, 0.18);
  panel(2.4, 14, new THREE.Color(3.1, 3.0, 2.85), new THREE.Vector3(-3.5, 6.8, -0.8), Math.PI / 2.7, -0.4);
  panel(12, 8, new THREE.Color(1.15, 1.2, 1.35), new THREE.Vector3(-7.0, 3.2, 4.0), 0, Math.PI / 2.4);
  panel(12, 8, new THREE.Color(1.1, 0.95, 0.8), new THREE.Vector3(7.0, 2.6, -3.0), 0, -Math.PI / 2.3);
  panel(24, 24, new THREE.Color(0.35, 0.26, 0.18), new THREE.Vector3(0, -5.0, 0), -Math.PI / 2, 0);

  const tex = pmrem.fromScene(envScene, 0.035).texture;
  pmrem.dispose();
  return tex;
}
scene.environment = createStudioEnvironment(renderer);
scene.environmentIntensity = 0.50;

const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
const camTarget = new THREE.Vector3(0.22, 0.18, 0);
const camTargetGoal = new THREE.Vector3(0.22, 0.18, 0);
const camDir = new THREE.Vector3(0.0, 0.92, 0.39).normalize();
const camDirGoal = camDir.clone();
let camSpanY = 7.8;
let camSpanYGoal = 7.8;

scene.add(new THREE.HemisphereLight(0xf6eee4, 0x4f3b2b, 0.52));
const keyLight = new THREE.DirectionalLight(0xfff7ec, 1.48);
keyLight.position.set(3.2, 9.5, 4.0);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -6.5;
keyLight.shadow.camera.right = 6.5;
keyLight.shadow.camera.top = 7.5;
keyLight.shadow.camera.bottom = -7.5;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.normalBias = 0.012;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xe4eaf8, 0.36);
fillLight.position.set(-5.0, 5.5, -2.5);
scene.add(fillLight);

// ---------------------------------------------------------------------------
// 深みのあるウォールナット木目テーブル ＆ 落ち着いたグレージュ陶器プレート（白レースや欠け片がくっきり見える）
// ---------------------------------------------------------------------------
function makeRealisticWood() {
  const c = document.createElement('canvas');
  const b = document.createElement('canvas');
  c.width = b.width = 1024;
  c.height = b.height = 1024;
  const g = c.getContext('2d');
  const bg = b.getContext('2d');

  const base = g.createLinearGradient(0, 0, 1024, 1024);
  base.addColorStop(0, '#63412a');
  base.addColorStop(0.5, '#543520');
  base.addColorStop(1, '#472b18');
  g.fillStyle = base;
  g.fillRect(0, 0, 1024, 1024);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, 1024, 1024);

  for (let i = 0; i < 220; i++) {
    const y0 = (i / 220) * 1024 + (Math.random() - 0.5) * 8;
    const dark = Math.random() < 0.58;
    const a = 0.05 + Math.random() * 0.10;
    g.strokeStyle = dark ? `rgba(28,14,5,${a})` : `rgba(148,104,70,${a * 0.7})`;
    g.lineWidth = 1.4 + Math.random() * 5.2;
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
    bg.strokeStyle = dark ? 'rgba(55,55,55,0.18)' : 'rgba(185,185,185,0.12)';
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
      bumpScale: 0.008,
      roughness: 0.62,
      clearcoat: 0.10,
      clearcoatRoughness: 0.55,
    })
  );
  table.rotation.x = -Math.PI / 2;
  table.position.y = -0.055;
  table.receiveShadow = true;
  scene.add(table);
}

// 眩しさを抑えたマットサテンの温かみのあるグレージュ陶器皿（白い唐草レース・紫帯・黄金クレープ片すべてが高コントラストで見やすい）
function createStonewarePlate() {
  const b = document.createElement('canvas');
  const c = document.createElement('canvas');
  b.width = c.width = 512;
  b.height = c.height = 512;
  const cg = c.getContext('2d');
  const bg = b.getContext('2d');

  const rg = cg.createRadialGradient(256, 256, 24, 256, 256, 256);
  rg.addColorStop(0.0, '#aba093');
  rg.addColorStop(0.68, '#9e9285');
  rg.addColorStop(0.88, '#8d8174');
  rg.addColorStop(0.96, '#776b5e');
  rg.addColorStop(1.0, '#665a4e');
  cg.fillStyle = rg;
  cg.fillRect(0, 0, 512, 512);

  // 焼き物らしい微細な釉薬の斑点（鉄粉スペックル）
  for (let i = 0; i < 650; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * 246;
    const x = 256 + Math.cos(a) * r;
    const y = 256 + Math.sin(a) * r;
    cg.fillStyle = Math.random() < 0.7 ? 'rgba(62,48,36,0.14)' : 'rgba(230,222,210,0.10)';
    cg.beginPath();
    cg.arc(x, y, 0.7 + Math.random() * 1.4, 0, Math.PI * 2);
    cg.fill();
  }

  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, 512, 512);
  bg.save();
  bg.translate(256, 256);
  const flutes = 28;
  for (let i = 0; i < flutes; i++) {
    const a = (i / flutes) * Math.PI * 2;
    bg.save();
    bg.rotate(a);
    const g2 = bg.createLinearGradient(0, -14, 0, 14);
    g2.addColorStop(0, 'rgba(60,60,60,0.28)');
    g2.addColorStop(0.5, 'rgba(195,195,195,0.28)');
    g2.addColorStop(1, 'rgba(60,60,60,0.28)');
    bg.fillStyle = g2;
    bg.fillRect(150, -14, 104, 28);
    bg.restore();
  }
  bg.restore();

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const bump = new THREE.CanvasTexture(b);

  // 取り出したルマンドを横に置けるよう余裕のあるオーバル皿
  const pts = [
    new THREE.Vector2(0.0, -0.048),
    new THREE.Vector2(2.95, -0.048),
    new THREE.Vector2(4.10, 0.085),
    new THREE.Vector2(4.22, 0.135),
    new THREE.Vector2(4.08, 0.15),
    new THREE.Vector2(2.88, 0.004),
    new THREE.Vector2(0.0, 0.0),
  ];
  const geo = new THREE.LatheGeometry(pts, 72);
  const pos = geo.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = 0.5 + pos.getX(i) / 8.5;
    uvs[i * 2 + 1] = 0.5 + pos.getZ(i) / 8.5;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();

  const mat = new THREE.MeshPhysicalMaterial({
    map,
    bumpMap: bump,
    bumpScale: 0.009,
    roughness: 0.38,
    metalness: 0.0,
    clearcoat: 0.24,
    clearcoatRoughness: 0.32,
    reflectivity: 0.5,
  });
  const plate = new THREE.Mesh(geo, mat);
  plate.position.x = 0.35; // 右側への取り出しスペースを広く確保
  plate.scale.set(1.02, 1, 1.12);
  plate.receiveShadow = true;
  plate.castShadow = true;
  return plate;
}
scene.add(createStonewarePlate());

// 袋直下の接地シャドウ
function makeContactShadow() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 256, 8, 64, 256, 60);
  grd.addColorStop(0, 'rgba(28,16,10,0.42)');
  grd.addColorStop(0.65, 'rgba(28,16,10,0.16)');
  grd.addColorStop(1, 'rgba(28,16,10,0)');
  g.save();
  g.scale(1, 4.1);
  g.fillStyle = grd;
  g.beginPath();
  g.arc(64, 62.4, 60, 0, Math.PI * 2);
  g.fill();
  g.restore();
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 6.6),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.005;
  return m;
}
scene.add(makeContactShadow());

// ---------------------------------------------------------------------------
// ルマンド本体：
//   ・外側のココアクリーム掛け＝ほんのり赤紫・ココアブラウン（#875248〜#663830）
//   ・内側の薄焼きクレープ生地＝香ばしい黄金ビスケット色（#f0b548〜#ffd97d / 焦げ目 #a35a12）
//   → 欠けたり割れたりした瞬間に色の違いがはっきり分かる！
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

  // ルマンド特有のほんのり紫・ピンクみのある落ち着いたココアクリーム色（中の黄色いクレープと明確に区別）
  g.fillStyle = '#875349';
  g.fillRect(0, 0, 512, 1024);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, 512, 1024);

  const folds = g.createLinearGradient(0, 0, 512, 0);
  const stops = [
    [0.00, 'rgba(92,50,43,0.52)'],
    [0.12, 'rgba(180,128,118,0.44)'],
    [0.25, 'rgba(84,44,38,0.55)'],
    [0.38, 'rgba(176,125,115,0.40)'],
    [0.50, 'rgba(104,58,50,0.42)'],
    [0.63, 'rgba(180,128,118,0.44)'],
    [0.76, 'rgba(84,44,38,0.55)'],
    [0.88, 'rgba(175,124,114,0.38)'],
    [1.00, 'rgba(92,50,43,0.52)'],
  ];
  for (const [p, col] of stops) folds.addColorStop(p, col);
  g.fillStyle = folds;
  g.fillRect(0, 0, 512, 1024);

  // ココアクリームの流れ筋と気泡感
  for (let i = 0; i < 250; i++) {
    const light = Math.random() < 0.48;
    g.strokeStyle = light
      ? `rgba(198,150,140,${0.08 + Math.random() * 0.14})`
      : `rgba(74,38,32,${0.10 + Math.random() * 0.16})`;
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
    bg.strokeStyle = light ? 'rgba(205,205,205,0.18)' : 'rgba(58,58,58,0.18)';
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

// 断面・割れ口用の香ばしい黄金色多層クレープ生地テクスチャ
function makeCrepeCrossSectionTextures() {
  const c = document.createElement('canvas');
  const b = document.createElement('canvas');
  c.width = b.width = 512;
  c.height = b.height = 512;
  const g = c.getContext('2d');
  const bg = b.getContext('2d');

  g.fillStyle = '#4f2708';
  g.fillRect(0, 0, 512, 512);
  bg.fillStyle = '#181818';
  bg.fillRect(0, 0, 512, 512);

  const layers = 10;
  for (let l = 0; l < layers; l++) {
    const yn = 68 + (l / (layers - 1)) * 376;
    const amp = 18 + (l % 3) * 10;
    const phase = l * 1.15;
    g.strokeStyle = '#361803';
    g.lineWidth = 22;
    g.lineCap = 'round';
    g.beginPath();
    for (let x = 48; x <= 464; x += 12) {
      const t = (x - 48) / 416;
      const yy = yn + Math.sin(t * Math.PI * 2.2 + phase) * amp + Math.sin(t * Math.PI * 5 + l) * 6;
      if (x === 48) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();

    // 鮮やかな黄金ビスケット色のクレープ内層（外側の赤紫ココアとはっきり対比）
    g.strokeStyle = l % 2 === 0 ? '#efb44c' : '#d99830';
    g.lineWidth = 13;
    g.stroke();
    g.strokeStyle = '#ffe08d';
    g.lineWidth = 5;
    g.stroke();

    bg.strokeStyle = '#e6e6e6';
    bg.lineWidth = 11;
    bg.lineCap = 'round';
    bg.beginPath();
    for (let x = 48; x <= 464; x += 12) {
      const t = (x - 48) / 416;
      const yy = yn + Math.sin(t * Math.PI * 2.2 + phase) * amp + Math.sin(t * Math.PI * 5 + l) * 6;
      if (x === 48) bg.moveTo(x, yy); else bg.lineTo(x, yy);
    }
    bg.stroke();
  }
  g.strokeStyle = '#e2a33c';
  g.lineWidth = 16;
  g.strokeRect(32, 46, 448, 420);
  // 外周のココアコーティング殻
  g.strokeStyle = '#875349';
  g.lineWidth = 24;
  g.strokeRect(12, 22, 488, 468);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, bump: new THREE.CanvasTexture(b) };
}

const STICK_SEG_R = 56;
const STICK_SEG_Y = 96;

// 任意の範囲 [yMin, yMax] のルマンド3Dメッシュを生成（折れた場合は割れ口 jaggedMin / jaggedMax をギザギザ黄金断面にする）
function createStickSegmentMesh(coatMat, endMat, yMin = -STICK_HALF, yMax = STICK_HALF, jaggedMin = false, jaggedMax = false) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const len = yMax - yMin;
  const segY = Math.max(24, Math.round(STICK_SEG_Y * (len / STICK_LEN)));

  const endProfileOffset = (theta, isMin) => {
    if (isMin && jaggedMin) {
      return 0.08 * Math.sin(theta * 3 + 0.7) + 0.05 * Math.cos(theta * 7) + 0.03 * Math.sin(theta * 11);
    }
    if (!isMin && jaggedMax) {
      return 0.08 * Math.sin(theta * 3 + 0.7) + 0.05 * Math.cos(theta * 7) + 0.03 * Math.sin(theta * 11);
    }
    return 0;
  };

  for (let j = 0; j <= segY; j++) {
    const t = j / segY;
    for (let i = 0; i <= STICK_SEG_R; i++) {
      const u = i / STICK_SEG_R;
      const theta = u * Math.PI * 2;
      const y0 = yMin + endProfileOffset(theta, true);
      const y1 = yMax + endProfileOffset(theta, false);
      const y = THREE.MathUtils.lerp(y0, y1, t);
      const p = stickCrossPoint(theta, y);
      positions.push(p.x, y, p.z);
      const vGlobal = THREE.MathUtils.clamp((y + STICK_HALF) / STICK_LEN, 0, 1);
      uvs.push(u, vGlobal);
    }
  }

  const stride = STICK_SEG_R + 1;
  for (let j = 0; j < segY; j++) {
    for (let i = 0; i < STICK_SEG_R; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const sideIndexCount = indices.length;

  // 上下の断面キャップ（折れた断面はさらに深く窪ませてクレープ層を強調）
  for (const dir of [1, -1]) {
    const isMin = dir < 0;
    const isJagged = isMin ? jaggedMin : jaggedMax;
    const baseCapY = isMin ? yMin : yMax;
    const centerIdx = positions.length / 3;
    positions.push(0, baseCapY - dir * (isJagged ? 0.055 : 0.012), 0);
    uvs.push(0.5, 0.5);
    const ringStart = positions.length / 3;
    for (let i = 0; i <= STICK_SEG_R; i++) {
      const theta = (i / STICK_SEG_R) * Math.PI * 2;
      const y = baseCapY + endProfileOffset(theta, isMin);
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
  mesh.userData.yMin = yMin;
  mesh.userData.yMax = yMax;
  return mesh;
}

// 欠けた部分の3D頂点を窪ませ、ココアクリームが剥げて鮮やかな黄金色の薄焼きクレープ層が覗く処理
function chipStick3DAndTexture(localX, localY, severity = 1, localZ = 0.08) {
  if (!stick || !stick.visible) return;
  const yMin = stick.userData.yMin ?? -STICK_HALF;
  const yMax = stick.userData.yMax ?? STICK_HALF;
  const cx = THREE.MathUtils.clamp(localX, -STICK_RX, STICK_RX);
  const cy = THREE.MathUtils.clamp(localY, yMin + 0.04, yMax - 0.04);

  // 1) 3D頂点を内側へ窪ませてリアルな「欠け跡」を作る
  const pos = stick.geometry.attributes.position;
  const rx = 0.14 + Math.min(0.16, severity * 0.045);
  const ry = 0.18 + Math.min(0.24, severity * 0.055);
  let touched = false;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    if (vz < -0.04) continue;
    const nd = Math.hypot((vx - cx) / rx, (vy - cy) / ry);
    if (nd < 1.0) {
      const dent = (1 - nd * nd) * Math.min(0.095, 0.032 + severity * 0.02);
      const jag = 0.76 + 0.45 * Math.sin(vx * 45 + vy * 37);
      pos.setX(i, vx * (1 - dent * 1.2 * jag));
      pos.setZ(i, Math.max(-0.05, vz - dent * 1.3 * jag));
      touched = true;
    }
  }
  if (touched) {
    pos.needsUpdate = true;
    stick.geometry.computeVertexNormals();
  }

  // 2) UVの右端継ぎ目（u=0/1, px=0/512）を跨いでも途切れないよう両側に黄金クレープ内層を描画！
  const ctx = stickCanvas.getContext('2d');
  const theta = Math.atan2(localZ, Math.abs(cx) < 0.02 ? 0.18 : cx);
  const u = (theta < 0 ? theta + Math.PI * 2 : theta) / (Math.PI * 2);
  const vGlobal = THREE.MathUtils.clamp((cy + STICK_HALF) / STICK_LEN, 0.02, 0.98);
  const basePx = u * 512;
  const py = (1 - vGlobal) * 1024;
  const rw = (30 + Math.random() * 24) * Math.min(1.85, 0.8 + severity * 0.35);
  const rh = (34 + Math.random() * 44) * Math.min(1.85, 0.8 + severity * 0.35);
  const rot = (Math.random() - 0.5) * 0.35;
  const seed = cy * 9.3 + cx * 13.7;

  for (const offsetPx of [0, -512, 512]) {
    const px = basePx + offsetPx;
    if (px + rw * 1.4 < 0 || px - rw * 1.4 > 512) continue;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.beginPath();
    const pts = 10;
    for (let k = 0; k < pts; k++) {
      const a = (k / pts) * Math.PI * 2;
      const rad = 0.68 + 0.36 * Math.sin(k * 2.7 + seed);
      const x = Math.cos(a) * rw * rad;
      const y = Math.sin(a) * rh * rad;
      if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();

    // ベース：香ばしい黄金ビスケット色のクレープ生地（ココア色 #875349 とはっきり色が変わる！）
    ctx.fillStyle = '#efb349';
    ctx.fill();

    // クレープの重なり縦筋と焼き目の陰影
    ctx.save();
    ctx.clip();
    for (let xLine = -rw; xLine <= rw; xLine += 7) {
      ctx.strokeStyle = ((xLine / 7) | 0) % 2 === 0 ? '#a85d14' : '#ffe394';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(xLine, -rh);
      ctx.quadraticCurveTo(xLine + 4, 0, xLine - 3, rh);
      ctx.stroke();
    }
    // 欠け穴の奥の立体シャドウ
    ctx.strokeStyle = 'rgba(72,34,6,0.55)';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.restore();

    // 割れたココアクリーム殻の白っぽいピンクベージュ断面フチ（添付写真の割れ縁を再現）
    ctx.strokeStyle = '#d9b5ac';
    ctx.lineWidth = 3.6;
    ctx.stroke();
    ctx.restore();
  }
  if (stickTex) stickTex.needsUpdate = true;
}

initStickTextures();
const stickCoatMat = new THREE.MeshPhysicalMaterial({
  map: stickTex,
  bumpMap: stickBumpTex,
  bumpScale: 0.012,
  roughness: 0.45,
  metalness: 0.0,
  clearcoat: 0.22,
  clearcoatRoughness: 0.48,
  sheen: 0.16,
  sheenColor: new THREE.Color(0xdcb8af),
});
const endTex = makeCrepeCrossSectionTextures();
const stickEndMat = new THREE.MeshStandardMaterial({
  map: endTex.map,
  bumpMap: endTex.bump,
  bumpScale: 0.026,
  roughness: 0.76,
});

// ---------------------------------------------------------------------------
// 個包装フィルムテクスチャ（透明唐草レース＋紫＆金帯＋ラベンダー圧着端）
// ---------------------------------------------------------------------------
function drawArabesqueWindow(g, x0, y0, w, h) {
  g.save();
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.clip();

  g.strokeStyle = 'rgba(255,255,255,0.92)';
  g.fillStyle = 'rgba(255,255,255,0.88)';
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

      g.lineWidth = 4.4;
      g.beginPath();
      g.moveTo(-cw * 0.46, -ch * 0.42);
      g.bezierCurveTo(-cw * 0.05, -ch * 0.48, -cw * 0.35, ch * 0.12, 0, ch * 0.18);
      g.bezierCurveTo(cw * 0.34, ch * 0.24, cw * 0.44, -ch * 0.22, cw * 0.16, -ch * 0.30);
      g.bezierCurveTo(-cw * 0.02, -ch * 0.34, -cw * 0.06, -ch * 0.10, cw * 0.09, -ch * 0.08);
      g.stroke();

      g.lineWidth = 3.1;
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

  const winTop = Math.round(H_TEX * 0.165);
  const winBot = Math.round(H_TEX * 0.835);
  const filmGrad = g.createLinearGradient(0, 0, W_TEX, 0);
  filmGrad.addColorStop(0.0, 'rgba(235,225,248,0.28)');
  filmGrad.addColorStop(0.16, 'rgba(255,255,255,0.09)');
  filmGrad.addColorStop(0.5, 'rgba(255,255,255,0.06)');
  filmGrad.addColorStop(0.84, 'rgba(255,255,255,0.09)');
  filmGrad.addColorStop(1.0, 'rgba(235,225,248,0.28)');
  g.fillStyle = filmGrad;
  g.fillRect(0, winTop, W_TEX, winBot - winTop);

  const drawCrimpedEnd = (yStart, yEnd, isTop) => {
    const grd = g.createLinearGradient(0, yStart, 0, yEnd);
    if (isTop) {
      grd.addColorStop(0.0, 'rgba(182,104,212,0.90)');
      grd.addColorStop(0.72, 'rgba(174,96,206,0.84)');
      grd.addColorStop(1.0, 'rgba(174,96,206,0.45)');
    } else {
      grd.addColorStop(0.0, 'rgba(174,96,206,0.45)');
      grd.addColorStop(0.28, 'rgba(174,96,206,0.84)');
      grd.addColorStop(1.0, 'rgba(182,104,212,0.90)');
    }
    g.fillStyle = grd;
    g.fillRect(0, yStart, W_TEX, yEnd - yStart);

    const crimpY0 = isTop ? yStart : yEnd - Math.round(H_TEX * 0.082);
    const crimpH = Math.round(H_TEX * 0.082);
    for (let x = 0; x < W_TEX; x += 10) {
      g.fillStyle = 'rgba(122,44,160,0.24)';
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

  const bandTop = Math.round(H_TEX * 0.392);
  const bandBot = Math.round(H_TEX * 0.608);
  drawArabesqueWindow(g, 24, winTop + 10, W_TEX - 48, bandTop - (winTop + 10));
  drawArabesqueWindow(g, 24, bandBot, W_TEX - 48, (winBot - 10) - bandBot);

  const goldH = Math.round(H_TEX * 0.019);
  const drawGoldBand = (y) => {
    const gg = g.createLinearGradient(0, 0, W_TEX, 0);
    gg.addColorStop(0.0, '#96701c');
    gg.addColorStop(0.24, '#e3c052');
    gg.addColorStop(0.48, '#ffefa4');
    gg.addColorStop(0.72, '#d4ab3e');
    gg.addColorStop(1.0, '#8f6918');
    g.fillStyle = gg;
    g.fillRect(0, y, W_TEX, goldH);
    g.fillStyle = 'rgba(65,28,6,0.36)';
    g.fillRect(0, y, W_TEX, 2);
    g.fillRect(0, y + goldH - 2, W_TEX, 2);
  };
  drawGoldBand(bandTop);
  drawGoldBand(bandBot - goldH);

  const pTop = bandTop + goldH;
  const pH = (bandBot - goldH) - pTop;
  const pg = g.createLinearGradient(0, 0, W_TEX, 0);
  pg.addColorStop(0.0, 'rgba(62,22,120,0.98)');
  pg.addColorStop(0.3, 'rgba(92,40,165,0.98)');
  pg.addColorStop(0.5, 'rgba(106,50,182,0.99)');
  pg.addColorStop(0.7, 'rgba(92,40,165,0.98)');
  pg.addColorStop(1.0, 'rgba(62,22,120,0.98)');
  g.fillStyle = pg;
  g.fillRect(0, pTop, W_TEX, pH);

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
  g.fillStyle = 'rgba(28,8,62,0.58)';
  g.font = '900 106px "Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
  g.fillText('ルマンド', 4, -8);
  g.fillStyle = lg;
  g.fillText('ルマンド', 0, -12);

  g.strokeStyle = 'rgba(255,255,255,0.92)';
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
  roughness: 0.16,
  metalness: 0.05,
  clearcoat: 0.88,
  clearcoatRoughness: 0.10,
  reflectivity: 0.78,
});
const wrapperBottomMat = new THREE.MeshPhysicalMaterial({
  map: wrapTex.map,
  bumpMap: wrapTex.bump,
  bumpScale: 0.008,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  roughness: 0.26,
  metalness: 0.04,
  clearcoat: 0.60,
});

// ---------------------------------------------------------------------------
// パラメトリック3D個包装（本体スリーブ ＋ 右側細帯リボン ＋ 取り出し用プレート目印）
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
let trappedStick = null; // 途中で袋が閉じたまま横へ無理に引いて折れたとき、袋の中に残る下半分
let bottomWrapMesh = null;
let sleeveMesh = null;
let stripMesh = null;

// STEP 2 でお皿の上へ自由に取り出す先の淡いガイド枠
const dropZoneGroup = new THREE.Group();
{
  const pts = [];
  const cx = 1.28, cy = 0.15, rx = 0.52, ry = 2.25;
  const segs = 64;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const kx = Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), 0.65) * rx;
    const ky = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), 0.65) * ry;
    pts.push(new THREE.Vector3(cx + kx, cy + ky, 0.02));
  }
  const ring = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color: 0xffe49c, dashSize: 0.14, gapSize: 0.10, transparent: true, opacity: 0.65 })
  );
  ring.computeLineDistances();
  dropZoneGroup.add(ring);
  dropZoneGroup.visible = false;
}
bag.add(dropZoneGroup);

function disposeStickMesh(m) {
  if (!m) return;
  m.parent?.remove(m);
  m.geometry?.dispose();
}

function buildSceneMeshes() {
  [stick, trappedStick, bottomWrapMesh, sleeveMesh, stripMesh].forEach(disposeStickMesh);
  trappedStick = null;
  resetStickCoatCanvas();

  stick = createStickSegmentMesh(stickCoatMat, stickEndMat, -STICK_HALF, STICK_HALF, false, false);
  stick.position.set(0, 0, STICK_BASE_Z);
  stick.rotation.set(0, 0, 0);
  bag.add(stick);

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
    new THREE.LineDashedMaterial({ color: 0xfff5d6, dashSize: 0.1, gapSize: 0.09, transparent: true, opacity: 0.82 })
  );
  line.computeLineDistances();
  guide.add(line);

  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(-0.13, 0.16);
  arrowShape.lineTo(0.13, 0.16);
  arrowShape.lineTo(0, -0.10);
  arrowShape.closePath();
  const arrow = new THREE.Mesh(
    new THREE.ShapeGeometry(arrowShape),
    new THREE.MeshBasicMaterial({ color: 0xffd54f, side: THREE.DoubleSide })
  );
  arrow.position.set(IDEAL_TEAR_X, BAG_HALF_LEN + 0.30, 0.12);
  arrow.name = 'arrow';
  guide.add(arrow);
}
bag.add(guide);

// ---------------------------------------------------------------------------
// 3段階スケールの破片システム（①剥がれた細長クレープ層ストリップ ②クレープ＆ココア殻フレーク ③細かい粉々クズ）
// ---------------------------------------------------------------------------
function makeShardGeometries() {
  const flakes = [0, 1, 2].map((seed) => {
    const shape = new THREE.Shape();
    const n = 7;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const r = (0.046 + 0.022 * Math.sin(k * 2.3 + seed * 1.9)) * (k % 2 === 0 ? 1.22 : 0.80);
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

  // 添付写真のように層ごとに縦長に裂けたクレープストリップ片
  const stripShape = new THREE.Shape();
  stripShape.moveTo(-0.045, -0.24);
  stripShape.lineTo(0.038, -0.21);
  stripShape.lineTo(0.052, 0.04);
  stripShape.lineTo(0.026, 0.25);
  stripShape.lineTo(-0.042, 0.19);
  stripShape.lineTo(-0.055, -0.05);
  stripShape.closePath();
  const stripGeo = new THREE.ExtrudeGeometry(stripShape, { depth: 0.018, bevelEnabled: false, curveSegments: 2 });
  {
    const p = stripGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      p.setZ(i, p.getZ(i) + Math.sin(y * 11) * 0.014 + x * x * 1.9);
    }
    stripGeo.computeVertexNormals();
  }

  return { flakes, stripGeo };
}

const { flakes: shardGeos, stripGeo: crepeStripGeo } = makeShardGeometries();
// 黄金クレープ内層と赤紫ココアコーティング殻の2系統をはっきり分ける
const goldenCrepeMats = [
  new THREE.MeshStandardMaterial({ color: 0xf2ba52, roughness: 0.72, side: THREE.DoubleSide }), // 明るい黄金クレープ層
  new THREE.MeshStandardMaterial({ color: 0xdc9932, roughness: 0.76, side: THREE.DoubleSide }), // 香ばしい焼きクレープ層
  new THREE.MeshStandardMaterial({ color: 0xffe08a, roughness: 0.70, side: THREE.DoubleSide }), // 淡いバタークレープ層
];
const cocoaShellMats = [
  new THREE.MeshStandardMaterial({ color: 0x8c574d, roughness: 0.48, side: THREE.DoubleSide }), // ココアクリーム殻
  new THREE.MeshStandardMaterial({ color: 0xa67368, roughness: 0.52, side: THREE.DoubleSide }), // 割れ縁つきココア殻
];
const crumbs = [];
const MAX_CRUMBS = 620;

// kind: 'fine' | 'flake' | 'strip'
function spawnCrumb(worldPos, kind = 'flake', trappedInBag = false) {
  const isGolden = kind === 'fine' ? Math.random() < 0.76 : Math.random() < 0.68;
  const pool = isGolden ? goldenCrepeMats : cocoaShellMats;
  const mat = pool[(Math.random() * pool.length) | 0];
  const geo = kind === 'strip' ? crepeStripGeo : shardGeos[(Math.random() * shardGeos.length) | 0];
  const m = new THREE.Mesh(geo, mat);

  let s;
  if (kind === 'fine') s = 0.28 + Math.random() * 0.36;
  else if (kind === 'strip') s = 0.85 + Math.random() * 0.95;
  else s = 0.68 + Math.random() * 0.95;

  m.scale.set(s * (0.8 + Math.random() * 0.45), s * (0.8 + Math.random() * 0.5), s * 0.85);
  m.position.copy(worldPos);
  m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
  m.castShadow = true;
  m.receiveShadow = true;

  if (trappedInBag) {
    // 閉じた袋の中で砕けた破片は袋の内部に留まる！
    m.userData.v = new THREE.Vector3((Math.random() - 0.5) * 0.25, 0.15 + Math.random() * 0.3, (Math.random() - 0.5) * 0.25);
    m.userData.h = 0.03 + Math.random() * 0.08;
    m.userData.inBag = true;
  } else {
    m.userData.v = new THREE.Vector3(
      0.18 + (Math.random() - 0.42) * 1.9,
      0.45 + Math.random() * 1.45,
      (Math.random() - 0.5) * 1.7
    );
    m.userData.h = 0.011 + Math.random() * 0.015;
    m.userData.inBag = false;
  }
  m.userData.w = new THREE.Vector3((Math.random() - 0.5) * 13, (Math.random() - 0.5) * 13, (Math.random() - 0.5) * 13);
  m.userData.flutter = Math.random() * Math.PI * 2;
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
    v.y -= 8.2 * dt;
    if (!c.userData.inBag) v.x += Math.sin(tSec * 9 + c.userData.flutter) * 0.35 * dt;
    v.multiplyScalar(1 - 0.88 * dt);
    c.position.addScaledVector(v, dt);
    if (c.userData.inBag) {
      c.position.x = THREE.MathUtils.clamp(c.position.x, -HW_BODY * 0.72, HW_BODY * 0.72);
    }
    c.rotation.x += c.userData.w.x * dt;
    c.rotation.y += c.userData.w.y * dt;
    c.rotation.z += c.userData.w.z * dt;

    const dxPlate = (c.position.x - 0.35) / 1.02;
    const dzPlate = c.position.z / 1.12;
    const rDish = Math.hypot(dxPlate, dzPlate);
    const dishY = rDish > 2.88 ? Math.min(0.13, (rDish - 2.88) * 0.095) : 0.0;
    const floorY = (c.userData.inBag ? 0.02 : dishY) + c.userData.h;
    if (c.position.y <= floorY) {
      c.position.y = floorY;
      v.y *= -0.12;
      v.x *= 0.38;
      v.z *= 0.38;
      c.rotation.x = Math.PI / 2 + (Math.random() - 0.5) * 0.18;
      c.rotation.y = (Math.random() - 0.5) * 0.25;
      c.userData.rest = true;
    }
  }
}

// ---------------------------------------------------------------------------
// サウンド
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
  path: [],
  tearY: BAG_HALF_LEN + 0.01,
  peelAngle: 0.56,
  stripSnapped: false,
  openedRatio: 1.0,
  lastTime: 0,
  speed: 0,
  driftA: 0, driftF: 0, driftP: 0,
  // STEP 2 自由ドラッグ＆袋衝突・折損・粉々状態
  grabOffsetX: 0,
  grabOffsetY: 0,
  exitedRight: false,
  hasSnappedInHalf: false,
  pulverized: false,
  bendStress: 0,
  crushStress: 0,
  bagStrainX: 0,
  inTightTube: false,
  straightness: 1,
  lastSound: 0,
  lastChip: 0,
  warnedInward: 0,
  warnedOutward: 0,
  warnedFast: 0,
  warnedBlocked: 0,
};

function integrity() {
  return Math.max(0, 100 - state.damage);
}

function stickSegMin() { return stick?.userData.yMin ?? -STICK_HALF; }
function stickSegMax() { return stick?.userData.yMax ?? STICK_HALF; }
function stickBottomY() { return (stick?.position.y ?? 0) + stickSegMin(); }
function stickTopY() { return (stick?.position.y ?? 0) + stickSegMax(); }

function localToWorld(x, y, z = 0.28) {
  return bag.localToWorld(new THREE.Vector3(x, y, z));
}

function addDamage(amount, worldPos, big = false, chipPos = null, trappedInBag = false) {
  if (amount <= 0 || state.pulverized) return;
  state.damage += amount;
  state.pendingCrumbs += amount;
  let spawned = 0;
  while (state.pendingCrumbs >= 0.28 && spawned < 14) {
    state.pendingCrumbs -= 0.28;
    const r = Math.random();
    const kind = (big && r < 0.24) ? 'strip' : (r < 0.52 ? 'fine' : 'flake');
    spawnCrumb(worldPos, kind, trappedInBag);
    spawned++;
  }
  const now = performance.now();
  if (chipPos && stick && chipPos.y > stickSegMin() + 0.03 && chipPos.y < stickSegMax() - 0.03 && now - state.lastChip > 75 && amount > 0.10) {
    chipStick3DAndTexture(chipPos.x, chipPos.y, amount, chipPos.z ?? 0.09);
    state.lastChip = now;
  }
  if (now - state.lastSound > 75) {
    noise(0.05, 3200 + Math.random() * 1700, 0.22, 2.8);
    state.lastSound = now;
  }
  if (state.damage >= 100 && (state.phase === 'tear' || state.phase === 'pull')) {
    pulverizeStick();
  }
}

// 途中までしか開いていない袋の口で無理に横へ引っ張ったとき、袋の口（tearY）でバキッと折れる！
function breakStickAtMouth(mouthBagY) {
  if (!stick || state.hasSnappedInHalf || state.pulverized) return;
  const curY = stick.position.y;
  const curMin = stickSegMin();
  const curMax = stickSegMax();
  const breakLocalY = THREE.MathUtils.clamp(mouthBagY - curY, curMin + 0.45, curMax - 0.55);

  state.hasSnappedInHalf = true;
  state.bendStress = 0;

  // 折れて閉じた袋の中に残された下半分のスコア損失
  const lostRatio = (breakLocalY - curMin) / STICK_LEN;
  const snapDamage = Math.round(36 + lostRatio * 48);
  state.damage += snapDamage;

  // 破裂音（バキッ・パリパリッ）
  noise(0.16, 2600, 0.36, 1.4);
  noise(0.22, 4200, 0.26, 2.2);
  tone(220, 0.14, 0.12, 'triangle');

  // 袋の口から黄金色の細長クレープ層ストリップ・ココア片・粉々クズが大量に飛び散る！
  for (let i = 0; i < 34; i++) {
    const jitterX = 0.05 + (Math.random() - 0.3) * 0.35;
    const jitterY = mouthBagY + (Math.random() - 0.4) * 0.48;
    const wp = localToWorld(jitterX, jitterY, 0.24 + Math.random() * 0.12);
    const kind = i < 9 ? 'strip' : i < 20 ? 'flake' : 'fine';
    spawnCrumb(wp, kind, i % 5 === 0);
  }

  if (state.damage >= 100) {
    pulverizeStick();
    return;
  }

  // 下半分（閉じた袋の中に残る折れたルマンド）を生成
  const oldPos = stick.position.clone();
  disposeStickMesh(trappedStick);
  trappedStick = createStickSegmentMesh(stickCoatMat, stickEndMat, curMin, breakLocalY - 0.03, false, true);
  trappedStick.position.set(0, oldPos.y, STICK_BASE_Z);
  bag.add(trappedStick);

  // 上半分（手に残って自由に動かせる折れたルマンド）に差し替え
  disposeStickMesh(stick);
  stick = createStickSegmentMesh(stickCoatMat, stickEndMat, breakLocalY + 0.04, curMax, true, false);
  stick.position.copy(oldPos);
  bag.add(stick);
  // 折れ口周辺のココアも剥離させて黄金クレープを露出
  chipStick3DAndTexture(0.16, breakLocalY + 0.14, 2.4, 0.10);
  chipStick3DAndTexture(-0.10, breakLocalY + 0.18, 1.8, 0.11);

  toast('バキッ！閉じた袋に引っかかって途中で折れた！', 2300);
  updateWrapperDeformation();
}

// ダメージ限界または閉じた袋の中で無理やり押し潰したとき、ルマンドが粉々に砕け散る！
function pulverizeStick() {
  if (state.pulverized) return;
  state.pulverized = true;
  state.damage = 100;
  state.dragging = false;
  if (!state.startTime) state.startTime = performance.now();
  state.endTime = performance.now();
  if (state.phase === 'tear') {
    state.openedRatio = THREE.MathUtils.clamp((BAG_HALF_LEN - state.tearY) / (BAG_HALF_LEN * 2), 0.05, 1.0);
    state.straightness = computeStraightness();
  }
  state.phase = 'finish';
  guide.visible = false;
  dropZoneGroup.visible = false;
  gauge.classList.add('hidden');

  noise(0.24, 2400, 0.38, 1.1);
  setTimeout(() => noise(0.20, 3900, 0.28, 1.8), 70);
  tone(175, 0.24, 0.13, 'sawtooth');

  // 残っていた本体（および袋内の下半分）の全長にわたって黄金クレープ層とココア片・粉々クズへと崩壊！
  const spawnBurstAlongSegment = (segMesh, minLocal, maxLocal) => {
    if (!segMesh) return;
    const bx = segMesh.position.x;
    const by = segMesh.position.y;
    const bz = segMesh.position.z;
    const totalCount = 68;
    for (let i = 0; i < totalCount; i++) {
      const ly = THREE.MathUtils.lerp(minLocal, maxLocal, Math.random());
      const bagY = by + ly;
      const insideClosedTube = bx < HW_BODY && bagY < state.tearY - 0.04;
      const lx = bx + (Math.random() - 0.5) * STICK_RX * 1.6;
      const lz = bz + (Math.random() - 0.5) * 0.12;
      const wp = localToWorld(lx, bagY, lz);
      const kind = i < 15 ? 'strip' : i < 36 ? 'flake' : 'fine';
      spawnCrumb(wp, kind, insideClosedTube);
    }
  };

  if (stick && stick.visible) {
    spawnBurstAlongSegment(stick, stickSegMin(), stickSegMax());
    stick.visible = false;
  }
  if (trappedStick && trappedStick.visible) {
    spawnBurstAlongSegment(trappedStick, trappedStick.userData.yMin, trappedStick.userData.yMax);
    trappedStick.visible = false;
  }

  state.bagStrainX = 0;
  updateWrapperDeformation();
  integrityBar.style.width = '0%';
  integrityText.textContent = '0.0%';
  phaseText.textContent = '粉々に砕け散った…！';
  toast('無理な力がかかって粉々になってしまった…！', 2400);
  setTimeout(showResult, 1900);
}

function driftAtY(y) {
  const d = BAG_HALF_LEN - y;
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
//   ・閉じた袋を横へ押したときのフィルムの突っ張り膨らみ（bagStrainX）
//   ・開いた隙間からルマンドを横へ出すとき、上のセロファン端が自然にめくれ上がって貫通を防ぐ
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

  const alpha = state.peelAngle;
  const dirX = Math.sin(alpha);
  const dirY = -Math.cos(alpha);
  const normX = Math.cos(alpha);
  const normY = Math.sin(alpha);

  const snapSlideX = state.stripSnapped ? 0.22 : 0.0;
  const snapSlideY = state.stripSnapped ? -0.14 : 0.0;

  const stickVis = stick && stick.visible;
  const sx = stickVis ? stick.position.x : 0;
  const sz = stickVis ? stick.position.z : STICK_BASE_Z;
  const yBot = stickVis ? stickBottomY() : 99;
  const yTop = stickVis ? stickTopY() : -99;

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
      uSplit = state.stripSnapped ? 1.0 : tipU;
    }

    // 閉じた袋の壁にルマンドが押し当てられている箇所はフィルムがわずかに突っ張って膨らむ（貫通しない）
    let strainShiftX = 0;
    if (!isTorn && Math.abs(state.bagStrainX) > 0.001 && yBase >= yBot - 0.1 && yBase <= Math.min(state.tearY, yTop + 0.1)) {
      const nearMouth = smoothstep(state.tearY - 1.1, state.tearY, yBase);
      strainShiftX = state.bagStrainX * (0.45 + 0.55 * nearMouth);
    }

    // 1) sleeveMesh（本体筒スリーブ）
    for (let i = 0; i <= NX_SLEEVE; i++) {
      const t = i / NX_SLEEVE;
      const u = uSplit * t;
      const cp = closedTopPoint(u, yBase);
      const zig = j === 0 ? endZigzagOffset(u) : j === NY ? -endZigzagOffset(u) : 0;
      const y = yBase + zig;

      const tornMask = isTorn ? smoothstep(0, 0.2, yBase - state.tearY) : 0;
      let vx = cp.x - tornMask * 0.015 * Math.pow(t, 6) + strainShiftX * Math.sin(u * Math.PI);
      let vz = cp.z + tornMask * 0.024 * Math.pow(t, 5);

      // 開いた部分からルマンドを横へ取り出す際、上のセロファン端がルマンドの上へ自然に持ち上がってめくれる（メッシュ貫通ゼロ）
      if (isTorn && stickVis && !state.exitedRight && yBase >= yBot - 0.10 && yBase <= yTop + 0.10 && sx > 0.01 && t > 0.25) {
        const dx = vx - sx;
        const radX = STICK_RX + 0.09;
        if (Math.abs(dx) < radX) {
          const dome = Math.sqrt(Math.max(0, 1 - (dx * dx) / (radX * radX)));
          const neededZ = sz + STICK_RZ * dome + 0.055;
          const flapFlex = smoothstep(0.25, 0.75, t) * tornMask;
          vz = Math.max(vz, THREE.MathUtils.lerp(vz, neededZ, flapFlex));
        }
      }

      sPos.array[ks++] = vx;
      sPos.array[ks++] = y;
      sPos.array[ks++] = vz;
      sUv.array[us++] = u;
      sUv.array[us++] = vn;
    }

    // 2) stripMesh（引き剥がされた右側の細帯リボン）
    for (let i = 0; i <= NX_STRIP; i++) {
      const t = i / NX_STRIP;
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
          rPos.array[kr++] = cp.x + strainShiftX * Math.sin(u * Math.PI);
          rPos.array[kr++] = yClosed;
          rPos.array[kr++] = cp.z;
        }
      } else {
        const d = yBase - state.tearY;
        const stripW = Math.max(0.015, (1.0 - uSplit) * 2 * hw);
        const cpHinge = closedTopPoint(THREE.MathUtils.lerp(tipU, 1.0, t), tipY);

        const bendLen = 0.18;
        const bendT = smoothstep(0, bendLen, d);
        const across = (t - 0.35) * stripW;
        const ribbonDist = Math.max(0, d - bendLen * 0.42) + zig;

        const twist = Math.sin(d * 1.35) * 0.16 * bendT;
        const xFlat = (tipX + stripW * 0.32 + snapSlideX) + dirX * ribbonDist + normX * across * Math.cos(twist);
        const yFlat = (tipY + snapSlideY) + dirY * ribbonDist + normY * across * Math.cos(twist);
        const archOver = Math.sin(Math.min(1, d / bendLen) * Math.PI) * 0.085;
        const plateWave = 0.030 + 0.016 * Math.sin(d * 2.6 + t * 1.4) + Math.abs(Math.sin(twist)) * 0.028;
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

function pointerToLocal(ev, zLocal = 0.22) {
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

canvas.addEventListener('pointerdown', (ev) => {
  ensureAudio();
  if (audio?.state === 'suspended') audio.resume();
  const p = pointerToLocal(ev, state.phase === 'pull' ? (stick?.position.z ?? STICK_BASE_Z) : 0.25);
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
  } else if (state.phase === 'pull' && stick && stick.visible) {
    // ルマンドを掴んで上下左右どこへでも自由にドラッグできる（ワープしないようオフセット保持）
    state.grabOffsetX = p.x - stick.position.x;
    state.grabOffsetY = p.y - stick.position.y;
    state.dragging = true;
    state.lastTime = performance.now();
    canvas.setPointerCapture(ev.pointerId);
  }
});

canvas.addEventListener('pointermove', (ev) => {
  if (!state.dragging) return;
  const p = pointerToLocal(ev, state.phase === 'pull' ? (stick?.position.z ?? STICK_BASE_Z) : 0.25);
  if (!p) return;
  const now = performance.now();
  const dt = Math.max(0.004, (now - state.lastTime) / 1000);
  state.lastTime = now;
  if (state.phase === 'tear') tearStripMove(p, dt);
  else if (state.phase === 'pull') freeExtractStickMove(p, dt);
});

const endDrag = () => {
  state.dragging = false;
  state.bagStrainX = 0;
  if (stick && state.phase === 'pull' && !state.exitedRight) {
    stick.rotation.z *= 0.35;
    updateWrapperDeformation();
  }
};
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

  const pullDx = THREE.MathUtils.clamp(p.x - IDEAL_TEAR_X, -0.25, 0.75);
  state.peelAngle = THREE.MathUtils.lerp(state.peelAngle, THREE.MathUtils.clamp(0.46 + pullDx * 0.38, 0.32, 0.82), 0.18);

  let prev = last;
  let snappedEarly = false;

  for (let s = 1; s <= steps; s++) {
    if (state.pulverized) return;
    const y = last.y - (total * s) / steps;
    const dy = prev.y - y;
    const hw = bagHalfWidth(y);

    const bandKick = Math.abs(Math.abs(y) - 0.62) < 0.14 ? 0.032 : 0;
    const jitter = (Math.random() - 0.5) * 0.009 * (1 + state.speed * 0.65);
    const desiredX = IDEAL_TEAR_X + (p.x - IDEAL_TEAR_X) * 0.58 + driftAtY(y) + bandKick + jitter;
    const maxDx = dy * 0.85 + 0.004;
    let x = THREE.MathUtils.clamp(desiredX, prev.x - maxDx, prev.x + maxDx);
    x = THREE.MathUtils.clamp(x, -0.18, hw - 0.012);

    const pt = { y, x };
    state.path.push(pt);
    state.tearY = y;

    const overStick = Math.abs(y) < STICK_HALF;
    const wp = localToWorld(Math.min(STICK_RX, Math.max(0.08, x)), y, 0.28);

    // 1) 速すぎると右肩のココアが剥げて黄金クレープが欠ける
    if (state.speed > TEAR_SPEED_OK) {
      addDamage(
        dy * (state.speed - TEAR_SPEED_OK) * 4.4,
        wp,
        state.speed > TEAR_SPEED_OK + 1.3,
        overStick ? { x: STICK_RX * 0.82, y, z: 0.07 } : null
      );
      if (performance.now() - state.warnedFast > 1500) {
        toast('速すぎ！右肩のクレープが欠ける…');
        state.warnedFast = performance.now();
      }
    }

    // 2) 内側へ食い込むとルマンドの表面が削れて黄金クレープが露出
    if (overStick && x < 0.12) {
      const depth = 0.12 - x;
      addDamage(dy * (8 + depth * 46), wp, depth > 0.08, { x: Math.max(0, x + 0.06), y, z: 0.10 });
      if (x < 0.07 && performance.now() - state.warnedInward > 1500) {
        toast('内側へ食い込んでる！ルマンドが欠ける！');
        state.warnedInward = performance.now();
      }
    }

    // 3) 右端へ逃げすぎると途中でフィルムが横にちぎれる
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

  if (state.pulverized) return;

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
  for (const pt of state.path) sum += Math.abs(pt.x - IDEAL_TEAR_X);
  const meanErr = sum / state.path.length;
  const lineQuality = THREE.MathUtils.clamp(1 - meanErr / 0.22, 0, 1);
  return lineQuality * (0.35 + 0.65 * state.openedRatio);
}

function finishStripTear(snapped) {
  state.dragging = false;
  state.phase = 'opening';
  state.stripSnapped = snapped;
  state.openedRatio = THREE.MathUtils.clamp((BAG_HALF_LEN - state.tearY) / (BAG_HALF_LEN * 2), 0.08, 1.0);
  if (!snapped) state.tearY = -BAG_HALF_LEN;
  state.straightness = computeStraightness();
  guide.visible = false;
  updateWrapperDeformation();

  if (snapped) {
    noise(0.14, 2900, 0.28, 1.4);
    tone(310, 0.18, 0.11, 'triangle');
    if (state.tearY > BODY_CAVITY_TOP) {
      toast('あっ！袋の口が開く前にフィルムが切れた…！', 2500);
    } else {
      toast('途中でフィルムが切れた！横からは出ないので上へ慎重に抜こう！', 2600);
    }
  } else {
    tone(784, 0.11, 0.1, 'triangle');
    setTimeout(() => tone(1175, 0.16, 0.09, 'triangle'), 85);
    noise(0.16, 1800, 0.22, 0.8);
  }

  phaseText.textContent = 'STEP 2：自由に動かして袋の外へ取り出す';
  setTimeout(() => {
    if (state.pulverized) return;
    state.phase = 'pull';
    dropZoneGroup.visible = true;
    camDirGoal.set(0.14, 0.83, 0.54).normalize();
    camTargetGoal.set(0.45, 0.18, -0.25);
    camSpanYGoal = 8.6;
    if (!snapped) {
      toast('ルマンドをドラッグして自由にお皿の上（右や上）へ取り出そう！', 2500);
    }
    const stillInClosedTube = stickBottomY() < state.tearY - 0.03;
    state.inTightTube = stillInClosedTube;
    setGauge(stillInClosedTube ? MOVE_SPEED_TIGHT : MOVE_SPEED_OK);
  }, snapped ? 1100 : 750);
}

// ---------------------------------------------------------------------------
// STEP 2：ルマンドを上下左右へ自由に動かし、袋の物理壁衝突・折損・粉々をリアルに処理
// ---------------------------------------------------------------------------
function freeExtractStickMove(p, dt) {
  if (!stick || !stick.visible || state.pulverized) return;

  const wantX = THREE.MathUtils.clamp(p.x - state.grabOffsetX, -1.8, 2.7);
  const wantY = THREE.MathUtils.clamp(p.y - state.grabOffsetY, -3.2, 4.9);

  const prevX = stick.position.x;
  const prevY = stick.position.y;
  const segMin = stickSegMin();
  const segMax = stickSegMax();

  let nextX = wantX;
  let nextY = wantY;

  const yBotWant = nextY + segMin;
  const yTopWant = nextY + segMax;

  // 現在袋の縦範囲と重なっているか
  const overlapsBagY = (prevY + segMin) < BAG_HALF_LEN - 0.06 && (prevY + segMax) > -BAG_HALF_LEN + 0.06;

  // 1) すでに右側のお皿へ出た後、外から袋の側面を貫通して戻るのを防ぐ
  if (state.exitedRight) {
    if (yBotWant < BAG_HALF_LEN - 0.08 && yTopWant > -BAG_HALF_LEN + 0.08) {
      const outsideMinX = HW_BODY + STICK_RX + 0.04;
      if (nextX < outsideMinX) nextX = outsideMinX;
    } else if (nextX < HW_BODY) {
      state.exitedRight = false;
    }
  } else {
    // まだ袋の内部（または上下の延長線上）にいるときの袋壁コリジョン

    // A. 下端の圧着シール（または袋内に残った折れた下半分）で下方向が止まる（貫通しない）
    const floorYBot = trappedStick
      ? (trappedStick.position.y + trappedStick.userData.yMax + 0.04)
      : BODY_CAVITY_BOT;
    if (nextY + segMin < floorYBot) {
      const pushDown = floorYBot - (nextY + segMin);
      nextY = floorYBot - segMin;
      if (pushDown > 0.08) {
        const wp = localToWorld(prevX, floorYBot + 0.05, STICK_BASE_Z);
        addDamage(pushDown * dt * 26, wp, pushDown > 0.35, { x: 0, y: segMin + 0.08, z: 0.1 }, true);
        state.crushStress += pushDown * dt;
      }
    }

    // B. 首元のシールより手前でフィルムがちぎれていた場合（state.tearY > BODY_CAVITY_TOP）：
    //    上の口すら開いていないので上方向も完全に袋で塞がれている！（貫通せず、無理に引くと袋の中で粉々になる！）
    if (state.tearY > BODY_CAVITY_TOP && nextY + segMax > BODY_CAVITY_TOP + 0.04) {
      const pushUp = (nextY + segMax) - (BODY_CAVITY_TOP + 0.04);
      nextY = BODY_CAVITY_TOP + 0.04 - segMax;
      const wp = localToWorld(0, BODY_CAVITY_TOP - 0.1, STICK_BASE_Z);
      addDamage(pushUp * dt * 48, wp, true, { x: 0.1, y: segMax - 0.12, z: 0.1 }, true);
      state.crushStress += pushUp * dt * 1.9;
      if (performance.now() - state.warnedBlocked > 1300) {
        toast('袋の口が開いてない！無理に引っ張ると袋の中で粉々に…！');
        state.warnedBlocked = performance.now();
      }
    }

    // C. 左側の閉じた折り目壁（左側は開いていないので左へは絶対に貫通しない）
    if (overlapsBagY && nextX < -0.045) {
      const pushLeft = -0.045 - nextX;
      nextX = -0.045;
      if (pushLeft > 0.08) {
        const hitY = THREE.MathUtils.clamp(nextY, -1.8, 1.8);
        const wp = localToWorld(-STICK_RX, hitY, STICK_BASE_Z);
        addDamage(pushLeft * dt * 24, wp, false, { x: -STICK_RX * 0.85, y: hitY - nextY, z: 0.08 }, hitY < state.tearY);
        state.crushStress += pushLeft * dt * 0.8;
      }
    }

    // D. 途中までしか開けられなかった閉じた筒部分（y < state.tearY）の右側壁！（絶対に袋を貫通しない！）
    const curYBot = nextY + segMin;
    const trappedInClosedTube = curYBot < state.tearY - 0.03;
    if (trappedInClosedTube !== state.inTightTube) {
      state.inTightTube = trappedInClosedTube;
      setGauge(trappedInClosedTube ? MOVE_SPEED_TIGHT : MOVE_SPEED_OK);
    }

    if (trappedInClosedTube) {
      // 下側がまだ閉じた筒の中にある間は、右へ引っ張っても筒のクリアランス（+0.045）までしか動けない！
      const maxTubeX = 0.045;
      if (nextX > maxTubeX) {
        const blockedRight = nextX - maxTubeX;
        nextX = maxTubeX;
        state.bagStrainX = Math.min(0.065, blockedRight * 0.12);
        // 上の露出部分だけが袋の裂け目（state.tearY）を支点にわずかに傾いて突っ張る
        stick.rotation.z = -Math.min(0.085, blockedRight * 0.10);

        if (blockedRight > 0.10) {
          const mouthY = Math.min(nextY + segMax - 0.08, Math.max(nextY + segMin + 0.08, state.tearY));
          const wp = localToWorld(STICK_RX * 0.9, mouthY, 0.25);
          addDamage(
            blockedRight * dt * 42,
            wp,
            blockedRight > 0.32,
            { x: STICK_RX * 0.85, y: mouthY - nextY, z: 0.09 },
            state.tearY > BODY_CAVITY_TOP
          );
          state.bendStress += blockedRight * dt;

          if (performance.now() - state.warnedBlocked > 1350) {
            toast(
              state.tearY > BODY_CAVITY_TOP
                ? '袋が閉じてて出せない！無理に引くと粉々に！'
                : '下半分がまだ閉じた袋の中！横へ引くと折れる！まず上へ抜いて！'
            );
            state.warnedBlocked = performance.now();
          }

          // 無理に横へ引っ張り続けると袋の口（tearY）でバキッと折れる or 粉々に砕け散る！
          if (state.bendStress > 0.24) {
            const exposedAboveMouth = (nextY + segMax) - state.tearY;
            if (!state.hasSnappedInHalf && state.tearY <= BODY_CAVITY_TOP && exposedAboveMouth > 0.58 && (state.tearY - (nextY + segMin)) > 0.48) {
              breakStickAtMouth(state.tearY);
              return;
            }
            pulverizeStick();
            return;
          }
        }
      } else {
        state.bagStrainX *= 0.7;
        stick.rotation.z *= 0.8;
        state.bendStress = Math.max(0, state.bendStress - dt * 0.4);
      }

      // 閉じた筒の中を上方向（+Y）へスライドさせて抜くときの摩擦判定
      const dySlide = nextY - prevY;
      if (dySlide > 0.001) {
        // 口が狭い（tearY が高い）ほどフィルムの縁と強く擦れる
        const mouthNarrow = state.tearY > 1.45 ? 1.8 + (state.tearY - 1.45) * 2.5 : 1.0;
        const slideSpeed = Math.hypot(nextX - prevX, dySlide) / dt;
        state.speed = state.speed * 0.55 + slideSpeed * 0.45;
        if (state.speed > MOVE_SPEED_TIGHT) {
          const mouthY = THREE.MathUtils.clamp(state.tearY, nextY + segMin + 0.08, nextY + segMax - 0.08);
          const wp = localToWorld(STICK_RX * 0.8, mouthY, 0.26);
          addDamage(
            dySlide * (state.speed - MOVE_SPEED_TIGHT) * 6.5 * mouthNarrow,
            wp,
            state.speed > MOVE_SPEED_TIGHT + 1.2,
            { x: STICK_RX * 0.82, y: mouthY - nextY, z: 0.08 }
          );
        } else if (mouthNarrow > 1.25 && Math.random() < 0.35) {
          // かなり浅い裂け目から無理なく抜くときもわずかに表面が擦れるリアル感
          const mouthY = THREE.MathUtils.clamp(state.tearY, nextY + segMin + 0.08, nextY + segMax - 0.08);
          addDamage(dySlide * (mouthNarrow - 1.15) * 2.4, localToWorld(0.22, mouthY, 0.25), false, { x: 0.24, y: mouthY - nextY, z: 0.08 });
        }
      }
    } else {
      // 閉じた筒から完全に抜けた（または最初から下まで開いていた）状態：上下左右どこへでも自由に動かせる！
      state.bagStrainX = 0;
      state.bendStress = 0;
      if (nextX >= HW_BODY + STICK_RX + 0.04) {
        state.exitedRight = true;
      }
    }
  }

  if (state.pulverized) return;

  // 押し潰しストレスが限界を超えたら粉々に崩壊
  if (state.crushStress > 0.34) {
    pulverizeStick();
    return;
  }
  state.crushStress = Math.max(0, state.crushStress - dt * 0.25);

  // 移動スピード計算と通常スピード超過ダメージ（まだ袋と重なっている間のみフィルム縁と擦れる）
  const movedDist = Math.hypot(nextX - prevX, nextY - prevY);
  const instSpd = movedDist / dt;
  state.speed = state.speed * 0.58 + instSpd * 0.42;

  const stillNearSleeve = !state.exitedRight && (nextY + segMin) < BAG_HALF_LEN - 0.1;
  if (stillNearSleeve && !state.inTightTube && state.speed > MOVE_SPEED_OK) {
    const rubLocalY = (Math.random() - 0.5) * (segMax - segMin) * 0.8;
    const wp = localToWorld(nextX + 0.18, nextY + rubLocalY, stick.position.z + 0.08);
    addDamage(
      movedDist * (state.speed - MOVE_SPEED_OK) * 3.8,
      wp,
      state.speed > MOVE_SPEED_OK + 1.6,
      { x: STICK_RX * 0.78, y: rubLocalY, z: 0.08 }
    );
  }

  if (state.pulverized) return;

  // 袋の縁を乗り越えてお皿の表面へ自然に着地するZ高さ＆自由移動に応じた自然な向き
  const clearRight = smoothstep(0.05, HW_BODY + STICK_RX + 0.22, nextX);
  const clearTop = smoothstep(BAG_HALF_LEN - 0.8, BAG_HALF_LEN + 0.15, nextY + segMin);
  const clearFactor = Math.max(clearRight, clearTop);
  const rimArch = !state.inTightTube ? Math.sin(clearRight * Math.PI) * 0.18 : 0;
  const targetZ = THREE.MathUtils.lerp(STICK_BASE_Z, STICK_RZ + 0.014, clearFactor) + rimArch;

  stick.position.set(nextX, nextY, targetZ);
  if (!state.inTightTube) {
    const vx = (nextX - prevX) / dt;
    const targetRotZ = THREE.MathUtils.clamp(-vx * 0.025, -0.14, 0.14);
    stick.rotation.z = THREE.MathUtils.lerp(stick.rotation.z, targetRotZ, 0.22);
  }

  if (movedDist > 0.004 && Math.random() < 0.22) {
    noise(0.03, 1350, 0.05, 1.4);
  }

  updateWrapperDeformation();

  // 袋の外（お皿の取り出しエリア：右側または上側）へ完全に取り出せたらクリア！
  const completelyOutRight = nextX > HW_BODY + STICK_RX + 0.34 && (nextY + segMin) >= state.tearY - 0.04;
  const completelyOutTop = (nextY + segMin) > BAG_HALF_LEN + 0.08;
  if (completelyOutRight || completelyOutTop) {
    finishExtraction();
  }
}

function finishExtraction() {
  if (state.phase !== 'pull' || state.pulverized) return;
  state.dragging = false;
  state.phase = 'finish';
  state.endTime = performance.now();
  state.bagStrainX = 0;
  dropZoneGroup.visible = false;
  gauge.classList.add('hidden');
  updateWrapperDeformation();
  phaseText.textContent = state.hasSnappedInHalf ? 'なんとか取り出した…！' : '開封かんせい！';
  [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.25, 0.1, 'triangle'), i * 110));
  stick.userData.finishT = 0;
  setTimeout(showResult, 1650);
}

// ---------------------------------------------------------------------------
// スコア計算
// ---------------------------------------------------------------------------
function computeScore() {
  const timeMs = THREE.MathUtils.clamp(Math.round(state.endTime - state.startTime), 500, 3600000);
  const sec = timeMs / 1000;
  const rawInteg = integrity();
  // 粉々に砕け散った場合はタイムボーナスも0にして納得感のあるスコアにする
  const timeScale = state.pulverized ? 0 : (rawInteg / 100);
  const timeBonus = THREE.MathUtils.clamp(1 - (sec - 6) / 24, 0, 1) * 1000 * timeScale;
  const integ = Math.round(rawInteg * 10) / 10;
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
let autoSyncSucceeded = false;

function showResult() {
  if (state.phase === 'result') return;
  state.phase = 'result';
  lastResult = computeScore();
  autoSyncSucceeded = false;
  const r = lastResult;
  $('result-score').textContent = r.score.toLocaleString();
  $('result-title').textContent = rankTitle(r.score);
  $('result-integrity').textContent = `${r.integrity.toFixed(1)}%`;
  $('result-straight').textContent = `${Math.round(r.straightness * 100)}%`;
  $('result-time').textContent = `${(r.timeMs / 1000).toFixed(2)}秒`;
  $('submit-btn').disabled = false;
  const prevBest = Number(localStorage.getItem('rumando-best') || -1);
  if (r.score > prevBest) localStorage.setItem('rumando-best', String(r.score));
  $('result-best').textContent = r.score > prevBest ? '自己ベスト更新！' : `この端末の自己ベスト: ${prevBest.toLocaleString()}点`;
  const text = `ルマンド開封チャレンジで ${r.score.toLocaleString()}点！【${rankTitle(r.score)}】完全度${r.integrity.toFixed(1)}% #ルマンド開封チャレンジ`;
  $('share-x').href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(location.origin + location.pathname)}`;
  show(resultScreen);
  autoSyncResult(r);
}

// ---------------------------------------------------------------------------
// UI 制御
// ---------------------------------------------------------------------------
let toastTimer = 0;
function toast(msg, ms = 1750) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function setGauge(limit) {
  gauge.classList.remove('hidden');
  gaugeZone.style.width = `${(limit / GAUGE_MAX) * 100}%`;
  gaugeLabel.textContent = limit < 1.3 ? '袋の中を通過中！そーっと上へ…' : 'スピード';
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
    peelAngle: 0.56,
    stripSnapped: false,
    openedRatio: 1.0,
    speed: 0,
    grabOffsetX: 0,
    grabOffsetY: 0,
    exitedRight: false,
    hasSnappedInHalf: false,
    pulverized: false,
    bendStress: 0,
    crushStress: 0,
    bagStrainX: 0,
    inTightTube: false,
    straightness: 1,
    warnedInward: 0,
    warnedOutward: 0,
    warnedFast: 0,
    warnedBlocked: 0,
    driftA: 0.05 + Math.random() * 0.065,
    driftF: 1.35 + Math.random() * 1.4,
    driftP: Math.random() * Math.PI * 2,
  });

  buildSceneMeshes();
  guide.visible = true;
  dropZoneGroup.visible = false;
  camDirGoal.set(0.0, 0.93, 0.37).normalize();
  camTargetGoal.set(0.20, 0.18, 0.20);
  camSpanYGoal = 7.7;
  phaseText.textContent = 'STEP 1：ギザギザから縦に細く裂く';
  setGauge(TEAR_SPEED_OK);
  hud.classList.remove('hidden');
  hideAll();
  toast('▼ 上端のギザギザから下へ、細い帯をピリピリ縦に裂こう！', 2800);
}

// ---------------------------------------------------------------------------
// ランキング UI（1人1枠固定・最高記録は自動上書き・名前変更も同じ1枠を上書き）
// ---------------------------------------------------------------------------
Ranking.warmup();

const startNameInput = $('start-name-input');
const nameInput = $('name-input');

function sanitizeNickname(raw) {
  return String(raw || '').trim().replace(/[\u0000-\u001f<>]/g, '').slice(0, 16);
}

const initialSavedName = sanitizeNickname(localStorage.getItem('rumando-name') || '');
startNameInput.value = initialSavedName;
nameInput.value = initialSavedName;

startNameInput.addEventListener('input', () => {
  const clean = sanitizeNickname(startNameInput.value);
  nameInput.value = startNameInput.value;
  if (clean) localStorage.setItem('rumando-name', clean);
});

function getEffectiveNickname() {
  const typed = sanitizeNickname(nameInput.value) || sanitizeNickname(startNameInput.value) || sanitizeNickname(localStorage.getItem('rumando-name'));
  if (typed) {
    localStorage.setItem('rumando-name', typed);
    startNameInput.value = typed;
    nameInput.value = typed;
    return typed;
  }
  return '名無しの開封師';
}

async function autoSyncResult(r) {
  const status = $('submit-status');
  const usedName = getEffectiveNickname();
  status.textContent = 'ランキングを自動更新中…';
  status.className = 'status';
  try {
    const res = await Ranking.syncBestScore({
      name: usedName,
      score: r.score,
      integrity: r.integrity,
      straightness: r.straightness,
      timeMs: r.timeMs,
    });
    autoSyncSucceeded = true;
    if (res.status === 'created') {
      status.textContent = `✨ 「${usedName}」でランキングに自動登録しました！`;
      status.className = 'status ok';
    } else if (res.status === 'overwritten') {
      status.textContent = `✨ 自己ベスト更新！ランキングの記録を自動で上書きしました！`;
      status.className = 'status ok';
    } else if (res.status === 'renamed') {
      status.textContent = `表示名を「${usedName}」に上書きしました（登録ベスト: ${res.best.toLocaleString()}点）`;
      status.className = 'status ok';
    } else {
      status.textContent = `登録中の自己ベスト: ${res.best.toLocaleString()}点（更新すると自動で上書きされます）`;
      status.className = 'status';
    }
  } catch (e) {
    console.error(e);
    status.textContent = '自動更新に失敗しました。「名前を変更」を押すと再試行できます。';
    status.className = 'status error';
  }
}

async function updateDisplayName() {
  const status = $('submit-status');
  const name = sanitizeNickname(nameInput.value);
  if (name.length < 1 || name.length > 16) {
    status.textContent = '表示名は1〜16文字で入力してね';
    status.className = 'status error';
    return;
  }
  localStorage.setItem('rumando-name', name);
  startNameInput.value = name;
  nameInput.value = name;

  $('submit-btn').disabled = true;
  status.textContent = '表示名を上書き中…';
  status.className = 'status';
  try {
    if (!autoSyncSucceeded && lastResult) {
      const res = await Ranking.syncBestScore({
        name,
        score: lastResult.score,
        integrity: lastResult.integrity,
        straightness: lastResult.straightness,
        timeMs: lastResult.timeMs,
      });
      autoSyncSucceeded = true;
      status.textContent = `✨ 「${name}」（${res.best.toLocaleString()}点）でランキングを上書きしました！`;
      status.className = 'status ok';
    } else {
      const res = await Ranking.renameMyEntry(name);
      if (!res.exists && lastResult) {
        await Ranking.syncBestScore({
          name,
          score: lastResult.score,
          integrity: lastResult.integrity,
          straightness: lastResult.straightness,
          timeMs: lastResult.timeMs,
        });
        autoSyncSucceeded = true;
        status.textContent = `✨ 「${name}」でランキングに登録しました！`;
        status.className = 'status ok';
      } else if (res.updated) {
        status.textContent = `✨ ランキングの表示名を「${name}」に上書きしました！（複数登録はされません）`;
        status.className = 'status ok';
      } else {
        status.textContent = `現在の表示名はすでに「${name}」です`;
        status.className = 'status';
      }
    }
  } catch (e) {
    console.error(e);
    status.textContent = '名前の更新に失敗しました。もう一度お試しください。';
    status.className = 'status error';
  } finally {
    $('submit-btn').disabled = false;
  }
}

async function openRanking() {
  show(rankingScreen);
  const list = $('ranking-list');
  const status = $('ranking-status');
  list.innerHTML = '';
  status.textContent = '読み込み中…';
  try {
    const [rows, uid] = await Promise.all([Ranking.fetchRanking(50), Ranking.currentUid()]);
    status.textContent = rows.length ? '' : 'まだ記録がありません。最初の開封師になろう！';
    rows.forEach((r, i) => {
      const li = document.createElement('li');
      if (Ranking.isMyScore(r, uid)) li.classList.add('me');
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

$('start-btn').addEventListener('click', startGame);
$('retry-btn').addEventListener('click', startGame);
$('ranking-btn').addEventListener('click', openRanking);
$('result-ranking-btn').addEventListener('click', openRanking);
$('ranking-close').addEventListener('click', () => {
  if (state.phase === 'result') show(resultScreen);
  else show(startScreen);
});
$('submit-btn').addEventListener('click', updateDisplayName);
nameInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') {
    ev.preventDefault();
    updateDisplayName();
  }
});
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
  camSpanY += (camSpanYGoal - camSpanY) * k;
  camTarget.lerp(camTargetGoal, k);
  camDir.lerp(camDirGoal, k).normalize();

  const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const needW = state.phase === 'pull' || state.phase === 'finish' ? 4.35 : 3.45;
  const dist = Math.max((camSpanY / 2) / tanH, (needW / 2) / (tanH * camera.aspect)) * 1.12;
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

  if (state.phase === 'finish' && stick && stick.visible && !state.pulverized) {
    stick.userData.finishT = (stick.userData.finishT || 0) + dt;
    const ft = stick.userData.finishT;
    stick.rotation.y = Math.min(0.48, ft * 0.34);
    stick.position.z = STICK_RZ + 0.35 + Math.sin(ft * 2.2) * 0.03;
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
