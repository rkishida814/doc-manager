// 編集の本体（ProseMirror）。原稿 1 つにつき 1 つ作る
import { EditorState, EditorView, Plugin, history, undo, redo, keymap, baseKeymap, toggleMark, setBlockType, chainCommands } from './vendor/pm.js';
import { schema, parseDoc } from './schema.js';
import { diffPlugin } from './diff.js';
import { newId } from '../src/core/blocks.js';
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
    for (const [pos, n] of fix) tr.setNodeMarkup(pos, null, { ...n.attrs, id: newId() });
    return tr;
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

export const setLevel = (level) => (level === null ? setBlockType(schema.nodes.paragraph) : (state, dispatch) => {
  const cur = state.selection.$from.parent.attrs;
  return setBlockType(schema.nodes.heading, { level, id: cur.id, align: cur.align })(state, dispatch);
});

export class Editor {
  // host: { library(): Map, onChange(editor), onSelect(editor), editable(): bool, keys }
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
      'Mod-Alt-0': setLevel(null), 'Mod-Alt-1': setLevel(1), 'Mod-Alt-2': setLevel(2), 'Mod-Alt-3': setLevel(3), 'Mod-Alt-4': setLevel(0),
      ...host.keys,
    };
    this.view = new EditorView(mount, {
      state: EditorState.create({ doc: parseDoc(text), plugins: [history(), keymap(keys), keymap(baseKeymap), idPlugin, diffPlugin()] }),
      editable: () => host.editable(),
      attributes: { spellcheck: 'false' },
      nodeViews: { cite: (n) => this.citeView(n), bibliography: () => this.bibView() },
      dispatchTransaction: (tr) => {
        const before = this.view.state;
        this.view.updateState(before.apply(tr));
        if (tr.docChanged) { this.renumber(); host.onChange?.(this); }
        if (tr.docChanged || !before.selection.eq(this.view.state.selection)) host.onSelect?.(this);
      },
    });
    this.renumber(true);
  }
  get doc() { return this.view.state.doc; }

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
    v.dom.title = ids.map((r) => this.host.library().get(r)?.title || '文献一覧に無い文献').join('\n');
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
    v.dom.replaceChildren(...[...this.order].map(([id, n]) => { const p = document.createElement('p'); p.textContent = `[${n}] ${refText(lib.get(id))}`; return p; }));
    if (!this.order.size) v.dom.textContent = '（文献リスト：引用を入れると、ここに並びます）';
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
    this.view.dispatch((tr.doc.eq(next) ? tr : this.view.state.tr.replaceWith(0, cur.content.size, next.content)).setMeta('addToHistory', undoable));
  }
  headings() {
    const out = [];
    this.doc.forEach((n, pos) => { if (n.type.name === 'heading') out.push({ pos, id: n.attrs.id, level: n.attrs.level, text: n.textContent || '（空の見出し）' }); });
    return out;
  }
  // 印（コメント・対応付け）の付いた範囲
  marksOf(name) {
    const out = new Map();
    this.doc.descendants((n, pos) => {
      if (!n.isInline) return;
      for (const m of n.marks) if (m.type.name === name) { const r = out.get(m.attrs.id); if (r) r.to = pos + n.nodeSize; else out.set(m.attrs.id, { from: pos, to: pos + n.nodeSize }); }
    });
    return out;
  }
  removeMark(name, id) {
    const tr = this.view.state.tr;
    this.doc.descendants((n, pos) => { for (const m of n.marks) if (m.type.name === name && m.attrs.id === id) tr.removeMark(pos, pos + n.nodeSize, m); });
    if (tr.docChanged) this.view.dispatch(tr);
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
