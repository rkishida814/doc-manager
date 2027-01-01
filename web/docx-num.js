import { kids, kid, all, val } from './docx-xml.js';

// 段落 → 番号の文字（labels）と、その番号の段落書式（numLv）。st はスタイルの id → 要素
export function numberingOf(doc, numbering, st) {
  // 段落番号・箇条書き。Word が自動で付ける番号は本文の文字に入っていないので、数え直して文字にする
  const absOf = new Map(), numDef = new Map(), labels = new Map(), numLv = new Map();
  if (numbering) {
    for (const a of kids(numbering.documentElement, 'abstractNum')) absOf.set(val(a, 'abstractNumId'), new Map(kids(a, 'lvl').map((l) => [+val(l, 'ilvl'), l])));
    for (const n of kids(numbering.documentElement, 'num')) numDef.set(val(n, 'numId'), { abs: val(kid(n, 'abstractNumId')), over: kids(n, 'lvlOverride') });
  }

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
  return { labels, numLv };
}
