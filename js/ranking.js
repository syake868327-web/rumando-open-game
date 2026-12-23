// オンラインランキング（Firestore + 任意の Firebase Auth Google連携）
// Googleアカウント登録・ログイン無しで誰でもそのままスコア登録＆閲覧が可能。
// 任意で Google ログインした場合は UID ごとに自己ベストを上書き共有できる。
const FB_VER = '11.0.2';
const FB = (m) => `https://www.gstatic.com/firebasejs/${FB_VER}/${m}.js`;

const GUEST_BEST_KEY = 'rumando-guest-best';
const GUEST_IDS_KEY = 'rumando-guest-ids';

let ctxPromise = null;

function init() {
  if (!ctxPromise) {
    ctxPromise = (async () => {
      const [appMod, authMod, fsMod, cfg] = await Promise.all([
        import(FB('firebase-app')),
        import(FB('firebase-auth')),
        import(FB('firebase-firestore')),
        fetch(new URL('../firebase-applet-config.json', import.meta.url)).then((r) => {
          if (!r.ok) throw new Error('設定ファイルを読み込めませんでした');
          return r.json();
        }),
      ]);
      const app = appMod.initializeApp(cfg);
      const auth = authMod.getAuth(app);
      const db = fsMod.getFirestore(app, cfg.firestoreDatabaseId);
      if (typeof auth.authStateReady === 'function') {
        await auth.authStateReady();
      }
      return { authMod, fsMod, auth, db };
    })().catch((e) => {
      ctxPromise = null;
      throw e;
    });
  }
  return ctxPromise;
}

export const OperationType = {
  CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write',
};

function handleFirestoreError(auth, error, operationType, path) {
  const u = auth?.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid,
      email: u?.email,
      emailVerified: u?.emailVerified,
      isAnonymous: u?.isAnonymous,
      tenantId: u?.tenantId,
      providerInfo: u?.providerData?.map((p) => ({ providerId: p.providerId, email: p.email })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function generateGuestScoreId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let out = 'guest_';
  for (let i = 0; i < 24; i++) out += chars[bytes[i] % chars.length];
  return out;
}

function getSavedGuestIds() {
  try {
    const raw = JSON.parse(localStorage.getItem(GUEST_IDS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function rememberGuestSubmission(docId, score) {
  try {
    localStorage.setItem(GUEST_BEST_KEY, String(score));
    const ids = getSavedGuestIds();
    ids.push(docId);
    localStorage.setItem(GUEST_IDS_KEY, JSON.stringify(ids.slice(-50)));
  } catch {
    // storage disabled
  }
}

export function isMyScore(row, uid) {
  if (uid && row.ownerId === uid) return true;
  return getSavedGuestIds().includes(row.id || row.ownerId);
}

/** ページ読み込み時に先に初期化しておく */
export function warmup() {
  return init().catch((e) => console.warn('ranking init failed', e));
}

export async function onUserChange(cb) {
  try {
    const { authMod, auth } = await init();
    authMod.onAuthStateChanged(auth, (user) => cb(user));
  } catch (e) {
    console.warn(e);
  }
}

export async function currentUid() {
  try {
    const { auth } = await init();
    return auth.currentUser?.uid ?? null;
  } catch {
    return null;
  }
}

export async function signOutUser() {
  const { authMod, auth } = await init();
  await authMod.signOut(auth);
}

/** 127.0.0.1 は Firebase Auth で許可されないため localhost に寄せる */
export function standaloneUrl() {
  const u = new URL(window.location.href);
  if (u.hostname === '127.0.0.1') u.hostname = 'localhost';
  return u.toString();
}

if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
  window.location.replace(standaloneUrl());
}

export const isEmbedded = (() => {
  try { return window.self !== window.top; } catch { return true; }
})();

const POPUP_ERRORS = new Set([
  'auth/popup-blocked',
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/unauthorized-domain',
]);

export async function signIn() {
  if (window.location.hostname === '127.0.0.1') {
    window.location.replace(standaloneUrl());
    throw new Error('SIGNIN_POPUP');
  }
  const { authMod, auth } = await init();
  if (auth.currentUser) return auth.currentUser;
  try {
    const cred = await authMod.signInWithPopup(auth, new authMod.GoogleAuthProvider());
    return cred.user;
  } catch (e) {
    if (POPUP_ERRORS.has(e?.code)) {
      const err = new Error('SIGNIN_POPUP');
      err.code = e.code;
      throw err;
    }
    throw e;
  }
}

/** 上位スコアを取得（誰でも閲覧可） */
export async function fetchRanking(n = 50) {
  const { fsMod, db, auth } = await init();
  const { collection, query, orderBy, limit, getDocs } = fsMod;
  try {
    const snap = await getDocs(query(collection(db, 'scores'), orderBy('score', 'desc'), limit(n)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    handleFirestoreError(auth, e, OperationType.LIST, 'scores');
  }
}

/**
 * スコアを登録。
 * - 未ログイン（デフォルト）: Googleアカウント不要でゲストとしてそのまま登録（この端末の登録ベスト更新時）。
 * - Googleログイン中（任意）: UID ごとの自己ベスト更新時に上書き保存。
 * @returns {{updated:boolean, best:number, mode:'guest'|'google'}}
 */
export async function submitScore({ name, score, integrity, straightness, timeMs }) {
  const { fsMod, db, auth } = await init();
  const { doc, getDoc, setDoc, serverTimestamp } = fsMod;
  const user = auth.currentUser;

  // 1) Google アカウントでログインしていない場合（ログイン不要のゲスト登録）
  if (!user) {
    const prevGuestBest = Number(localStorage.getItem(GUEST_BEST_KEY) ?? -1);
    if (prevGuestBest >= score) {
      return { updated: false, best: prevGuestBest, mode: 'guest' };
    }
    const guestId = generateGuestScoreId();
    const path = `scores/${guestId}`;
    const data = {
      ownerId: guestId,
      name,
      score,
      integrity,
      straightness,
      timeMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'scores', guestId), data);
    } catch (e) {
      handleFirestoreError(auth, e, OperationType.CREATE, path);
    }
    rememberGuestSubmission(guestId, score);
    return { updated: true, best: score, mode: 'guest' };
  }

  // 2) 任意で Google ログインしている場合（1アカウント1件の自己ベスト更新）
  const path = `scores/${user.uid}`;
  const ref = doc(db, 'scores', user.uid);

  let existing = null;
  try {
    const snap = await getDoc(ref);
    existing = snap.exists() ? snap.data() : null;
  } catch (e) {
    handleFirestoreError(auth, e, OperationType.GET, path);
  }

  if (existing && existing.score >= score) {
    return { updated: false, best: existing.score, mode: 'google' };
  }

  const data = {
    ownerId: user.uid,
    name,
    score,
    integrity,
    straightness,
    timeMs,
    createdAt: existing ? existing.createdAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(ref, data);
  } catch (e) {
    handleFirestoreError(auth, e, existing ? OperationType.UPDATE : OperationType.CREATE, path);
  }
  return { updated: true, best: score, mode: 'google' };
}
