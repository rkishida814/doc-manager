// 差分の表示。段落ごとに計算して結果を覚えておき、変わった段落だけを計算し直す。
// 入力のたびには印の位置をずらすだけで、計算は手が止まってから行う
import { Plugin, PluginKey, Decoration, DecorationSet } from './vendor/pm.js';
import { tokenize, diffTokens } from '../src/core/text.js';

export const diffKey = new PluginKey('diff');

const FMT = new Set(['b', 'i', 'u', 's', 'sub', 'sup', 'font', 'size', 'color']); // 書式だけの変更も、差分として示す
const fmtOf = (n) => n.marks.filter((m) => FMT.has(m.type.name)).map((m) => `\u0001${m.type.name}${Object.values(m.attrs).join()}`).sort().join('');
const tokCache = new WeakMap();
function tokensOf(tb) { // 文字の並び → 語。from/to は段落の中の位置
  let t = tokCache.get(tb);
  if (t) return t;
  t = [];
  tb.forEach((n, off) => {
    if (n.isText) { let p = off; const f = fmtOf(n); for (const s of tokenize(n.text)) { t.push({ k: s + f, show: s, from: p, to: (p += s.length) }); } } else t.push({ k: `\u0000${n.type.name}${n.attrs.refs || ''}`, show: n.type.name === 'cite' ? '[文献]' : '↵', from: off, to: off + n.nodeSize });
  });
  tokCache.set(tb, t);
  return t;
}
function textblocks(node) {
  if (node.isTextblock) return [[node, 0]]; // [段落, ブロックの開始位置からのずれ]
  const out = [];
  node.descendants((n, p) => { if (n.isTextblock) { out.push([n, p + 1]); return false; } });
  return out;
}

const cache = new WeakMap(); // 新しいブロック → { base, specs }
function specsOf(node, base) {
  const c = cache.get(node);
  if (c && c.base === base) return c.specs;
  const specs = [];
  if (!node.eq(base)) {
    const A = textblocks(base), B = textblocks(node);
    B.forEach(([tb, at], i) => {
      const a = A[i] ? tokensOf(A[i][0]) : [], b = tokensOf(tb);
      const start = at + 1; // ブロックの開始位置から、段落の中身の先頭まで
      let bi = 0; // 新しい文の中で、ここまで進んだ語の数。消えた文字はこの位置に置く
      for (const [k, x, y] of diffTokens(a.map((t) => t.k), b.map((t) => t.k))) {
        if (k === '-') { specs.push({ del: a.slice(x, y).map((t) => t.show).join(''), at: start + (bi < b.length ? b[bi].from : tb.content.size) }); continue; }
        if (k === '+') {
          const last = specs[specs.length - 1], at = start + b[x].from;
          const same = last?.del !== undefined && last.at === at && last.del === b.slice(x, y).map((t) => t.show).join('');
          if (same) specs.pop(); // 文字が同じなら、書式だけの変更。消した文字は出さない
          specs.push({ from: at, to: start + b[y - 1].to, fmt: same });
        }
        bi = y;
      }
    });
    for (let i = B.length; i < A.length; i++) if (A[i][0].textContent) specs.push({ del: A[i][0].textContent, at: node.nodeSize - 1 });
  }
  cache.set(node, { base, specs });
  return specs;
}

const delEl = (text) => () => { const e = document.createElement('del'); e.textContent = text; e.contentEditable = 'false'; return e; };
const delBlock = (text) => () => { const e = document.createElement('div'); e.className = 'del-block'; e.contentEditable = 'false'; e.textContent = text || '（空の段落）'; return e; };

// ブロック 1 つ分の印
function decosOf(n, pos, b) {
  if (!b) return n.textContent.trim() || n.isAtom ? [Decoration.node(pos, pos + n.nodeSize, { class: 'ins-block' })] : [];
  return specsOf(n, b).map((q) => (q.del !== undefined
    ? Decoration.widget(pos + q.at, delEl(q.del), { side: -1, key: `d${q.at}:${q.del}`, ignoreSelection: true })
    : Decoration.inline(pos + q.from, pos + q.to, { class: q.fmt ? 'ins fmt' : 'ins' })));
}

// prev：前に計算したときの { of: 文書, set: 位置をずらした印 }。ブロックの並びが同じなら、変わったブロックの印だけを差し替える
export function computeDiff(doc, base, prev) {
  let quick = prev?.of && prev.of.childCount === doc.childCount;
  if (quick) for (let i = 0; i < doc.childCount && quick; i++) quick = doc.child(i) === prev.of.child(i) || doc.child(i).attrs.id === prev.of.child(i).attrs.id;
  let set = quick ? prev.set : null;
  const decos = [], changes = [];
  const old = new Map();
  base.forEach((n) => old.set(n.attrs.id, n));
  const now = new Set();
  doc.forEach((n) => now.add(n.attrs.id));
  const gone = new Map(); // 残っている直前のブロックの id → 消えたブロック
  let last = null;
  base.forEach((n) => { if (now.has(n.attrs.id)) last = n.attrs.id; else gone.set(last, [...(gone.get(last) || []), n]); });
  const putGone = (id, pos) => (gone.get(id) || []).forEach((n, i) => {
    const text = n.type.name === 'bibliography' ? '（文献リスト）' : n.type.name === 'pagebreak' ? '（改ページ）' : n.textContent;
    if (!text.trim()) return;
    changes.push(pos);
    if (!quick) decos.push(Decoration.widget(pos, delBlock(text), { side: -10 + i * 0.01, key: `g${n.attrs.id}:${text}`, ignoreSelection: true }));
  });
  putGone(null, 0);
  doc.forEach((n, pos, i) => {
    const b = old.get(n.attrs.id);
    if (!b) { if (n.textContent.trim() || n.isAtom) changes.push(pos); } else for (const q of specsOf(n, b)) { const at = pos + (q.at ?? q.from); if (changes[changes.length - 1] !== at) changes.push(at); }
    if (!quick) decos.push(...decosOf(n, pos, b));
    else if (n !== prev.of.child(i)) set = set.remove(set.find(pos, pos + n.nodeSize, (sp) => !sp.key?.startsWith('g'))).add(doc, decosOf(n, pos, b));
    putGone(n.attrs.id, pos + n.nodeSize);
  });
  return { of: doc, set: set || DecorationSet.create(doc, decos), changes };
}

export function diffPlugin() {
  return new Plugin({
    key: diffKey,
    state: {
      init: () => ({ base: null, set: DecorationSet.empty, changes: [] }),
      apply(tr, v, _, state) {
        const m = tr.getMeta(diffKey);
        if (m) {
          const base = 'base' in m ? m.base : v.base;
          return base ? { base, ...computeDiff(state.doc, base, 'base' in m ? null : v) } : { base: null, set: DecorationSet.empty, changes: [] };
        }
        return tr.docChanged && v.base ? { ...v, set: v.set.map(tr.mapping, tr.doc), changes: v.changes.map((p) => tr.mapping.map(p)) } : v;
      },
    },
    props: { decorations: (s) => diffKey.getState(s).set },
    view: () => {
      let timer;
      return {
        update(view, prev) {
          if (!diffKey.getState(view.state).base || prev.doc === view.state.doc) return;
          clearTimeout(timer);
          timer = setTimeout(() => { if (!view.isDestroyed && !view.composing) view.dispatch(view.state.tr.setMeta(diffKey, { again: true }).setMeta('addToHistory', false)); }, 250);
        },
        destroy: () => clearTimeout(timer),
      };
    },
  });
}
export const setBase = (view, base) => view.dispatch(view.state.tr.setMeta(diffKey, { base }).setMeta('addToHistory', false));
