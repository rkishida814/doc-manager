// 原稿ファイルの形式：1 行 = 1 ブロック（段落・見出し・表・文献リスト）の HTML。行ごとに変わらない id を持つ。
// Git の差分・同時編集の統合・AI の部分読み書きが、すべてこの「1 行 = 1 ブロック」に乗る
import { tokenize, insertedUnits } from './text.js';

// レイアウトレベル。段数・名前・書式はプロジェクトごとに自由（project.json の levels。並びの順が深さ）。これは、まだ決めていないときの初期値
export const DEFAULT_LEVELS = [
  { id: 't', name: 'タイトル', style: { b: 1, size: 14, after: 1 } }, { id: 'l1', name: 'セクション', style: { b: 1 } }, { id: 'l2', name: 'サブセクション', style: { b: 1, i: 1 } },
];
// 本文ファイルでの見出しの書き方。初期値の id は h1〜h4、自分で追加したレベルは <h5 data-lv="id">
const TAG_LV = { h1: 't', h2: 'l1', h3: 'l2', h4: 'l3' };
export const tagOfLevel = (lv) => Object.keys(TAG_LV).find((k) => TAG_LV[k] === lv) || 'h5';
export const levelOfTag = (tag, dataLv) => (tag === 'h5' ? dataLv || 'l3' : TAG_LV[tag] || null);
export const levelOfBlock = (b) => levelOfTag(b.tag, b.val.match(/^<h5[^>]*\sdata-lv="([\w-]+)"/)?.[1]);
export const depthOf = (levels, lv) => { const i = levels.findIndex((l) => l.id === lv); return i < 0 ? levels.length : i; };
// texts は、レベルを決める前の版で書かれた 4 段目の見出しが残っているかを調べるために使う
export const levelsOf = (meta, texts) => meta.levels || (texts.some((t) => /^<h4[ >]/m.test(t)) ? [...DEFAULT_LEVELS, { id: 'l3', name: '見出し 3', style: { b: 0, i: 1 } }] : DEFAULT_LEVELS);

export const newId = (p = 'b') => p + Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => (x % 36).toString(36)).join('');

export function splitBlocks(text) {
  return (text || '').split('\n').filter((l) => l.trim()).map((line) => {
    const m = line.match(/^<(\w+)[^>]*?\sid="([^"]+)"/);
    return { id: m ? m[2] : line, tag: m ? m[1] : '', val: line };
  });
}
export const joinBlocks = (blocks) => blocks.map((b) => b.val).join('\n') + '\n';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0', '#39': "'" };
export const unescapeHTML = (s) => s.replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, k) => ENT[k]);
export const escapeHTML = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const plainOf = (line) => unescapeHTML(line.replace(/<\/(p|td|th|tr)>/g, ' ').replace(/<br[^>]*>/g, ' ').replace(/<[^>]*>/g, '')).trim();

const order = (list, has) => list.filter((x) => has.has(x.id)).map((x) => x.id).join('\n');

// 3 者の統合。items は {id, val}。both(b, m, t) は両方が変えたときに残すものの配列を返す
export function merge3(base, mine, theirs, both) {
  const B = new Map(base.map((x) => [x.id, x])), M = new Map(mine.map((x) => [x.id, x])), T = new Map(theirs.map((x) => [x.id, x]));
  // 自分が並べ替えていなければ、相手の並びを土台にする
  const flip = order(mine, B) === order(base, M);
  const [P, Q, p, q] = flip ? [theirs, mine, T, M] : [mine, theirs, M, T];
  const out = [];
  for (const x of P) {
    const b = B.get(x.id), y = q.get(x.id);
    if (!y) { if (!b || b.val !== x.val) out.push(x); continue; } // 片方が消し、もう片方が直した行は残す
    if (y.val === x.val || (b && y.val === b.val)) out.push(x);
    else if (b && x.val === b.val) out.push(y);
    else out.push(...(flip ? both(b, y, x) : both(b, x, y)));
  }
  Q.forEach((y, i) => {
    if (p.has(y.id)) return;
    const b = B.get(y.id);
    if (b && b.val === y.val) return; // もう片方が消した
    let at = 0;
    for (let k = i - 1; k >= 0; k--) {
      const j = out.findIndex((o) => o.id === Q[k].id);
      if (j >= 0) { at = j + 1; break; }
    }
    out.splice(at, 0, y);
  });
  return out;
}

// 前の版との間で増えた文章の量
export function writtenUnits(oldText, newText) {
  const old = new Map(splitBlocks(oldText).map((b) => [b.id, b.val]));
  let n = 0;
  for (const b of splitBlocks(newText)) {
    const o = old.get(b.id);
    if (o !== b.val) n += insertedUnits(o ? plainOf(o) : '', plainOf(b.val));
  }
  return n;
}

// 別に作られた原稿（Word から読み込んだものなど）に、元の原稿の id を割り当てる。これで段落ごとの差分が出せる
export function alignIds(oldBlocks, newBlocks) {
  const key = (b) => (b.tag === 'hr' ? '\f' : plainOf(b.val)), O = oldBlocks.map(key), N = newBlocks.map(key);
  const ids = new Array(N.length).fill(null);
  const n = O.length, m = N.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = O[i] === N[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const gap = (i0, i1, j0, j1) => { // 一致した段落に挟まれた所は、似ているものどうしを順に対応させる
    let i = i0;
    for (let j = j0; j < j1; j++) {
      let best = -1, score = 0.4;
      for (let k = i; k < i1; k++) { const s = similar(O[k], N[j]); if (s > score) { score = s; best = k; } }
      if (best >= 0) { ids[j] = oldBlocks[best].id; i = best + 1; }
    }
  };
  let i = 0, j = 0, gi = 0, gj = 0;
  while (i < n && j < m) {
    if (O[i] === N[j]) { gap(gi, i, gj, j); ids[j] = oldBlocks[i].id; gi = ++i; gj = ++j; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  gap(gi, n, gj, m);
  return newBlocks.map((b, k) => (ids[k] ? { ...b, id: ids[k], val: b.val.replace(/(\sid=")[^"]+/, `$1${ids[k]}`) } : b));
}
function similar(a, b) {
  const x = tokenize(a).filter((t) => t.trim()), y = tokenize(b).filter((t) => t.trim());
  if (!x.length || !y.length) return 0;
  const c = new Map();
  for (const t of x) c.set(t, (c.get(t) || 0) + 1);
  let k = 0;
  for (const t of y) { const v = c.get(t); if (v) { k++; c.set(t, v - 1); } }
  return (2 * k) / (x.length + y.length);
}

// 1 行に 1 件の JSON。Git の差分と統合が件ごとになる
export const toLines = (list) => (list.length ? `[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]\n` : '[]\n');
export const parseJSON = (text, fallback) => (text && text.trim() ? JSON.parse(text) : fallback);
// 投稿者の表示名。AI の投稿には、モデル名を添える
export const nameOf = (m) => (m.model ? `${m.author}（${m.model}）` : m.author);
