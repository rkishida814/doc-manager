import { h, toast, guard, dialog, ask, when, download } from './ui.js';
import { GitHubStore, LocalStore } from './store.js';
import { Project, newProjectFiles, NO_MESSAGE, STYLE } from './project.js';
import { Editor, setLevel } from './editor.js';
import { schema, parseDoc, docText, LATIN, JAPANESE, fontCSS } from './schema.js';
import { setBase, diffKey } from './diff.js';
import { toggleMark } from './vendor/pm.js';
import { byDOI, parseRIS, addItems, refText } from './cite.js';
import { toDocx } from './docx-export.js';
import { fromDocx } from './docx-import.js';
import { Reader } from './reader.js';
import * as files from './files.js';
import { LEVEL_NAMES, newId } from '../src/core/blocks.js';
import { RULES, dayKey, dayPoints, addDays } from '../src/core/points.js';

const app = document.getElementById('app');
const S = {
  me: null, store: null, p: null, eds: new Map(), cur: null, log: null, hist: null, reader: null, linking: null, diff: false,
  zoom: +(localStorage.zoom || 1), speed: +(localStorage.speed || 500), comments: localStorage.comments !== '0',
};
const pt = (n) => `${n.toLocaleString()} pt`;
const icon = (d) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  for (const x of d.split('|')) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', x); s.append(p); }
  return s;
};
const ICONS = {
  toc: 'M4 6h16|M8 12h12|M8 18h12',
  refs: 'M4 5a2 2 0 0 1 2-2h5v18H6a2 2 0 0 1-2-2z|M13 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5',
  save: 'M12 3v12|M7 10l5 5 5-5|M4 20h16',
  comment: 'M4 5h16v11H10l-5 4v-4H4z',
  zoom: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z|M15.5 15.5L21 21|M10.5 7.5v6|M7.5 10.5h6',
  read: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z|M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
};

/* ---------- ログイン・プロジェクト選択 ---------- */
async function start() {
  const r = await fetch('/api/me');
  const me = await r.json();
  if (r.ok) { S.me = me; S.store = new GitHubStore(me); return route(); }
  if (sessionStorage.trial) return trial();
  return login(me.local);
}
function trial() {
  sessionStorage.trial = '1';
  S.me = { login: 'me', name: '試用', trial: true };
  S.store = new LocalStore(S.me);
  return route();
}
function login(local) {
  const go = guard(async () => {
    const r = await fetch('/auth/login', { method: 'POST', headers: { 'X-Doc-Manager': '1' } }), x = await r.json();
    if (!r.ok) throw new Error(x.message || 'ログインできませんでした');
    location.href = x.url;
  });
  app.replaceChildren(h('div.login', {}, h('header', {}, 'DOC MANAGER'), h('div.hero', {},
    h('div', {}, h('h1', {}, 'DOC', h('span', {}, 'MANAGER')), h('p', {}, '論文の原稿と査読回答を、一つのプロジェクトで書き、比べ、保存します。')),
    h('div.access', {}, h('button.main', { onclick: go }, 'GitHub でログイン'), h('button', { onclick: trial }, 'ログインせずに試す'),
      h('small', {}, local ? 'この Mac の gh コマンドのログインを使います。' : 'GitHub アカウントを使います。原稿は、あなたの非公開リポジトリに保存されます。', h('br'), '試すだけのときは、このブラウザの中だけに保存されます。')))));
  if (new URLSearchParams(location.search).get('error')) toast('ログインに失敗しました。もう一度お試しください');
}
window.addEventListener('hashchange', () => route());
const route = guard(async () => {
  if (!S.store) return undefined;
  const id = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  if (S.p) { await S.p.draft(); leave(); }
  return id ? openProject(id) : projects();
});
async function projects() {
  document.title = 'Doc Manager';
  app.replaceChildren(h('div.projects', {}, h('p', {}, 'プロジェクトを読み込んでいます…')));
  const list = await S.store.list(), today = dayKey();
  const out = guard(async () => {
    if (S.me.trial) delete sessionStorage.trial; else await fetch('/auth/logout', { method: 'POST' });
    location.href = '/';
  });
  app.replaceChildren(h('div.projects', {},
    h('header', {}, h('h1', {}, 'プロジェクトを選ぶ'), h('span.note', {}, `${S.me.name} の合計`), h('span.total', {}, pt(list.reduce((s, x) => s + x.points, 0))),
      h('button.main', { onclick: guard(create) }, '新しいプロジェクト'), h('button', { onclick: out }, S.me.trial ? 'ログイン画面へ' : 'ログアウト')),
    list.length
      ? h('div.cards', {}, list.map((x) => h('button.card', { onclick: () => { location.hash = `/${x.id}`; } }, h('b', {}, x.title), h('span.pt', {}, pt(x.points)),
        h('small', {}, `最後の保存 ${when(x.at)}${x.days[today]?.login ? '' : `　今日のログインボーナス +${RULES.login} pt`}`))))
      : h('p', {}, 'まだプロジェクトがありません。論文 1 本につき 1 つ作ります。')));
}
async function create() {
  const v = await ask('新しいプロジェクト', [
    { label: '題名', hint: '論文の仮題など' },
    { label: '保存先の名前（半角英数字とハイフン）', value: `paper-${dayKey().replace(/-/g, '')}`, note: S.me.trial ? 'このブラウザの中だけに保存されます' : 'この名前で、GitHub に非公開のリポジトリを作ります' },
  ], '作る');
  if (!v) return;
  const [title, name] = v;
  if (!/^[\w.-]+$/.test(name)) throw new Error('保存先の名前は、半角英数字とハイフンにしてください');
  toast('プロジェクトを作っています…', 20000);
  const id = await S.store.create(name, title || name, newProjectFiles(title || name));
  toast('作りました');
  location.hash = `/${id}`;
}

/* ---------- 編集画面 ---------- */
let ui = {};
function leave() {
  stopReading();
  S.hist?.ed.destroy();
  S.eds.forEach((e) => e.ed.destroy());
  S.eds.clear();
  Object.assign(S, { p: null, cur: null, log: null, hist: null, linking: null, diff: false });
}
async function openProject(id) {
  app.replaceChildren(h('div.projects', {}, h('p', {}, '最新の版を読み込んでいます…')));
  const p = new Project(S.store, id, S.me, {
    text: (d) => (S.eds.has(d) ? docText(S.eds.get(d).ed.doc) : undefined),
    apply: (d, text, undoable = false) => S.eds.get(d)?.ed.replace(text, undoable),
  });
  const conflicts = await p.load();
  S.p = p;
  document.title = `${p.meta.title} - Doc Manager`;
  build();
  show(p.meta.docs[0].id);
  if (conflicts) toast(`別の場所での編集と重なった段落が ${conflicts} か所あります。コメントを確認してください`, 9000);
  else if (p.bonus) toast(`ログインボーナス +${RULES.login} pt（次の保存で確定）`);
}
function build() {
  ui = {
    tabs: h('div.tabs'), status: h('span.status'), points: h('button.plain', { onclick: showPoints, title: 'ポイントの内訳' }),
    stage: h('div.stage'), side: h('aside.side', { hidden: !S.comments }), viewer: h('aside.viewer', { hidden: true }), banner: h('div.banner', { hidden: true }), tools: h('div.tools'),
  };
  ui.toc = hoverIcon('toc', '目次・見出し', tocPanel);
  ui.refs = hoverIcon('refs', '参考資料', refsPanel);
  ui.save = hoverIcon('save', '保存と版', savePanel);
  ui.com = hoverIcon('comment', 'コメントの表示を切り替える', null, () => setComments(!S.comments));
  ui.zoom = hoverIcon('zoom', '拡大・縮小と書式', zoomPanel);
  ui.read = hoverIcon('read', '原稿確認モード', readPanel, () => (S.reader ? stopReading() : startReading()));
  ui.stage.append(h('div.corner.tl', {}, ui.toc, ui.refs), h('div.corner.tr', {}, ui.com, ui.save), h('div.corner.br', {}, ui.read, ui.zoom), ui.banner, ui.side, ui.viewer);
  app.replaceChildren(h('div.work', {}, h('header', {},
    h('button.plain', { onclick: () => { location.hash = ''; } }, '← プロジェクト'), h('b', {}, S.p.meta.title), ui.tabs, h('button.plain', { onclick: guard(addDoc), title: '文書を足す', 'aria-label': '文書を足す' }, '＋'),
    h('button', { onclick: guard(importWord) }, 'Word 読み込み'), h('button', { onclick: guard(exportWord) }, 'Word 書き出し'), ui.status, ui.points), ui.stage, ui.tools));
  watchMouse(ui.stage);
  setComments(S.comments);
}
const meta = (id = S.cur) => S.p.meta.docs.find((d) => d.id === id);
const ed = () => S.eds.get(S.cur)?.ed;

function show(id) {
  stopReading();
  if (S.hist) closeHistory();
  hideTools();
  S.cur = id;
  if (!S.eds.has(id)) {
    const el = h('div.scroll'), did = (f) => () => { f(); return true; };
    ui.stage.insertBefore(el, ui.side);
    const e = new Editor(el, S.p.texts.get(id), {
      library: () => S.p.library, editable: () => !S.reader, onChange: () => changed(), onSelect: () => { if (!mouse.down) placeTools(); },
      keys: {
        'Mod-s': did(() => guard(save)()), 'Mod-Shift-e': did(() => guard(insertCite)()), 'Mod-Alt-m': did(() => newComment()),
        'Mod-Alt-ArrowRight': did(() => step(1)), 'Mod-Alt-ArrowLeft': did(() => step(-1)),
      },
    });
    el.addEventListener('click', clickMark);
    S.eds.set(id, { ed: e, el });
  }
  S.eds.forEach((x, k) => { x.el.hidden = k !== id; });
  applyStyle(S.eds.get(id).el, meta(id).style);
  applyDiff();
  drawTabs();
  drawComments();
  status();
}
function step(n) {
  const d = S.p.meta.docs, i = d.findIndex((x) => x.id === S.cur);
  show(d[(i + n + d.length) % d.length].id);
  ed().view.focus();
}
function drawTabs() {
  const rename = (d) => guard(async () => {
    const v = await ask('文書の名前', [{ label: '名前', value: d.title }]);
    if (v?.[0]) { d.title = v[0]; drawTabs(); changed(); }
  });
  ui.tabs.replaceChildren(...S.p.meta.docs.map((d) => h('button', { class: d.id === S.cur ? 'on' : '', onclick: () => { if (d.id !== S.cur || S.hist) show(d.id); }, ondblclick: rename(d), title: 'ダブルクリックで名前を変える（⌘⌥← → で切り替え）' }, d.title)));
}
function applyStyle(el, st = STYLE) {
  el.style.setProperty('--font', `${fontCSS(st.latin, st.ja)},serif`);
  el.style.setProperty('--pt', st.size);
  el.style.setProperty('--lh', st.line);
  el.style.setProperty('--z', S.zoom);
}
let cTimer, sTimer;
function changed() {
  S.p.draftSoon();
  clearTimeout(sTimer);
  sTimer = setTimeout(status, 400);
  if (S.comments) { clearTimeout(cTimer); cTimer = setTimeout(drawComments, 500); }
}
function status() {
  if (!S.p || !S.cur) return;
  const d = S.p.isDirty();
  ui.status.textContent = S.p.saving ? '保存しています…' : d ? '未保存の変更があります（下書きはこのブラウザに自動で残ります）' : '保存済み';
  ui.save.querySelector('.dot').hidden = !d;
  drawPoints();
}
function drawPoints() {
  const n = S.p.pendingPoints;
  ui.points.textContent = `${pt(S.p.points)}${n ? `（保存で +${n}）` : ''}`;
}
function showPoints() {
  const d = addDays(S.p.days, S.p.pending)[dayKey()] || {}, got = dayPoints(d);
  const rule = (k, r) => `　今日 ${Math.floor(d[k] || 0)}${r.per ? `（${r.per} ごとに ${r.pt} pt）` : ` 回（${r.steps.map((s) => s[0]).join('・')} 回で加算）`}`;
  dialog('今日のポイント', (close) => [
    h('p', {}, `ログイン：${pt(got.login)}`),
    Object.entries(RULES).filter(([k]) => k !== 'login').map(([k, r]) => h('p', {}, `${r.name}：${pt(got[k])}`, h('small', {}, rule(k, r)))),
    h('p.note', {}, '執筆の分は、保存したときに加わります。毎朝 5 時に、日ごとの記録が切り替わります。量は、日本語 1 文字を 1、英語 1 語を 2 と数えます。'),
    h('div.actions', {}, h('button.main', { onclick: () => close() }, '閉じる'))]);
}
async function addDoc() {
  const v = await ask('文書を足す', [{ label: '名前', hint: '補足資料、カバーレターなど' }], '足す');
  if (v?.[0]) { show(S.p.addDoc(v[0])); changed(); }
}

/* ---------- 止めると出るアイコン ---------- */
const mouse = { down: false, x: 0, y: 0 };
function hoverIcon(name, title, panel, click) {
  const pop = panel && h('div.pop'), btn = h('button', { title, 'aria-label': title }, icon(ICONS[name]));
  const box = h('div.ico', {}, btn, h('span.dot', { hidden: true }), pop);
  const fill = () => pop.replaceChildren(...[panel(box)].flat(3).filter(Boolean));
  let t;
  const open = () => {
    clearTimeout(t);
    if (!pop || box.classList.contains('open')) return;
    closePanels();
    box.classList.add('open');
    box.parentNode.classList.add('open');
    fill();
  };
  box.close = () => { box.classList.remove('open'); box.parentNode.classList.remove('open'); };
  box.redraw = () => { if (box.classList.contains('open')) fill(); };
  box.addEventListener('mouseenter', open);
  box.addEventListener('mouseleave', () => {
    clearTimeout(t);
    t = setTimeout(() => { if (!pop?.contains(document.activeElement) || !/INPUT|SELECT/.test(document.activeElement.tagName)) box.close(); }, 300); // 入力の途中では閉じない
  });
  btn.addEventListener('click', () => (click ? click() : open()));
  return box;
}
const closePanels = () => document.querySelectorAll('.ico.open').forEach((e) => e.close());
function watchMouse(stage) {
  let still, away;
  const hide = () => stage.classList.remove('idle');
  stage.addEventListener('mousemove', (e) => {
    if (Math.abs(e.clientX - mouse.x) + Math.abs(e.clientY - mouse.y) < 2) return;
    Object.assign(mouse, { x: e.clientX, y: e.clientY });
    clearTimeout(still);
    still = setTimeout(() => { if (!mouse.down) { stage.classList.add('idle'); clearTimeout(away); away = null; } }, 300);
    // アイコンまで動かす間は残し、2 秒動かし続けたら消す
    if (e.target.closest('.corner')) { clearTimeout(away); away = null; } else away ||= setTimeout(() => { hide(); away = null; }, 2000);
  });
  stage.addEventListener('mouseleave', () => { clearTimeout(still); hide(); });
  stage.addEventListener('keydown', (e) => { if (e.target.closest('.ProseMirror')) { clearTimeout(still); hide(); } });
  stage.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.corner')) closePanels();
    if (!e.target.closest('.linkpop')) document.querySelector('.linkpop')?.remove();
    if (e.target.closest('.ProseMirror')) { mouse.down = true; hideTools(); }
  });
}
window.addEventListener('mouseup', (e) => {
  if (!mouse.down) return;
  mouse.down = false;
  setTimeout(() => { if (S.p) placeTools(e.clientX, e.clientY); });
});
window.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.key !== 's' || !S.p || e.defaultPrevented) return; // 本文の中では、編集の側が処理する
  e.preventDefault();
  guard(save)();
});
window.addEventListener('pagehide', () => S.p?.draft());

/* ---------- 左上：目次と見出しの段階 ---------- */
function currentHeading(hs) { // 画面の上から 1/3 より上にある、最後の見出し
  const { ed: e, el } = S.eds.get(S.cur), top = el.getBoundingClientRect().top + el.clientHeight / 3 + 10;
  let k = -1;
  hs.forEach((x, i) => { const d = e.view.nodeDOM(x.pos); if (d && d.getBoundingClientRect().top <= top) k = i; });
  return k;
}
function tocPanel(box) {
  const hs = ed().headings();
  let k = currentHeading(hs);
  if (box.at !== undefined) { k = box.at; box.at = undefined; } // 移った直後は、移った先を「いまの節」とする
  const go = (i) => { if (!hs[i]) return; ed().scrollTo(hs[i].pos); box.at = i; box.redraw(); };
  const cur = ed().view.state.selection.$from.parent, lv = cur.type.name === 'heading' ? cur.attrs.level : null;
  return [
    h('div.row', {}, h('button', { disabled: k <= 0, onclick: () => go(k - 1) }, '← 前の節'), h('button', { disabled: k >= hs.length - 1, onclick: () => go(k + 1) }, '次の節 →')),
    h('h3', {}, '目次'),
    hs.length ? hs.map((x, i) => h('button.item', { class: `l${x.level}${i === k ? ' on' : ''}`, onclick: () => go(i) }, x.text))
      : h('p.note', {}, '見出しがまだありません。見出しにしたい行にカーソルを置き、下のボタンで段階を選びます。'),
    h('h3', {}, 'カーソルのある行（選んだ範囲）を'), h('div.row', {}, levels(lv, () => box.redraw())),
  ];
}
const levels = (lv, after) => [null, 1, 2, 3, 0].map((n) => h('button', { class: n === lv ? 'on' : '', onclick: () => { cmd(setLevel(n)); after?.(); } }, n === null ? '本文' : LEVEL_NAMES[n]));
const cmd = (c) => { const v = ed().view; c(v.state, v.dispatch, v); v.focus(); };

/* ---------- 左上：参考資料 ---------- */
function refsPanel(box) {
  const m = S.p.meta, pid = S.p.id;
  const done = () => { S.p.draftSoon(); status(); box.redraw(); };
  const row = (r) => h('div.refrow', { draggable: true, ondragstart: (e) => e.dataTransfer.setData('text/x-ref', r.id) },
    h('button.item', { onclick: guard(() => openRef(r)) }, r.name, h('small', {}, r.url ? 'クラウド' : r.file)),
    h('button.plain', { title: '一覧から外す（ファイルは消えません）', 'aria-label': `${r.name} を一覧から外す`, onclick: () => { m.refs = m.refs.filter((x) => x.id !== r.id); done(); } }, '×'));
  const drop = (cid) => ({
    ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); },
    ondragleave: (e) => e.currentTarget.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); const r = m.refs.find((x) => x.id === e.dataTransfer.getData('text/x-ref')); if (r) { r.cat = cid; done(); } },
  });
  const tree = (parent) => m.cats.filter((c) => (c.parent || null) === parent).map((c) => {
    const here = m.refs.filter((r) => r.cat === c.id);
    return h('details', { open: true }, h('summary.cat', drop(c.id), c.name, h('small', {}, ` ${here.length}`)), h('div', { style: 'padding-left:14px' }, tree(c.id), here.map(row)));
  });
  const opts = [['', '（なし）'], ...m.cats.map((c) => [c.id, c.name])];
  const add = (list) => { m.refs.push(...list); S.p.count('refs', list.length); done(); };
  const addFiles = guard(async () => {
    if (!files.canLink()) throw new Error('手元のファイルへのリンクは、Chrome か Edge で使えます');
    const hs = await window.showOpenFilePicker({ multiple: true });
    const v = await ask('分類を選ぶ', [{ label: '分類', options: opts }]);
    if (!v) return;
    const list = hs.map((x) => ({ id: newId('r'), name: x.name.replace(/\.[^.]+$/, ''), file: x.name, cat: v[0] || null }));
    await Promise.all(list.map((r, i) => files.link(pid, r.id, hs[i])));
    add(list);
  });
  const addURL = guard(async () => {
    const v = await ask('クラウドの共有リンク', [{ label: '名前' }, { label: 'リンク（https://…）' }, { label: '分類', options: opts }]);
    if (!v) return;
    if (!/^https?:\/\//.test(v[1])) throw new Error('https:// で始まるリンクを入れてください');
    add([{ id: newId('r'), name: v[0] || v[1], url: v[1], cat: v[2] || null }]);
  });
  const addCat = guard(async () => {
    const v = await ask('分類を作る', [{ label: '名前' }, { label: '上の分類', options: opts }]);
    if (v?.[0]) { m.cats.push({ id: newId('k'), name: v[0], parent: v[1] || null }); done(); }
  });
  const addFolder = guard(async () => toast(`「${await files.addFolder(pid)}」の中から、同じ名前のファイルを探すようにしました`));
  return [
    h('h3', {}, '参考資料'), tree(null), m.refs.filter((r) => !m.cats.some((c) => c.id === r.cat)).map(row),
    h('h3', {}, '足す'),
    h('div.row', {}, h('button', { onclick: addFiles }, 'この PC のファイル'), h('button', { onclick: addURL }, '共有リンク'), h('button', { onclick: addCat }, '分類'),
      files.canLink() && h('button', { title: '共同編集者が足した資料を、このフォルダの中から同じ名前で探します', onclick: addFolder }, '探すフォルダを登録')),
    h('p.note', {}, 'ファイルの中身は保存先（Git）に入りません。名前と分類だけを共有し、場所は人ごとに覚えます。ドラッグで分類を移せます。'),
  ];
}
async function openRef(r) {
  if (r.url) { if (/^https?:\/\//.test(r.url)) window.open(r.url, '_blank', 'noopener'); return; }
  if (!files.canLink()) throw new Error('手元のファイルは、Chrome か Edge で開けます');
  let f = await files.resolve(S.p.id, r);
  if (!f) {
    const hd = await dialog(`「${r.file}」の場所が、この PC ではまだ分かりません`, (close) => [
      h('p', {}, '共同編集者から受け取るなどして、好きな場所に保存してから、そのファイルを選んでください。次からはすぐに開きます。'),
      h('div.actions', {}, h('button', { onclick: () => close(null) }, 'やめる'), h('button.main', { onclick: guard(async () => { const [x] = await window.showOpenFilePicker(); close(x); }) }, 'ファイルを選ぶ'))]);
    if (!hd) return;
    await files.link(S.p.id, r.id, hd);
    f = await hd.getFile();
  }
  ui.viewer.hidden = false;
  files.show(ui.viewer, f, () => { ui.viewer.hidden = true; ui.viewer.replaceChildren(); });
}

/* ---------- 右上：保存と版 ---------- */
async function save(message) {
  const { p } = S;
  if (p.saving) return;
  ui.status.textContent = '保存しています…';
  try {
    const r = await p.save(message);
    if (S.p !== p || !r) return;
    if (r.none) toast('前の保存から変わっていません');
    else toast(`保存しました${r.gained ? `　+${r.gained} pt` : ''}${r.conflicts ? `　同じ段落の同時編集が ${r.conflicts} か所あります。コメントを確認してください` : ''}`, r.conflicts ? 9000 : 4000);
    S.log = null;
    if (!S.hist) applyDiff();
    drawTabs();
    drawComments();
  } finally { if (S.p === p) { status(); ui.save.redraw(); } }
}
function savePanel(box) {
  const go = () => guard(save)(msg.value.trim());
  const msg = h('input', { type: 'text', placeholder: NO_MESSAGE, 'aria-label': '保存のコメント', style: 'width:100%', onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) go(); } });
  const list = h('div', {}, h('p.note', {}, '読み込んでいます…'));
  const id = S.cur, pid = S.p.id;
  const row = (v, i) => h('button.item', { class: S.hist?.i === i ? 'on' : '', onclick: guard(async () => { await openHistory(i); box.redraw(); }) }, v.message.split('\n')[0], h('small', {}, `${when(v.at)}　${v.author}`));
  guard(async () => {
    if (S.log?.id !== id) S.log = { id, rows: await S.store.log(pid, `docs/${id}.html`) };
    list.replaceChildren(...(S.log.rows.length ? S.log.rows.map(row) : [h('p.note', {}, 'この文書の保存は、まだありません。')]));
  })();
  return [
    msg,
    h('div.row', { style: 'margin-top:8px' }, h('button.main.grow', { onclick: go }, '保存（⌘S）'),
      h('button', { class: S.diff && !S.hist ? 'on' : '', onclick: () => { const past = S.hist; if (past) closeHistory(); S.diff = past ? true : !S.diff; applyDiff(); box.redraw(); } }, '最後の保存との差分')),
    h('h3', {}, `「${meta().title}」の版（選ぶと、直前の版との差分）`), list,
  ];
}
function applyDiff() {
  const v = ed()?.view;
  if (!v) return;
  const base = S.diff ? S.p.baseText(S.cur) : null;
  if (base) setBase(v, parseDoc(base)); else if (diffKey.getState(v.state).base) setBase(v, null);
  drawBanner(S.diff ? ['最後の保存との差分', jump(() => ed()), h('button', { onclick: () => { S.diff = false; applyDiff(); } }, '消す')] : null);
}
function drawBanner(kids) {
  ui.banner.hidden = !kids;
  if (kids) ui.banner.replaceChildren(h('div.row', {}, kids));
}
function jump(get) { // 変更のある所を順にたどる
  let i = -1;
  const go = (n) => {
    const e = get(), c = diffKey.getState(e.view.state).changes;
    if (!c.length) { toast('変更はありません'); return; }
    i = i < 0 && n < 0 ? c.length - 1 : (i + n + c.length) % c.length;
    e.scrollTo(c[i], false);
  };
  return h('span.row', {}, h('button', { title: '前の変更', 'aria-label': '前の変更', onclick: () => go(-1) }, '↑'), h('button', { title: '次の変更', 'aria-label': '次の変更', onclick: () => go(1) }, '↓'));
}
async function openHistory(i) {
  stopReading();
  hideTools();
  const doc = S.cur, p = S.p, v = S.log.rows[i], prev = S.log.rows[i + 1], path = `docs/${doc}.html`;
  const [text, old] = await Promise.all([S.store.read(p.id, v.sha, path), prev ? S.store.read(p.id, prev.sha, path) : '']);
  if (S.cur !== doc || S.p !== p) return; // 読み込む間に、別の文書へ移った
  const on = S.hist ? S.hist.on : true;
  if (S.hist) closeHistory();
  const el = h('div.scroll'), base = prev && parseDoc(old);
  ui.stage.insertBefore(el, ui.side);
  S.eds.get(doc).el.hidden = true;
  S.hist = { i, el, on, ed: new Editor(el, text, { library: () => p.library, editable: () => false }) };
  applyStyle(el, meta().style);
  const restore = () => {
    closeHistory();
    ed().replace(text);
    p.pointBase[doc] = docText(ed().doc); // 戻した文章は、書いた量に数えない
    toast('この版の内容に戻しました。⌘Z で取り消せます。保存すると新しい版になります', 7000);
  };
  const paint = () => {
    const show2 = S.hist.on && base;
    setBase(S.hist.ed.view, show2 ? base : null);
    drawBanner([h('span', {}, `${when(v.at)} の版：${v.message.split('\n')[0]}`),
      prev ? h('button', { class: S.hist.on ? 'on' : '', onclick: () => { S.hist.on = !S.hist.on; paint(); } }, '直前の版との差分') : h('small', {}, '最初の版'), show2 && jump(() => S.hist.ed),
      h('button', { disabled: !prev, onclick: guard(() => openHistory(i + 1)) }, '古い版'), h('button', { disabled: !i, onclick: guard(() => openHistory(i - 1)) }, '新しい版'),
      h('button', { title: 'いまの原稿を、この版の内容に戻します。過去の版は消えません', onclick: restore }, 'この版に戻す'), h('button.main', { onclick: () => closeHistory() }, '編集に戻る')]);
  };
  paint();
}
function closeHistory() {
  if (!S.hist) return;
  S.hist.ed.destroy();
  S.hist.el.remove();
  S.hist = null;
  S.eds.get(S.cur).el.hidden = false;
  applyDiff();
}

/* ---------- 右下：拡大・書式・原稿確認 ---------- */
function zoomPanel() {
  const st = (meta().style ||= { ...STYLE }), out = h('span', {}, `${Math.round(S.zoom * 100)}%`);
  const range = h('input', { type: 'range', min: 0.5, max: 3, step: 0.05, 'aria-label': '倍率', oninput: () => setZ(+range.value) });
  const setZ = (z) => {
    S.zoom = z;
    localStorage.zoom = z;
    out.textContent = `${Math.round(z * 100)}%`;
    range.value = z;
    [...S.eds.values(), S.hist].filter(Boolean).forEach((e) => e.el.style.setProperty('--z', z));
  };
  range.value = S.zoom;
  const sel = (k, list) => h('select', { onchange: (e) => { st[k] = typeof list[0] === 'number' ? +e.target.value : e.target.value; applyStyle(S.eds.get(S.cur).el, st); changed(); } },
    [...new Set([...list, st[k]])].map((x) => h('option', { value: x, selected: x === st[k] }, String(x))));
  return [h('h3', {}, '拡大・縮小'), range, h('div.row', {}, out, h('button', { onclick: () => setZ(1) }, '100%')), h('h3', {}, 'この文書の書式'),
    h('label.line', {}, '英数字', sel('latin', LATIN)), h('label.line', {}, '日本語', sel('ja', JAPANESE)), h('label.line', {}, '文字の大きさ', sel('size', [9, 10, 10.5, 11, 12, 14])), h('label.line', {}, '行間', sel('line', [1, 1.15, 1.5, 2]))];
}
function readPanel() {
  const out = h('small'), r = h('input', { type: 'range', min: 100, max: 1500, step: 20, 'aria-label': '読む速さ', oninput: () => { S.speed = +r.value; localStorage.speed = r.value; draw(); } });
  const draw = () => { out.textContent = `日本語 ${S.speed} 文字／分、英語 ${Math.round(S.speed / 2)} 語／分`; };
  r.value = S.speed;
  draw();
  return [h('button.main', { style: 'width:100%', onclick: () => (S.reader ? stopReading() : startReading()) }, S.reader ? '原稿確認を終える' : '原稿確認を始める'), h('h3', {}, '読む速さ'), r, out,
    h('p.note', {}, 'カーソルの位置から始まります。左ボタンを押している間、薄い印が進みます。離すと止まります。短くクリックすると、その位置から読み直します。')];
}
function startReading() {
  if (S.hist) closeHistory();
  hideTools();
  const e = S.eds.get(S.cur), { p } = S;
  let acc = 0;
  S.reader = new Reader({ ed: e.ed, scroller: e.el, speed: () => S.speed, onRead: (n) => { acc += n; if (acc >= 20) { p.count('read', acc); acc = 0; } } });
  S.reader.flush = () => { if (acc) p.count('read', acc); };
  e.ed.view.setProps({}); // 編集できるかどうかを読み直させる
  ui.stage.classList.add('reading');
  drawBanner(['原稿確認モード：左ボタンを押している間、進みます', h('button', { onclick: () => stopReading() }, '終える')]);
  ui.read.redraw();
}
function stopReading() {
  const { reader } = S;
  if (!reader) return;
  reader.stop();
  reader.flush();
  S.reader = null;
  reader.ed.view.setProps({});
  ui.stage.classList.remove('reading');
  applyDiff();
  drawPoints();
  ui.read.redraw();
}

/* ---------- 文字を選ぶと、カーソルの上に出るパネル ---------- */
const COLORS = ['#c00000', '#1f4fbf', '#2a7a4b', '#b45309', '#7a3aa8'];
function hideTools() { ui.tools?.classList.remove('on'); }
function placeTools(x, y) {
  const e = ed();
  if (!e || S.reader || S.hist || !(e.view.state.selection.to > e.view.state.selection.from)) { hideTools(); return; }
  const { state } = e.view, { from, to, $from } = state.selection, M = schema.marks;
  const mk = (label, m, title) => h('button', { class: state.doc.rangeHasMark(from, to, m) ? 'on' : '', title, 'aria-label': title, onclick: () => cmd(toggleMark(m)) }, label);
  const put = (m, attrs) => {
    const tr = e.view.state.tr.removeMark(from, to, m);
    if (attrs) tr.addMark(from, to, m.create(attrs));
    e.view.dispatch(tr);
    e.view.focus();
  };
  const now = (m, k) => { let r = ''; state.doc.nodesBetween(from, to, (n) => { const a = m.isInSet(n.marks); if (a) r = String(a.attrs[k]); }); return r; };
  const pick = (label, m, k, list) => h('select', { title: label, 'aria-label': label, onchange: (ev) => put(m, ev.target.value ? { [k]: k === 'pt' ? +ev.target.value : ev.target.value } : null) },
    h('option', { value: '' }, label), list.map((v) => h('option', { value: v, selected: String(v) === now(m, k) }, String(v))));
  const align = (a, t) => h('button', { class: $from.parent.attrs.align === a ? 'on' : '', onclick: () => {
    const tr = e.view.state.tr;
    state.doc.nodesBetween(from, to, (n, p) => { if (n.isTextblock) tr.setNodeMarkup(p, null, { ...n.attrs, align: a }); });
    e.view.dispatch(tr);
    e.view.focus();
  } }, t);
  const lv = $from.parent.type.name === 'heading' ? $from.parent.attrs.level : null;
  ui.tools.replaceChildren(
    h('div.row', {}, mk(h('b', {}, 'B'), M.b, '太字'), mk(h('i', {}, 'I'), M.i, '斜体'), mk(h('u', {}, 'U'), M.u, '下線'),
      mk(h('span', {}, 'x', h('sub', {}, '2')), M.sub, '下付き'), mk(h('span', {}, 'x', h('sup', {}, '2')), M.sup, '上付き'),
      COLORS.map((c) => h('button.sw', { style: `background:${c}`, title: `文字の色 ${c}`, 'aria-label': `文字の色 ${c}`, onclick: () => put(M.color, { v: c }) })), h('button', { title: '文字の色を元に戻す', onclick: () => put(M.color) }, '黒')),
    h('div.row', {}, pick('フォント', M.font, 'name', [...LATIN, ...JAPANESE]), pick('大きさ', M.size, 'pt', [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 24]), align(null, '左'), align('center', '中央'), align('right', '右')),
    ...($from.depth > 1 ? [] : [h('div.row', {}, levels(lv))]), // 表の中では、見出しにできない
    h('div.row', {}, h('button', { onclick: () => newComment() }, 'コメント'), h('button', { onclick: guard(insertCite) }, '文献'),
      h('button', { onclick: guard(linkPassage) }, S.linking && S.linking.doc !== S.cur ? 'ここに対応付ける' : '対応付け'), h('button', { onclick: guard(copyForAI) }, 'AI に渡す')),
  );
  const shown = ui.tools.classList.contains('on');
  ui.tools.classList.add('on');
  if (x === undefined) {
    if (shown) return; // 書式を変えただけのときは、パネルを動かさない
    const c = e.view.coordsAtPos(state.selection.head);
    [x, y] = [c.left, c.top];
  }
  const w = ui.tools.offsetWidth, ht = ui.tools.offsetHeight;
  ui.tools.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2))}px`;
  ui.tools.style.top = `${y - ht - 16 > 4 ? y - ht - 16 : y + 24}px`;
}
document.addEventListener('mousedown', (e) => { if (e.target.closest?.('.tools') && !/SELECT|OPTION/.test(e.target.tagName)) e.preventDefault(); }); // 選んだ範囲を保つ

/* ---------- コメント ---------- */
function setComments(on) {
  S.comments = on;
  localStorage.comments = on ? '1' : '0';
  ui.side.hidden = !on;
  ui.stage.classList.toggle('show-comments', on);
  ui.com.firstChild.classList.toggle('on', on);
  if (on) drawComments();
}
function newComment() {
  const { from, to } = ed().view.state.selection;
  if (from === to) { toast('コメントを付ける文字を選んでください'); return; }
  hideTools();
  setComments(true);
  const e = ed(), doc = S.cur, snap = e.doc, box = h('textarea', { rows: 3, placeholder: 'コメント（⌘Enter で確定）', onkeydown: (k) => { if (k.key === 'Enter' && (k.metaKey || k.ctrlKey)) add(); } });
  const add = () => {
    const text = box.value.trim();
    if (!text) return;
    if (e.doc !== snap) { toast('本文が変わったので、もう一度選び直してください'); return; }
    const id = newId('c');
    S.p.comments.get(doc).push({ id, author: S.me.login, at: new Date().toISOString(), text, replies: [] });
    e.addMark('comment', id, from, to);
    S.p.count('comments', 1);
    box.blur();
    card.remove();
    drawComments();
    status();
  };
  const card = h('div.thread.cur', { class: 'new' }, h('div.who', {}, `「${snap.textBetween(from, to, ' ').slice(0, 60)}」`), box,
    h('div.actions', {}, h('button', { onclick: () => { card.remove(); drawComments(); } }, 'やめる'), h('button.main', { onclick: add }, 'コメントする')));
  ui.side.prepend(card);
  box.focus();
}
function drawComments() {
  // 書きかけのコメントや返信があるときは、描き直さない
  if (!S.comments || !S.cur || !ed() || S.hist || [...ui.side.querySelectorAll('textarea')].some((t) => t.value || t === document.activeElement || t.closest('.new'))) return;
  const doc = S.cur, list = S.p.comments.get(doc) || [], at = ed().marksOf('comment');
  const done = () => { S.p.draftSoon(); status(); drawComments(); };
  const card = (c) => {
    const box = h('textarea', { rows: 1, placeholder: '返信（⌘Enter で確定）', onkeydown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) reply(); } });
    const reply = () => {
      const text = box.value.trim();
      if (!text) return;
      (c.replies ||= []).push({ id: newId('c'), author: S.me.login, at: new Date().toISOString(), text });
      S.p.count('comments', 1);
      box.value = '';
      box.blur();
      done();
    };
    const mine = c.author === S.me.login || c.author === 'doc-manager';
    return h('div.thread', { class: c.resolved ? 'done' : '', id: `t-${c.id}`, onclick: (e) => { if (at.has(c.id) && !e.target.closest('button,textarea')) { ed().scrollTo(ed().marksOf('comment').get(c.id)?.from ?? 0, false); focusThread(c.id); } } },
      h('div.who', {}, `${c.author}　${when(c.at)}${at.has(c.id) ? '' : '　（対象の文章は、本文から消えています）'}`), h('div.body', {}, c.text),
      (c.replies || []).map((r) => h('div.reply', {}, h('div.who', {}, `${r.author}　${when(r.at)}`), h('div.body', {}, r.text))), box,
      h('div.row', {}, h('button.plain', { onclick: reply }, '返信する'), h('button.plain', { onclick: () => { c.resolved = !c.resolved; done(); } }, c.resolved ? '解決を取り消す' : '解決済みにする'),
        mine && h('button.plain', { onclick: () => { S.p.comments.set(doc, S.p.comments.get(doc).filter((x) => x !== c)); ed().removeMark('comment', c.id); done(); } }, '削除')));
  };
  const pos = (c) => at.get(c.id)?.from ?? Infinity;
  ui.side.replaceChildren(...(list.length ? [...list].sort((a, b) => (pos(a) === pos(b) ? 0 : pos(a) - pos(b))).map(card) : [h('p.note', {}, '文字を選んで「コメント」を押すと、ここに並びます。')]));
}
function focusThread(id) {
  document.querySelectorAll('.cur').forEach((e) => e.classList.remove('cur'));
  document.getElementById(`t-${id}`)?.classList.add('cur');
  ed().view.dom.querySelectorAll(`[data-c="${id}"]`).forEach((e) => e.classList.add('cur'));
}

/* ---------- 文書どうしの対応付け（原稿 ↔ 査読回答） ---------- */
function linkPassage() {
  const { from, to } = ed().view.state.selection, k = S.linking;
  hideTools();
  if (from === to) return;
  if (!k || k.doc === S.cur || S.eds.get(k.doc)?.ed.doc !== k.snap) {
    S.linking = { doc: S.cur, from, to, snap: ed().doc };
    toast('もう一方の文書で、対応する文字を選んで「ここに対応付ける」を押してください', 7000);
    return;
  }
  const id = newId('l');
  S.eds.get(k.doc).ed.addMark('link', id, k.from, k.to);
  ed().addMark('link', id, from, to);
  S.linking = null;
  toast('対応付けました。緑の点線をクリックすると、もう一方を見られます');
}
function findLink(id) {
  for (const d of S.p.meta.docs) {
    if (d.id === S.cur) continue;
    const doc = S.eds.get(d.id)?.ed.doc || parseDoc(S.p.text(d.id));
    let text = '';
    doc.descendants((n) => { if (n.isText && n.marks.some((m) => m.type.name === 'link' && m.attrs.id === id)) text += n.text; });
    if (text) return { d, text };
  }
  return null;
}
function clickMark(e) {
  if (S.reader || !ed().view.state.selection.empty) return;
  const c = e.target.closest('[data-c]'), l = e.target.closest('[data-l]');
  if (c && S.comments) { focusThread(c.dataset.c); document.getElementById(`t-${c.dataset.c}`)?.scrollIntoView({ block: 'nearest' }); }
  if (!l) return;
  const id = l.dataset.l, t = findLink(id);
  const pop = h('div.linkpop', { style: `left:${Math.min(e.clientX, window.innerWidth - 400)}px;top:${Math.min(e.clientY + 18, window.innerHeight - 220)}px` },
    h('small', {}, t ? `「${t.d.title}」の対応する箇所` : '対応する箇所は、消えています'), h('p', {}, t?.text || ''),
    h('div.row', {}, t && h('button.main', { onclick: () => { pop.remove(); show(t.d.id); const at = ed().marksOf('link').get(id); if (at) ed().scrollTo(at.from); } }, 'そこへ移る'),
      h('button', { onclick: () => { pop.remove(); ed().removeMark('link', id); if (t) { show(t.d.id); ed().removeMark('link', id); } } }, '対応付けを外す')));
  ui.stage.append(pop);
}

/* ---------- 文献 ---------- */
async function insertCite() {
  hideTools();
  const lib = S.p.library, chosen = new Set(), e = ed();
  const act = await dialog('文献を引用する', (close) => {
    const list = h('div.lib'), doi = h('input.grow', { type: 'text', placeholder: 'DOI か https://doi.org/…', 'aria-label': 'DOI' });
    const q = h('input', { type: 'text', placeholder: '著者・題名・年で絞り込む', 'aria-label': '絞り込み', style: 'width:100%', oninput: () => draw() });
    const draw = () => {
      const w = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const hit = [...lib.values()].filter((x) => { const t = refText(x).toLowerCase(); return w.every((k) => t.includes(k)); });
      list.replaceChildren(...(hit.length ? hit.map((x) => h('label', {}, h('input', { type: 'checkbox', checked: chosen.has(x.id), onchange: (ev) => (ev.target.checked ? chosen.add(x.id) : chosen.delete(x.id)) }), h('span', {}, refText(x))))
        : [h('p.note', { style: 'padding:8px' }, lib.size ? '見つかりません' : '文献がまだありません。下から足してください。')]));
    };
    const added = (items, pick) => {
      const before = lib.size, m = addItems(lib, items);
      if (pick) m.forEach((id) => chosen.add(id));
      if (lib.size > before) S.p.count('refs', lib.size - before);
      draw();
      changed();
      toast(`${lib.size - before} 件を足しました`);
    };
    const file = h('input', { type: 'file', accept: '.ris,.docx', hidden: true, onchange: guard(async () => {
      const f = file.files[0];
      if (!f) return;
      if (/\.docx$/i.test(f.name)) { const m = new Map(); await fromDocx(f, m); added([...m.values()]); } else added(parseRIS(await f.text()));
      file.value = '';
    }) });
    draw();
    return [q, list, h('div.row', {}, doi, h('button', { onclick: guard(async () => { added([await byDOI(doi.value)], true); doi.value = ''; }) }, 'DOI で足す'), h('button', { onclick: () => file.click() }, 'Mendeley から取り込む'), file),
      h('p.note', {}, 'Mendeley から書き出した .ris か、Mendeley Cite の引用が入った Word ファイルを選びます。Word ファイルから取り込むと、Mendeley のライブラリとのつながりも残ります。'),
      h('div.actions', {}, h('button', { onclick: () => close('') }, '閉じる'), h('button', { onclick: () => close('bib') }, '文献リストを次の行に入れる'), h('button.main', { onclick: () => close('cite') }, '選んだ文献を引用'))];
  });
  const { state } = e.view;
  if (act === 'cite' && chosen.size) e.view.dispatch(state.tr.insert(state.selection.to, schema.nodes.cite.create({ refs: [...chosen].join(',') })));
  if (act === 'bib') e.view.dispatch(state.tr.insert(state.selection.$to.after(1), schema.nodes.bibliography.create()));
  e.view.focus();
}

/* ---------- Word ---------- */
async function importWord() {
  const f = await new Promise((ok) => { const i = h('input', { type: 'file', accept: '.docx', onchange: () => ok(i.files[0]), oncancel: () => ok(null) }); i.click(); });
  if (!f) return;
  const found = new Map(), r = await fromDocx(f, found);
  const v = await ask('Word の読み込み', [
    { label: '入れ方', options: [['new', '新しい文書として足す'], ['ver', `「${meta().title}」の新しい版として取り込む（段落ごとの差分が出ます）`]] },
    { label: '名前（新しい文書のとき）', value: f.name.replace(/\.docx$/i, '') }], '読み込む');
  if (!v) return;
  const ids = addItems(S.p.library, [...found.values()]);
  const text = r.text.replace(/data-refs="([^"]*)"/g, (_, x) => `data-refs="${x.split(',').map((k) => ids.get(k) || k).join(',')}"`);
  if (r.mendeley) S.p.meta.mendeley = r.mendeley;
  if (S.hist) closeHistory();
  if (v[0] === 'new') show(S.p.addDoc(v[1] || f.name, text, r.comments, r.style));
  else { S.p.takeVersion(S.cur, text, r.comments); S.diff = true; applyDiff(); drawComments(); }
  ed().renumber(true);
  changed();
  if (r.notes.length) dialog('そのまま読み込めなかったもの', (close) => [h('ul', {}, r.notes.map((n) => h('li', {}, n))), h('p.note', {}, '元の Word ファイルは変わっていません。図は、参考資料として登録できます。'), h('div.actions', {}, h('button.main', { onclick: () => close() }, '閉じる'))]);
}
async function exportWord() {
  const b = await toDocx(ed().doc, { style: meta().style || STYLE, library: S.p.library, comments: S.p.comments.get(S.cur), mendeley: S.p.meta.mendeley });
  download(b, `${S.p.meta.title}_${meta().title}_${dayKey().replace(/-/g, '')}.docx`.replace(/[\\/:*?"<>|]/g, '_'));
}

/* ---------- AI ---------- */
async function copyForAI() {
  const e = ed(), { from, to } = e.view.state.selection, hs = e.headings(), blocks = [];
  e.doc.nodesBetween(from, to, (n, _, parent) => { if (parent === e.doc) blocks.push(n); return false; });
  const where = hs.filter((x) => x.pos <= from).pop();
  await navigator.clipboard.writeText([
    '# 対象', `プロジェクト: ${S.p.id}`, `文書: ${meta().title}（docs/${S.cur}.html）`, `場所: ${where ? where.text : '冒頭'}`, `選んだ文章: ${e.doc.textBetween(from, to, '\n')}`,
    '', '# 目次', ...hs.map((x) => `${'  '.repeat(Math.max(0, x.level - 1))}${x.text}`),
    '', '# 選んだ文章を含む段落（1 行 = 1 段落。id と data-* は変えない）', docText(schema.node('doc', null, blocks)).trim(), '', '# 依頼', '',
  ].join('\n'));
  S.p.count('ai', 1);
  drawPoints();
  hideTools();
  toast('目次と、選んだ段落だけをコピーしました。AI に貼り付けて、依頼を書き足してください');
}

export { S, ed, show, save, trial, create, placeTools, openHistory, startReading, stopReading, setComments }; // 自動の確認で使う
if (!window.__TEST__) guard(start)();
