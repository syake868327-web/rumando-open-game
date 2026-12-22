// オンラインランキング（Firebase Auth + Firestore）
// ランキングの閲覧は誰でも可能。スコア登録時のみ Google ログインを求める。
const FB_VER = '11.0.2';
const FB = (m) => `https://www.gstatic.com/firebasejs/${FB_VER}/${m}.js`;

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

/** ページ読み込み時に先に初期化しておく（ポップアップブロック対策） */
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
 * スコアを登録（自己ベスト更新時のみ書き込み）。
 * 未ログインなら Google ログインを先に行う。
 * @returns {{updated:boolean, best:number}}
 */
export async function submitScore({ name, score, integrity, straightness, timeMs }) {
  const { fsMod, db, auth } = await init();
  if (!auth.currentUser) await signIn();
  const user = auth.currentUser;
  if (!user) throw new Error('ログインが必要です');

  const { doc, getDoc, setDoc, serverTimestamp } = fsMod;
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
    return { updated: false, best: existing.score };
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
  return { updated: true, best: score };
}
