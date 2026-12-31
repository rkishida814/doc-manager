// 本文の上のルーラー。選択中の段落のインデントを、つまみのドラッグで変える（Word のルーラーと同じ役割のつまみ）
import { h } from './ui.js';

const STEP = 0.25; // 動かす刻み（字）。Alt を押している間は 0.05 字
const MARKS = [['first', '最初の行のインデント'], ['hang', '2 行目以降のインデント（ぶら下げ）'], ['left', '左インデント（段落全体）'], ['right', '右インデント']];

// つまみを x（字、右端は右からの字数）へ動かしたときの、段落書式の変更。左の余白より外へは出さない
export function moved(name, x, { left, first }) {
  const r = (v) => Math.round(v * 100) / 100, at = Math.max(0, x);
  if (name === 'first') return { first: r(at - left) };
  if (name === 'hang') return { left: r(at), first: r(left + first - at) };
  if (name === 'left') { const v = Math.max(0, x, -first); return { left: r(v) }; }
  return { right: r(at) };
}

// host: { target() = いま選択中の段落の要素か null, area() = 本文の表示領域, apply(o) = 選択中の段落に設定 }
export function createRuler(host) {
  const strip = h('div.ruler-strip'), tip = h('span.ruler-tip'), guide = h('div.ruler-guide', { hidden: true });
  const el = h('div.ruler', { hidden: true }, strip, MARKS.map(([k, t]) => h(`button.rm.rm-${k}`, { type: 'button', tabIndex: -1, title: `${t}：ドラッグで調整`, 'aria-label': t, onpointerdown: (e) => drag(k, e) })), tip, guide);
  let m = null, dragging = false, frame = 0;
  const measure = () => {
    const p = host.target(), area = host.area();
    if (!p || !area || !p.parentElement) return null;
    const cs = window.getComputedStyle(p), pc = window.getComputedStyle(p.parentElement), a = area.getBoundingClientRect(), b = p.parentElement.getBoundingClientRect(), num = (k) => parseFloat(cs.getPropertyValue(k)) || 0;
    const x0 = b.left + parseFloat(pc.borderLeftWidth) + parseFloat(pc.paddingLeft), x1 = b.right - parseFloat(pc.borderRightWidth) - parseFloat(pc.paddingRight);
    return { em: parseFloat(cs.fontSize), x0: x0 - a.left, width: x1 - x0, area: a, left: num('--left'), right: num('--right'), first: num('--first') };
  };
  const put = (v) => {
    const at = { first: v.left + v.first, hang: v.left, left: v.left };
    for (const [k] of MARKS) el.querySelector(`.rm-${k}`).style.left = `${k === 'right' ? m.x0 + m.width - v.right * m.em : m.x0 + at[k] * m.em}px`;
  };
  const draw = () => {
    if (dragging) return;
    m = measure();
    el.hidden = !m || !(m.width > 0) || !(m.em > 0);
    if (el.hidden) return;
    const stage = el.parentElement.getBoundingClientRect();
    Object.assign(el.style, { left: `${m.area.left - stage.left}px`, top: `${m.area.top - stage.top}px`, width: `${m.area.width}px` });
    Object.assign(strip.style, { left: `${m.x0}px`, width: `${m.width}px`, backgroundSize: `${m.em}px 5px, ${m.em * 5}px 9px` });
    put(m);
  };
  function drag(name, e) {
    if (e.button || !m) return;
    e.preventDefault(); // 本文の選択を保つ
    const b = e.currentTarget, from = e.clientX, start = { first: m.left + m.first, hang: m.left, left: m.left, right: m.right }[name];
    let o = null;
    dragging = true;
    b.setPointerCapture(e.pointerId);
    b.onpointermove = (ev) => {
      const step = ev.altKey ? 0.05 : STEP, d = ((ev.clientX - from) / m.em) * (name === 'right' ? -1 : 1);
      o = moved(name, Math.min(Math.round((start + d) / step) * step, m.width / m.em - 2), m);
      put({ ...m, ...o });
      const x = parseFloat(b.style.left);
      tip.textContent = `${Math.round(((name === 'right' ? o.right : (x - m.x0) / m.em)) * 100) / 100} 字`;
      tip.style.left = `${x}px`;
      guide.hidden = false;
      Object.assign(guide.style, { left: `${x}px`, height: `${m.area.height}px` });
      el.classList.add('moving');
    };
    const end = (keep) => () => {
      b.onpointermove = b.onpointerup = b.onpointercancel = null;
      dragging = false;
      guide.hidden = true;
      el.classList.remove('moving');
      if (keep && o) host.apply(o);
      draw();
    };
    b.onpointerup = end(true);
    b.onpointercancel = end(false);
  }
  return { el, draw, soon: () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); }, stop: () => cancelAnimationFrame(frame) };
}
