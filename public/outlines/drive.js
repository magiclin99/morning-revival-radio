// 把劃線與筆記同步到讀者自己的 Google Drive。
//
// 本機（store.js）永遠是第一手：讀寫都先經過 IndexedDB，沒連接、離線、登入過期都照常能用。
// Drive 上是「晨興聖言筆記」資料夾，每週一個 JSON；同步是「下載 → 逐筆合併 → 有比較新的才上傳」。
// Drive 沒有條件式寫入，兩台同時存可能蓋掉對方，但每台都留著自己的那份，下次同步會補回去。
//
// 權限只要 drive.file：只碰得到這個網頁自己建立的檔案，看不到讀者其他檔案。
// 純前端拿不到 refresh token，通行證約一小時過期，之後要讀者按一下「重新連接」。
import { mergeItems, newer } from './store.js';

// 和 bible-reading-loop 共用的 OAuth Web client（公開值）。該專案要啟用 Google Drive API，
// 「已授權的 JavaScript 來源」要有這個網站的網域。
const CLIENT_ID = '1083289520618-ungbqkk0lhnfd1c4acpdcnn68k30ug20.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const ABOUT = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)';
const FOLDER = '晨興聖言筆記';
const VERSION = 1;
const LS = 'outlineDrive';      // { email, token, exp, checked }；沒有這筆 = 沒連接

const fault = (kind, message) => Object.assign(new Error(message), { kind });

let memo = null;                // localStorage 不能用時的替身
const getLink = () => {
  try { return JSON.parse(localStorage.getItem(LS)); } catch (e) { return memo; }
};
const setLink = v => {
  memo = v;
  try { v ? localStorage.setItem(LS, JSON.stringify(v)) : localStorage.removeItem(LS); } catch (e) {}
};

// ── Drive API ──
async function call(url, opt = {}) {
  const link = getLink();
  if (!link || !link.token || link.exp < Date.now()) throw fault('expired');
  let res;
  try {
    res = await fetch(url, {
      ...opt, cache: 'no-store', signal: AbortSignal.timeout?.(20000),
      headers: { ...opt.headers, Authorization: `Bearer ${link.token}` },
    });
  } catch (e) {
    throw fault('offline');
  }
  if (res.ok) return res;
  if (res.status === 401) {
    const now = getLink();      // 別的分頁可能剛換了新的通行證，不要清掉它
    if (now && now.token === link.token) setLink({ ...now, token: '', exp: 0 });
    throw fault('expired');
  }
  const body = await res.text().catch(() => '');
  console.warn('Google Drive', res.status, body);
  if (/accessNotConfigured|SERVICE_DISABLED/.test(body)) throw fault('error', '這個網站的 Google Drive API 還沒有啟用');
  if (/storageQuotaExceeded/.test(body)) throw fault('error', 'Google Drive 空間已滿');
  throw fault('error', `Google Drive 暫時無法存取（${res.status}）`);
}
const jsonType = { 'Content-Type': 'application/json; charset=UTF-8' };

// 用 appProperties 認檔案，讀者改名或搬到別的資料夾都還找得到
const search = async (key, value) => {
  const q = `appProperties has { key='${key}' and value='${value}' } and trashed = false`;
  const res = await call(`${API}?${new URLSearchParams({ q, orderBy: 'createdTime', fields: 'files(id)', spaces: 'drive' })}`);
  return (await res.json()).files.map(f => f.id);
};
const folderId = async () => {
  const [id] = await search('outlineNotes', 'folder');
  if (id) return id;
  const res = await call(`${API}?fields=id`, {
    method: 'POST', headers: jsonType,
    body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder', appProperties: { outlineNotes: 'folder' } }),
  });
  return (await res.json()).id;
};

const fresh = new Map();        // 剛建立的檔案，搜尋可能要過一會兒才找得到
const findWeek = async week => {
  const ids = await search('outlineWeek', week);
  const f = fresh.get(week);
  return ids.length || !f || Date.now() - f.at > 120000 ? ids : [f.id];
};

const okRange = r => r && typeof r.b === 'string' && typeof r.t === 'string' && r.t
  && Number.isInteger(r.s) && Number.isInteger(r.e) && (!r.b.startsWith('n:') || /@.*#.+/.test(r.b));
const okItem = a => a && typeof a.id === 'string' && Number.isFinite(a.updated)
  && (a.deleted || (/^[ygbp]$/.test(a.color) && typeof a.note === 'string' && Number.isFinite(a.created)
    && Array.isArray(a.ranges) && a.ranges.length > 0 && a.ranges.every(okRange)));

const download = async id => {
  const text = await (await call(`${API}/${encodeURIComponent(id)}?alt=media`)).text();
  let doc;
  try { doc = JSON.parse(text); } catch (e) {}
  // 看不懂就停下來，不要拿本機的蓋過去
  if (doc && doc.v > VERSION) throw fault('error', '筆記檔是較新的格式，請重新整理網頁');
  if (!doc || doc.v !== VERSION || !Array.isArray(doc.items) || !doc.items.every(okItem)) throw fault('error', 'Google Drive 上的筆記檔讀不懂，沒有覆蓋它');
  return doc.items;
};
const upload = async (week, id, items) => {
  const content = JSON.stringify({ v: VERSION, week, items }, null, 1);
  if (id) {
    await call(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media&fields=id`, { method: 'PATCH', headers: jsonType, body: content });
    return;
  }
  const meta = {
    name: `${week.replace('/', ' ')}.json`, mimeType: 'application/json',
    parents: [await folderId()], appProperties: { outlineWeek: week },
  };
  const cut = 'outline-' + Math.random().toString(36).slice(2);
  const part = s => `--${cut}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${s}\r\n`;
  const res = await call(`${UPLOAD}?uploadType=multipart&fields=id`, {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${cut}` },
    body: part(JSON.stringify(meta)) + part(content) + `--${cut}--`,
  });
  fresh.set(week, { id: (await res.json()).id, at: Date.now() });
};

// ── Google 登入 ──
let gsi = null;
const loadGsi = () => gsi || (gsi = new Promise((resolve, reject) => {
  if (window.google?.accounts?.oauth2) return resolve();
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client';
  s.onload = () => resolve();
  s.onerror = () => { gsi = null; s.remove(); reject(fault('offline')); };
  document.head.append(s);
}));

// 和 localStore 一樣有 load／save，另外多了同步。
export function driveStore(local) {
  let current = null, onItems = () => {}, onStatus = () => {};
  let status = { kind: getLink() ? 'busy' : 'off' };
  const setStatus = (kind, message) => { status = { kind, message, email: getLink()?.email }; onStatus(status); };

  const syncWeek = async week => {
    const ids = await findWeek(week);
    // 兩台裝置同時第一次存，可能各建一個檔：全部併進來，只寫第一個
    const docs = [];
    for (const id of ids) docs.push(await download(id));
    const rec = await local.absorb(week, docs.reduce((x, y) => mergeItems(x, y), []));
    const first = new Map((docs[0] || []).map(a => [a.id, a]));
    if (rec.items.some(a => !first.has(a.id) || newer(a, first.get(a.id)))) await upload(week, ids[0], rec.items);
    await local.clean(week, rec.rev);
    if (week === current) onItems(rec.items);
  };

  const pass = async () => {
    const link = getLink();
    if (!link) return;
    if (!link.checked) {
      const email = (await (await call(ABOUT)).json()).user?.emailAddress || '';
      if (!email || email !== link.email) await local.markAllDirty();   // 換了帳號，全部重新存一次
      const now = getLink();
      if (!now) return;
      setLink({ ...now, email, checked: true });
    }
    const weeks = new Set(await local.dirtyWeeks());
    if (current) { weeks.delete(current); await syncWeek(current); }
    for (const w of weeks) await syncWeek(w);
  };

  let running = false, again = false, timer = 0;
  const sync = async () => {
    clearTimeout(timer); timer = 0;
    if (running) { again = true; return; }
    if (!getLink()) { setStatus('off'); return; }
    running = true;
    setStatus('busy');
    try {
      do {
        again = false;
        // 同一時間只讓一個分頁同步，免得各建一個檔
        await (navigator.locks ? navigator.locks.request('outline-drive', pass) : pass());
      } while (again);
      setStatus(getLink() ? 'ok' : 'off');
    } catch (e) {
      if (!e.kind) console.error(e);
      if (!getLink()) setStatus('off');
      else setStatus(e.kind || 'error', e.message);
    } finally {
      running = false;
    }
  };
  const syncSoon = () => { if (getLink()) { clearTimeout(timer); timer = setTimeout(sync, 2000); } };

  addEventListener('online', () => { if (getLink()) sync(); });
  document.addEventListener('visibilitychange', () => {
    if (!getLink()) return;
    if (document.visibilityState === 'visible' || timer) sync();   // 回來時抓別台的；離開時把等著的送出去
  });

  return {
    async load(week) {
      current = week;
      const items = await local.load(week);
      if (getLink()) setTimeout(sync, 0);
      return items;
    },
    async save(week, items) {
      await local.save(week, items);
      syncSoon();
    },
    onItems(fn) { onItems = fn; },
    onStatus(fn) { onStatus = fn; fn({ ...status, email: getLink()?.email }); },
    sync,
    prepare: loadGsi,
    // 要在點擊的同一拍呼叫（Safari 否則會擋視窗），所以 prepare 要先做完
    connect() {
      const link = getLink();
      const client = google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID, scope: SCOPE, include_granted_scopes: false, prompt: '',
        ...(link?.email ? { login_hint: link.email } : {}),
        callback: res => {
          if (res.error || !google.accounts.oauth2.hasGrantedAllScopes(res, SCOPE)) {
            setStatus(getLink() ? 'expired' : 'off', '沒有取得 Google Drive 的存取權');
            return;
          }
          setLink({
            email: getLink()?.email || '', checked: false,
            token: res.access_token, exp: Date.now() + (Number(res.expires_in) - 60) * 1000,
          });
          sync();
        },
        error_callback: err => {
          if (err.type === 'popup_closed') return;
          setStatus(getLink() ? 'expired' : 'off', err.type === 'popup_failed_to_open' ? '瀏覽器擋下了登入視窗' : 'Google 登入沒有完成');
        },
      });
      client.requestAccessToken();
    },
    // 只忘掉這台的通行證。不呼叫 revoke：那會連其他裝置和共用同一個 client 的 bible-reading-loop 一起撤銷。
    disconnect() { clearTimeout(timer); timer = 0; setLink(null); setStatus('off'); },
  };
}

// 筆記面板最上面的同步列
export function syncBar(store, button) {
  const el = document.createElement('div');
  el.className = 'hl-sync';
  el.innerHTML = `<p role="status"><span class="st"></span><span class="who"></span></p><button type="button" class="hl-btn"></button>`;
  const [st, who, act] = ['.st', '.who', 'button'].map(s => el.querySelector(s));
  const VIEW = {
    off:     ['只存在這台裝置', '連接 Google Drive', 'connect'],
    busy:    ['正在同步…', '中斷連接', 'disconnect'],
    ok:      ['已存到 Google Drive', '中斷連接', 'disconnect'],
    expired: ['登入過期，筆記先存在這台裝置', '重新連接', 'connect'],
    offline: ['連不上網路，筆記先存在這台裝置', '重試', 'sync'],
    error:   ['同步沒有成功', '重試', 'sync'],
  };
  let todo = 'connect', ready = false;
  const enable = () => { act.disabled = todo === 'connect' && !ready; };
  store.onStatus(({ kind, message, email }) => {
    const [text, label, action] = VIEW[kind];
    st.textContent = message || text;
    who.textContent = kind === 'off' ? '' : email || '';
    act.textContent = label;
    act.classList.toggle('primary', action !== 'disconnect');
    todo = action;
    const attention = kind === 'expired' || kind === 'error';
    button.classList.toggle('attention', attention);
    button.title = '這一週的劃線與筆記' + (attention ? '（還沒存到 Google Drive）' : '');
    enable();
  });
  act.addEventListener('click', () => store[todo]());
  return {
    el,
    // 面板打開時先載好 Google 的登入程式；沒打開面板的人不必載
    onOpen() {
      store.prepare().then(() => { ready = true; enable(); }, () => {
        if (todo === 'connect') st.textContent = '載入不了 Google 登入，請檢查網路後再打開';
      });
    },
  };
}
