// Word → 原稿。読み取れないものは、黙って捨てずに notes で知らせる
import { escapeHTML, newId } from '../src/core/blocks.js';
import { addItems } from './cite.js';
import { LATIN, JAPANESE } from './schema.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const kids = (e, n) => [...(e?.children || [])].filter((c) => c.namespaceURI === W && (!n || c.localName === n));
const kid = (e, n) => kids(e, n)[0];
const all = (e, n) => [...e.getElementsByTagNameNS(W, n)];
const val = (e, k = 'val') => e?.getAttributeNS(W, k) ?? null;
const on = (e) => Boolean(e) && !['0', 'false', 'none'].includes(val(e));
const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

export async function fromDocx(file, library) {
  const zip = await window.JSZip.loadAsync(file);
  const read = async (n) => { const f = zip.file(n); return f ? new DOMParser().parseFromString(await f.async('string'), 'application/xml') : null; };
  const doc = await read('word/document.xml');
  if (!doc) throw new Error('Word ファイル（.docx）として読めませんでした');
  const [styles, cm, cmEx] = [await read('word/styles.xml'), await read('word/comments.xml'), await read('word/commentsExtended.xml')];

  const lost = {};
  const miss = (k) => { lost[k] = (lost[k] || 0) + 1; };

  // 見出しの段階（スタイルのアウトラインレベル。基にしたスタイルもたどる）
  const st = new Map(styles ? all(styles, 'style').map((s) => [val(s, 'styleId'), s]) : []);
  const levelOf = (p) => {
    const pr = kid(p, 'pPr');
    const own = val(kid(pr, 'outlineLvl'));
    if (own !== null && +own < 9) return Math.min(3, +own + 1);
    let id = val(kid(pr, 'pStyle'));
    for (let n = 0; id && n < 10; n++) {
      const s = st.get(id);
      if (!s) return null;
      if (/^title$/i.test(val(kid(s, 'name')) || '')) return 0;
      const l = val(kid(kid(s, 'pPr'), 'outlineLvl'));
      if (l !== null) return +l < 9 ? Math.min(3, +l + 1) : null;
      id = val(kid(s, 'basedOn'));
    }
    return null;
  };

  // いちばん多く使われている文字の大きさ・フォントを、文書全体の設定にする
  const base = styles && kid(kid(kid(styles.documentElement, 'docDefaults'), 'rPrDefault'), 'rPr');
  const normal = [...st.values()].find((s) => val(s, 'default') === '1' && val(s, 'type') === 'paragraph');
  const nr = kid(normal, 'rPr');
  const dSize = +(val(kid(nr, 'sz')) || val(kid(base, 'sz')) || 20) / 2;
  const dFont = val(kid(nr, 'rFonts'), 'ascii') || val(kid(base, 'rFonts'), 'ascii');
  const count = (f, d) => { const m = new Map(); for (const r of all(doc, 'r')) { const n = all(r, 't').reduce((s, t) => s + t.textContent.length, 0); const k = f(kid(r, 'rPr')) ?? d; m.set(k, (m.get(k) || 0) + n); } return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? d; };
  const size = count((p) => (val(kid(p, 'sz')) ? +val(kid(p, 'sz')) / 2 : null), dSize);
  const font = count((p) => val(kid(p, 'rFonts'), 'ascii'), dFont);
  const jaFont = count((p) => val(kid(p, 'rFonts'), 'eastAsia'), val(kid(nr, 'rFonts'), 'eastAsia'));
  const JN = { 'ＭＳ 明朝': 'MS Mincho', 'ＭＳ ゴシック': 'MS Gothic', '游明朝': 'Yu Mincho', '游ゴシック': 'Yu Gothic' };
  const style = { latin: LATIN.includes(font) ? font : 'Times New Roman', ja: JAPANESE.includes(JN[jaFont] || jaFont) ? JN[jaFont] || jaFont : 'MS Mincho', size, line: 1.5 };

  // コメント
  const cmap = new Map(), comments = [];
  if (cm) {
    const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml', W15 = 'http://schemas.microsoft.com/office/word/2012/wordml';
    const ex = new Map(cmEx ? [...cmEx.getElementsByTagNameNS(W15, 'commentEx')].map((e) => [e.getAttributeNS(W15, 'paraId'), e]) : []);
    const byPara = new Map(), rows = [];
    for (const c of all(cm, 'comment')) {
      const ps = all(c, 'p'), pid = ps[ps.length - 1]?.getAttributeNS(W14, 'paraId');
      const x = { id: newId('c'), author: val(c, 'author') || '不明', at: val(c, 'date') || new Date().toISOString(), text: ps.map((p) => all(p, 't').map((t) => t.textContent).join('')).join('\n') };
      if (pid) byPara.set(pid, x);
      rows.push([val(c, 'id'), x, ex.get(pid)]);
    }
    for (const [wid, x, e] of rows) {
      const parent = byPara.get(e?.getAttributeNS(W15, 'paraIdParent'));
      if (parent) (parent.replies ||= []).push(x);
      else { x.resolved = e?.getAttributeNS(W15, 'done') === '1'; x.replies ||= []; comments.push(x); cmap.set(wid, x.id); }
    }
  }

  const cite = (cit) => {
    const items = (cit.citationItems || []).filter((c) => c.itemData);
    if (!items.length) return null;
    const m = addItems(library, items.map((c) => ({ ...c.itemData, id: String(c.itemData.id ?? c.id).replace(/[^\w-]/g, '_') })));
    return `<cite data-refs="${escapeHTML([...m.values()].join(','))}"></cite>`;
  };

  const openC = new Set();
  let field = null; // 旧 Mendeley Desktop・Zotero が使うフィールド
  const wrapC = (h) => [...openC].reduce((x, c) => `<span data-c="${c}">${x}</span>`, h);
  const run = (r, heading) => {
    let h = '';
    const p = kid(r, 'rPr');
    for (const c of kids(r)) {
      if (c.localName === 'fldChar') {
        const t = val(c, 'fldCharType');
        if (t === 'begin') field = { code: '', up: field, show: false, done: null };
        else if (field && t === 'separate') { field.show = true; field.done = fieldHTML(field.code); if (field.done) h += field.done; } else if (field && t === 'end') { if (!field.show) { const d = fieldHTML(field.code); if (d) h += d; } field = field.up; }
      } else if (c.localName === 'instrText') { if (field) field.code += c.textContent; } else if (field && (field.done || !field.show)) continue; // 引用の番号はアプリが付け直す
      else if (c.localName === 't') h += escapeHTML(c.textContent);
      else if (c.localName === 'tab') h += '\t';
      else if (c.localName === 'br' && val(c, 'type') !== 'page') h += '<br>';
      else if (c.localName === 'noBreakHyphen') h += '‑';
      else if (c.localName === 'sym') { h += '□'; miss('記号フォントの文字'); } else if (['drawing', 'pict', 'object'].includes(c.localName)) { h += '[図]'; miss('図'); } else if (['footnoteReference', 'endnoteReference'].includes(c.localName)) miss('脚注');
    }
    if (!h) return '';
    if (/^<cite[^>]*><\/cite>$/.test(h)) return wrapC(h);
    if (p) {
      const s = val(kid(p, 'sz')), f = val(kid(p, 'rFonts'), 'ascii'), col = val(kid(p, 'color')), v = val(kid(p, 'vertAlign'));
      if (v === 'subscript') h = `<sub>${h}</sub>`; else if (v === 'superscript') h = `<sup>${h}</sup>`;
      if (on(kid(p, 'strike'))) h = `<s>${h}</s>`;
      if (on(kid(p, 'u'))) h = `<u>${h}</u>`;
      if (on(kid(p, 'i')) && !heading) h = `<i>${h}</i>`;
      if (on(kid(p, 'b')) && !heading) h = `<b>${h}</b>`;
      if (col && /^[0-9a-f]{6}$/i.test(col) && col !== '000000') h = `<span data-color="#${col.toLowerCase()}">${h}</span>`;
      if (s && +s / 2 !== size && !heading) h = `<span data-pt="${+s / 2}">${h}</span>`;
      if (f && f !== font && [...LATIN, ...JAPANESE].includes(f)) h = `<span data-font="${escapeHTML(f)}">${h}</span>`;
    }
    return wrapC(h);
  };
  const fieldHTML = (code) => {
    if (/Mendeley Bibliography|ZOTERO_BIBL/i.test(code)) return null;
    const i = code.indexOf('{');
    if (!/CSL_CITATION/.test(code) || i < 0) return null;
    try { return cite(JSON.parse(code.slice(i, code.lastIndexOf('}') + 1))); } catch { return null; }
  };
  const inlines = (e, heading) => {
    let h = '';
    for (const c of [...e.children]) {
      const n = c.localName;
      if (c.namespaceURI !== W) { if (/^oMath/.test(n)) { h += escapeHTML([...c.getElementsByTagName('*')].filter((x) => x.localName === 't').map((x) => x.textContent).join('')); miss('数式（文字だけ読み込み）'); } else if (n === 'AlternateContent') { miss('図'); h += '[図]'; } continue; }
      if (n === 'r') h += run(c, heading);
      else if (n === 'commentRangeStart') { const id = cmap.get(val(c, 'id')); if (id) openC.add(id); } else if (n === 'commentRangeEnd') openC.delete(cmap.get(val(c, 'id')));
      else if (n === 'del' || n === 'moveFrom') miss('変更履歴（承諾した形で読み込み）');
      else if (n === 'ins' || n === 'moveTo') { miss('変更履歴（承諾した形で読み込み）'); h += inlines(c, heading); } else if (n === 'sdt') {
        const tag = val(kid(kid(c, 'sdtPr'), 'tag')) || '';
        let x = null;
        if (tag.startsWith('MENDELEY_CITATION_v3_')) { try { x = cite(JSON.parse(unb64(tag.slice(21)))); } catch { miss('読めなかった引用（文字のまま）'); } }
        h += x ? wrapC(x) : inlines(kid(c, 'sdtContent') || c, heading);
      } else if (['hyperlink', 'smartTag', 'fldSimple'].includes(n)) h += inlines(c, heading);
    }
    return h;
  };
  const para = (p, inCell) => {
    const pr = kid(p, 'pPr'), level = inCell ? null : levelOf(p);
    if (kid(pr, 'numPr') && level === null) miss('箇条書きの記号・番号');
    const jc = { center: 'center', right: 'right', end: 'right', both: 'justify' }[val(kid(pr, 'jc'))];
    const tag = level === null ? 'p' : `h${level + 1}`;
    return `<${tag}${inCell ? '' : ` id="${newId()}"`}${jc && jc !== 'justify' ? ` data-align="${jc}"` : ''}>${inlines(p, level !== null)}</${tag}>`;
  };
  const table = (t) => {
    const rows = kids(t, 'tr').map((tr) => { let ci = 0; return kids(tr, 'tc').map((tc) => { const pr = kid(tc, 'tcPr'), cs = +(val(kid(pr, 'gridSpan')) || 1), vm = kid(pr, 'vMerge'); const o = { tc, cs, ci, cont: vm && val(vm) !== 'restart', rs: 1 }; ci += cs; return o; }); });
    rows.forEach((r, i) => r.forEach((c) => { if (!c.cont) for (let k = i + 1; k < rows.length && rows[k].find((d) => d.ci === c.ci)?.cont; k++) c.rs++; }));
    return `<table id="${newId()}"><tbody>${rows.map((r) => `<tr>${r.filter((c) => !c.cont).map((c) => `<td${c.cs > 1 ? ` colspan="${c.cs}"` : ''}${c.rs > 1 ? ` rowspan="${c.rs}"` : ''}>${all(c.tc, 'p').map((p) => para(p, true)).join('') || '<p></p>'}</td>`).join('')}</tr>`).filter((x) => x !== '<tr></tr>').join('')}</tbody></table>`;
  };
  const out = [];
  let bib = false, skip = 0;
  const putBib = () => { if (!bib) { bib = true; out.push(`<div data-bib="1" id="${newId()}"></div>`); } };
  const body = (e) => {
    for (const c of kids(e)) {
      if (c.localName === 'p') {
        const code = all(c, 'instrText').map((x) => x.textContent).join('');
        const depth = all(c, 'fldChar').reduce((s, x) => s + ({ begin: 1, end: -1 }[val(x, 'fldCharType')] || 0), 0);
        if (skip) { skip = Math.max(0, skip + depth); continue; } // 文献リストのフィールドの続き
        if (/Mendeley Bibliography|ZOTERO_BIBL/i.test(code)) { putBib(); skip = Math.max(0, depth); continue; }
        out.push(para(c));
      } else if (c.localName === 'tbl') out.push(table(c));
      else if (c.localName === 'sdt') { if (val(kid(kid(c, 'sdtPr'), 'tag')) === 'MENDELEY_BIBLIOGRAPHY') putBib(); else body(kid(c, 'sdtContent')); }
    }
  };
  body(kid(doc.documentElement, 'body'));

  // 引用スタイルの設定を引き継ぐ
  let mendeley = null;
  for (const n of Object.keys(zip.files)) {
    if (!/^word\/webextensions\/webextension\d*\.xml$/.test(n)) continue;
    const x = await read(n);
    const p = [...x.getElementsByTagName('*')].find((e) => e.getAttribute('name') === 'MENDELEY_CITATIONS_STYLE');
    try { mendeley = JSON.parse(p.getAttribute('value')); if (mendeley.id) mendeley.id = mendeley.id.replace(/^http:/, 'https:'); } catch { /* 設定が無い */ }
  }
  return { text: out.join('\n') + '\n', comments, style, mendeley, notes: Object.entries(lost).map(([k, n]) => `${k} ${n} か所`) };
}
