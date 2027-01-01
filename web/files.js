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
let closeLast = null;
export async function show(panel, file, close) {
  closeLast?.();
  closeLast = null;
  const ext = file.name.split('.').pop().toLowerCase(), mime = MIME[ext], office = /^(pptx|docx)$/.test(ext);
  const url = mime && URL.createObjectURL(new Blob([file], { type: mime })), info = h('small'), body = office ? h('div.office') : null;
  const done = () => { if (url) URL.revokeObjectURL(url); closeLast = null; close(); };
  panel.replaceChildren(
    h('div.panel-head', {}, h('b', {}, file.name), info, h('button', { onclick: () => { closeLast?.(); done(); } }, '閉じる')),
    body || (!url ? h('p.note', {}, /^(ppt|doc)$/.test(ext) ? '古い形式（.ppt・.doc）の表示は非対応。.pptx・.docx か PDF で保存し直したファイルを登録してください。' : 'アプリ内表示に未対応の形式。対応するアプリで開いてください。')
      : mime === 'application/pdf' ? h('iframe', { src: url, title: file.name }) : h('div.pic', {}, h('img', { src: url, alt: file.name }))),
  );
  if (!office) return;
  info.textContent = '読み込み中…';
  let v = null, gone = false, text = '';
  closeLast = () => { gone = true; v?.close(); };
  const draw = (notes = []) => { if (text) { info.textContent = `${text}${notes.length ? '（一部再現不可）' : ''}`; info.title = notes.map(([k, n]) => `${k}：${n}`).join('\n'); } };
  let notes = [];
  try {
    const { showOffice } = await import('./office.js');
    if (gone) return;
    v = await showOffice(body, file, (l) => { notes = l; draw(l); });
    if (gone) { v.close(); return; }
    text = `${v.count} ${v.unit}`;
    draw(notes);
  } catch (e) { if (!gone) { info.textContent = ''; body.replaceWith(h('p.note', { style: 'padding:12px' }, `表示できません：${e.message}`)); } }
}
