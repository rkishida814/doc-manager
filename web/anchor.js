// コメントの対象の文章を消して書き直しても、コメントが元の場所に残るようにする。
// 対象が消えた場所（または、消しながら書き直している範囲）を覚え、そこに書いた文章に同じコメントの印を付ける
import { Plugin, PluginKey, TextSelection, Decoration, DecorationSet } from './vendor/pm.js';
import { schema } from './schema.js';

export const anchorKey = new PluginKey('anchor');
const type = schema.marks.comment;

const cache = new WeakMap();
function idsIn(block) {
  let s = cache.get(block);
  if (!s) { s = new Set(); block.descendants((n) => { for (const m of n.marks) if (m.type === type) s.add(m.attrs.id); }); cache.set(block, s); }
  return s;
}
const idsOf = (doc) => { const s = new Set(); doc.forEach((b) => idsIn(b).forEach((id) => s.add(id))); return s; };
function rangesOf(doc) {
  const out = new Map();
  doc.descendants((n, pos) => { for (const m of n.marks) if (m.type === type) { const r = out.get(m.attrs.id); if (r) r.to = pos + n.nodeSize; else out.set(m.attrs.id, { from: pos, to: pos + n.nodeSize }); } });
  return out;
}
// 文字を消す操作か（印を外しただけのときは、消していない）
const removes = (tr) => tr.mapping.maps.some((m) => { let hit = false; m.forEach((a, b) => { if (b > a) hit = true; }); return hit; });
// 古い文書の from〜to に、消えた文字があるか
function cut(tr, { from, to }) {
  let hit = false;
  tr.mapping.maps.forEach((m, i) => {
    const back = tr.mapping.slice(0, i).invert();
    m.forEach((a, b) => { if (b > a && back.map(a, 1) < to && back.map(b, -1) > from) hit = true; });
  });
  return hit;
}

// spots: 前に保存した、対象の無いコメントの場所 [{ id, b: ブロックの id, o: ブロックの先頭からの位置 }]
export const anchorPlugin = (spots = []) => new Plugin({
  key: anchorKey,
  state: {
    init(_, { doc }) {
      const out = new Map(), live = idsOf(doc);
      for (const s of spots) {
        if (live.has(s.id)) continue;
        doc.forEach((n, pos) => { if (n.attrs.id === s.b) { const at = TextSelection.near(doc.resolve(Math.min(pos + Math.max(1, s.o), pos + n.nodeSize - 1)), -1).from; out.set(s.id, { from: at, to: at }); } });
      }
      return out;
    },
    apply(tr, old, before, after) {
      const meta = tr.getMeta(anchorKey), { from: cur } = tr.selection;
      if (meta?.drop) { const out = new Map(old); out.delete(meta.drop); return out; }
      if (!tr.docChanged) { // カーソルが離れたら、書き直しは終わり
        if (!tr.selectionSet || !old.size) return old;
        return new Map([...old].filter(([, r]) => r.from === r.to || (cur >= r.from && cur <= r.to)));
      }
      if (meta?.mark) return old;
      const undo = Boolean(tr.getMeta('history$')), whole = undo || Boolean(tr.getMeta('bulk')); // 取り消しや全体の入れ替えで入った文字は、書き直しではない
      const was = idsOf(before.doc), now = idsOf(after.doc), out = new Map();
      for (const [id, r] of old) {
        if (now.has(id) && (undo || !was.has(id))) continue; // 元の文章が戻った
        const from = tr.mapping.map(r.from, -1);
        out.set(id, { from, to: Math.max(from, tr.mapping.map(r.to, whole ? -1 : 1)) });
      }
      if (!was.size || !removes(tr)) return out;
      for (const [id, r] of rangesOf(before.doc)) {
        if (out.has(id) || !cut(tr, r)) continue;
        const from = tr.mapping.map(r.from, -1), to = Math.max(from, tr.mapping.map(r.to, 1));
        if (!now.has(id)) out.set(id, { from, to: whole || !after.doc.resolve(from).sameParent(after.doc.resolve(to)) ? from : to });
        else if (!whole && cur >= from && cur <= to) out.set(id, { from, to }); // 一部を残して書き直している
      }
      return out;
    },
  },
  props: {
    // 消した場所の目印。data-c は対象の文章と同じなので、クリックや移動も同じように働く
    decorations: (state) => (anchorKey.getState(state).size ? DecorationSet.create(state.doc, [...lostSpots(state)].map(([id, { from }]) => Decoration.widget(from, () => {
      const e = document.createElement('span');
      e.className = 'spot'; e.dataset.c = id; e.title = 'コメントの対象があった場所（文章は削除済み）';
      return e;
    }, { side: -1, key: `s${id}`, ignoreSelection: true }))) : null),
    handleDOMEvents: { compositionend: (view) => { setTimeout(() => { if (!view.isDestroyed) markAnchors(view); }, 60); return false; } },
  },
});

// 書き直した文章に印を付ける。日本語の変換中に付けると変換が切れるので、確定を待つ
export function markAnchors(view) {
  if (view.composing) return;
  const { state } = view, { tr } = state;
  for (const [id, { from, to }] of anchorKey.getState(state)) {
    let bare = false;
    if (to > from) state.doc.nodesBetween(from, to, (n) => { if (n.isInline && !n.marks.some((m) => m.type === type && m.attrs.id === id)) bare = true; });
    if (bare) tr.addMark(from, to, type.create({ id }));
  }
  if (tr.docChanged) view.dispatch(tr.setMeta(anchorKey, { mark: true }).setMeta('addToHistory', false));
}

// 対象の文章が無いコメントの、いまの場所
export function lostSpots(state) {
  const live = idsOf(state.doc), out = new Map();
  for (const [id, { from }] of anchorKey.getState(state)) {
    if (live.has(id)) continue;
    const $p = state.doc.resolve(from), pos = $p.depth ? $p.before(1) : from, n = state.doc.nodeAt(pos) || state.doc.lastChild;
    out.set(id, { from, b: n.attrs.id, o: from - pos });
  }
  return out;
}
