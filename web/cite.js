// 文献。中身は CSL-JSON（Mendeley Cite が Word に書く形と同じ）
export const DEFAULT_STYLE = { id: 'https://www.zotero.org/styles/ieee', title: 'IEEE', format: 'numeric', defaultLocale: 'en-US', isLocaleCodeValid: true };

export function citeText(nums) { // [1,2,3,5] → [1–3,5]
  const a = [...new Set(nums)].sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length; i++) {
    let j = i;
    while (a[j + 1] === a[j] + 1) j++;
    out.push(j - i >= 2 ? `${a[i]}–${a[j]}` : a.slice(i, j + 1).join(','));
    i = j;
  }
  return `[${out.join(',').replace(/\b0\b/, '?')}]`;
}
export const yearOf = (x) => x?.issued?.['date-parts']?.[0]?.[0] || '';
const authorOf = (a) => (a.family ? [a.given && a.given.split(/[\s.]+/).filter(Boolean).map((g) => `${g[0]}.`).join(' '), a.family].filter(Boolean).join(' ') : a.literal || '');
export function refText(x) {
  if (!x) return '（文献一覧に無い文献）';
  const au = (x.author || []).map(authorOf).filter(Boolean).join(', ');
  const j = [x['container-title-short'] || x['container-title'], x.volume].filter(Boolean).join(' ');
  return `${[au, x.title, [j, yearOf(x) && `(${yearOf(x)})`, x.page].filter(Boolean).join(' ')].filter(Boolean).join(', ')}.${x.DOI ? ` https://doi.org/${x.DOI}` : ''}`;
}

const strip = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
export async function byDOI(input) {
  const doi = input.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  if (!/^10\.\d+\/\S+$/.test(doi)) throw new Error('DOI の形ではありません');
  const r = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  if (!r.ok) throw new Error('この DOI は Crossref で見つかりませんでした');
  const m = (await r.json()).message;
  const d = {
    type: 'article-journal', title: strip(m.title?.[0]), author: (m.author || []).map((a) => (a.family ? { family: a.family, given: a.given || '', 'parse-names': false, 'dropping-particle': '', 'non-dropping-particle': '' } : { literal: a.name || '' })),
    'container-title': strip(m['container-title']?.[0]), 'container-title-short': strip(m['short-container-title']?.[0]), DOI: m.DOI, URL: `https://doi.org/${m.DOI}`,
    volume: m.volume, issue: m.issue, page: m.page || m['article-number'], issued: m.issued?.['date-parts']?.[0]?.[0] ? { 'date-parts': m.issued['date-parts'] } : undefined,
  };
  return withId(d);
}
const withId = (d) => {
  const id = crypto.randomUUID();
  return { id, ...Object.fromEntries(Object.entries({ ...d, id }).filter(([, v]) => v !== undefined && v !== '')) };
};

// Mendeley から書き出した .ris
export function parseRIS(text) {
  const out = [];
  let r = null;
  for (const l of text.split(/\r?\n/)) {
    const m = l.match(/^([A-Z][A-Z0-9])  - ?(.*)$/);
    if (!m) continue;
    const [, k, v0] = m, v = v0.trim();
    if (k === 'TY') r = { type: 'article-journal', author: [] };
    if (!r) continue;
    if (k === 'AU' || k === 'A1') { const [family, given = ''] = v.split(/,\s*/); r.author.push({ family, given, 'parse-names': false, 'dropping-particle': '', 'non-dropping-particle': '' }); } else if (k === 'TI' || k === 'T1') r.title = v;
    else if (k === 'JO' || k === 'JF' || k === 'T2') r['container-title'] ||= v;
    else if (k === 'JA' || k === 'J2') r['container-title-short'] = v;
    else if (k === 'VL') r.volume = v; else if (k === 'IS') r.issue = v;
    else if (k === 'SP') r.page = v; else if (k === 'EP') r.page = r.page ? `${r.page}-${v}` : v;
    else if (k === 'DO') r.DOI = v.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
    else if (k === 'PY' || k === 'Y1') { const y = parseInt(v, 10); if (y) r.issued = { 'date-parts': [[y]] }; } else if (k === 'ER') { if (r.title) out.push(withId(r)); r = null; }
  }
  return out;
}
const norm = (t) => (t || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// 一覧に足す。同じ文献（DOI か題名が同じ）があれば、それを使う。戻り値は 渡した id → 一覧での id
export function addItems(library, items) {
  const map = new Map();
  for (const x of items) {
    const same = [...library.values()].find((y) => y.id === x.id || (x.DOI && y.DOI?.toLowerCase() === x.DOI.toLowerCase()) || (norm(x.title) && norm(x.title) === norm(y.title)));
    if (!same) library.set(x.id, x);
    map.set(x.id, (same || x).id);
  }
  return map;
}
