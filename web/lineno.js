// 行番号。本文の左の余白に、本文とは別の層で表示する（本文の DOM と保存の内容は変えない）
import { h } from './ui.js';

// rows: 上から順に { top, lh, n }（n 行の段落）か、{ top, lh, n: 1, cut: true }（改ページ）。表など番号の無いものは { top, lh: 高さ, n: 1, mute: true }
// pageH: 1 ページの本文の高さ。mode: 'page'（ページごとに 1 から）か 'all'（通し）。戻り値は [{ y = 行の中央, no }]
// tail は、行間の余分の高さ。Word は余分を文字の下に付け、ページの最後の行では、その分が余白にはみ出してもよい
// 自動の改ページの位置は、段落の最初や最後の 1 行だけを別のページに残さない、Word の標準の決まりで見積もる
export function numberLines(rows, pageH, mode) {
  const out = [];
  let from = null, no = 0;
  const turn = (y) => { from = y; if (mode === 'page') no = 0; };
  for (const { top, lh, n, cut, mute, tail = 0 } of rows) {
    if (from === null) from = top;
    for (let i = 0; i < n;) {
      const y = top + i * lh;
      let fit = Math.min(n - i, Math.floor((from + pageH + tail - y) / lh + 0.01));
      if (fit < n - i && !mute) { if (n - i - fit === 1) fit--; if (i === 0 && fit === 1) fit = 0; }
      if (fit <= 0) { if (y > from + 0.5) { turn(y); continue; } fit = 1; }
      for (let k = 0; k < fit; k++) if (!mute) out.push({ y: y + (k + 0.5) * lh, no: ++no });
      i += fit;
    }
    if (cut) { from = null; if (mode === 'page') no = 0; }
  }
  return out;
}

// scroller: 本文の表示領域、view: 本文、mode(): '' | 'page' | 'all'
export function createLineNumbers(scroller, view, mode) {
  const el = h('div.linenos', { 'aria-hidden': 'true' });
  let timer, was = '';
  scroller.append(el);
  const draw = () => {
    const m = mode(), dom = view.dom;
    dom.classList.toggle('numbered', Boolean(m)); // 行数を数えるため、画面の外の段落も文字組みする
    if (!m) { if (was) { el.replaceChildren(); was = ''; } return; }
    if (!dom.offsetParent) return; // 非表示の文書
    const box = scroller.getBoundingClientRect(), y0 = box.top - scroller.scrollTop, page = dom.getBoundingClientRect(), ps = window.getComputedStyle(dom), rows = [];
    for (const e of dom.children) for (const b of e.classList.contains('bib') && e.children.length ? e.children : [e]) {
      if (b.matches('.del-block, .ProseMirror-gapcursor, .ProseMirror-widget')) continue;
      const r = b.getBoundingClientRect(), cs = window.getComputedStyle(b), lh = parseFloat(cs.lineHeight), pad = parseFloat(cs.paddingTop) || 0, top = r.top - y0;
      if (!r.height) continue;
      if (b.localName === 'hr') rows.push({ top, lh: r.height, n: 1, cut: true });
      else if (b.localName === 'table' || !(lh > 0)) rows.push({ top, lh: r.height, n: 1, mute: true });
      else rows.push({ top: top + pad, lh, n: Math.max(1, Math.round((r.height - pad) / lh)), tail: Math.max(0, lh - parseFloat(cs.fontSize) * 1.15) });
    }
    const mm = page.width / 210, list = numberLines(rows, (297 - 25.4 * 2) * mm, m); // 用紙は A4、余白は 25.4 mm（Word への書き出しと同じ）
    const left = page.left - box.left + scroller.scrollLeft + parseFloat(ps.paddingLeft) - 4 * mm, now = `${Math.round(left)}|${ps.fontSize}|${list.map((x) => `${Math.round(x.y)}:${x.no}`).join()}`;
    if (now === was) return;
    was = now;
    el.style.cssText = `left:${left}px;font-size:${parseFloat(ps.fontSize) * 0.9}px`;
    el.replaceChildren(...list.map((x) => h('span', { style: `top:${x.y}px` }, String(x.no))));
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(draw, 80); };
  return { draw, soon, stop: () => clearTimeout(timer) };
}
