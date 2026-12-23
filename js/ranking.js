// オンラインランキング（1人1枠固定・自己ベスト自動上書き）
// ・Googleアカウント不要：端末ごとに1つの永続プレイヤーID＋秘密更新キー（/score_auth）を生成・保持
// ・名前を変えても同じプレイヤーなら常に同じ1枠（/scores/{playerId}）を上書きし、複数登録されない
// ・最高記録を出した瞬間に自動でランキングを上書き更新する
const FB_VER = '11.0.2';
const FB = (m) => `https://www.gstatic.com/firebasejs/${FB_VER}/${m}.js`;

const CRED_STORAGE_KEY = 'rumando-player-cred-v2';
const CRED_COOKIE_NAME = 'rumando_player_cred_v2';

let ctxPromise = null;
let writeQueue = Promise.resolve();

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

function randomBase62(len) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
  return out;
}

function nextDistinctSecret(prev) {
  let s = randomBase62(40);
  while (s === prev) s = randomBase62(40);
  return s;
}

function readCookieCred() {
  try {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + CRED_COOKIE_NAME + '=([^;]+)'));
    if (!m) return null;
    return JSON.parse(decodeURIComponent(m[1]));
  } catch {
    return null;
  }
}

function persistCred(cred) {
  const json = JSON.stringify(cred);
  try {
    localStorage.setItem(CRED_STORAGE_KEY, json);
  } catch {
    // ignore storage quota errors
  }
  try {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${CRED_COOKIE_NAME}=${encodeURIComponent(json)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  } catch {
    // ignore cookie errors
  }
}

function isValidCredShape(c) {
  return c
    && typeof c.playerId === 'string'
    && /^guest_[A-Za-z0-9]{24}$/.test(c.playerId)
    && typeof c.currentSecret === 'string'
    && /^[A-Za-z0-9]{40}$/.test(c.currentSecret);
}

/** 端末ごとの単一プレイヤー認証情報を取得（無ければ初回のみ生成して永続化） */
export function getOrCreateGuestCred() {
  let cred = null;
  try {
    cred = JSON.parse(localStorage.getItem(CRED_STORAGE_KEY) || 'null');
  } catch {
    cred = null;
  }
  if (!isValidCredShape(cred)) {
    cred = readCookieCred();
  }
  if (!isValidCredShape(cred)) {
    cred = {
      playerId: 'guest_' + randomBase62(24),
      currentSecret: randomBase62(40),
      pendingSecret: null,
    };
  }
  persistCred(cred);
  return cred;
}

export function isMyScore(row, uid) {
  const cred = getOrCreateGuestCred();
  const id = row.id || row.ownerId;
  if (uid && id === uid) return true;
  return id === cred.playerId;
}

/** ページ読み込み時に先に初期化しておく */
export function warmup() {
  getOrCreateGuestCred();
  return init().catch((e) => console.warn('ranking init failed', e));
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

// 排他キューで連続更新時のシークレットローテーション競合を防ぐ
function enqueueWrite(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => {});
  return run;
}

async function commitGuestBatch(fsMod, db, cred, isCreate, buildScoreWrite) {
  const { doc, writeBatch, serverTimestamp, increment } = fsMod;
  const authRef = doc(db, 'score_auth', cred.playerId);
  const scoreRef = doc(db, 'scores', cred.playerId);

  const attempt = async (activeSecret) => {
    const batch = writeBatch(db);
    if (isCreate) {
      const initPrev = nextDistinctSecret(activeSecret);
      batch.set(authRef, {
        playerId: cred.playerId,
        currentSecret: activeSecret,
        lastSecret: initPrev,
        seq: 1,
        updatedAt: serverTimestamp(),
      });
      buildScoreWrite(batch, scoreRef);
      await batch.commit();
      cred.currentSecret = activeSecret;
      cred.pendingSecret = null;
      persistCred(cred);
    } else {
      const rotated = nextDistinctSecret(activeSecret);
      cred.pendingSecret = rotated;
      persistCred(cred);
      batch.update(authRef, {
        lastSecret: activeSecret,
        currentSecret: rotated,
        seq: increment(1),
        updatedAt: serverTimestamp(),
      });
      buildScoreWrite(batch, scoreRef);
      await batch.commit();
      cred.currentSecret = rotated;
      cred.pendingSecret = null;
      persistCred(cred);
    }
  };

  try {
    await attempt(cred.currentSecret);
  } catch (err) {
    // 前回コミット直後にタブが閉じて pendingSecret 側がサーバーに反映済みだった場合のリカバリ
    if (!isCreate && cred.pendingSecret && /^[A-Za-z0-9]{40}$/.test(cred.pendingSecret) && cred.pendingSecret !== cred.currentSecret) {
      const fallback = cred.pendingSecret;
      await attempt(fallback);
    } else {
      cred.pendingSecret = null;
      persistCred(cred);
      throw err;
    }
  }
}

/**
 * ゲーム終了時の自動ランキング同期（1人1枠固定）：
 * - 初回プレイ: 新規に自分の1枠を作成
 * - 自己ベスト更新時 (score > existing.score): 同じ1枠を新しいスコア＆現在の名前で自動上書き
 * - 自己ベスト未更新でも名前が変わっていた場合: 同じ1枠の表示名だけを上書き
 * @returns {Promise<{status:'created'|'overwritten'|'renamed'|'kept', best:number}>}
 */
export function syncBestScore({ name, score, integrity, straightness, timeMs }) {
  return enqueueWrite(async () => {
    const { fsMod, db, auth } = await init();
    const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = fsMod;
    const user = auth.currentUser;

    // すでに以前のセッションで Google ログイン済みの場合はその UID の1枠を引き続き使用（重複防止）
    if (user) {
      const path = `scores/${user.uid}`;
      const ref = doc(db, 'scores', user.uid);
      let existing = null;
      try {
        const snap = await getDoc(ref);
        existing = snap.exists() ? snap.data() : null;
      } catch (e) {
        handleFirestoreError(auth, e, OperationType.GET, path);
      }

      if (!existing) {
        try {
          await setDoc(ref, {
            ownerId: user.uid,
            name,
            score,
            integrity,
            straightness,
            timeMs,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (e) {
          handleFirestoreError(auth, e, OperationType.CREATE, path);
        }
        return { status: 'created', best: score };
      }

      if (score > existing.score) {
        try {
          await setDoc(ref, {
            ownerId: user.uid,
            name,
            score,
            integrity,
            straightness,
            timeMs,
            createdAt: existing.createdAt,
            updatedAt: serverTimestamp(),
          });
        } catch (e) {
          handleFirestoreError(auth, e, OperationType.UPDATE, path);
        }
        return { status: 'overwritten', best: score };
      }

      if (existing.name !== name) {
        try {
          await updateDoc(ref, { name, updatedAt: serverTimestamp() });
        } catch (e) {
          handleFirestoreError(auth, e, OperationType.UPDATE, path);
        }
        return { status: 'renamed', best: existing.score };
      }

      return { status: 'kept', best: existing.score };
    }

    // デフォルト（Googleアカウント不要）：端末固有の単一 guestId の1枠を作成・上書き
    const cred = getOrCreateGuestCred();
    const path = `scores/${cred.playerId}`;
    const scoreRef = doc(db, 'scores', cred.playerId);

    let existing = null;
    try {
      const snap = await getDoc(scoreRef);
      existing = snap.exists() ? snap.data() : null;
    } catch (e) {
      handleFirestoreError(auth, e, OperationType.GET, path);
    }

    if (!existing) {
      try {
        await commitGuestBatch(fsMod, db, cred, true, (batch, ref) => {
          batch.set(ref, {
            ownerId: cred.playerId,
            name,
            score,
            integrity,
            straightness,
            timeMs,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
      } catch (e) {
        handleFirestoreError(auth, e, OperationType.CREATE, path);
      }
      return { status: 'created', best: score };
    }

    if (score > existing.score) {
      try {
        await commitGuestBatch(fsMod, db, cred, false, (batch, ref) => {
          batch.set(ref, {
            ownerId: cred.playerId,
            name,
            score,
            integrity,
            straightness,
            timeMs,
            createdAt: existing.createdAt,
            updatedAt: serverTimestamp(),
          });
        });
      } catch (e) {
        handleFirestoreError(auth, e, OperationType.UPDATE, path);
      }
      return { status: 'overwritten', best: score };
    }

    if (existing.name !== name) {
      try {
        await commitGuestBatch(fsMod, db, cred, false, (batch, ref) => {
          batch.update(ref, { name, updatedAt: serverTimestamp() });
        });
      } catch (e) {
        handleFirestoreError(auth, e, OperationType.UPDATE, path);
      }
      return { status: 'renamed', best: existing.score };
    }

    return { status: 'kept', best: existing.score };
  });
}

/**
 * 登録済みの自分のランキング1枠の表示名だけを変更する（スコアはそのまま維持、別枠は作らない）
 */
export function renameMyEntry(newName) {
  return enqueueWrite(async () => {
    const { fsMod, db, auth } = await init();
    const { doc, getDoc, updateDoc, serverTimestamp } = fsMod;
    const user = auth.currentUser;

    if (user) {
      const path = `scores/${user.uid}`;
      const ref = doc(db, 'scores', user.uid);
      let existing = null;
      try {
        const snap = await getDoc(ref);
        existing = snap.exists() ? snap.data() : null;
      } catch (e) {
        handleFirestoreError(auth, e, OperationType.GET, path);
      }
      if (!existing) return { updated: false, exists: false };
      if (existing.name === newName) return { updated: false, exists: true, best: existing.score };
      try {
        await updateDoc(ref, { name: newName, updatedAt: serverTimestamp() });
      } catch (e) {
        handleFirestoreError(auth, e, OperationType.UPDATE, path);
      }
      return { updated: true, exists: true, best: existing.score };
    }

    const cred = getOrCreateGuestCred();
    const path = `scores/${cred.playerId}`;
    const scoreRef = doc(db, 'scores', cred.playerId);
    let existing = null;
    try {
      const snap = await getDoc(scoreRef);
      existing = snap.exists() ? snap.data() : null;
    } catch (e) {
      handleFirestoreError(auth, e, OperationType.GET, path);
    }
    if (!existing) return { updated: false, exists: false };
    if (existing.name === newName) return { updated: false, exists: true, best: existing.score };
    try {
      await commitGuestBatch(fsMod, db, cred, false, (batch, ref) => {
        batch.update(ref, { name: newName, updatedAt: serverTimestamp() });
      });
    } catch (e) {
      handleFirestoreError(auth, e, OperationType.UPDATE, path);
    }
    return { updated: true, exists: true, best: existing.score };
  });
}

export async function currentUid() {
  try {
    const { auth } = await init();
    return auth.currentUser?.uid ?? null;
  } catch {
    return null;
  }
}
