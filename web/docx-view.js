// Word ファイルを、閲覧用のページ（HTML）にする。元のファイルは変えない。
// 改ページは、Word が最後に保存したときの位置（lastRenderedPageBreak）に合わせる
import { escapeHTML as esc } from '../src/core/blocks.js';
import { mathHTML } from './omml.js';
import { numberingOf } from './docx-num.js';
import { kids, kid, all, val, on } from './docx-xml.js';

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const any = (e, n) => [...(e?.getElementsByTagNameNS('*', n) || [])];
const sub = (e, n) => [...(e?.children || [])].find((c) => c.localName === n);
const at = (e, k) => e?.getAttribute(k) ?? null;
const pt = (tw) => +(+tw / 20).toFixed(2); // twip → pt
const emu = (v) => +(+v / 12700).toFixed(2); // EMU → pt
const hex = (c) => (/^[0-9a-f]{6}$/i.test(c || '') ? `#${c}` : '');
const css = (o) => Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => `${k}:${v}`).join(';');
const BREAK = { brk: true };
const PAGE = '\uE000', TOTAL = '\uE001'; // ページ番号と総ページ数の仮の文字
const MARK = { f0b7: '•', f0a7: '▪', f0d8: '➢', f0fc: '✓', f06c: '●', f06e: '■', f071: '❑', f076: '❖', f0e0: '→', f0a8: '◻', f0fe: '☒' };
const GREEK = 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ';
const HIGH = { yellow: '#ff0', green: '#0f0', cyan: '#0ff', magenta: '#f0f', blue: '#00f', red: '#f00', darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000', white: '#fff' };
const LINE = { single: 'solid', thick: 'solid', double: 'double', dotted: 'dotted', dashed: 'dashed', dotDash: 'dashed', dashSmallGap: 'dashed', triple: 'double' };

// image(場所) → 画像の URL（表示できない形式は null）
export async function docxPages(zip, image) {
  const parse = async (n) => { const f = zip.file(n); return f ? new DOMParser().parseFromString(await f.async('string'), 'application/xml') : null; };
  const doc = await parse('word/document.xml');
  if (!doc) throw new Error('Word ファイル（.docx）として読み込み不可');
  const [styles, numbering, theme, foot, end] = [await parse('word/styles.xml'), await parse('word/numbering.xml'), await parse('word/theme/theme1.xml'), await parse('word/footnotes.xml'), await parse('word/endnotes.xml')], settings = await parse('word/settings.xml');
  const notes = new Map(), miss = (k) => { notes.set(k, (notes.get(k) || 0) + 1); return ''; };
  const relsOf = async (n) => { const x = await parse(`word/_rels/${n}.rels`); return new Map(any(x, 'Relationship').map((r) => [at(r, 'Id'), at(r, 'Target').startsWith('/') ? at(r, 'Target').slice(1) : `word/${at(r, 'Target')}`])); };
  const st = new Map(styles ? all(styles, 'style').map((s) => [val(s, 'styleId'), s]) : []);
  const { labels, numLv } = numberingOf(doc, numbering, st);

  // 使われている画像を、先に全部読む
  const urls = new Map();
  const load = async (x, rels) => {
    for (const e of [...any(x, 'blip'), ...any(x, 'imagedata')]) {
      const id = e.getAttributeNS(R, 'embed') || e.getAttributeNS(R, 'id'), p = rels.get(id);
      if (p && !urls.has(p)) urls.set(p, zip.file(p) ? await image(p).catch(() => null) : null);
    }
  };
  const main = await relsOf('document.xml');
  await load(doc, main);

  // 文字の書式。文書全体 → スタイル → 直接の指定、の順に重ねる
  const fontOf = (k, ea) => { const f = any(theme, /^major/.test(k) ? 'majorFont' : 'minorFont')[0]; return ea ? at(any(f, 'font').find((x) => at(x, 'script') === 'Jpan'), 'typeface') || at(sub(f, 'ea'), 'typeface') : at(sub(f, 'latin'), 'typeface'); };
  const chain = (id) => { const a = []; for (let s = st.get(id); s && a.length < 12; s = st.get(val(kid(s, 'basedOn')))) a.unshift(s); return a; };
  const normal = [...st.values()].find((s) => val(s, 'default') === '1' && val(s, 'type') === 'paragraph');
  const defaults = styles && kid(styles.documentElement, 'docDefaults');
  const look = (prs) => {
    const o = { size: 10 };
    for (const p of prs) for (const e of kids(p)) {
      const n = e.localName, v = val(e);
      if (n === 'rStyle') Object.assign(o, look2(chain(v).map((s) => kid(s, 'rPr'))));
      else if (['b', 'i', 'strike', 'dstrike', 'caps', 'smallCaps', 'vanish'].includes(n)) o[n] = on(e);
      else if (n === 'u') o.u = v === 'none' ? '' : v || 'single';
      else if (n === 'sz') o.size = +v / 2;
      else if (n === 'color') o.color = hex(v);
      else if (n === 'highlight') o.back = HIGH[v] || '';
      else if (n === 'shd') o.back = hex(val(e, 'fill')) || o.back;
      else if (n === 'vertAlign') o.vert = v;
      else if (n === 'rFonts') {
        const a = val(e, 'asciiTheme') ? fontOf(val(e, 'asciiTheme')) : val(e, 'ascii'), j = val(e, 'eastAsiaTheme') ? fontOf(val(e, 'eastAsiaTheme'), true) : val(e, 'eastAsia');
        if (a) o.latin = a;
        if (j) o.ja = j;
      }
    }
    return o;
  };
  const look2 = (prs) => { const { size, ...o } = look(prs); return prs.some((p) => kid(p, 'sz')) ? { ...o, size } : o; };
  const family = (o) => [o.latin, o.ja, o.ja && /明朝|mincho|serif/i.test(o.ja) ? 'Hiragino Mincho ProN' : 'Hiragino Sans', /times|serif|century|cambria|garamond|mincho|明朝/i.test(o.latin || '') ? 'serif' : 'sans-serif'].filter(Boolean).map((f) => (/^(sans-)?serif$/.test(f) ? f : `'${f.replace(/['"\\;<>{}]/g, '')}'`)).join(',');
  const textCSS = (o, b = {}) => css({
    'font-family': family(o) === b.family ? '' : family(o), 'font-size': o.size === b.size ? '' : `${o.size}pt`, 'font-weight': o.b ? 700 : '', 'font-style': o.i ? 'italic' : '', color: o.color, background: o.back,
    'text-decoration': [o.u && `underline${o.u === 'double' ? ' double' : ''}`, (o.strike || o.dstrike) && 'line-through'].filter(Boolean).join(' '), 'text-transform': o.caps ? 'uppercase' : '', 'font-variant': o.smallCaps ? 'small-caps' : '',
  });

  const border = (e) => { const v = val(e); return !e || !v || v === 'nil' || v === 'none' ? 'none' : `${Math.max(0.5, +(val(e, 'sz') || 4) / 8)}pt ${LINE[v] || 'solid'} ${hex(val(e, 'color')) || '#000'}`; };
  const borders = (b) => Object.fromEntries(['top', 'bottom', 'left', 'right'].map((k) => [k, kid(b, k) || kid(b, { left: 'start', right: 'end' }[k])]).filter(([, e]) => e).map(([k, e]) => [`border-${k}`, border(e)]));

  // 段落の書式
  const JC = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' };
  const layout = (p, c) => {
    const pr = kid(p, 'pPr'), id = val(kid(pr, 'pStyle')), ss = id && st.has(id) ? chain(id) : normal ? [normal] : [];
    const font = look([kid(kid(defaults, 'rPrDefault'), 'rPr'), ...(c.look || []), ...ss.map((s) => kid(s, 'rPr'))].filter(Boolean)), o = { left: 0, right: 0, first: 0, before: 0, after: 0, line: 240, rule: 'auto', align: '', tabs: [], box: {} };
    for (const x of [kid(kid(defaults, 'pPrDefault'), 'pPr'), ...(c.para || []), ...ss.map((s) => kid(s, 'pPr')), numLv.get(p), pr]) {
      if (!x) continue;
      const ind = kid(x, 'ind'), sp = kid(x, 'spacing'), get = (e, ...ks) => { for (const k of ks) { const v = val(e, k); if (v !== null) return pt(v); } for (const k of ks) { const n = +val(e, `${k}Chars`); if (n) return (n / 100) * font.size; } return null; }; // 長さの指定を優先（文字数の指定には、ぶら下げの分が入っていない）
      if (kid(x, 'jc')) o.align = JC[val(kid(x, 'jc'))] || 'left';
      if (ind) {
        const l = get(ind, 'left', 'start'), r = get(ind, 'right', 'end'), f = get(ind, 'firstLine'), g = get(ind, 'hanging');
        if (l !== null) o.left = l;
        if (r !== null) o.right = r;
        if (g) o.first = -g; else if (f !== null || g !== null) o.first = f || 0;
      }
      if (sp) {
        for (const k of ['before', 'after']) { const l = val(sp, `${k}Lines`), v = val(sp, k); if (+l) o[k] = (+l / 100) * (c.pitch || 12); else if (v !== null) o[k] = pt(v); if (val(sp, `${k}Autospacing`) === '1') o[k] = 14; }
        if (val(sp, 'line') !== null) { o.line = +val(sp, 'line'); o.rule = val(sp, 'lineRule') || 'auto'; }
      }
      if (kid(x, 'contextualSpacing')) o.tight = on(kid(x, 'contextualSpacing'));
      if (kid(x, 'snapToGrid')) o.noGrid = !on(kid(x, 'snapToGrid'));
      if (kid(x, 'pBdr')) Object.assign(o.box, borders(kid(x, 'pBdr')));
      if (kid(x, 'shd')) o.back = hex(val(kid(x, 'shd'), 'fill'));
      if (kid(x, 'pageBreakBefore')) o.newPage = on(kid(x, 'pageBreakBefore'));
      o.tabs.push(...kids(kid(x, 'tabs'), 'tab'));
    }
    return { ...o, font, style: id };
  };
  const height = (o, c) => {
    if (o.rule === 'exact') return pt(o.line);
    const grid = c.pitch && !c.cell && !o.noGrid, one = grid ? Math.ceil((o.font.size * 1.2) / c.pitch) * c.pitch : o.font.size * (o.font.ja && !o.font.latin ? 1.3 : 1.2);
    return o.rule === 'atLeast' ? Math.max(pt(o.line), one) : (one * o.line) / 240;
  };

  // 図。置き場所：行内、文字の回り込み、ページか段落からの位置
  const picture = (e, rels, w, h, style = '') => {
    const src = urls.get(rels.get(e.getAttributeNS(R, 'embed') || e.getAttributeNS(R, 'id'))), c = sub(e.parentElement, 'srcRect'), r = ['l', 't', 'r', 'b'].map((k) => +(at(c, k) || 0) / 1e5);
    if (!src) { miss('表示できない形式の画像（EMF・WMF など）'); return `<span class="no" style="width:${w}pt;height:${h}pt;${style}">表示できない形式の画像</span>`; }
    const iw = w / (1 - r[0] - r[2] || 1), ih = h / (1 - r[1] - r[3] || 1);
    return `<span class="pic" style="width:${w}pt;height:${h}pt;${style}"><img src="${src}" alt="" style="width:${iw.toFixed(2)}pt;height:${ih.toFixed(2)}pt;left:${(-iw * r[0]).toFixed(2)}pt;top:${(-ih * r[1]).toFixed(2)}pt"></span>`;
  };
  const fillOf = (pr) => { const f = sub(pr, 'solidFill'), c = sub(f, 'srgbClr'); return c ? hex(at(c, 'val')) : ''; };
  const shape = (e, rels, c, w, h, style) => { // 図形。文字の枠は中身を表示し、線と塗りは単純な四角として表す
    const pr = sub(e, 'spPr'), ln = sub(pr, 'ln'), g = at(sub(pr, 'prstGeom'), 'prst') || 'rect', box = any(e, 'txbxContent')[0], bp = sub(e, 'bodyPr'), flat = /^(line|straightConnector)/.test(g);
    const line = sub(ln, 'noFill') || (!ln && box) ? '' : ln ? `${Math.max(0.5, emu(at(ln, 'w') || 9525))}pt solid ${fillOf(ln) || '#000'}` : '', pad = ['tIns', 'rIns', 'bIns', 'lIns'].map((k, i) => `${emu(at(bp, k) ?? (i % 2 ? 91440 : 45720))}pt`).join(' ');
    if (!box && !flat && !['rect', 'roundRect', 'ellipse'].includes(g)) miss('図形（簡略表示）');
    return `<span class="shp" style="width:${w}pt;${flat ? `height:${h}pt;border-top:${line || '1pt solid #000'}` : `min-height:${h}pt;${css({ border: line, background: fillOf(pr), 'border-radius': g === 'ellipse' ? '50%' : g === 'roundRect' ? '6pt' : '', padding: box ? pad : '' })}`};${style}">${box ? blocks(box, { ...c, rels, cell: true, flat: true }).map((b) => b.html || '').join('') : ''}</span>`;
  };
  const group = (e, rels, c, w, h, style) => {
    const x = sub(sub(e, 'grpSpPr'), 'xfrm'), o = sub(x, 'chOff'), s = sub(x, 'chExt'), kx = w / (emu(at(s, 'cx')) || w), ky = h / (emu(at(s, 'cy')) || h), ox = emu(at(o, 'x') || 0), oy = emu(at(o, 'y') || 0);
    return `<span class="grp" style="width:${w}pt;height:${h}pt;${style}">${[...e.children].filter((k) => ['pic', 'wsp', 'grpSp'].includes(k.localName)).map((k) => {
      const f = sub(sub(k, 'spPr') || sub(k, 'grpSpPr'), 'xfrm'), a = sub(f, 'off'), z = sub(f, 'ext'), pos = `position:absolute;left:${((emu(at(a, 'x') || 0) - ox) * kx).toFixed(2)}pt;top:${((emu(at(a, 'y') || 0) - oy) * ky).toFixed(2)}pt`;
      return graphic(k, rels, c, +(emu(at(z, 'cx') || 0) * kx).toFixed(2), +(emu(at(z, 'cy') || 0) * ky).toFixed(2), pos);
    }).join('')}</span>`;
  };
  const graphic = (e, rels, c, w, h, style) => {
    if (e.localName === 'pic') { const b = any(e, 'blip')[0]; return b ? picture(b, rels, w, h, style) : ''; }
    if (e.localName === 'wsp') return shape(e, rels, c, w, h, style);
    if (/^(wgp|grpSp)$/.test(e.localName)) return group(e, rels, c, w, h, style);
    miss(e.localName === 'chart' ? 'グラフ' : e.localName === 'relIds' ? 'SmartArt' : '図形');
    return `<span class="no" style="width:${w}pt;height:${h}pt;${style}">${e.localName === 'chart' ? 'グラフ' : '図形'}（表示不可）</span>`;
  };
  const drawing = (d, c, para) => {
    const e = sub(d, 'inline') || sub(d, 'anchor'), x = sub(e, 'extent'), w = emu(at(x, 'cx') || 0), h = emu(at(x, 'cy') || 0), g = sub(sub(e, 'graphic'), 'graphicData')?.children[0];
    if (!g) return '';
    if (e.localName === 'inline') return graphic(g, c.rels, c, w, h, '');
    const H = sub(e, 'positionH'), V = sub(e, 'positionV'), body = c.width - c.left - c.right, rel = at(H, 'relativeFrom'), al = sub(H, 'align')?.textContent, off = emu(sub(H, 'posOffset')?.textContent || 0), wide = rel === 'page' ? c.width : body;
    const left = al === 'center' ? (wide - w) / 2 : al === 'right' || al === 'outside' ? wide - w : al ? 0 : off, x0 = rel === 'page' ? left - c.left : left; // 本文の左端からの位置
    if (sub(e, 'wrapTopAndBottom')) return graphic(g, c.rels, c, w, h, `display:block;margin:2pt 0 2pt ${Math.max(0, x0 - para.left).toFixed(2)}pt`);
    if (!c.cell && (sub(e, 'wrapSquare') || sub(e, 'wrapTight') || sub(e, 'wrapThrough'))) return graphic(g, c.rels, c, w, h, x0 + w / 2 > body / 2 ? 'float:right;margin:0 0 4pt 9pt' : 'float:left;margin:0 9pt 4pt 0');
    const vr = at(V, 'relativeFrom'), z = at(e, 'behindDoc') === '1' ? 'z-index:-1;' : 'z-index:1;', va = sub(V, 'align')?.textContent, vo = emu(sub(V, 'posOffset')?.textContent || 0);
    if (!c.cell && /page|Margin|margin/.test(vr || '')) { // ページの中の位置
      const base = vr === 'page' ? 0 : c.top, room = vr === 'page' ? c.height : c.height - c.top - c.bottom, y = va === 'center' ? (room - h) / 2 : va === 'bottom' ? room - h : va ? 0 : vo;
      return graphic(g, c.rels, c, w, h, `${z}position:absolute;left:${(x0 + c.left).toFixed(2)}pt;top:${(base + y).toFixed(2)}pt`);
    }
    para.rel = true;
    return graphic(g, c.rels, c, w, h, `${z}position:absolute;left:${x0.toFixed(2)}pt;top:${vo}pt`);
  };
  const vml = (e, c) => { // 古い形式の図
    const im = any(e, 'imagedata')[0], box = any(e, 'txbxContent')[0], s = at(im?.parentElement || any(e, 'textbox')[0]?.parentElement, 'style') || '', size = (k) => { const m = s.match(new RegExp(`(?:^|;)\\s*${k}:\\s*([\\d.]+)(pt|in|cm|mm|px)?`)); return m ? +m[1] * ({ in: 72, cm: 28.35, mm: 2.835, px: 0.75 }[m[2]] || 1) : 0; };
    if (im) return picture(im, c.rels, size('width') || 120, size('height') || 80);
    return box ? `<span class="shp" style="width:${size('width') || 200}pt;border:.5pt solid #000;padding:3pt 6pt">${blocks(box, { ...c, cell: true, flat: true }).map((b) => b.html || '').join('')}</span>` : miss('図形');
  };

  // 段落の中身を、文字の並び（改ページの印を含む）にする
  const noteNo = new Map(), noteText = (x, id) => all(x, x === foot ? 'footnote' : 'endnote').find((n) => val(n, 'id') === id);
  const inline = (e, c, para, out, style = '') => {
    for (const x of [...(e?.children || [])]) {
      const n = x.localName;
      if (x.namespaceURI === MC && n === 'AlternateContent') { inline(sub(x, 'Choice') || sub(x, 'Fallback'), c, para, out, style); continue; }
      if (/^oMath/.test(n)) { out.push(`<span class="math">${mathHTML(x)}</span>`); continue; }
      if (n === 'drawing') out.push(drawing(x, c, para));
      else if (n === 'pict' || n === 'object') out.push(vml(x, c));
      else if (['ins', 'moveTo', 'hyperlink', 'smartTag', 'sdtContent', 'Choice', 'Fallback'].includes(n)) inline(x, c, para, out, style);
      else if (n === 'sdt') inline(kid(x, 'sdtContent'), c, para, out, style);
      else if (n === 'fldSimple') { const k = fieldMark(val(x, 'instr')); if (k) out.push(k); else inline(x, c, para, out, style); } else if (n === 'r') run(x, c, para, out);
    }
  };
  const fieldMark = (s) => (/^\s*PAGE\b/i.test(s || '') ? PAGE : /^\s*NUMPAGES\b/i.test(s || '') ? TOTAL : '');
  const run = (r, c, para, out) => {
    const pr = kid(r, 'rPr'), o = pr ? { ...para.font, ...look2([pr]) } : para.font, f = c.field;
    if (o.vanish) return;
    let h = '';
    const flush = () => { if (!h) return; const s = textCSS(o, { family: family(para.font), size: para.font.size }), t = o.vert === 'superscript' ? 'sup' : o.vert === 'subscript' ? 'sub' : 'span'; out.push(s || t !== 'span' ? `<${t}${s ? ` style="${s}"` : ''}>${h}</${t}>` : h); h = ''; };
    for (const x of [...r.children]) {
      const n = x.localName;
      if (n === 'fldChar') {
        const t = val(x, 'fldCharType');
        if (t === 'begin') f.push({ code: '', mark: '' });
        else if (t === 'separate' && f.length) { const k = f.at(-1); k.show = true; k.mark = fieldMark(k.code); h += k.mark; } else if (t === 'end') { const k = f.pop(); if (k && !k.show) h += fieldMark(k.code); }
        continue;
      }
      if (n === 'instrText') { if (f.length) f.at(-1).code += x.textContent; continue; }
      if (f.some((k) => !k.show || k.mark)) continue;
      if (n === 't') h += esc(x.textContent);
      else if (n === 'tab' || n === 'ptab') h += para.fill ? '<span class="fill"></span>' : '\t';
      else if (n === 'br' || n === 'cr') { if (val(x, 'type') === 'page') { flush(); out.push(BREAK); } else if (val(x, 'type') !== 'column') h += '<br>'; } else if (n === 'lastRenderedPageBreak') { flush(); out.push(BREAK); } else if (n === 'noBreakHyphen') h += '\u2011';
      else if (n === 'sym') { const k = (val(x, 'char') || '').toLowerCase(), q = parseInt(k, 16) - 0xf061; h += /symbol/i.test(val(x, 'font') || '') && q >= 0 && q < 26 ? GREEK[q] : MARK[k] || (parseInt(k, 16) < 0xf000 ? esc(String.fromCharCode(parseInt(k, 16))) : '□'); } else if (n === 'footnoteReference' || n === 'endnoteReference') {
        const src = n[0] === 'f' ? foot : end, id = val(x, 'id'), key = n + id;
        if (src && !noteNo.has(key)) noteNo.set(key, noteNo.size + 1);
        if (src) { h += `<sup>${noteNo.get(key)}</sup>`; flush(); out.push({ note: noteNo.get(key), el: noteText(src, id) }); }
      } else if (['drawing', 'pict', 'object', 'AlternateContent'].includes(n)) { flush(); inline({ children: [x] }, c, para, out); }
    }
    flush();
  };
  const para = (p, c) => {
    const o = layout(p, c), out = [], tab = all(p, 'tab').filter((x) => x.parentElement.localName === 'r').length, right = o.tabs.filter((t) => /right|end/.test(val(t))).length;
    o.fill = tab === 1 && right > 0 ? 1 : 0;
    o.dots = o.fill && o.tabs.some((t) => /dot/i.test(val(t, 'leader') || ''));
    inline(p, c, o, out);
    const label = labels.get(p), lh = height(o, c), mark = label ? `<span class="lb" style="min-width:${Math.max(0, -o.first)}pt;${o.first >= 0 ? 'margin-right:.5em' : ''}">${esc(label)}</span>` : '';
    const parts = [[]];
    for (const x of out) { if (x === BREAK) parts.push([]); else parts.at(-1).push(x); }
    const res = [];
    parts.forEach((l, i) => {
      if (i) res.push(BREAK);
      const first = !res.some((x) => x.html), text = l.filter((x) => typeof x === 'string').join(''), last = i === parts.length - 1;
      if (!text && !(first && last)) return;
      if (!text && parts.length > 1 && !label) return;
      const s = css({ 'font-family': family(o.font), 'font-size': `${o.font.size}pt`, 'line-height': `${lh.toFixed(2)}pt`, 'text-align': o.align, margin: `${first ? o.before : 0}pt ${o.right}pt ${last ? o.after : 0}pt ${o.left}pt`, 'text-indent': first && o.first ? `${o.first}pt` : '', 'font-weight': o.font.b ? 700 : '', 'font-style': o.font.i ? 'italic' : '', color: o.font.color, background: o.back, position: o.rel ? 'relative' : '', ...o.box });
      res.push({ html: `<div class="p${o.fill ? ` fl${o.dots ? ' dots' : ''}` : ''}" style="${esc(s)}">${first ? mark : ''}${text || '<br>'}</div>`, notes: l.filter((x) => x.note), tight: o.tight && o.style });
    });
    if (o.newPage) res.unshift(BREAK);
    return res;
  };

  // 表
  const table = (t, c) => {
    const pr = kid(t, 'tblPr'), ss = chain(val(kid(pr, 'tblStyle'))), prs = [...ss.map((s) => kid(s, 'tblPr')), pr].filter(Boolean), last = (k) => prs.map((x) => kid(x, k)).filter(Boolean).at(-1);
    const bd = {}, pad = { top: 0, right: 5.4, bottom: 0, left: 5.4 };
    for (const x of prs) { for (const e of kids(kid(x, 'tblBorders'))) bd[e.localName] = border(e); for (const e of kids(kid(x, 'tblCellMar'))) pad[{ start: 'left', end: 'right' }[e.localName] || e.localName] = pt(val(e, 'w') || 0); }
    const flag = last('tblLook'), bits = parseInt(val(flag) || '0', 16), use = (k, b) => (val(flag, k) !== null ? val(flag, k) === '1' : Boolean(bits & b)), cond = (k) => ss.flatMap((s) => kids(s, 'tblStylePr').filter((x) => val(x, 'type') === k));
    const rows = kids(t).flatMap((x) => (x.localName === 'tr' ? [x] : x.localName === 'sdt' ? kids(kid(x, 'sdtContent'), 'tr') : [])).map((tr) => { let ci = +(val(kid(kid(tr, 'trPr'), 'gridBefore')) || 0); return { tr, cells: kids(tr).flatMap((x) => (x.localName === 'tc' ? [x] : x.localName === 'sdt' ? kids(kid(x, 'sdtContent'), 'tc') : [])).map((tc) => { const q = kid(tc, 'tcPr'), cs = +(val(kid(q, 'gridSpan')) || 1), vm = kid(q, 'vMerge'), o = { tc, q, cs, ci, cont: vm && val(vm) !== 'restart', rs: 1 }; ci += cs; return o; }) }; });
    rows.forEach((r, i) => r.cells.forEach((x) => { if (!x.cont) for (let k = i + 1; k < rows.length && rows[k].cells.find((d) => d.ci === x.ci)?.cont; k++) x.rs++; }));
    const cols = kids(kid(t, 'tblGrid'), 'gridCol').map((g) => pt(val(g, 'w') || 0)), total = cols.reduce((a, b) => a + b, 0), n = cols.length || Math.max(...rows.map((r) => r.cells.reduce((a, x) => a + x.cs, 0)));
    const jc = val(last('jc')), ind = pt(val(last('tblInd'), 'w') || 0), open = `<table style="${css({ width: total ? `${total.toFixed(2)}pt` : '', 'margin-left': jc === 'center' ? 'auto' : jc === 'right' || jc === 'end' ? 'auto' : `${ind - (c.cell ? 0 : pad.left)}pt`, 'margin-right': jc === 'center' ? 'auto' : '' })}"><colgroup>${cols.map((w) => `<col style="width:${w}pt">`).join('')}</colgroup><tbody>`;
    const res = [];
    let buf = '', marks = [];
    const close = () => { if (buf) res.push({ html: `${open}${buf}</tbody></table>`, notes: marks }); buf = ''; marks = []; };
    rows.forEach((r, i) => {
      const h = kid(kid(r.tr, 'trPr'), 'trHeight'), head = i === 0 && use('firstRow', 0x20), types = ['wholeTable', ...(use('noHBand', 0x200) ? [] : [(i - (use('firstRow', 0x20) ? 1 : 0)) % 2 ? 'band2Horz' : 'band1Horz']), ...(i === rows.length - 1 && use('lastRow', 0x40) ? ['lastRow'] : []), ...(head ? ['firstRow'] : [])];
      let before = false, mid = false;
      const tds = r.cells.filter((x) => !x.cont).map((x) => {
        const cs = [...types.flatMap(cond), ...(x.ci === 0 && use('firstColumn', 0x80) ? cond('firstCol') : [])], look0 = [...ss.map((s) => kid(s, 'rPr')), ...cs.map((s) => kid(s, 'rPr'))].filter(Boolean), para0 = [...ss.map((s) => kid(s, 'pPr')), ...cs.map((s) => kid(s, 'pPr'))].filter(Boolean);
        const b = { 'border-top': bd[i ? 'insideH' : 'top'], 'border-bottom': bd[i + x.rs < rows.length ? 'insideH' : 'bottom'], 'border-left': bd[x.ci ? 'insideV' : 'left'], 'border-right': bd[x.ci + x.cs < n ? 'insideV' : 'right'] };
        let back = '';
        for (const q of [...cs.map((s) => kid(s, 'tcPr')), x.q]) { Object.assign(b, borders(kid(q, 'tcBorders'))); const f = val(kid(q, 'shd'), 'fill'); if (f) back = hex(f); }
        const bl = blocks(x.tc, { ...c, cell: true, look: look0, para: para0 }), k = bl.indexOf(BREAK);
        if (k >= 0) { if (bl.slice(0, k).some((y) => y.html)) mid = true; else before = true; }
        marks.push(...bl.flatMap((y) => y.notes || []));
        const mar = Object.fromEntries(kids(kid(x.q, 'tcMar')).map((e) => [{ start: 'left', end: 'right' }[e.localName] || e.localName, pt(val(e, 'w') || 0)])), m = { ...pad, ...mar }, va = val(kid(x.q, 'vAlign')), dir = val(kid(x.q, 'textDirection'));
        return `<td${x.cs > 1 ? ` colspan="${x.cs}"` : ''}${x.rs > 1 ? ` rowspan="${x.rs}"` : ''} style="${css({ ...b, background: back, padding: `${m.top}pt ${m.right}pt ${m.bottom}pt ${m.left}pt`, 'vertical-align': va === 'center' ? 'middle' : va === 'bottom' ? 'bottom' : '', 'writing-mode': /^tbRl/.test(dir || '') ? 'vertical-rl' : '' })}">${joinTight(bl.filter((y) => y.html))}</td>`;
      }).join('');
      const joined = r.cells.some((x) => x.cont); // 上の行から続くセルがあるときは、表を分けない
      if (before && buf && !joined) { const keep = marks; marks = []; close(); res.push(BREAK); marks = keep; }
      buf += `<tr${h ? ` style="height:${pt(val(h))}pt"` : ''}>${tds}</tr>`;
      if (mid && i < rows.length - 1 && !rows[i + 1].cells.some((x) => x.cont)) { close(); res.push(BREAK); }
    });
    close();
    return res;
  };
  const joinTight = (l) => l.map((b, i) => (b.tight && l[i + 1]?.tight === b.tight ? b.html.replace(/margin:([\d.-]+pt) ([\d.-]+pt) [\d.-]+pt/, 'margin:$1 $2 0pt') : b.html)).join('');
  const blocks = (e, c) => [...(e?.children || [])].flatMap((x) => {
    const n = x.localName;
    if (n === 'p') return c.flat ? para(x, c).filter((b) => b.html) : para(x, c);
    if (n === 'tbl') return c.flat ? table(x, c).filter((b) => b.html) : table(x, c);
    if (n === 'sdt') return blocks(kid(x, 'sdtContent'), c);
    return ['ins', 'moveTo', 'customXml'].includes(n) ? blocks(x, c) : [];
  });

  // 節ごとに、用紙・余白・ヘッダーとフッターを決めて、ページに分ける
  const body = kid(doc.documentElement, 'body'), sections = [{ els: [] }], flatten = (e) => kids(e).flatMap((x) => (x.localName === 'sdt' ? flatten(kid(x, 'sdtContent')) : [x]));
  for (const x of flatten(body)) {
    if (x.localName === 'sectPr') { sections.at(-1).pr = x; continue; }
    sections.at(-1).els.push(x);
    const s = x.localName === 'p' && kid(kid(x, 'pPr'), 'sectPr');
    if (s) { sections.at(-1).pr = s; sections.push({ els: [] }); }
  }
  const edge = new Map(), refs = {}, pages = [];
  for (const s of sections) {
    if (!s.els.length && pages.length) continue;
    const size = kid(s.pr, 'pgSz'), m = kid(s.pr, 'pgMar'), g = kid(s.pr, 'docGrid'), cols = +(val(kid(s.pr, 'cols'), 'num') || 1), mar = (k, d) => pt(Math.abs(+(val(m, k) ?? d)));
    const c = { rels: main, field: [], hd: mar('header', 720), ft: mar('footer', 720), width: pt(val(size, 'w') || 11906), height: pt(val(size, 'h') || 16838), top: mar('top', 1440), bottom: mar('bottom', 1440), left: mar('left', 1440), right: mar('right', 1440), pitch: /lines/i.test(val(g, 'type') || '') ? pt(val(g, 'linePitch') || 0) : 0 };
    for (const x of kids(s.pr)) if (/^(header|footer)Reference$/.test(x.localName)) {
      const k = `${x.localName}-${val(x, 'type')}`, p = main.get(x.getAttributeNS(R, 'id'));
      if (!p) continue;
      if (!edge.has(p)) { const d = await parse(p), rels = await relsOf(p.replace(/^word\//, '')); if (d) await load(d, rels); edge.set(p, d && { d, rels }); }
      refs[k] = edge.get(p);
    }
    const here = { ...refs }, title = on(kid(s.pr, 'titlePg')), side = (k, first) => { const r = here[`${k}Reference-${first && title ? 'first' : 'default'}`]; return r ? joinTight(blocks(r.d.documentElement, { ...c, rels: r.rels, field: [], flat: true, pitch: 0 })) : ''; };
    const start = (first) => pages.push({ c, cols, html: [], notes: [], head: side('header', first), foot: side('footer', first) });
    const prev = pages.at(-1), joins = prev && val(kid(s.pr, 'type')) === 'continuous' && prev.c.width === c.width && prev.c.height === c.height;
    if (!joins) start(true); else prev.html.push({ cols });
    for (const x of s.els) for (const b of blocks({ children: [x] }, c)) {
      if (b === BREAK) { if (pages.at(-1).html.some((y) => y.html)) start(false); continue; }
      pages.at(-1).html.push(b);
      pages.at(-1).notes.push(...(b.notes || []));
    }
  }
  while (pages.length > 1 && !pages.at(-1).html.some((b) => b.html)) pages.pop();
  const flow = (p) => { // 段組みの違う部分ごとにまとめる
    const runs = [{ cols: p.cols, l: [] }];
    for (const b of p.html) { if (b.cols) runs.push({ cols: b.cols, l: [] }); else runs.at(-1).l.push(b); }
    return runs.map((r) => (r.cols > 1 ? `<div style="columns:${r.cols};column-gap:18pt">${joinTight(r.l)}</div>` : joinTight(r.l))).join('');
  };
  const html = pages.map((p, i) => {
    const { c } = p, num = (h) => h.replaceAll(PAGE, String(i + 1)).replaceAll(TOTAL, String(pages.length));
    const fn = p.notes.filter((n) => n.el).map((n) => `<div class="fn"><sup>${n.note}</sup> ${joinTight(blocks(n.el, { ...c, flat: true, cell: true }))}</div>`).join('');
    return `<section class="sheet" style="width:${c.width}pt;min-height:${c.height}pt;padding:${c.top}pt ${c.right}pt ${c.bottom}pt ${c.left}pt"><div class="hd" style="top:${c.hd}pt;left:${c.left}pt;right:${c.right}pt">${num(p.head)}</div>${num(flow(p))}${fn ? `<div class="fns">${fn}</div>` : ''}<div class="ft" style="bottom:${c.ft}pt;left:${c.left}pt;right:${c.right}pt">${num(p.foot)}</div></section>`;
  });
  return { html, width: pages[0].c.width * (96 / 72), tab: pt(val(any(settings, 'defaultTabStop')[0]) || 720), notes: [...notes] };
}

export const DOCX_CSS = `
.sheet { position: relative; z-index: 0; box-sizing: border-box; display: flow-root; color: #000; text-autospace: normal; line-break: strict; }
.hd, .ft { position: absolute; }
.p { white-space: pre-wrap; overflow-wrap: break-word; tab-size: var(--tab, 36pt); } .p sup, .p sub { font-size: .65em; line-height: 0; } .p > .lb { display: inline-block; text-indent: 0; }
.fl { display: flex; } .fill { flex: 1; margin: 0 3pt; } .dots .fill { border-bottom: 1pt dotted #555; margin-bottom: .35em; }
table { border-collapse: collapse; table-layout: fixed; } td { vertical-align: top; overflow-wrap: anywhere; }
.pic, .grp, .no, .shp { display: inline-block; position: relative; box-sizing: border-box; text-indent: 0; vertical-align: bottom; } .pic { overflow: hidden; } .pic img { position: absolute; max-width: none; } .p > .pic { max-width: none; }
.no { border: 1px dashed #999; color: #666; font: 9pt/1.4 sans-serif; text-align: center; padding: 4pt; overflow: hidden; }
.fns { border-top: .5pt solid #000; margin-top: 14pt; padding-top: 4pt; font-size: 9pt; } .fn { display: flex; gap: 3pt; }
`;
