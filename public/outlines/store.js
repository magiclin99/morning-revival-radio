// 劃線與筆記的儲存層。現在只存這台裝置（IndexedDB）；之後要同步到 Google Drive，
// 換一個有同樣 load／save 的實作就好，annotate.js 不用動。
const DB = 'outline-annotations';
const STORE = 'weeks';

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
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(req.result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
};

// week 是 '<特會代號>/w<N>'；items 是 annotate.js 的註記陣列（含已刪除的墓碑）。
export function localStore() {
  const memory = new Map();   // IndexedDB 不能用時（例如無痕模式）至少撐過這次瀏覽
  return {
    async load(week) {
      try {
        const rec = await run('readonly', s => s.get(week));
        return rec ? rec.items : [];
      } catch (e) {
        return memory.get(week) || [];
      }
    },
    async save(week, items) {
      memory.set(week, items);
      try {
        await run('readwrite', s => s.put({ week, items, updated: Date.now() }));
      } catch (e) { /* 留在 memory */ }
    },
  };
}
