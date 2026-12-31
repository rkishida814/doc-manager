// ブラウザ内の保存場所（下書き・試用プロジェクト・手元のファイルへのリンク）
let db;
const openDB = () => (db ||= new Promise((ok, ng) => {
  const r = indexedDB.open('doc-manager', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ng(r.error);
}));
const run = async (mode, f) => {
  const s = (await openDB()).transaction('kv', mode).objectStore('kv');
  return new Promise((ok, ng) => { const r = f(s); r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
};
export const idb = {
  get: (k) => run('readonly', (s) => s.get(k)),
  set: (k, v) => run('readwrite', (s) => s.put(v, k)),
  del: (k) => run('readwrite', (s) => s.delete(k)),
};
