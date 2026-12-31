// 参考資料の中身を開く。Git に入れるのは名前と分類だけで、ファイルの場所はこのブラウザにだけ覚える
import { idb } from './idb.js';
import { h } from './ui.js';

export const canLink = () => 'showOpenFilePicker' in window;
const fileKey = (pid, id) => `file:${pid}:${id}`, dirKey = (pid) => `dirs:${pid}`;

export const link = (pid, id, handle) => idb.set(fileKey(pid, id), handle);
export async function addFolder(pid) {
  const d = await window.showDirectoryPicker({ mode: 'read' });
  await idb.set(dirKey(pid), [...((await idb.get(dirKey(pid))) || []), d]);
  return d.name;
}
async function allowed(hd) {
  return (await hd.queryPermission({ mode: 'read' })) === 'granted' || (await hd.requestPermission({ mode: 'read' })) === 'granted';
}
async function search(dir, name, depth = 0) {
  try { return await dir.getFileHandle(name); } catch { /* ここには無い */ }
  if (depth >= 4) return null;
  for await (const e of dir.values()) {
    if (e.kind !== 'directory' || e.name.startsWith('.') || e.name === 'node_modules') continue;
    const f = await search(e, name, depth + 1);
    if (f) return f;
  }
  return null;
}
// 個別に選んだファイル → 登録したフォルダの中の同じ名前、の順に探す。無ければ null
export async function resolve(pid, ref) {
  const hd = await idb.get(fileKey(pid, ref.id));
  if (hd && (await allowed(hd))) { try { return await hd.getFile(); } catch { /* 移動・削除された */ } }
  for (const d of (await idb.get(dirKey(pid))) || []) {
    if (!(await allowed(d))) continue;
    const f = await search(d, ref.file);
    if (f) { await link(pid, ref.id, f); return f.getFile(); }
  }
  return null;
}
const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
export function show(panel, file, close) {
  const mime = MIME[file.name.split('.').pop().toLowerCase()];
  const url = mime && URL.createObjectURL(new Blob([file], { type: mime }));
  panel.replaceChildren(
    h('div.panel-head', {}, h('b', {}, file.name), h('button', { onclick: () => { if (url) URL.revokeObjectURL(url); close(); } }, '閉じる')),
    !url ? h('p.note', {}, 'この形式は、アプリの中では表示できません。元のアプリで開いてください。')
      : mime === 'application/pdf' ? h('iframe', { src: url, title: file.name }) : h('div.pic', {}, h('img', { src: url, alt: file.name })),
  );
}
