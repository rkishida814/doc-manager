// 画面の小さな部品
const MAC = /Mac|iP(hone|[oa]d)/.test(navigator.platform); // 編集部品（ProseMirror）と同じ見分け方
// キーの表記。Mac 以外では ⌘S → Ctrl+S、⌘⌥M → Ctrl+Alt+M
export const keys = (text, mac = MAC) => (mac ? text : text.replaceAll('⌘', 'Ctrl+').replaceAll('⌥', 'Alt+').replaceAll('⇧', 'Shift+'));
export function h(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const e = document.createElement(name || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className += ` ${v}`;
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
let timer;
export function toast(text, ms = 4000) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => t.classList.remove('on'), ms);
}
// 失敗を画面に出す。どのボタンの処理もこれを通す
export const guard = (f) => async (...a) => { try { return await f(...a); } catch (e) { if (e.name === 'AbortError') return undefined; console.error(e); toast(`エラー：${e.message}`, 8000); return undefined; } };

// 入力欄つきの小窓。body(閉じる関数) が中身を返す
export function dialog(title, body) {
  return new Promise((ok) => {
    const d = h('dialog');
    const close = (v) => { d.close(); d.remove(); ok(v); };
    d.addEventListener('cancel', () => { d.remove(); ok(undefined); });
    d.append(h('h2', {}, title), ...[body(close)].flat(9).filter(Boolean));
    document.body.append(d);
    d.showModal();
  });
}
export const ask = (title, fields, okText = '決定') => dialog(title, (close) => {
  const ins = fields.map((f) => (f.options ? h('select', {}, f.options.map(([v, t]) => h('option', { value: v, selected: v === (f.value ?? '') }, t)))
    : f.multiline ? h('textarea', { rows: f.rows || 2, value: f.value || '', placeholder: f.hint || '' })
      : h('input', { type: 'text', value: f.value || '', placeholder: f.hint || '' })));
  return h('form', { onsubmit: (e) => { e.preventDefault(); close(ins.map((i) => i.value.trim())); } },
    fields.map((f, i) => h('label.field', {}, h('span', {}, f.label), ins[i], f.note && h('small', {}, f.note))),
    h('div.actions', {}, h('button', { type: 'button', onclick: () => close(undefined) }, 'キャンセル'), h('button.main', { type: 'submit' }, okText)));
});
export const when = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
export function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
