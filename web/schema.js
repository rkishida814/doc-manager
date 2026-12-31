// 文書の構造と、「1 行 = 1 ブロック」の HTML との行き来
import { Schema, DOMParser as PMParser, DOMSerializer } from './vendor/pm.js';
import { newId } from '../src/core/blocks.js';

export const LATIN = ['Times New Roman', 'Arial', 'Helvetica', 'Calibri', 'Cambria'];
export const JAPANESE = ['MS Mincho', 'MS Gothic', 'Yu Mincho', 'Yu Gothic'];
const CSS_FONT = {
  'MS Mincho': '"MS Mincho","MS 明朝","Hiragino Mincho ProN"', 'MS Gothic': '"MS Gothic","MS ゴシック","Hiragino Sans"',
  'Yu Mincho': '"Yu Mincho","YuMincho","Hiragino Mincho ProN"', 'Yu Gothic': '"Yu Gothic","YuGothic","Hiragino Sans"',
};
export const fontCSS = (...names) => names.map((n) => CSS_FONT[n] || `"${n.replace(/[^\w -]/g, '')}"`).join(',');

const ALIGN = ['left', 'center', 'right', 'justify'];
const blk = (dom) => ({ id: dom.getAttribute('id') || null, align: ALIGN.includes(dom.getAttribute('data-align')) ? dom.getAttribute('data-align') : null });
const out = (n, extra) => ({ ...(n.attrs.id ? { id: n.attrs.id } : {}), ...(n.attrs.align ? { 'data-align': n.attrs.align } : {}), ...extra });
const num = (dom, k) => Math.max(1, Math.min(50, parseInt(dom.getAttribute(k), 10) || 1));
const idMark = (key) => ({
  attrs: { id: {} }, excludes: '', inclusive: false,
  parseDOM: [{ tag: `span[data-${key}]`, getAttrs: (d) => (/^[\w-]+$/.test(d.getAttribute(`data-${key}`)) ? { id: d.getAttribute(`data-${key}`) } : false) }],
  toDOM: (m) => ['span', { [`data-${key}`]: m.attrs.id }, 0],
});

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*', attrs: { id: { default: null }, align: { default: null } }, parseDOM: [{ tag: 'p', getAttrs: blk }], toDOM: (n) => ['p', out(n), 0] },
    heading: {
      group: 'block', content: 'inline*', defining: true, attrs: { id: { default: null }, level: { default: 1 }, align: { default: null } },
      parseDOM: [0, 1, 2, 3].map((level) => ({ tag: `h${level + 1}`, getAttrs: (d) => ({ ...blk(d), level }) })),
      toDOM: (n) => [`h${n.attrs.level + 1}`, out(n), 0],
    },
    table: { group: 'block', content: 'row+', isolating: true, attrs: { id: { default: null } }, parseDOM: [{ tag: 'table', getAttrs: blk }], toDOM: (n) => ['table', out(n), ['tbody', 0]] },
    bibliography: { group: 'block', atom: true, attrs: { id: { default: null } }, parseDOM: [{ tag: 'div[data-bib]', getAttrs: blk }], toDOM: (n) => ['div', out(n, { 'data-bib': '1' })] },
    row: { content: 'cell+', parseDOM: [{ tag: 'tr' }], toDOM: () => ['tr', 0] },
    cell: {
      content: 'paragraph+', isolating: true, attrs: { colspan: { default: 1 }, rowspan: { default: 1 } },
      parseDOM: [{ tag: 'td, th', getAttrs: (d) => ({ colspan: num(d, 'colspan'), rowspan: num(d, 'rowspan') }) }],
      toDOM: (n) => ['td', { ...(n.attrs.colspan > 1 ? { colspan: n.attrs.colspan } : {}), ...(n.attrs.rowspan > 1 ? { rowspan: n.attrs.rowspan } : {}) }, 0],
    },
    text: { group: 'inline' },
    cite: {
      group: 'inline', inline: true, atom: true, attrs: { refs: {} },
      parseDOM: [{ tag: 'cite[data-refs]', getAttrs: (d) => ({ refs: d.getAttribute('data-refs') }) }],
      toDOM: (n) => ['cite', { 'data-refs': n.attrs.refs }],
    },
    br: { group: 'inline', inline: true, selectable: false, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
  },
  marks: {
    comment: idMark('c'),
    link: idMark('l'),
    font: { attrs: { name: {} }, parseDOM: [{ tag: 'span[data-font]', getAttrs: (d) => ({ name: d.getAttribute('data-font') }) }], toDOM: (m) => ['span', { 'data-font': m.attrs.name, style: `font-family:${fontCSS(m.attrs.name)}` }, 0] },
    size: { attrs: { pt: {} }, parseDOM: [{ tag: 'span[data-pt]', getAttrs: (d) => ({ pt: Math.max(4, Math.min(96, parseFloat(d.getAttribute('data-pt')) || 12)) }) }], toDOM: (m) => ['span', { 'data-pt': m.attrs.pt, style: `font-size:calc(${m.attrs.pt}pt * var(--z, 1))` }, 0] },
    color: { attrs: { v: {} }, parseDOM: [{ tag: 'span[data-color]', getAttrs: (d) => (/^#[0-9a-f]{6}$/i.test(d.getAttribute('data-color')) ? { v: d.getAttribute('data-color').toLowerCase() } : false) }], toDOM: (m) => ['span', { 'data-color': m.attrs.v, style: `color:${m.attrs.v}` }, 0] },
    b: { parseDOM: [{ tag: 'b' }, { tag: 'strong' }], toDOM: () => ['b', 0] },
    i: { parseDOM: [{ tag: 'i' }, { tag: 'em' }], toDOM: () => ['i', 0] },
    u: { parseDOM: [{ tag: 'u' }], toDOM: () => ['u', 0] },
    s: { parseDOM: [{ tag: 's' }], toDOM: () => ['s', 0] },
    sub: { excludes: 'sub sup', parseDOM: [{ tag: 'sub' }], toDOM: () => ['sub', 0] },
    sup: { excludes: 'sub sup', parseDOM: [{ tag: 'sup' }], toDOM: () => ['sup', 0] },
  },
});

const parser = PMParser.fromSchema(schema);
const ser = DOMSerializer.fromSchema(schema);

export function parseDoc(text) {
  const dom = new DOMParser().parseFromString(`<body>${text || ''}</body>`, 'text/html').body;
  const doc = parser.parse(dom, { preserveWhitespace: true });
  // 行と行の間の改行から、空の段落ができることがあるので除く
  const kids = [];
  doc.forEach((n) => { if (!(n.type.name === 'paragraph' && !n.attrs.id && !n.textContent.trim() && !n.childCount) && !(n.type.name === 'paragraph' && !n.attrs.id && n.textContent.trim() === '' && n.childCount === 1 && n.firstChild.isText)) kids.push(n); });
  return schema.node('doc', null, kids.length ? kids.map((n) => (n.attrs.id ? n : n.type.create({ ...n.attrs, id: newId() }, n.content, n.marks))) : [schema.node('paragraph', { id: newId() })]);
}

const lines = new WeakMap(); // 変わっていないブロックは、前に作った行を使い回す
export function lineOf(node) {
  let l = lines.get(node);
  if (l === undefined) {
    l = ser.serializeNode(node).outerHTML.replace(/<[^>]*>/g, (t) => t.replace(/ style="[^"]*"/, '')).replace(/\r?\n/g, ' ');
    lines.set(node, l);
  }
  return l;
}
export function docText(doc) {
  const a = [];
  doc.forEach((n) => a.push(lineOf(n)));
  return a.join('\n') + '\n';
}
