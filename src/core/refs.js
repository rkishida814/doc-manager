// 参考資料のローカルパス自動解決（手元の PC の AI がユーザー入力なしで図・PDF を自律的に辿る）
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

export function cleanPath(s) {
  return String(s || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}
export function parsePaths(text) {
  return [...new Set(String(text || '').split(/\r?\n/).map(cleanPath).filter(Boolean))];
}

const SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', '.cache', '.npm', '.pnpm-store', '.yarn',
  '.venv', 'venv', '__pycache__', 'Library', 'AppData', 'Application Data',
  'Applications', 'System', 'Windows', 'Program Files', 'Program Files (x86)',
  '.Trash', '$RECYCLE.BIN', 'System Volume Information', '.local', '.gemini',
]);

function cacheFile() {
  return path.join(homedir(), '.doc-manager', 'ref-cache.json');
}
function loadCache() {
  try { return JSON.parse(readFileSync(cacheFile(), 'utf8')); } catch { return {}; }
}
function saveCache(cache) {
  try {
    const f = cacheFile();
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, `${JSON.stringify(cache, null, 1)}\n`);
  } catch { /* 書けない環境ではキャッシュ省略 */ }
}

function searchDir(dir, targetName, { maxDepth = 5, deadline = Date.now() + 2000, hits = [], visited = new Set() } = {}, depth = 0) {
  if (Date.now() > deadline || hits.length >= 20) return hits;
  let real;
  try { real = path.resolve(dir); } catch { return hits; }
  if (visited.has(real)) return hits;
  visited.add(real);

  const direct = path.join(real, targetName);
  if (existsSync(direct)) {
    try { if (!statSync(direct).isDirectory()) hits.push(direct); } catch { /* ignore */ }
  }
  if (depth >= maxDepth) return hits;
  let entries;
  try { entries = readdirSync(real, { withFileTypes: true }); } catch { return hits; }
  for (const e of entries) {
    if (Date.now() > deadline || hits.length >= 20) break;
    if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    searchDir(path.join(real, e.name), targetName, { maxDepth, deadline, hits, visited }, depth + 1);
  }
  return hits;
}

// macOS の Spotlight（mdfind）で PC 全体から高速検索
function mdfindFile(targetName) {
  if (process.platform !== 'darwin' || /["\\]/.test(targetName)) return [];
  try {
    const out = execFileSync('mdfind', [`kMDItemFSName == "${targetName}"`], { encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split(/\r?\n/).map((s) => s.trim()).filter((p) => p && existsSync(p));
  } catch { return []; }
}

// 複数候補がある場合、プロジェクト名・作業ディレクトリ近傍・新しい更新日時を優先して順位付けする
function rankCandidates(paths, { hints = [], cwd = '' } = {}) {
  const keys = hints.map((s) => String(s || '').toLowerCase()).filter((s) => s.length >= 2);
  const score = (p) => {
    const low = p.toLowerCase();
    let s = 0;
    if (cwd && p.startsWith(cwd)) s += 50;
    for (const k of keys) if (low.includes(k)) s += 30;
    if (low.includes('trash') || low.includes('recycle')) s -= 100;
    let mtime = 0;
    try { mtime = statSync(p).mtimeMs; } catch { /* ignore */ }
    return [s, mtime];
  };
  return [...new Set(paths)].sort((a, b) => {
    const [sa, ma] = score(a), [sb, mb] = score(b);
    return sb !== sa ? sb - sa : mb - ma;
  });
}

// PC 全体からユーザーの手入力なしで同名ファイルを自動探索する
export function autoSearchFile(targetName, { cwd = process.cwd(), hints = [], roots = null, disableMdfind = false } = {}) {
  if (!targetName || path.isAbsolute(targetName)) return [];
  const deadline = Date.now() + 2500;
  const hits = [], visited = new Set();

  // 1. 指定ルートまたは作業フォルダ近傍（親フォルダ含む）を優先探索
  const baseRoots = roots || [
    cwd,
    path.dirname(cwd),
    ...['Desktop', 'Documents', 'Downloads', 'OneDrive', 'Dropbox', 'Google Drive'].map((d) => path.join(homedir(), d)),
    homedir(),
  ];
  for (const r of baseRoots) {
    if (!r || !existsSync(r)) continue;
    const isHome = path.resolve(r) === path.resolve(homedir());
    searchDir(r, targetName, { maxDepth: isHome ? 3 : 5, deadline, hits, visited });
    if (hits.length && !isHome) break;
  }

  // 2. macOS なら Spotlight でも補完
  if (!hits.length && !disableMdfind) hits.push(...mdfindFile(targetName));

  return rankCandidates(hits, { hints, cwd });
}

// ファイル個別パス → キャッシュ → 登録フォルダ → PC 自動探索 の順で実在パスを解決する
export function resolveRefPath(ref, refDirs = [], opts = {}) {
  if (ref.url) return { kind: 'url', value: ref.url, alts: [] };

  // 1. 明示登録されたファイルごとのパス（複数 PC 分から実在する側を自動選択）
  const own = [...(Array.isArray(ref.paths) ? ref.paths : []), ...(ref.path ? [ref.path] : [])].map(cleanPath).filter(Boolean);
  for (const p of own) {
    if (!existsSync(p)) continue;
    try {
      if (statSync(p).isDirectory()) {
        const hits = ref.file ? searchDir(p, ref.file, { maxDepth: 4 }) : [];
        if (hits.length) return { kind: 'file', value: hits[0], alts: hits.slice(1) };
        continue;
      }
      return { kind: 'file', value: p, alts: [] };
    } catch { /* ignore */ }
  }
  if (ref.file && path.isAbsolute(ref.file) && existsSync(ref.file)) return { kind: 'file', value: ref.file, alts: [] };

  // 2. この PC のローカルキャッシュ
  const cacheKey = opts.cacheKey ? `${opts.cacheKey}:${ref.id}:${ref.file || ''}` : '';
  const cache = opts.cache || null;
  if (cacheKey && cache?.[cacheKey] && existsSync(cache[cacheKey])) {
    return { kind: 'file', value: cache[cacheKey], alts: [] };
  }

  // 3. 登録済み共通フォルダ
  for (const d of refDirs || []) {
    const dir = cleanPath(d?.path);
    if (!dir || !existsSync(dir)) continue;
    const hits = ref.file ? searchDir(dir, ref.file, { maxDepth: 4 }) : [];
    if (hits.length) {
      if (cacheKey && cache) cache[cacheKey] = hits[0];
      return { kind: 'file', value: hits[0], alts: hits.slice(1) };
    }
  }

  // 4. 手入力ゼロの PC 自動探索
  if (ref.file && opts.autoSearch !== false) {
    const found = autoSearchFile(ref.file, opts);
    if (found.length) {
      if (cacheKey && cache) cache[cacheKey] = found[0];
      return { kind: 'file', value: found[0], alts: found.slice(1, 5), auto: true };
    }
  }

  return { kind: 'missing', value: own[0] || ref.file || '', alts: [] };
}

export function catPathOf(cats = [], cid) {
  const map = new Map((cats || []).map((c) => [c.id, c]));
  const names = [];
  for (let cur = map.get(cid); cur && names.length < 10; cur = map.get(cur.parent)) names.unshift(cur.name);
  return names.join(' / ');
}

export function formatRefsLocal(meta, { cwd = process.cwd(), projectDir = process.cwd(), roots = null, disableMdfind = false } = {}) {
  const refs = meta.refs || [], refDirs = meta.refDirs || [];
  if (!refs.length && !refDirs.length) return '参考資料なし';
  const cache = loadCache(), before = JSON.stringify(cache);
  const hints = [meta.title, path.basename(projectDir)].filter(Boolean);
  const lines = [];
  if (refs.length) {
    lines.push('参考資料：');
    for (const r of refs) {
      const cat = catPathOf(meta.cats, r.cat);
      const label = `[${r.id}] ${r.name}${cat ? `（${cat}）` : ''}`;
      const res = resolveRefPath(r, refDirs, { cwd, hints, roots, disableMdfind, cache, cacheKey: path.resolve(projectDir) });
      if (res.kind === 'url' || res.kind === 'file') {
        lines.push(`  ${label}：${res.value}${res.auto ? '（自動検出）' : ''}`);
        if (res.alts?.length) lines.push(`    他候補：${res.alts.join(' / ')}`);
      } else {
        lines.push(`  ${label}：${res.value || '（未設定）'}（この PC 上で未検出）`);
      }
    }
  }
  if (JSON.stringify(cache) !== before) saveCache(cache);
  if (refDirs.length) {
    if (lines.length) lines.push('');
    lines.push('登録フォルダ：');
    for (const d of refDirs) {
      const dir = cleanPath(d.path);
      lines.push(`  [${d.id}] ${dir}${existsSync(dir) ? '' : '（この PC には存在せず）'}`);
    }
  }
  return lines.join('\n');
}

export function formatRefsRemote(meta) {
  const refs = meta.refs || [], refDirs = meta.refDirs || [];
  if (!refs.length && !refDirs.length) return '参考資料なし';
  const lines = [];
  if (refs.length) {
    lines.push('参考資料：');
    for (const r of refs) {
      const cat = catPathOf(meta.cats, r.cat);
      const label = `[${r.id}] ${r.name}${cat ? `（${cat}）` : ''}`;
      const own = [...(Array.isArray(r.paths) ? r.paths : []), ...(r.path ? [r.path] : [])].filter(Boolean);
      const where = r.url || (own.length ? `${r.file || ''}（パス：${own.join(' / ')}）` : r.file || '（未設定）');
      lines.push(`  ${label}：${where}`);
    }
  }
  if (refDirs.length) {
    if (lines.length) lines.push('');
    lines.push('登録フォルダ：');
    for (const d of refDirs) lines.push(`  [${d.id}] ${d.path}`);
  }
  return lines.join('\n');
}
