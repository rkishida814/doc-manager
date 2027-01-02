// 段落書式のパネルと、レイアウトレベルの設定
import { h, dialog, ask, keys } from './ui.js';
import { insertBreak } from './editor.js';
import { newId, levelOfBlock, splitBlocks } from '../src/core/blocks.js';
import { schema, LATIN, JAPANESE } from './schema.js';
import { ALIGNS, CELL, styleOf, eachFormat, hasFmt, sectionsAt, levelStyle, parseFmt, strFmt, ownOf, cleanFmt, diffFmt } from './format.js';

const num = (value, step, run, unit, name, min = 0) => h('span.unit', {}, h('input', { type: 'number', value: value ?? '', step, min, 'aria-label': name, onchange: (e) => run(e.target.value === '' ? undefined : +e.target.value) }), unit);
const pick = (value, list, run, name) => h('select', { 'aria-label': name, onchange: (e) => run(e.target.value) }, list.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
const same = (list) => list.map((x) => [x, x]);

// 選択中の段落（表の中と文献リストも含む）と、個別の設定を除いた書式
function pickedOf(ctx) {
  const { doc, selection } = ctx.ed().view.state, base = styleOf(ctx.style()), picked = [];
  eachFormat(doc, ctx.levels(), (n, pos, _, outer) => {
    if (pos > selection.to || pos + n.nodeSize <= selection.from) return;
    if (hasFmt(n)) picked.push({ n, pos, inherit: { ...base, ...outer } });
    else if (n.type.name === 'table') n.descendants((c, p) => { if (c.isTextblock && pos + 1 + p <= selection.to && pos + 1 + p + c.nodeSize > selection.from) picked.push({ n: c, pos: pos + 1 + p, inherit: { ...base, ...CELL } }); });
  });
  return picked;
}
function setOwn(tr, picked, v) {
  for (const { n, pos, inherit } of picked) { const { align = null, ...fmt } = diffFmt({ ...ownOf(n), ...v }, inherit); tr.setNodeMarkup(pos, null, { ...n.attrs, align, fmt: strFmt(fmt) }); }
}
// 文書ごとのページの設定：改ページの挿入と行番号
export const LINE_NO = [['', 'なし'], ['page', 'ページごと'], ['all', '通し番号']];
export function pageFields(ctx, redraw) {
  const now = ctx.style()?.lineNo || '', { view } = ctx.ed();
  return [
    h('label.line', {}, '行番号', pick(now, LINE_NO, (v) => { const { lineNo, ...s } = ctx.style() || {}; ctx.setStyle(v ? { ...s, lineNo: v } : s); redraw(); }, '行番号')),
    h('div.row', {}, h('button', { disabled: !insertBreak(view.state), title: keys('カーソルの位置に挿入（⌘Enter）。削除は、改ページの線をクリックして Delete'), onclick: () => { insertBreak(view.state, view.dispatch); view.focus(); } }, '改ページを挿入')),
  ];
}
// 選択中の段落に、個別の書式を付ける
export function setPicked(ctx, o) {
  const { view } = ctx.ed(), { tr, selection } = view.state;
  setOwn(tr, pickedOf(ctx), cleanFmt(o));
  if (selection.node) tr.setSelection(selection.constructor.create(tr.doc, selection.from)); // 文献リストを選択したままにする
  if (tr.docChanged) view.dispatch(tr);
}

// ctx: { ed(), style(), setStyle(o), levels(), apply() = 画面全体の描き直し, icon(名前) }
// state.scope: 'doc'（文書全体） | 見出しの id（その範囲） | 'sel'（選択中の段落）
export function formatFields(ctx, state, redraw, onlySel) {
  const { view } = ctx.ed(), { doc, selection } = view.state, levels = ctx.levels(), base = styleOf(ctx.style());
  const secs = sectionsAt(doc, levels, selection.from).filter((s) => s.node.attrs.lv !== 't'); // タイトルの範囲は、文書全体と同じ
  const name = (s) => `${levels.find((l) => l.id === s.node.attrs.lv)?.name || '見出し'}「${s.node.textContent.slice(0, 16) || '空の見出し'}」全体`;
  const scope = onlySel ? 'sel' : secs.some((s) => s.node.attrs.id === state.scope) || state.scope === 'sel' ? state.scope : 'doc';
  const sec = secs.find((s) => s.node.attrs.id === scope);

  const picked = pickedOf(ctx);
  const outerSec = sec ? Object.assign({ ...base }, ...secs.slice(0, secs.indexOf(sec)).map((s) => parseFmt(s.node.attrs.scope))) : base;
  const now = scope === 'doc' ? base : sec ? { ...outerSec, ...parseFmt(sec.node.attrs.scope) } : { ...base, ...picked[0]?.inherit, ...(picked[0] ? ownOf(picked[0].n) : {}) };

  const send = (tr) => { if (tr.docChanged) view.dispatch(tr); };
  const set = (o) => {
    const v = cleanFmt(o);
    if (scope === 'doc') ctx.setStyle({ ...base, ...v });
    else {
      const { tr } = view.state;
      if (sec) tr.setNodeMarkup(sec.pos, null, { ...sec.node.attrs, scope: strFmt(diffFmt({ ...parseFmt(sec.node.attrs.scope), ...v }, outerSec)) });
      else setOwn(tr, picked, v);
      send(tr);
    }
    redraw();
  };

  // この範囲の中で、個別の設定が優先されている所
  const inner = [], [from, to] = sec ? [sec.pos, sec.to] : [0, doc.content.size];
  if (scope !== 'sel') doc.forEach((n, pos) => {
    if (pos < from || pos >= to) return;
    const own = n.type.name === 'paragraph' && (n.attrs.fmt || n.attrs.align), sub = n.attrs.scope && pos !== sec?.pos;
    if (own || sub) inner.push([pos, { ...n.attrs, ...(own ? { fmt: null, align: null } : {}), ...(sub ? { scope: null } : {}) }]);
  });
  const clearInner = () => { const { tr } = view.state; for (const [pos, a] of inner) tr.setNodeMarkup(pos, null, a); send(tr); redraw(); };
  const clearOwn = () => {
    const { tr } = view.state;
    if (sec) tr.setNodeMarkup(sec.pos, null, { ...sec.node.attrs, scope: null }); else for (const { n, pos } of picked) tr.setNodeMarkup(pos, null, { ...n.attrs, align: null, fmt: null });
    send(tr);
    redraw();
  };
  const hasOwn = sec ? sec.node.attrs.scope : scope === 'sel' && picked.some(({ n }) => n.attrs.fmt || n.attrs.align);
  const line = (label, ...kids) => h('label.line', {}, label, h('span.row', {}, kids));
  const kind = now.first > 0 ? 'in' : now.first < 0 ? 'hang' : 'none';
  return [
    !onlySel && h('label.line', {}, '適用範囲', pick(scope, [['doc', '文書全体'], ...secs.map((s) => [s.node.attrs.id, name(s)]), ['sel', '選択中の段落']], (v) => { state.scope = v; redraw(); }, '適用範囲')),
    scope !== 'sel' && [
      line('英数字', pick(now.latin, same([...new Set([...LATIN, now.latin])]), (v) => set({ latin: v }), '英数字のフォント')),
      line('日本語', pick(now.ja, same([...new Set([...JAPANESE, now.ja])]), (v) => set({ ja: v }), '日本語のフォント')),
      line('サイズ', num(now.size, 0.5, (v) => set({ size: v }), 'pt', 'フォントサイズ', 4))],
    !onlySel && h('div.line', {}, '配置', h('span.row', {}, ALIGNS.map(([v, t]) => h('button.tb', { type: 'button', class: v === now.align ? 'on' : '', title: t, 'aria-label': t, onclick: () => set({ align: v }) }, ctx.icon(v))))),
    line('行間', num(now.line, 0.25, (v) => set({ line: v }), '行', '行間', 0.25)),
    line('段落前', num(now.before, 0.5, (v) => set({ before: v }), '行', '段落前')),
    line('段落後', num(now.after, 0.5, (v) => set({ after: v }), '行', '段落後')),
    line('最初の行', pick(kind, [['none', 'なし'], ['in', '字下げ'], ['hang', 'ぶら下げ']], (v) => { const n = Math.abs(now.first) || 1.35; set({ first: v === 'none' ? 0 : v === 'in' ? n : -n }); }, '最初の行'),
      kind !== 'none' && num(Math.abs(now.first), 0.05, (v) => set({ first: kind === 'in' ? v : -v }), '字', '幅')),
    line('左インデント', num(now.left, 0.5, (v) => set({ left: v }), '字', '左インデント')),
    line('右インデント', num(now.right, 0.5, (v) => set({ right: v }), '字', '右インデント')),
    h('div.row', {},
      hasOwn && h('button', { onclick: clearOwn }, sec ? 'この範囲の設定を解除' : '個別設定を解除'),
      inner.length > 0 && h('button', { title: '範囲内の段落ごとの設定が優先されている箇所', onclick: clearInner }, `範囲内の個別設定を解除（${inner.length} か所）`)),
  ];
}

// レイアウトレベルの設定。p: Project、replace(文書の id, 本文) = 開いている画面も含めた本文の入れ替え
export async function levelDialog(p, replace) {
  const list = structuredClone(p.levels), moves = new Map(); // moves: 削除したレベル → 変更先（'' は本文）
  const uses = (id) => p.meta.docs.reduce((n, d) => n + splitBlocks(p.text(d.id)).filter((b) => levelOfBlock(b) === id).length, 0);
  const ok = await dialog('レイアウトレベルの設定', (close) => {
    const box = h('div.levels');
    const swap = (i, k) => { [list[i], list[k]] = [list[k], list[i]]; draw(); };
    const remove = async (i) => {
      const l = list[i], n = uses(l.id) + [...moves].filter(([, to]) => to === l.id).reduce((s, [id]) => s + uses(id), 0);
      if (n) {
        const v = await ask(`「${l.name}」の削除`, [{ label: `使用中の ${n} か所の変更先`, options: [['', '本文'], ...list.filter((x) => x !== l).map((x) => [x.id, x.name])] }], '削除');
        if (!v) return;
        for (const [id, to] of moves) if (to === l.id) moves.set(id, v[0]);
        moves.set(l.id, v[0]);
      }
      list.splice(i, 1);
      draw();
    };
    const draw = () => box.replaceChildren(
      h('div.lvrow', { class: 'head' }, ['', '名前', '太字', '斜体', 'サイズ', '配置', '段落前', '段落後', ''].map((t) => h('span', {}, t))),
      ...list.map((l, i) => {
        const s = levelStyle(list, l.id), put = (k, v) => { l.style = cleanFmt({ ...l.style, [k]: v }); };
        const chk = (k, t) => h('input', { type: 'checkbox', checked: Boolean(s[k]), 'aria-label': `${t}`, onchange: (e) => put(k, e.target.checked ? 1 : 0) });
        const n = (k, t, step, min) => h('input', { type: 'number', value: s[k] ?? '', placeholder: '本文', step, min, 'aria-label': t, onchange: (e) => put(k, e.target.value) });
        return h('div.lvrow', {},
          h('span', {}, h('button.plain', { type: 'button', title: '上へ', 'aria-label': '上へ', disabled: !i, onclick: () => swap(i, i - 1) }, '↑'), h('button.plain', { type: 'button', title: '下へ', 'aria-label': '下へ', disabled: i === list.length - 1, onclick: () => swap(i, i + 1) }, '↓')),
          h('input', { type: 'text', value: l.name, 'aria-label': '名前', style: `margin-left:${Math.min(i, 6) * 8}px`, oninput: (e) => { l.name = e.target.value; } }),
          chk('b', '太字'), chk('i', '斜体'), n('size', 'サイズ', 0.5, 4), pick(s.align, ALIGNS, (v) => put('align', v), '配置'), n('before', '段落前', 0.5, 0), n('after', '段落後', 0.5, 0),
          h('button.plain', { type: 'button', title: '削除', 'aria-label': `${l.name} を削除`, onclick: () => remove(i) }, '×'));
      }));
    draw();
    return [h('p.note', {}, '上ほど上位のレベル。サイズ・段落前・段落後が空欄なら、本文と同じ設定。'), box,
      h('button', { onclick: () => { list.push({ id: newId('v'), name: `レベル ${list.length + 1}`, style: { b: 1 } }); draw(); box.lastChild.querySelector('input[type=text]').select(); } }, 'レベルを追加'),
      h('div.actions', {}, h('button', { onclick: () => close(false) }, 'キャンセル'), h('button.main', { onclick: () => close(true) }, '決定'))];
  });
  if (!ok) return false;
  list.forEach((l, i) => { l.name = l.name.trim() || `レベル ${i + 1}`; });
  if (moves.size) for (const d of p.meta.docs) {
    const blocks = splitBlocks(p.text(d.id));
    if (blocks.some((b) => moves.has(levelOfBlock(b)))) replace(d.id, moves);
  }
  p.meta.levels = list;
  return true;
}
// moves に従って、見出しのレベルを付け替えた文書を返す
export function moveLevels(doc, moves) {
  const out = [];
  doc.forEach((n) => {
    if (n.type.name !== 'heading' || !moves.has(n.attrs.lv)) { out.push(n); return; }
    const to = moves.get(n.attrs.lv), { id, align, fmt } = n.attrs;
    out.push(to ? n.type.create({ ...n.attrs, lv: to }, n.content) : schema.nodes.paragraph.create({ id, align, fmt }, n.content));
  });
  return schema.node('doc', null, out);
}
