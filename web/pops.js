// カーソルを 0.3 秒止めると、すぐ近くに出るアイコン（スライドクリエイターの zoom-pop.js を基にした動き）。
// 乗せるとボタンの並びに開き、ボタンに乗せるとパネルが出る。離れる・押す・キーを打つと、すぐに消える
import { h } from './ui.js';

const WAIT = 300; // 止めてから出すまで（ミリ秒）
const STILL = 3; // この距離（px）までの揺れは、止まっているとみなす
const AWAY = 28; // アイコンからこの距離（px）より離れたら消す
const CLOSE = 120; // パネルから離れて消すまで（ミリ秒）。角を少し横切っただけでは消さない
const FIRST = 200, SWITCH = 80; // ボタンに乗せてからパネルを出すまで（ミリ秒）。最初の 1 枚は、通り過ぎただけでは出さない
const GAP = 14, SIZE = 28;

// host: アイコンを置く要素、areas(): 出してよい範囲 [{ el, name?, skip: この上では出さない要素 }]、avoid(): 重ねない要素、
// defs: [{ area?: 出す範囲の name（複数なら配列。無名の範囲は undefined）, icon, title, side: -1 左 | 1 右, below, bar?: 要素（アイコンの隣に開く。そのときボタンは、アイコンの下に縦に並ぶ）, onopen?, items: [{ name, title, icon, panel?(box), foot?, click? }] }]
// foot: 後から中身が伸びるパネル。上向きに開くとき（box.up）は、ボタンを下端に、伸びる部分をその上に並べる
export function createPops(host, { areas, avoid, defs }) {
  const off = new window.AbortController(), on = (t, k, f, o) => t.addEventListener(k, f, { signal: off.signal, ...o });
  let last = null, target = null, ready = false, folded = false, dragging = false, waiting, closing, switching;
  const items = new Map();

  const pops = defs.map((d) => {
    const bar = h('span.zp-bar'), el = h('div.zp', { hidden: true, class: d.bar ? 'keep' : '' }, h('span.zp-icon', { title: d.title }, d.icon), d.bar, bar, h('span.dot', { hidden: true }));
    const p = { d, el, btns: bar, cur: null, panel: null };
    for (const x of d.items) {
      const btn = h('button', { type: 'button', title: x.title, 'aria-label': x.title, 'data-item': x.name }, x.icon, d.bar && h('span', {}, x.title)), box = { btn };
      const it = { ...x, p, btn, box };
      box.redraw = () => { if (p.cur === it) fill(p); };
      on(btn, 'mouseenter', () => { clearTimeout(switching); if (p.cur !== it) switching = setTimeout(() => showPanel(p, it), p.cur ? SWITCH : FIRST); });
      on(btn, 'mouseleave', () => clearTimeout(switching));
      on(btn, 'click', () => { clearTimeout(switching); if (x.click) { x.click(); hide(); } else showPanel(p, it); });
      items.set(x.name, it);
      bar.append(btn);
    }
    on(el, 'mousedown', (e) => { dragging = Boolean(e.target.closest('input[type=range]')); if (!e.target.closest('input,select,textarea,label,summary,[draggable]')) e.preventDefault(); }); // 本文の選択を保つ
    on(el, 'mouseenter', () => open(p));
    on(el, 'mouseleave', () => fold(p));
    host.append(el);
    return p;
  });
  const shown = () => pops.filter((p) => !p.el.hidden);
  // 選択欄を開いている間と、入力欄に書きかけの文字がある間は、離れても閉じない。クリックしただけの入力欄では、閉じる
  let began = '';
  on(host, 'focusin', (e) => { if (inside(e)) began = e.target.value; });
  const held = () => { const a = document.activeElement; return Boolean(a?.closest('.zp') && (a.tagName === 'SELECT' || (/^(TEXTAREA|INPUT)$/.test(a.tagName) && !/^(range|checkbox)$/.test(a.type) && a.value !== began))); };

  function open(p) {
    clearTimeout(closing);
    for (const q of shown()) if (q !== p) shut(q);
    if (p.el.classList.contains('open')) return;
    p.el.classList.add('open');
    p.d.onopen?.();
  }
  function shut(p) {
    p.el.classList.remove('open');
    p.panel?.remove();
    p.cur?.btn.classList.remove('sel');
    p.panel = p.cur = null;
  }
  function showPanel(p, it) {
    if (p.cur === it) return;
    p.panel?.remove();
    p.cur?.btn.classList.remove('sel');
    p.cur = it;
    p.panel = null;
    it.btn.classList.add('sel');
    if (!it.panel) return;
    p.panel = h('div.pop');
    p.el.append(p.panel);
    fill(p);
  }
  function fill(p) {
    if (!p.panel) return;
    // 開いたあとの描き直しでは、押そうとしているボタンが動かないように、パネルの端の位置を変えない
    const top = p.panel.scrollTop, { foot, box } = p.cur, old = p.panel.childElementCount ? p.panel.offsetHeight : 0;
    const r = p.el.getBoundingClientRect(), below = window.innerHeight - r.bottom - 10, above = r.top - 10, up = below < 340 && above > below;
    box.up = up && !p.d.bar;
    p.panel.classList.toggle('foot', Boolean(foot && box.up));
    p.panel.replaceChildren(...[p.cur.panel(p.cur.box)].flat(9).filter((x) => x !== null && x !== undefined && x !== false));
    // ボタンのすぐ下（狭ければ上）に、画面からはみ出さないように置く
    if (p.d.bar) { beside(p, top, old); return; }
    const w = p.panel.offsetWidth;
    if (old && up && !foot) p.panel.style.height = `${old}px`;
    Object.assign(p.panel.style, { top: up ? 'auto' : '100%', bottom: up ? '100%' : 'auto', maxHeight: `${Math.min(620, up ? above : below)}px`, left: `${Math.max(8, Math.min(window.innerWidth - 8 - w, r.left)) - r.left - p.el.clientLeft}px` });
    p.panel.scrollTop = top;
  }
  // 縦に並ぶボタンの横に置く。ボタンの間を上下に動くとき、パネルに触れない
  function beside(p, top, old) {
    const r = p.el.getBoundingClientRect(), b = p.btns.getBoundingClientRect(), s = p.panel, w = s.offsetWidth, right = b.right + w <= window.innerWidth - 8, up = p.el.classList.contains('up');
    if (old) { if (up) s.style.height = `${old}px`; else s.style.maxHeight = `${Math.min(620, window.innerHeight - 8 - s.getBoundingClientRect().top)}px`; s.scrollTop = top; return; }
    s.style.maxHeight = `${Math.min(620, window.innerHeight - 16)}px`;
    const t = Math.max(8, Math.min(window.innerHeight - 8 - s.offsetHeight, up ? b.bottom - s.offsetHeight : b.top));
    Object.assign(s.style, { left: `${(right ? b.right - 1 : b.left - w + 1) - r.left - p.el.clientLeft}px`, top: `${t - r.top - p.el.clientTop}px` });
    s.scrollTop = top;
  }
  function fold(p) {
    if (dragging || held()) return;
    folded = true;
    clearTimeout(closing);
    closing = setTimeout(() => {
      if (dragging || held() || p.el.matches(':hover')) return;
      hide(); // ほかのアイコンも残さない。次に出るのは、カーソルが止まって 0.3 秒後
      arm(); // 閉じるまでの間に、もう止まっていることがある
    }, p.panel ? CLOSE : 0);
  }
  function hide() {
    clearTimeout(waiting);
    clearTimeout(closing);
    clearTimeout(switching);
    folded = dragging = false;
    if (document.activeElement?.closest('.zp')) document.activeElement.blur(); // 書いていた値を確定させる
    for (const p of shown()) { shut(p); p.el.hidden = true; }
  }
  const near = ({ x, y }) => shown().some((p) => { const r = p.el.getBoundingClientRect(); return Math.hypot(Math.max(r.left - x, x - r.right, 0), Math.max(r.top - y, y - r.bottom, 0)) <= AWAY; });
  function arm() {
    clearTimeout(waiting);
    if (ready && last) waiting = setTimeout(() => {
      if (!last || shown().length) return;
      if (!target?.isConnected) target = document.elementFromPoint(last.x, last.y); // 待つ間に、本文が描き直された
      show(last.x, last.y);
    }, WAIT);
  }

  // 置き場所は、アイコンの大きさだけで決める。その角に入らない・重なるなら、同じ側の真横・反対の上下、反対側、の順に探す
  function show(X, Y) {
    const a = areas().find((x) => x.el?.contains(target));
    if (!a || target.closest(a.skip) || document.querySelector('dialog[open]')) return;
    const fr = a.el.getBoundingClientRect(), taken = avoid().filter(Boolean).map((e) => e.getBoundingClientRect()).filter((r) => r.width);
    taken.push({ left: X - 4, right: X + 4, top: Y - 4, bottom: Y + 4 });
    const hit = (b) => taken.some((r) => b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom);
    for (const p of pops) {
      if (![p.d.area].flat().includes(a.name)) continue;
      const tops = [Y - GAP - SIZE, Y - SIZE / 2, Y + GAP], { side } = p.d;
      if (p.d.below) tops.reverse();
      const spots = [0, 1, 2, 3].flatMap((n) => [[side, n], [-side, n]]).flatMap(([sd, n]) => {
        const left = Math.max(fr.left, Math.min(fr.right - SIZE, sd < 0 ? X - GAP - SIZE : X + GAP)) + sd * n * (SIZE + 4);
        return tops.map((top) => ({ sd, left, right: left + SIZE, top, bottom: top + SIZE }));
      });
      const s = spots.find((b) => b.left >= fr.left && b.right <= fr.right && b.top >= fr.top && b.bottom <= fr.bottom && !hit(b));
      if (!s) continue;
      taken.push(s);
      p.el.hidden = false;
      p.el.classList.add('open');
      const w = p.el.offsetWidth;
      p.el.classList.remove('open');
      const toLeft = s.sd < 0 ? s.right - w >= 4 : s.left + w > window.innerWidth - 4;
      p.el.classList.toggle('left', toLeft);
      p.el.classList.toggle('up', Boolean(p.d.bar) && s.bottom + p.d.items.length * 34 + 8 > window.innerHeight);
      Object.assign(p.el.style, { top: `${s.top}px`, left: toLeft ? 'auto' : `${s.left}px`, right: toLeft ? `${document.documentElement.clientWidth - s.right}px` : 'auto' });
    }
  }

  const inside = (e) => e.target.closest?.('.zp');
  on(document, 'mousemove', (e) => {
    const x = e.clientX, y = e.clientY;
    if (dragging && !e.buttons) dragging = false; // ウィンドウの外でボタンを離した
    if (!inside(e) && document.activeElement?.closest('.zp select')) document.activeElement.blur(); // ここに動きが届くのは、選択欄が閉じたあと
    if (dragging || held()) return;
    if (inside(e)) { last = { x, y }; return; }
    target = e.target;
    if (e.buttons) { last = null; hide(); return; }
    if (shown().length) {
      if (folded || near({ x, y })) { last = { x, y }; return; }
      hide();
    }
    if (last && Math.hypot(x - last.x, y - last.y) <= STILL) return;
    last = { x, y };
    ready = true;
    arm();
  }, { capture: true });
  on(document, 'mousedown', (e) => { if (!inside(e)) { hide(); last = null; } }, { capture: true });
  // ボタンを離した・ホイールを回し終えたあとは、カーソルを動かさなくても、また待つ
  const again = (e) => {
    if (dragging) { dragging = false; const p = shown().find((q) => q.el.classList.contains('open')); if (p && !inside(e)) fold(p); return; }
    if (inside(e)) return;
    hide();
    if (e.buttons) return;
    last = { x: e.clientX, y: e.clientY };
    target = e.target.nodeType === 1 ? e.target : null;
    ready = true;
    arm();
  };
  on(document, 'mouseup', again, { capture: true });
  on(document, 'wheel', again, { capture: true, passive: true });
  on(document, 'keydown', (e) => { if (inside(e) && e.key !== 'Escape') return; hide(); ready = false; }, { capture: true });
  on(document.documentElement, 'mouseleave', () => { clearTimeout(waiting); last = null; if (shown().length && !held()) { clearTimeout(closing); closing = setTimeout(hide, CLOSE); } });
  on(window, 'resize', hide);

  return {
    hide,
    redraw: (name) => items.get(name).box.redraw(),
    mark: (name, dot) => { items.get(name).p.el.querySelector('.dot').hidden = !dot; },
    toggle: (name, v) => items.get(name).btn.classList.toggle('on', v),
    showPanel: (name) => { const it = items.get(name); it.p.el.hidden = false; showPanel(it.p, it); return it.p.panel; },
    at: () => last,
    destroy: () => { hide(); off.abort(); pops.forEach((p) => p.el.remove()); },
  };
}
