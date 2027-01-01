// 参考資料のローカルパス解決（PC 名ごとの基準フォルダから実在ファイルを辿る）
import { existsSync, readdirSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';

export const normPc = (s) => String(s || '').trim().toLowerCase().replace(/\.local$/, '');

export function currentPc() {
  return process.env.DOC_MANAGER_PC || hostname() || '';
}

// 現在の PC に一致するフォルダ（完全一致 → PC 名未指定の順）を返す
export function dirsForPc(refDirs = [], pc = currentPc()) {
  const me = normPc(pc);
  const mine = [], any = [], other = [];
  for (const d of refDirs || []) {
    if (!d?.path) continue;
    const k = normPc(d.pc);
    if (!k) any.push(d);
    else if (me && k === me) mine.push(d);
    else other.push(d);
  }
  return { mine: [...mine, ...any], other };
}

function searchFile(dir, targetName, depth = 0) {
  const direct = path.join(dir, targetName);
  if (existsSync(direct)) return direct;
  if (depth >= 4) return null;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
    const hit = searchFile(path.join(dir, e.name), targetName, depth + 1);
    if (hit) return hit;
  }
  return null;
}

export function resolveRefPath(ref, dirs) {
  if (ref.url) return { kind: 'url', value: ref.url };
  if (!ref.file) return { kind: 'missing', value: '' };
  if (path.isAbsolute(ref.file) && existsSync(ref.file)) return { kind: 'file', value: ref.file };
  for (const d of dirs) {
    if (!existsSync(d.path)) continue;
    const hit = searchFile(d.path, ref.file);
    if (hit) return { kind: 'file', value: hit };
  }
  return { kind: 'missing', value: ref.file };
}

export function catPathOf(cats = [], cid) {
  const map = new Map((cats || []).map((c) => [c.id, c]));
  const names = [];
  for (let cur = map.get(cid); cur && names.length < 10; cur = map.get(cur.parent)) names.unshift(cur.name);
  return names.join(' / ');
}

export function formatRefsLocal(meta, pc = currentPc()) {
  const refs = meta.refs || [], refDirs = meta.refDirs || [];
  const { mine, other } = dirsForPc(refDirs, pc);
  const lines = [`この PC：${pc || '（不明）'}`];
  if (mine.length) {
    lines.push('登録フォルダ（この PC）：');
    for (const d of mine) lines.push(`  [${d.id}] ${d.path}${d.pc ? `（${d.pc}）` : '（全 PC 共通）'}${existsSync(d.path) ? '' : '　※フォルダが見つかりません'}`);
  } else {
    lines.push('登録フォルダ（この PC）：なし（doc refs add-dir "<フォルダパス>" またはアプリの「参考資料 → PC のパスを登録」で登録）');
  }
  if (other.length) {
    lines.push('ほかの PC の登録フォルダ：');
    for (const d of other) lines.push(`  [${d.id}] ${d.pc}：${d.path}`);
  }
  lines.push('');
  if (!refs.length) {
    lines.push('参考資料なし');
    return lines.join('\n');
  }
  lines.push('参考資料：');
  for (const r of refs) {
    const cat = catPathOf(meta.cats, r.cat);
    const label = `[${r.id}] ${r.name}${cat ? `（${cat}）` : ''}`;
    const res = resolveRefPath(r, mine);
    if (res.kind === 'url') lines.push(`  ${label}：${res.value}`);
    else if (res.kind === 'file') lines.push(`  ${label}：${res.value}`);
    else lines.push(`  ${label}：${res.value || '（未設定）'}（この PC 上で未検出）`);
  }
  return lines.join('\n');
}

export function formatRefsRemote(meta) {
  const refs = meta.refs || [], refDirs = meta.refDirs || [];
  const lines = [];
  if (refDirs.length) {
    lines.push('登録フォルダ（PC ごと）：');
    for (const d of refDirs) lines.push(`  [${d.id}] ${d.pc || '全 PC 共通'}：${d.path}`);
  }
  if (!refs.length) {
    lines.push('参考資料なし');
    return lines.join('\n');
  }
  lines.push('参考資料：');
  for (const r of refs) {
    const cat = catPathOf(meta.cats, r.cat);
    const label = `[${r.id}] ${r.name}${cat ? `（${cat}）` : ''}`;
    lines.push(`  ${label}：${r.url ? r.url : r.file || '（未設定）'}`);
  }
  return lines.join('\n');
}
