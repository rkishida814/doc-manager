// pptx・docx を、PDF と同じようにページを並べて閲覧する。変換はブラウザの中だけで行い、ファイルはどこにも送らない
import { h } from './ui.js';
import { openPPTX, withFiles } from './vendor/slides/core/pptx-import.js';
import { layoutDoc } from './vendor/slides/core/layout.js';
import { renderHTML } from './vendor/slides/core/html.js';
import { PER_INCH } from './vendor/slides/core/units.js';
import { tiffToPng } from './vendor/slides/tiff.js';
import { docxPages, DOCX_CSS } from './docx-view.js';

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' };
const CSS = `:host { all: initial; display: block; flex: 1; min-height: 0; overflow: auto; background: #d9dce1; }
.pages { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 12px; width: max-content; min-width: 100%; box-sizing: border-box; }
.pages > section { background: #fff; box-shadow: 0 1px 5px rgb(0 0 0 / .25); flex: none; }
.err { font: 14px sans-serif; color: #555; padding: 20px; }`;

// file を開き、host（空の要素）の中に表示する。返すのは { count, unit, notes: 表示できない要素の一覧を返す関数, close }
export async function showOffice(host, file, onNotes = () => {}) {
  let zip;
  try { zip = await window.JSZip.loadAsync(file); } catch { throw new Error('ファイルを開けません（パスワード付き・破損したファイルは非対応）'); }
  const urls = [], root = host.attachShadow({ mode: 'open' }), pages = h('div.pages'), style = h('style');
  const url = (blob) => { const u = URL.createObjectURL(blob); urls.push(u); return u; };
  const image = async (path) => { // zip の中の画像。ブラウザで表示できない形式は null
    const ext = path.split('.').pop().toLowerCase(), f = zip.file(path);
    if (!f) return null;
    if (/^tiff?$/.test(ext)) return url(await tiffToPng(await f.async('blob')));
    return MIME[ext] ? url(new Blob([await f.async('arraybuffer')], { type: MIME[ext] })) : null;
  };
  let width, count, unit, seen;
  const notes = new Map(), add = (l) => { for (const [k, n] of l) notes.set(k, (notes.get(k) || 0) + n); if (l.length) onNotes([...notes]); };
  if (/\.docx$/i.test(file.name)) {
    const d = await docxPages(zip, image);
    style.textContent = CSS + DOCX_CSS;
    pages.innerHTML = d.html.join('');
    ({ width } = d);
    pages.style.setProperty('--tab', `${d.tab}pt`);
    [count, unit] = [d.html.length, 'ページ'];
    add(d.notes);
  } else {
    const deck = await openPPTX(zip), cm = (v) => +(v / 360000).toFixed(4), canvas = { width: cm(deck.width), height: cm(deck.height), unit: 'cm' };
    if (!deck.slides.length) throw new Error('スライドなし');
    width = (canvas.width * 96) / PER_INCH.cm;
    [count, unit] = [deck.slides.length, '枚'];
    style.textContent = CSS;
    const pics = new Map(); // 同じ画像は 1 度だけ読む
    const pic = (f) => {
      const id = f.part || f.svg;
      if (!pics.has(id)) pics.set(id, (async () => {
        try {
          const src = f.svg ? url(new Blob([f.svg], { type: MIME.svg })) : await image(f.part), im = new Image();
          if (!src) return null;
          im.src = src;
          await im.decode();
          return { src, size: { w: im.naturalWidth || 1, h: im.naturalHeight || 1 } };
        } catch { return null; }
      })());
      return pics.get(id);
    };
    const draw = async (box, i) => {
      try {
        const s = await deck.slide(i, { unit: 'cm' }), got = new Map(await Promise.all([...s.files].map(async ([k, f]) => [k, await pic(f)]))), sizeOf = (k) => got.get(k)?.size || null;
        const out = renderHTML(layoutDoc({ canvas, slides: [{ id: `s${i + 1}`, root: {}, ...withFiles(s, (k) => k, sizeOf) }] }, { imageSize: sizeOf }), { srcURL: (k) => got.get(k)?.src || '' });
        if (!style.dataset.on) { style.dataset.on = '1'; style.textContent = CSS + out.match(/<style>([^]*?)<\/style>/)[1].replace(/@page[^}]*}|html, body {[^}]*}/g, ''); }
        box.innerHTML = out.match(/<body>([^]*)<\/body>/)[1];
        add(s.notes);
      } catch (e) { box.replaceChildren(h('p.err', {}, `${i + 1} 枚目を表示できません（${e.message}）`)); }
    };
    const boxes = deck.slides.map((_, i) => h('section', { 'data-i': i, style: `width:${canvas.width}cm;height:${canvas.height}cm;overflow:hidden` }));
    pages.append(...boxes);
    if (window.IntersectionObserver) { // 見える所まで来たスライドから描く
      seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { seen.unobserve(e.target); draw(e.target, +e.target.dataset.i); } }, { root: host, rootMargin: '600px' });
      for (const b of boxes) seen.observe(b);
    } else await Promise.all(boxes.map(draw));
  }
  root.append(style, pages);
  for (const s of pages.querySelectorAll('.sheet')) { // ヘッダーとフッターの高さの分だけ、本文をよける。用紙の幅が違うページも、同じ幅に見せる
    const [a, z] = [s.querySelector(':scope > .hd'), s.querySelector(':scope > .ft')], cs = getComputedStyle(s), px = (v) => parseFloat(v) || 0;
    if (a.offsetTop + a.offsetHeight > px(cs.paddingTop)) s.style.paddingTop = `${a.offsetTop + a.offsetHeight}px`;
    if (z.offsetHeight + px(getComputedStyle(z).bottom) > px(cs.paddingBottom)) s.style.paddingBottom = `${z.offsetHeight + px(getComputedStyle(z).bottom)}px`;
    const k = (width * 72) / 96 / px(s.style.width);
    if (Math.abs(k - 1) > 0.01) s.style.zoom = String(k);
  }
  // 欄の幅に合わせて拡大・縮小する
  const fit = () => { if (host.clientWidth) pages.style.zoom = String(Math.max(0.1, (host.clientWidth - 4) / (width + 24))); };
  const watch = window.ResizeObserver && new ResizeObserver(fit);
  watch?.observe(host);
  fit();
  return { count, unit, close: () => { watch?.disconnect(); seen?.disconnect(); urls.forEach((u) => URL.revokeObjectURL(u)); } };
}
