// 編集の本体（ProseMirror）。原稿 1 つにつき 1 つ作る
import { EditorState, EditorView, TextSelection, Plugin, Decoration, DecorationSet, history, undo, redo, keymap, baseKeymap, toggleMark, chainCommands, newlineInCode, createParagraphNear, liftEmptyBlock, splitBlockAs } from './vendor/pm.js';
import { schema, parseDoc, fontCSS } from './schema.js';
import { formatPlugin } from './format.js';
import { diffPlugin } from './diff.js';
import { anchorPlugin, anchorKey, markAnchors, lostSpots } from './anchor.js';
import { newId, depthOf } from '../src/core/blocks.js';
import { citeText, refText } from './cite.js';

// 段落を割ったり貼り付けたりしてできた、id の無い・重なったブロックに新しい id を付ける
const idPlugin = new Plugin({
  appendTransaction(trs, _, state) {
    if (!trs.some((t) => t.docChanged)) return null;
    const seen = new Map(), fix = [];
    state.doc.forEach((n, pos) => {
      const id = n.attrs.id;
      if (!id) fix.push([pos, n]);
      else if (!seen.has(id)) seen.set(id, [pos, n]);
      else if (!seen.get(id)[1].content.size) { fix.push(seen.get(id)); seen.set(id, [pos, n]); } // 行頭で改行したときは、中身のある方が元の id を持つ
      else fix.push([pos, n]);
    });
    if (!fix.length) return null;
    const tr = state.tr;
    for (const [pos, n] of fix) tr.setNodeMarkup(pos, null, { ...n.attrs, id: newId(), ...(n.attrs.id && n.attrs.scope ? { scope: null } : {}) }); // 見出しを割ったとき、範囲の書式は 1 つにだけ残す
    return tr;
  },
});

// カーソルのある段落は、描画の省略（style.css の content-visibility）から外す。省略したままだと、改行の直後に打った文字の前へカーソルが戻る
const herePlugin = new Plugin({
  props: {
    decorations: ({ doc, selection: { $from } }) => ($from.depth ? DecorationSet.create(doc, [Decoration.node($from.before(1), $from.after(1), { class: 'here' })]) : null),
  },
});

const citeCache = new WeakMap();
const citesIn = (block) => {
  let c = citeCache.get(block);
  if (!c) { c = []; block.descendants((n) => { if (n.type.name === 'cite') c.push(...n.attrs.refs.split(',')); }); citeCache.set(block, c); }
  return c;
};
export function citeOrder(doc) { // 文献の番号は、本文に出てくる順
  const m = new Map();
  doc.forEach((b) => { for (const r of citesIn(b)) if (!m.has(r)) m.set(r, m.size + 1); });
  return m;
}

// 選択範囲の段落を、レイアウトレベル lv の見出しにする（null なら本文）。表の中は変えない
// 1 つの段落のレベルを変える。lv が null なら本文
export function levelAt(tr, pos, n, lv) {
  const { id, align, fmt, scope = null } = n.attrs;
  return tr.setNodeMarkup(pos, schema.nodes[lv === null ? 'paragraph' : 'heading'], lv === null ? { id, align, fmt } : { id, align, fmt, scope, lv });
}
export const setLevel = (lv) => (state, dispatch) => {
  const { tr } = state, { from, to } = state.selection;
  state.doc.nodesBetween(from, to, (n, pos) => {
    if (n.isTextblock) levelAt(tr, pos, n, lv);
    return false;
  });
  dispatch?.(tr);
  return true;
};
// 改ページをカーソルの位置に入れる。段落の途中なら、そこで段落を分ける。表の中では使えない
export const insertBreak = (state, dispatch) => {
  const { tr } = state, hr = schema.nodes.pagebreak.create({ id: newId() });
  if (!tr.selection.empty && !tr.selection.node) tr.deleteSelection();
  const { $from, node } = tr.selection;
  if ($from.depth > 1 || (!node && !$from.parent.isTextblock)) return false;
  let at = node && !$from.depth ? tr.selection.to : $from.depth ? $from.before(1) : $from.pos;
  if ($from.depth && $from.parentOffset > 0) {
    if ($from.parentOffset < $from.parent.content.size) tr.split($from.pos);
    at = tr.doc.resolve($from.pos).after(1);
  }
  tr.insert(at, hr);
  const next = at + hr.nodeSize;
  if (!tr.doc.nodeAt(next)) tr.insert(next, schema.nodes.paragraph.create({ id: newId() }));
  dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(next))).scrollIntoView());
  return true;
};
// 段落の先頭での Backspace、末尾での Delete は、隣の改ページだけを消す
const eatBreak = (dir) => (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.depth !== 1 || $from.parentOffset !== (dir < 0 ? 0 : $from.parent.content.size)) return false;
  const pos = dir < 0 ? $from.before(1) : $from.after(1), n = dir < 0 ? state.doc.resolve(pos).nodeBefore : state.doc.nodeAt(pos);
  if (n?.type.name !== 'pagebreak') return false;
  dispatch?.(state.tr.delete(dir < 0 ? pos - 1 : pos, dir < 0 ? pos : pos + 1).scrollIntoView());
  return true;
};
// 段落の終わりで改行したとき、次の段落に書式を引き継ぐ
const enter = chainCommands(newlineInCode, createParagraphNear, liftEmptyBlock, splitBlockAs((n, atEnd) => (atEnd && n.type.name === 'paragraph' ? { type: n.type, attrs: { ...n.attrs, id: null } } : null)));

export class Editor {
  // host: { library(): Map, format(): { style, levels }, onChange(editor), onSelect(editor), editable(): bool, spots(): 対象の無いコメントの場所, keys }
  constructor(mount, text, host) {
    this.host = host;
    this.cites = new Set();
    this.bibs = new Set();
    this.order = new Map();
    const M = schema.marks;
    const keys = {
      'Mod-z': undo, 'Mod-Shift-z': redo, 'Mod-y': redo, 'Mod-b': toggleMark(M.b), 'Mod-i': toggleMark(M.i), 'Mod-u': toggleMark(M.u),
      'Mod-,': toggleMark(M.sub), 'Mod-.': toggleMark(M.sup),
      'Shift-Enter': (s, d) => { d?.(s.tr.replaceSelectionWith(schema.nodes.br.create()).scrollIntoView()); return true; },
      Enter: enter, 'Mod-Enter': insertBreak, Backspace: eatBreak(-1), Delete: eatBreak(1), 'Mod-Alt-0': setLevel(null),
      ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => [`Mod-Alt-${k}`, (s, d) => { const l = host.format().levels[k - 1]; return l ? setLevel(l.id)(s, d) : false; }])),
      ...host.keys,
    };
    this.view = new EditorView(mount, {
      state: EditorState.create({ doc: parseDoc(text), plugins: [history(), keymap(keys), keymap(baseKeymap), idPlugin, herePlugin, formatPlugin(() => host.format(), fontCSS), diffPlugin(), anchorPlugin(host.spots?.())] }),
      editable: () => host.editable(),
      attributes: { spellcheck: 'false' },
      nodeViews: { cite: (n) => this.citeView(n), bibliography: () => this.bibView() },
      dispatchTransaction: (tr) => {
        const before = this.view.state;
        this.view.updateState(before.apply(tr));
        if (tr.docChanged) markAnchors(this.view);
        if (tr.docChanged) for (const r of this.tracked) { r.from = tr.mapping.map(r.from, 1); r.to = Math.max(r.from, tr.mapping.map(r.to, -1)); }
        if (tr.docChanged) { this.renumber(); host.onChange?.(this); }
        if (tr.docChanged || !before.selection.eq(this.view.state.selection)) host.onSelect?.(this);
      },
    });
    this.renumber(true);
  }
  get doc() { return this.view.state.doc; }
  tracked = new Set(); // 本文が変わっても追いかける範囲（書いている途中のコメントの対象）
  track(from, to) { const r = { from, to }; this.tracked.add(r); return r; }

  citeView(node) {
    const dom = document.createElement('cite');
    const v = { dom, node, ignoreMutation: () => true, update: (n) => { if (n.type !== node.type) return false; v.node = n; this.drawCite(v); return true; }, destroy: () => this.cites.delete(v) };
    this.cites.add(v);
    this.drawCite(v);
    return v;
  }
  drawCite(v) {
    const ids = v.node.attrs.refs.split(',');
    const t = citeText(ids.map((r) => this.order.get(r) || 0));
    if (v.dom.textContent !== t) v.dom.textContent = t;
  }
  bibView() {
    const dom = document.createElement('div');
    dom.className = 'bib';
    const v = { dom, ignoreMutation: () => true, destroy: () => this.bibs.delete(v) };
    this.bibs.add(v);
    this.drawBib(v);
    return v;
  }
  drawBib(v) {
    const lib = this.host.library();
    v.dom.replaceChildren(...[...this.order].map(([id, n]) => { const p = document.createElement('p'), no = document.createElement('span'); no.className = 'no'; no.textContent = `[${n}] `; p.append(no, refText(lib.get(id))); return p; }));
    if (!this.order.size) v.dom.textContent = '（文献リスト：引用なし）';
  }
  renumber(force) {
    const o = citeOrder(this.doc);
    if (!force && o.size === this.order.size && [...o.keys()].every((k) => this.order.get(k) === o.get(k))) return;
    this.order = o;
    this.cites.forEach((v) => this.drawCite(v));
    this.bibs.forEach((v) => this.drawBib(v));
  }

  // 本文を入れ替える。変わった範囲だけを差し替えるので、カーソルと取り消しの履歴が残る
  replace(text, undoable = true) {
    const next = parseDoc(text), cur = this.doc;
    const a = cur.content.findDiffStart(next.content);
    if (a === null) return;
    let { a: ea, b: eb } = cur.content.findDiffEnd(next.content);
    const over = a - Math.min(ea, eb);
    if (over > 0) { ea += over; eb += over; }
    const tr = this.view.state.tr.replace(a, ea, next.slice(a, eb));
    // 途中で切った置き換えが、ブロックの作りを変えてしまう場合は、全体を入れ替える
    this.view.dispatch((tr.doc.eq(next) ? tr : this.view.state.tr.replaceWith(0, cur.content.size, next.content)).setMeta('addToHistory', undoable).setMeta('bulk', true));
  }
  headings() {
    const out = [], { levels } = this.host.format();
    this.doc.forEach((n, pos) => { if (n.type.name === 'heading') out.push({ pos, id: n.attrs.id, lv: n.attrs.lv, depth: depthOf(levels, n.attrs.lv), text: n.textContent || '（空の見出し）' }); });
    return out;
  }
  // 印（コメント・紐付け）の付いた範囲
  marksOf(name) {
    const out = new Map();
    this.doc.descendants((n, pos) => {
      if (!n.isInline) return;
      for (const m of n.marks) if (m.type.name === name) { const r = out.get(m.attrs.id); if (r) r.to = pos + n.nodeSize; else out.set(m.attrs.id, { from: pos, to: pos + n.nodeSize }); }
    });
    return out;
  }
  lostSpots() { return lostSpots(this.view.state); } // 対象の文章が無いコメントの場所
  removeMark(name, id) {
    const tr = this.view.state.tr;
    this.doc.descendants((n, pos) => { for (const m of n.marks) if (m.type.name === name && m.attrs.id === id) tr.removeMark(pos, pos + n.nodeSize, m); });
    if (name === 'comment') tr.setMeta(anchorKey, { drop: id });
    this.view.dispatch(tr);
  }
  addMark(name, id, from, to) { this.view.dispatch(this.view.state.tr.addMark(from, to, schema.marks[name].create({ id }))); }
  scrollTo(pos, flash = true) {
    let { node } = this.view.domAtPos(Math.min(pos + 1, this.doc.content.size));
    if (node.nodeType === 3) node = node.parentNode;
    node.scrollIntoView({ block: 'center' });
    if (flash) { node.classList.add('flash'); setTimeout(() => node.classList.remove('flash'), 900); }
  }
  destroy() { this.view.destroy(); }
}
