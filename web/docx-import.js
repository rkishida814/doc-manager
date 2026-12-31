// Word → 原稿。読み取れないものは、黙って捨てずに notes で知らせる
import { escapeHTML, newId, tagOfLevel, DEFAULT_LEVELS } from '../src/core/blocks.js';
import { addItems } from './cite.js';
import { LATIN, JAPANESE } from './schema.js';
import { BIB, CELL, LEVEL_STYLE, diffFmt, levelStyle, strFmt } from './format.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const kids = (e, n) => [...(e?.children || [])].filter((c) => c.namespaceURI === W && (!n || c.localName === n));
const kid = (e, n) => kids(e, n)[0];
const all = (e, n) => [...e.getElementsByTagNameNS(W, n)];
const val = (e, k = 'val') => e?.getAttributeNS(W, k) ?? null;
const on = (e) => Boolean(e) && !['0', 'false', 'none'].includes(val(e));
const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

// known：プロジェクトで決めてあるレイアウトレベル。無ければ、Word の見出しの名前と書式から作る
export async function fromDocx(file, library, known) {
  const zip = await window.JSZip.loadAsync(file);
  const read = async (n) => { const f = zip.file(n); return f ? new DOMParser().parseFromString(await f.async('string'), 'application/xml') : null; };
  const doc = await read('word/document.xml');
  if (!doc) throw new Error('Word ファイル（.docx）として読み込み不可');
  const [styles, cm, cmEx] = [await read('word/styles.xml'), await read('word/comments.xml'), await read('word/commentsExtended.xml')];

  const lost = {};
  const miss = (k) => { lost[k] = (lost[k] || 0) + 1; };

  // 段落番号・箇条書き。Word が自動で付ける番号は本文の文字に入っていないので、数え直して文字にする
  const numbering = await read('word/numbering.xml'), absOf = new Map(), numDef = new Map(), labels = new Map(), numLv = new Map();
  if (numbering) {
    for (const a of kids(numbering.documentElement, 'abstractNum')) absOf.set(val(a, 'abstractNumId'), new Map(kids(a, 'lvl').map((l) => [+val(l, 'ilvl'), l])));
    for (const n of kids(numbering.documentElement, 'num')) numDef.set(val(n, 'numId'), { abs: val(kid(n, 'abstractNumId')), over: kids(n, 'lvlOverride') });
  }

  // 見出しのレベル（スタイルのアウトラインレベル。基にしたスタイルもたどる）。0 はタイトル、1〜9 は見出し
  const st = new Map(styles ? all(styles, 'style').map((s) => [val(s, 'styleId'), s]) : []);
  const guess = new Map(); // 見出しスタイルの無い文書で、番号と太字から判定した見出し
  const levelOf = (p) => {
    if (guess.has(p)) return guess.get(p);
    const pr = kid(p, 'pPr');
    const own = val(kid(pr, 'outlineLvl'));
    if (own !== null && +own < 9) return +own + 1;
    let id = val(kid(pr, 'pStyle'));
    for (let n = 0; id && n < 10; n++) {
      const s = st.get(id);
      if (!s) return null;
      if (/^title$/i.test(val(kid(s, 'name')) || '')) return 0;
      const l = val(kid(kid(s, 'pPr'), 'outlineLvl'));
      if (l !== null) return +l < 9 ? +l + 1 : null;
      id = val(kid(s, 'basedOn'));
    }
    return null;
  };

  const AIUEO = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン';
  const roman = (n) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, c]) => { while (n >= v) { s += c; n -= v; } return s; }, '');
  const figure = (n, f) => {
    if (f === 'none') return '';
    if (/^(lower|upper)Letter$/.test(f)) { const c = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26)); return f[0] === 'u' ? c.toUpperCase() : c; }
    if (/^(lower|upper)Roman$/.test(f)) return f[0] === 'u' ? roman(n).toUpperCase() : roman(n);
    if (/^aiueo/.test(f)) return AIUEO[(n - 1) % AIUEO.length];
    if (/^decimalEnclosedCircle/.test(f) && n <= 20) return String.fromCodePoint(0x245f + n);
    return f === 'decimalZero' && n < 10 ? `0${n}` : String(n);
  };
  const counts = new Map(), started = new Set();
  for (const p of numbering ? all(doc, 'p') : []) {
    let np = kid(kid(p, 'pPr'), 'numPr'), sid = val(kid(kid(p, 'pPr'), 'pStyle')), lvl = val(kid(np, 'ilvl')), id = val(kid(np, 'numId'));
    for (let n = 0; id === null && sid && n < 10; n++) { const s = st.get(sid); np = kid(kid(s, 'pPr'), 'numPr'); id = val(kid(np, 'numId')); lvl ??= val(kid(np, 'ilvl')); if (id === null) sid = val(kid(s, 'basedOn')); }
    const def = numDef.get(id), lv = absOf.get(def?.abs);
    if (!lv?.size) continue;
    const at = lvl === null ? [...lv].find(([, l]) => val(kid(l, 'pStyle')) === sid)?.[0] ?? 0 : +lvl, l = lv.get(at), c = counts.get(def.abs) || [], start = (k) => +(val(kid(lv.get(k), 'start')) ?? 1);
    if (!l) continue;
    if (!started.has(id)) { started.add(id); for (const o of def.over) { const v = val(kid(o, 'startOverride')); if (v !== null) c[+val(o, 'ilvl')] = +v - 1; } }
    c[at] = (c[at] ?? start(at) - 1) + 1;
    c.length = at + 1;
    counts.set(def.abs, c);
    numLv.set(p, kid(l, 'pPr'));
    const label = val(kid(l, 'numFmt')) === 'bullet' ? '•' : (val(kid(l, 'lvlText')) || '').replace(/%(\d)/g, (_, k) => figure(c[k - 1] ?? start(k - 1), val(kid(lv.get(k - 1), 'numFmt')) || 'decimal')).trim();
    if (label) labels.set(p, label);
  }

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
  const style = { latin: LATIN.includes(font) ? font : 'Times New Roman', ja: JAPANESE.includes(JN[jaFont] || jaFont) ? JN[jaFont] || jaFont : 'MS Mincho', size };

  // 段落の設定。docDefaults → 段落スタイル（基にしたスタイルから順に） → 段落への直接の指定、の順に上書きする
  const chainOf = (p) => { const a = []; let s = st.get(val(kid(kid(p, 'pPr'), 'pStyle'))) || normal; while (s && a.length < 12) { a.unshift(s); s = st.get(val(kid(s, 'basedOn'))); } return a; };
  const dpr = styles && kid(kid(kid(styles.documentElement, 'docDefaults'), 'pPrDefault'), 'pPr');
  const JC = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' };
  const r2 = (x) => Math.round(x * 100) / 100, tw = (v) => r2(+v / 20 / size), lines = (v) => r2(+v / 240);
  const layoutOf = (p) => {
    const o = { align: 'left', left: 0, right: 0, first: 0, before: 0, after: 0, line: 1 };
    for (const pr of [dpr, ...chainOf(p).map((s) => kid(s, 'pPr')), numLv.get(p), kid(p, 'pPr')]) {
      if (!pr) continue;
      const jc = JC[val(kid(pr, 'jc'))], ind = kid(pr, 'ind'), sp = kid(pr, 'spacing');
      if (jc) o.align = jc;
      if (ind) {
        const get = (...ks) => { for (const k of ks) { const c = val(ind, `${k}Chars`); if (+c) return r2(+c / 100); } for (const k of ks) { const v = val(ind, k); if (v !== null) return tw(v); } return ks.some((k) => val(ind, `${k}Chars`) !== null) ? 0 : null; };
        const left = get('left', 'start'), right = get('right', 'end'), first = get('firstLine'), hang = get('hanging');
        if (left !== null) o.left = Math.max(0, left);
        if (right !== null) o.right = Math.max(0, right);
        if (hang) o.first = -hang; else if (first !== null || hang !== null) o.first = first || 0;
      }
      if (sp) {
        for (const k of ['before', 'after']) { const v = val(sp, k), l = val(sp, `${k}Lines`); if (v !== null) o[k] = lines(v); else if (l !== null) o[k] = r2(+l / 100); }
        const l = val(sp, 'line'), rule = val(sp, 'lineRule');
        if (l !== null) o.line = !rule || rule === 'auto' ? lines(l) : r2(+l / 20 / size / 1.15); // 固定値・最小値は、近い倍数にする
      }
    }
    if (labels.has(p) && o.left + o.first < 0) o.first = r2(-o.left); // 番号を余白へはみ出させない
    return o;
  };
  // 見出しの文字の書式（いちばん長く使われているもの）
  const most = (rows, d) => { const m = new Map(); for (const [k, n] of rows) m.set(k, (m.get(k) || 0) + n); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? d; };
  const len = (e) => all(e, 't').reduce((s, t) => s + t.textContent.length, 0);
  const headText = (p) => {
    const base2 = [base, ...chainOf(p).map((s) => kid(s, 'rPr'))];
    const last = (own, k, f) => { let x = null; for (const pr of [...base2, own]) { const e = kid(pr, k); if (e) x = f(e); } return x; };
    const rs = all(p, 'r').map((r) => [kid(r, 'rPr'), len(r)]).filter((x) => x[1]);
    if (!rs.length) rs.push([null, 1]);
    return { b: most(rs.map(([o, n]) => [last(o, 'b', on) ? 1 : 0, n])), i: most(rs.map(([o, n]) => [last(o, 'i', on) ? 1 : 0, n])), size: most(rs.map(([o, n]) => [last(o, 'sz', (e) => +val(e) / 2) || 10, n])) };
  };
  // いちばん多く使われている段落設定を、文書全体・レベルごとの設定にする。違う段落だけが、個別の設定を持つ
  let inBib = 0;
  const counted = (p) => { // 表の中と文献リストは数えない
    for (let e = p.parentElement; e; e = e.parentElement) if (e.localName === 'tbl' || (e.localName === 'sdt' && val(kid(kid(e, 'sdtPr'), 'tag')) === 'MENDELEY_BIBLIOGRAPHY')) return false;
    const d = all(p, 'fldChar').reduce((n, x) => n + ({ begin: 1, end: -1 }[val(x, 'fldCharType')] || 0), 0), was = inBib;
    if (was || all(p, 'instrText').some((x) => /Mendeley Bibliography|ZOTERO_BIBL/i.test(x.textContent))) { inBib = Math.max(0, was + d); return false; }
    return true;
  };
  const paras = all(doc, 'p').filter(counted);
  if (!paras.some((p) => len(p) && levelOf(p) !== null)) {
    let first = true;
    for (const p of paras) {
      const own = all(p, 't').map((t) => t.textContent).join('').trim(), text = `${labels.has(p) ? `${labels.get(p)} ` : ''}${own}`;
      if (!own) continue;
      const f = headText(p), top = first;
      first = false;
      if (top && f.b && text.length <= 300) { guess.set(p, 0); continue; }
      if (text.length > 150 || /[.。．,、:：;；]$/.test(text)) continue;
      const no = text.match(/^([1-9]\d?(?:\.\d{1,2})*)(\.?)[\s\u3000]+(?![a-z])\S/), depth = no ? no[1].split('.').length : 0;
      if (depth > 1 || (depth === 1 && no[2] && f.b)) guess.set(p, depth);
      else if (!no && !labels.has(p) && f.b && !f.i && text.length <= 80 && !/^(fig(ure)?|table|scheme|図|表)[\s.]*S?\d/i.test(text)) guess.set(p, 1);
    }
    if (![...guess.values()].some((n) => n)) guess.clear();
  }
  const flat = paras.map((p) => ({ p, n: levelOf(p), len: len(p), o: layoutOf(p) }));
  const common = (rows) => Object.fromEntries(Object.keys(rows[0].o).map((k) => [k, most(rows.map((x) => [x.o[k], x.len]))]));
  const bodies = flat.filter((x) => x.n === null && x.len);
  Object.assign(style, bodies.length ? common(bodies) : layoutOf(doc.documentElement));
  const heads = flat.filter((x) => x.n !== null && x.len);
  for (const x of heads) Object.assign(x.o, headText(x.p));
  const levels = structuredClone(known || DEFAULT_LEVELS), lvId = new Map();
  if (heads.some((x) => x.n === 0)) { if (!levels.some((l) => l.id === 't')) levels.unshift({ id: 't', name: 'タイトル' }); lvId.set(0, 't'); }
  for (let n = 1; n <= Math.max(0, ...heads.map((x) => x.n)); n++) {
    const s = [...st.values()].find((e) => new RegExp(`^heading ${n}$`, 'i').test(val(kid(e, 'name')) || '')), alias = val(kid(s, 'aliases'))?.split(',')[0].trim();
    let l = levels.filter((x) => x.id !== 't')[n - 1];
    if (!l) levels.push(l = { id: newId('v'), name: alias || `見出し ${n}` }); else if (alias && !known) l.name = alias;
    lvId.set(n, l.id);
  }
  for (const [n, id] of lvId) {
    const l = levels.find((x) => x.id === id), rows = heads.filter((x) => x.n === n);
    if (rows.length && !known?.some((x) => x.id === id)) l.style = diffFmt(common(rows), { ...style, ...LEVEL_STYLE });
  }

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
      if (on(kid(p, 'i')) && !heading?.i) h = `<i>${h}</i>`;
      if (on(kid(p, 'b')) && !heading?.b) h = `<b>${h}</b>`;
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
    const n = inCell ? null : levelOf(p), lv = n === null ? null : lvId.get(n) ?? levels[levels.length - 1].id;
    const tag = lv === null ? 'p' : tagOfLevel(lv), head = lv === null ? null : headText(p);
    const { align, ...fmt } = diffFmt({ ...layoutOf(p), ...head }, inCell ? CELL : lv === null ? style : { ...style, ...levelStyle(levels, lv) }), f = strFmt(fmt);
    const inner = inlines(p, head), label = inner && labels.get(p);
    return `<${tag}${inCell ? '' : ` id="${newId()}"`}${align ? ` data-align="${align}"` : ''}${f ? ` data-fmt="${f}"` : ''}${tag === 'h5' ? ` data-lv="${lv}"` : ''}>${label ? `${escapeHTML(label)} ` : ''}${inner}</${tag}>`;
  };
  const table = (t) => {
    const rows = kids(t, 'tr').map((tr) => { let ci = 0; return kids(tr, 'tc').map((tc) => { const pr = kid(tc, 'tcPr'), cs = +(val(kid(pr, 'gridSpan')) || 1), vm = kid(pr, 'vMerge'); const o = { tc, cs, ci, cont: vm && val(vm) !== 'restart', rs: 1 }; ci += cs; return o; }); });
    rows.forEach((r, i) => r.forEach((c) => { if (!c.cont) for (let k = i + 1; k < rows.length && rows[k].find((d) => d.ci === c.ci)?.cont; k++) c.rs++; }));
    return `<table id="${newId()}"><tbody>${rows.map((r) => `<tr>${r.filter((c) => !c.cont).map((c) => `<td${c.cs > 1 ? ` colspan="${c.cs}"` : ''}${c.rs > 1 ? ` rowspan="${c.rs}"` : ''}>${all(c.tc, 'p').map((p) => para(p, true)).join('') || '<p></p>'}</td>`).join('')}</tr>`).filter((x) => x !== '<tr></tr>').join('')}</tbody></table>`;
  };
  const out = [];
  let bib = false, skip = 0;
  const putBib = (p) => {
    if (bib) return;
    bib = true;
    const o = p ? layoutOf(p) : {};
    if (o.first < 0) o.left = Math.max(o.left, -o.first); else { delete o.left; delete o.first; } // ぶら下げの無いリストは、既定の幅でそろえる
    if (p && !kid(kid(p, 'pPr'), 'jc')) delete o.align; // 両端揃えは、リスト自体に指定があるときだけ（DOI の前後で字間が広がるため）
    const { align, ...fmt } = diffFmt(o, { ...style, ...BIB }), f = strFmt(fmt);
    out.push(`<div data-bib="1" id="${newId()}"${align ? ` data-align="${align}"` : ''}${f ? ` data-fmt="${f}"` : ''}></div>`);
  };
  const body = (e) => {
    for (const c of kids(e)) {
      if (c.localName === 'p') {
        const code = all(c, 'instrText').map((x) => x.textContent).join('');
        const depth = all(c, 'fldChar').reduce((s, x) => s + ({ begin: 1, end: -1 }[val(x, 'fldCharType')] || 0), 0);
        if (skip) { skip = Math.max(0, skip + depth); continue; } // 文献リストのフィールドの続き
        if (/Mendeley Bibliography|ZOTERO_BIBL/i.test(code)) { putBib(c); skip = Math.max(0, depth); continue; }
        out.push(para(c));
      } else if (c.localName === 'tbl') out.push(table(c));
      else if (c.localName === 'sdt') { if (val(kid(kid(c, 'sdtPr'), 'tag')) === 'MENDELEY_BIBLIOGRAPHY') putBib(all(c, 'p')[0]); else body(kid(c, 'sdtContent')); }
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
  return { text: out.join('\n') + '\n', comments, style, levels, mendeley, guessed: guess.size, notes: Object.entries(lost).map(([k, n]) => `${k} ${n} か所`) };
}
