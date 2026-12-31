// 段落書式。外側から順に上書きする：文書全体 → 見出し以下の範囲（外側の見出しから） → レイアウトレベル（見出しの行だけ） → その段落
import { Plugin, PluginKey, Decoration, DecorationSet } from './vendor/pm.js';
import { depthOf } from '../src/core/blocks.js';

// 文書全体の既定値。字下げと左右のインデントは文字数、段落前後は行数（1 行 = 12 pt）、行間は行の倍数
export const STYLE = { latin: 'Times New Roman', ja: 'MS Mincho', size: 10.5, align: 'justify', left: 0, right: 0, first: 1.35, before: 0, after: 0.5, line: 2 };
// レイアウトレベルの既定値（決めていない項目は、範囲や文書全体の値になる）
export const LEVEL_STYLE = { b: 1, i: 0, first: 0, align: 'left' };
// 表のセルの中の段落
export const CELL = { align: 'left', left: 0, right: 0, first: 0, before: 0, after: 0, line: 1 };
// 文献リスト。番号のあとの文字と、2 行目以降の始まりをそろえる（Mendeley Cite の設定と同じ幅）
export const BIB = { align: 'left', left: 3.05, first: -3.05 };
export const hasFmt = (n) => n.isTextblock || n.type.name === 'bibliography';
export const ALIGNS = [['left', '左揃え'], ['center', '中央揃え'], ['right', '右揃え'], ['justify', '両端揃え']];

const KEYS = ['latin', 'ja', 'size', 'align', 'left', 'right', 'first', 'before', 'after', 'line', 'b', 'i'];
const MIN = { size: 4, line: 0.1, first: -100 };
const clean = (k, v) => {
  if (k === 'align') return ALIGNS.some((a) => a[0] === v) ? v : undefined;
  if (k === 'latin' || k === 'ja') return /^[\w -]+$/.test(v) ? v : undefined;
  const n = Math.round(parseFloat(v) * 100) / 100;
  return Number.isFinite(n) ? Math.max(MIN[k] ?? 0, Math.min(100, n)) : undefined;
};
export function cleanFmt(o) {
  const out = {};
  for (const k of KEYS) { const v = o[k] === undefined || o[k] === null || o[k] === '' ? undefined : clean(k, String(o[k])); if (v !== undefined) out[k] = v; }
  return out;
}
// 本文ファイルでの書き方：data-fmt="first:0;line:1.5"
export const parseFmt = (s) => (s ? cleanFmt(Object.fromEntries(s.split(';').map((x) => { const i = x.indexOf(':'); return [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }))) : {});
export const strFmt = (o) => { const c = cleanFmt(o); return Object.keys(c).map((k) => `${k}:${c[k]}`).join(';') || null; };
export const styleOf = (s) => ({ ...STYLE, ...s });
// ref と違う項目だけ
export const diffFmt = (o, ref) => Object.fromEntries(KEYS.filter((k) => o[k] !== undefined && o[k] !== ref[k]).map((k) => [k, o[k]]));
export const levelStyle = (levels, lv) => ({ ...LEVEL_STYLE, ...levels.find((l) => l.id === lv)?.style });
export const ownOf = (n) => ({ ...parseFmt(n.attrs.fmt), ...(n.attrs.align ? { align: n.attrs.align } : {}) });

// ブロックを順にたどり、効いている書式を渡す。cb(node, pos, own = 文書全体から変わる分, outer = そのブロック個別の設定を除いた分)
export function eachFormat(doc, levels, cb) {
  let stack = []; // いま入っている見出し [{ depth, fmt }]
  doc.forEach((n, pos) => {
    const head = n.type.name === 'heading';
    if (head) {
      const depth = depthOf(levels, n.attrs.lv);
      stack = stack.filter((s) => s.depth < depth);
      stack.push({ depth, fmt: parseFmt(n.attrs.scope) });
    }
    const outer = Object.assign({}, ...stack.map((s) => s.fmt), head ? levelStyle(levels, n.attrs.lv) : n.type.name === 'bibliography' ? BIB : null);
    cb(n, pos, hasFmt(n) ? { ...outer, ...ownOf(n) } : outer, outer);
  });
}
// 位置 pos を含む見出し（外側から順）と、それぞれの範囲
export function sectionsAt(doc, levels, pos) {
  let stack = [];
  const all = [];
  doc.forEach((n, p) => {
    if (n.type.name !== 'heading') return;
    const depth = depthOf(levels, n.attrs.lv);
    for (const s of all) if (s.depth >= depth) s.to ??= p;
    if (p > pos) return;
    const s = { node: n, pos: p, depth, to: null };
    stack = [...stack.filter((x) => x.depth < depth), s];
    all.push(s);
  });
  return stack.map((s) => ({ ...s, to: s.to ?? doc.content.size }));
}

// 画面には CSS の変数として渡す（style.css の段落と見出しの規則が使う）
export function cssVars(o, fontCSS, base) {
  const out = [];
  for (const k of ['size', 'left', 'right', 'first', 'before', 'after', 'line', 'align']) if (o[k] !== undefined) out.push(`--${k}:${o[k]}`);
  if (fontCSS && (o.latin || o.ja)) out.push(`--font:${fontCSS(o.latin || base.latin, o.ja || base.ja)},serif`);
  if (o.b !== undefined) out.push(`--b:${o.b ? 700 : 400}`);
  if (o.i !== undefined) out.push(`--i:${o.i ? 'italic' : 'normal'}`);
  return out.join(';');
}

export const formatKey = new PluginKey('format');
// format() → { style, levels }。文字を打つだけなら位置をずらすだけで、並びや書式が変わったときに作り直す
export function formatPlugin(format, fontCSS) {
  const make = (doc) => {
    const { style, levels } = format(), out = [];
    eachFormat(doc, levels, (n, pos, own) => {
      const css = cssVars(own, fontCSS, style), a = css ? { style: css } : {};
      if (n.type.name === 'heading') a['data-level'] = levels.find((l) => l.id === n.attrs.lv)?.name || '見出し';
      if (Object.keys(a).length) out.push(Decoration.node(pos, pos + n.nodeSize, a));
    });
    return DecorationSet.create(doc, out);
  };
  const same = (a, b) => {
    if (a.childCount !== b.childCount) return false;
    for (let i = 0; i < a.childCount; i++) { const x = a.child(i), y = b.child(i); if (x !== y && (x.type !== y.type || x.attrs !== y.attrs)) return false; }
    return true;
  };
  return new Plugin({
    key: formatKey,
    state: {
      init: (_, s) => make(s.doc),
      apply: (tr, set, old, s) => (tr.getMeta(formatKey) || (tr.docChanged && !same(old.doc, s.doc)) ? make(s.doc) : tr.docChanged ? set.map(tr.mapping, tr.doc) : set),
    },
    props: { decorations: (s) => formatKey.getState(s) },
  });
}
export const refresh = (view) => view.dispatch(view.state.tr.setMeta(formatKey, true).setMeta('addToHistory', false));
