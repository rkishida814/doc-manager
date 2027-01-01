// Word の数式（OMML）→ 本文の文字と書式。上付き・下付き・斜体・括弧・分数・根号などを、1 行の文字で表す
import { escapeHTML } from '../src/core/blocks.js';

const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const kids = (e, n) => [...(e?.children || [])].filter((c) => c.namespaceURI === M && (!n || c.localName === n));
const kid = (e, n) => kids(e, n)[0];
const val = (e) => (e ? e.getAttributeNS(M, 'val') ?? '' : null);
const plain = (h) => h.replace(/<[^>]*>/g, '').replace(/&\w+;/g, '?').trim();
const SIGN = /[+−=/×·±<>?]/;
const paren = (h) => `(${h})`;
const unit = (h) => (/^[\p{L}\p{M}\p{N}.]+$/u.test(plain(h)) || !plain(h) ? h : paren(h)); // 分数の上下・根号の中は、ひと続きの文字でなければ括弧を付ける

// 上付き・下付きの中では、さらに小さい字を使えないので、^ と _ で書く
const script = (tag, h) => (plain(h) ? `<${tag}>${h.replace(/<(sub|sup)>(.*?)<\/\1>/g, (_, t, x) => `${t === 'sup' ? '^' : '_'}${plain(x).length > 1 ? paren(x) : x}`)}</${tag}>` : '');
const base = (e) => { const h = seq(e), k = kids(e).filter((c) => !/Pr$/.test(c.localName)); return k.some((c) => c.localName === 'f') || (SIGN.test(plain(h)) && !(k.length === 1 && k[0].localName === 'd')) ? paren(h) : h; };

function run(r) {
  const p = kid(r, 'rPr'), sty = val(kid(p, 'sty')) ?? 'i', nor = Boolean(kid(p, 'nor')); // 指定が無ければ、文字は斜体
  const t = kids(r, 't').map((x) => x.textContent).join('');
  let h = escapeHTML(nor ? t : t.replace(/-/g, '−'));
  if (!nor && /i/.test(sty)) h = h.replace(/&\w+;|(\p{L}[\p{L}\p{M}]*)/gu, (x, w) => (w ? `<i>${w}</i>` : x));
  return !nor && /b/.test(sty) ? `<b>${h}</b>` : h;
}

const rows = (e, sep) => kids(e, 'e').map(seq).join(sep);
const MAKE = {
  r: run,
  f: (e) => (val(kid(kid(e, 'fPr'), 'type')) === 'noBar' ? paren(`${seq(kid(e, 'num'))}; ${seq(kid(e, 'den'))}`) : `${unit(seq(kid(e, 'num')))}/${unit(seq(kid(e, 'den')))}`),
  sSup: (e) => base(kid(e, 'e')) + script('sup', seq(kid(e, 'sup'))),
  sSub: (e) => base(kid(e, 'e')) + script('sub', seq(kid(e, 'sub'))),
  sSubSup: (e) => base(kid(e, 'e')) + script('sub', seq(kid(e, 'sub'))) + script('sup', seq(kid(e, 'sup'))),
  sPre: (e) => script('sub', seq(kid(e, 'sub'))) + script('sup', seq(kid(e, 'sup'))) + base(kid(e, 'e')),
  rad: (e) => `${script('sup', seq(kid(e, 'deg')))}√${unit(seq(kid(e, 'e')))}`,
  d: (e) => { const p = kid(e, 'dPr'), c = (n, v) => escapeHTML(val(kid(p, n)) ?? v); return c('begChr', '(') + rows(e, c('sepChr', '|')) + c('endChr', ')'); },
  nary: (e) => `${escapeHTML(val(kid(kid(e, 'naryPr'), 'chr')) || '∫')}${script('sub', seq(kid(e, 'sub')))}${script('sup', seq(kid(e, 'sup')))} ${seq(kid(e, 'e'))}`,
  func: (e) => { const x = seq(kid(e, 'e')); return `${seq(kid(e, 'fName'))}${/^[([{|]/.test(plain(x)) ? '' : ' '}${x}`; },
  limLow: (e) => seq(kid(e, 'e')) + script('sub', seq(kid(e, 'lim'))),
  limUpp: (e) => seq(kid(e, 'e')) + script('sup', seq(kid(e, 'lim'))),
  acc: (e) => over(seq(kid(e, 'e')), val(kid(kid(e, 'accPr'), 'chr')) || '\u0302'),
  bar: (e) => over(seq(kid(e, 'e')), val(kid(kid(e, 'barPr'), 'pos')) === 'top' ? '\u0305' : '\u0332'),
  m: (e) => kids(e, 'mr').map((r) => rows(r, ', ')).join('; '),
  eqArr: (e) => rows(e, '<br>'),
  oMathPara: (e) => kids(e, 'oMath').map(seq).join('<br>'),
};
// 文字の上や下に付く記号は、1 文字ごとに付ける
const over = (h, mark) => h.replace(/<[^>]*>|&\w+;|\p{L}|\p{N}/gu, (x) => (x.length > 1 && /^[<&]/.test(x) ? x : x + mark));

function seq(e) {
  const out = [];
  for (const c of e?.children || []) {
    if (c.namespaceURI !== M) { if (/^(ins|moveTo)$/.test(c.localName)) out.push([seq(c), '']); continue; } // 変更履歴は、承諾した形
    if (!/Pr$/.test(c.localName)) out.push([(MAKE[c.localName] || seq)(c), c.localName]);
  }
  // 分数のすぐ前後に文字が続くときは、範囲が分かるように括弧を付ける
  return out.map(([h, n], i) => (n === 'f' && h.includes('/') && (/[\p{L}\p{N})]$/u.test(plain(out[i - 1]?.[0] || '')) || /^[\p{L}\p{N}(√]/u.test(plain(out[i + 1]?.[0] || ''))) ? paren(h) : h)).join('');
}
export const mathHTML = (e) => (MAKE[e.localName] || seq)(e).replace(/<\/i><i>|<\/b><b>/g, '');
