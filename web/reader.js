// 原稿確認モード。左ボタンを押している間、薄い印が本文を進む。離すと止まり、短く押すとその位置から読み直す。
// 印は CSS Custom Highlight で描くので、本文の作り（DOM）は変えない
import { JA } from '../src/core/text.js';

export class Reader {
  // o: { ed, scroller, speed(): 1 分あたりの量, onRead(量) }
  constructor(o) {
    Object.assign(this, o);
    this.pos = this.start = this.ed.view.state.selection.from;
    this.down = (e) => this.press(e);
    this.up = () => this.release();
    this.scroller.addEventListener('mousedown', this.down, true);
    window.addEventListener('mouseup', this.up);
    window.addEventListener('blur', this.up);
    this.paint();
  }
  press(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    this.point = this.ed.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
    this.t0 = this.last = performance.now();
    this.credit = 0;
    this.moved = false;
    this.run = requestAnimationFrame((t) => this.step(t));
  }
  release() {
    if (!this.run) return;
    cancelAnimationFrame(this.run);
    this.run = null;
    if (!this.moved && this.point !== undefined) { this.pos = this.start = this.point; this.paint(); }
  }
  step(t) {
    this.run = requestAnimationFrame((u) => this.step(u));
    if (t - this.t0 < 200) { this.last = t; return; } // 短い押し（位置決め）と区別する
    this.moved = true;
    this.credit += (this.speed() * (t - this.last)) / 60000;
    this.last = t;
    const from = this.pos;
    this.advance();
    if (this.pos !== from) { this.paint(); this.follow(); }
  }
  advance() {
    const { doc } = this.ed;
    while (this.credit > 0) {
      if (this.pos >= doc.content.size) { this.release(); return; }
      const r = doc.resolve(this.pos), n = r.parent.isTextblock ? r.nodeAfter : null;
      if (n?.isText) {
        // 英数字 1 文字は、1 語（量 2）を平均 6 文字（空白を含む）とみなす
        const w = JA.test(n.text[0]) ? 1 : 1 / 3;
        this.pos++;
        this.credit -= w;
        this.onRead(w);
      } else { this.pos++; if (!r.parent.isTextblock || !n) this.start = this.pos; }
    }
  }
  paint() {
    if (!window.CSS?.highlights) return;
    const { view, doc } = this.ed, r = doc.resolve(Math.min(this.pos, doc.content.size));
    if (!r.parent.isTextblock) return;
    const from = Math.max(r.start(), Math.min(this.start, this.pos)), range = document.createRange();
    const a = view.domAtPos(from), b = view.domAtPos(Math.max(this.pos, Math.min(from + 1, r.end())));
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    CSS.highlights.set('reading', new Highlight(range));
    this.range = range;
  }
  follow() {
    const rs = this.range?.getClientRects(), last = rs?.[rs.length - 1];
    if (!last) return;
    const box = this.scroller.getBoundingClientRect(), over = last.bottom - (box.top + box.height * 0.65);
    if (over > 0) this.scroller.scrollTop += Math.min(over, Math.max(2, over * 0.12));
  }
  stop() {
    this.release();
    window.CSS?.highlights?.delete('reading');
    this.scroller.removeEventListener('mousedown', this.down, true);
    window.removeEventListener('mouseup', this.up);
    window.removeEventListener('blur', this.up);
  }
}
