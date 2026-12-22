// 劃線與筆記的本機儲存（IndexedDB），每週一筆：
//   { week, items, rev, dirty, updated }
// items 是 annotate.js 的註記陣列（含已刪除的墓碑）；dirty 不是 false 就是還有東西沒存到 Google Drive。
// 同步在 drive.js，這裏只管這台裝置。
const DB = 'outline-annotations';
const STORE = 'weeks';

// a 比 b 新：看 updated；同時間的話，刪除的算新
export const newer = (a, b) => a.updated > b.updated || (a.updated === b.updated && !!a.deleted && !b.deleted);

// 逐筆取較新的；一樣新就留 mine 的（重新定位只改位置、不改 updated）
export function mergeItems(mine, theirs) {
  const out = new Map(mine.map(a => [a.id, a]));
  for (const b of theirs) {
    const a = out.get(b.id);
    if (!a || newer(b, a)) out.set(b.id, b);
  }
  return [...out.values()];
}

const open = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'week' });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

const run = async (mode, fn) => {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    let result;
    fn(tx.objectStore(STORE), v => { result = v; });
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
};

// week 是 '<特會代號>/w<N>'
export function localStore() {
  const memory = new Map();   // IndexedDB 不能用時（例如無痕模式）至少撐過這次瀏覽

  const all = async () => {
    try {
      return await run('readonly', (s, done) => { const q = s.getAll(); q.onsuccess = () => done(q.result); });
    } catch (e) {
      return [...memory.values()];
    }
  };
  // 讀出、改、寫回在同一個 transaction 裏，兩個分頁同時存也不會互相蓋掉。change 回傳 null 就不寫。
  const mutate = async (week, change) => {
    try {
      const rec = await run('readwrite', (s, done) => {
        const q = s.get(week);
        q.onsuccess = () => {
          const next = change(q.result);
          if (next) s.put(next);
          done(next || q.result);
        };
      });
      if (rec) memory.set(week, rec);
      return rec;
    } catch (e) {
      const next = change(memory.get(week));
      if (next) memory.set(week, next);
      return next || memory.get(week);
    }
  };

  return {
    async load(week) {
      const rec = await mutate(week, () => null);
      return rec ? rec.items : [];
    },
    async save(week, items) {
      await mutate(week, rec => ({
        week, items: mergeItems(items, rec ? rec.items : []),
        rev: Math.random(), dirty: true, updated: Date.now(),
      }));
    },
    // 併入 Drive 上的註記，回傳合併後的 { items, rev }
    async absorb(week, theirs) {
      const rec = await mutate(week, r => (r || theirs.length)
        ? { week, dirty: false, updated: Date.now(), ...r, items: mergeItems(r ? r.items : [], theirs) }
        : null);
      return rec || { items: [] };
    },
    // 已經存到 Drive；rev 不同表示上傳途中又改過，留著 dirty
    async clean(week, rev) {
      await mutate(week, r => (r && r.rev === rev ? { ...r, dirty: false } : null));
    },
    async dirtyWeeks() {
      return (await all()).filter(r => r.dirty !== false && r.items.length).map(r => r.week);
    },
    async markAllDirty() {
      for (const { week } of await all()) await mutate(week, r => (r ? { ...r, dirty: true } : null));
    },
  };
}
