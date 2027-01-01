import { h, toast, guard, dialog, ask, when, download, keys } from './ui.js';
import { GitHubStore, LocalStore } from './store.js';
import { Project, newProjectFiles, NO_MESSAGE } from './project.js';
import { ALIGNS, CELL, styleOf, eachFormat, refresh } from './format.js';
import { formatFields, setPicked, levelDialog, moveLevels } from './format-ui.js';
import { createRuler } from './ruler.js';
import { createPops } from './pops.js';
import { Editor, setLevel, levelAt } from './editor.js';
import { schema, parseDoc, docText, LATIN, JAPANESE, fontCSS } from './schema.js';
import { setBase, diffKey } from './diff.js';
import { toggleMark } from './vendor/pm.js';
import { byDOI, parseRIS, addItems, refText } from './cite.js';
import { toDocx } from './docx-export.js';
import { fromDocx } from './docx-import.js';
import { Reader } from './reader.js';
import * as files from './files.js';
import { newId, nameOf } from '../src/core/blocks.js';
import { repoName } from '../src/core/guide.js';
import { RULES, dayKey, dayPoints, addDays } from '../src/core/points.js';
import { requestAi, aiAuthorFor, openAiSettings, openMcpDialog } from './ai.js';

const app = document.getElementById('app');
const S = {
  me: null, store: null, p: null, eds: new Map(), cur: null, log: null, hist: null, reader: null, linking: null, diff: false, prior: new Map(),
  zoom: +(localStorage.zoom || 1), speed: +(localStorage.speed || 500), sideW: +(localStorage.sideW || 320), sideZ: +(localStorage.sideZ || 1), com: null, side: localStorage.side ?? (localStorage.comments === '0' ? '' : 'comments'),
};
const pt = (n) => `${n.toLocaleString()} pt`;
const icon = (d) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  for (const x of d.split('|')) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', x); s.append(p); }
  return s;
};
const ICONS = {
  reload: 'M23 4v6h-6|M20.49 15a9 9 0 1 1-2.12-9.36L23 10',
  pen: 'M4 20h4L19 9l-4-4L4 16v4z|M14 6l4 4',
  left: 'M4 6h16|M4 10h10|M4 14h16|M4 18h10',
  center: 'M4 6h16|M7 10h10|M4 14h16|M7 18h10',
  right: 'M4 6h16|M10 10h10|M4 14h16|M10 18h10',
  justify: 'M4 6h16|M4 10h16|M4 14h16|M4 18h16',
  para: 'M20 5H10a4 4 0 0 0 0 8h3|M13 5v15|M17 5v15',
  format: 'M5 19l6-14h2l6 14|M7.500 14h9',
  cite: 'M9 7H5v6h4V7z|M9 13c0 2-1 3.5-3 4|M19 7h-4v6h4V7z|M19 13c0 2-1 3.5-3 4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.300l-1 1|M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1-1',
  ai: 'M11 4l1.800 5.200L18 11l-5.200 1.800L11 18l-1.800-5.200L4 11l5.200-1.800z|M19 15v5|M16.500 17.500h5',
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
    if (!r.ok) throw new Error(x.message || 'ログイン失敗');
    location.href = x.url;
  });
  app.replaceChildren(h('div.login', {}, h('header', {}, 'DOC MANAGER'), h('div.hero', {},
    h('div', {}, h('h1', {}, 'DOC', h('span', {}, 'MANAGER')), h('p', {}, '関連する文書をプロジェクトごとに管理。版ごとの差分表示と、GitHub へのワンクリック保存。')),
    h('div.access', {}, h('button.main', { onclick: go }, 'GitHub でログイン'), h('button', { onclick: trial }, 'ログインせずに使用'),
      h('small', {}, local ? 'この Mac の gh コマンドのログインを使用。' : '保存先は、ご自身の GitHub アカウントの非公開リポジトリ。', h('br'), 'ログインなしの場合の保存先は、このブラウザ内のみ。')))));
  if (new URLSearchParams(location.search).get('error')) toast('ログイン失敗。再度ログインしてください');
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
  app.replaceChildren(h('div.projects', {}, h('p', {}, 'プロジェクトを読み込み中…')));
  const list = await S.store.list(), today = dayKey();
  const out = guard(async () => {
    if (S.me.trial) delete sessionStorage.trial; else await fetch('/auth/logout', { method: 'POST' });
    location.href = '/';
  });
  app.replaceChildren(h('div.projects', {},
    h('header', {}, h('h1', {}, 'プロジェクト一覧'), h('span.note', {}, `${S.me.name} の合計`), h('span.total', {}, pt(list.reduce((s, x) => s + x.points, 0))),
      !S.me.trial && h('button', { onclick: guard(openMcpDialog) }, 'AI 連携 (MCP)'),
      h('button', { onclick: guard(openAiSettings) }, 'AI 設定'),
      h('button.main', { onclick: guard(create) }, '新規プロジェクト'), h('button', { onclick: out }, S.me.trial ? 'ログイン画面へ' : 'ログアウト')),
    list.length
      ? h('div.cards', {}, list.map((x) => h('button.card', { onclick: () => { location.hash = `/${x.id}`; } },
        h('b', {}, x.title, x.mode === 'hub' && h('span.badge', {}, 'フォルダ保存')),
        h('span.pt', {}, pt(x.points)),
        h('small', {}, `最後の保存 ${when(x.at)}${x.days[today]?.login ? '' : `　今日のログインボーナス +${RULES.login} pt`}`))))
      : h('p', {}, 'プロジェクトなし')));
}
async function create() {
  const fields = S.me.trial
    ? [{ label: 'プロジェクト名', note: '保存先：このブラウザ内のみ' }]
    : [
      { label: 'プロジェクト名' },
      {
        label: '保存先',
        value: 'hub',
        options: [
          ['hub', 'まとめリポジトリにフォルダ作成（おすすめ・AI 連携の追加設定不要）'],
          ['repo', '個別の非公開リポジトリを作成（原稿ごとに共同編集者を分ける場合）'],
        ],
        note: 'まとめリポジトリは初回に自動で非公開作成。どちらの方式でも同じ画面・手順で使えます。',
      },
    ];
  const v = await ask('新規プロジェクト', fields, '作成');
  if (!v) return;
  const [title, mode = 'repo'] = v;
  if (!title) throw new Error('プロジェクト名を入力してください');
  toast('プロジェクトを作成中…', 20000);
  const id = await S.store.create(repoName(title, dayKey()), title, newProjectFiles(title), { mode });
  toast('作成完了');
  location.hash = `/${id}`;
}

/* ---------- 編集画面 ---------- */
let ui = {}, pops = null;
function leave() {
  stopReading();
  pops?.destroy();
  ui.ruler?.stop();
  hideCite();
  S.hist?.ed.destroy();
  S.eds.forEach((e) => e.ed.destroy());
  S.eds.clear();
  Object.assign(S, { p: null, cur: null, log: null, hist: null, linking: null, diff: false, prior: new Map() });
}
async function openProject(id) {
  app.replaceChildren(h('div.projects', {}, h('p', {}, '最新の版を読み込み中…')));
  const p = new Project(S.store, id, S.me, {
    text: (d) => (S.eds.has(d) ? docText(S.eds.get(d).ed.doc) : undefined),
    apply: (d, text, undoable = false) => S.eds.get(d)?.ed.replace(text, undoable),
  });
  const conflicts = await p.load();
  S.p = p;
  document.title = `${p.meta.title} - Doc Manager`;
  build();
  const fresh = backToPlace();
  if (conflicts) toast(`別の場所での編集との重複：${conflicts} か所。コメントを確認してください`, 9000);
  else if (p.bonus) toast(`ログインボーナス +${RULES.login} pt（次の保存で確定）`);
  else if (fresh) toast(fresh);
}
// 再読み込み：保存していない編集を下書きに書き終えてから、原稿とアプリの両方を最新にする
async function reload() {
  const { p } = S, box = [...document.querySelectorAll('textarea')].find((t) => t.value.trim());
  if (p.saving) { toast('保存中。完了してから、もう一度押してください'); return; }
  if (box) { box.scrollIntoView({ block: 'nearest' }); box.focus(); toast('書きかけのコメントがあります。確定するか消してから、もう一度押してください', 6000); return; }
  ui.status.textContent = '再読み込み中…';
  await p.draft();
  keepPlace(true);
  location.reload();
}
// 再読み込みの前後で、開いている文書と、画面の上端にある段落を保つ
function keepPlace(pressed = Boolean(S.place)) {
  const x = S.p && S.eds.get(S.cur);
  if (!x) return;
  const top = x.el.getBoundingClientRect().top, b = S.hist ? null : [...x.ed.view.dom.children].find((e) => e.id && e.getBoundingClientRect().bottom > top);
  S.place = pressed;
  sessionStorage.place = JSON.stringify({ id: S.p.id, doc: S.cur, block: b?.id, off: b ? b.getBoundingClientRect().top - top : 0, head: pressed ? S.p.head : '' });
}
function backToPlace() {
  const k = JSON.parse(sessionStorage.place || '{}'), { docs } = S.p.meta, same = k.id === S.p.id;
  delete sessionStorage.place;
  show(same && docs.some((d) => d.id === k.doc) ? k.doc : docs[0].id);
  if (!same) return '';
  const { el, ed: e } = S.eds.get(S.cur);
  const fit = () => { const x = k.block && el.isConnected && [...e.view.dom.children].find((y) => y.id === k.block); if (x) el.scrollTop += x.getBoundingClientRect().top - el.getBoundingClientRect().top - k.off; };
  fit();
  requestAnimationFrame(() => requestAnimationFrame(fit)); // 書式と文字の大きさが決まってから、もう一度合わせる
  return k.head && (k.head === S.p.head ? '再読み込み完了（新しい保存なし）' : '再読み込み完了（新しい保存を反映）');
}
function build() {
  ui = {
    tabs: h('div.tabs'), status: h('span.status'), points: h('button.plain', { onclick: showPoints, title: 'ポイントの内訳' }),
    stage: h('div.stage'), saving: h('div.saving', { hidden: true, role: 'status' }, h('span.spin'), '保存中…'), box: h('aside.side'), sideTabs: h('div.side-tabs'), sideAi: h('div.side-ai'), toc: h('div.side-toc'), side: h('div.side-comments'), viewer: h('aside.viewer', { hidden: true }), banner: h('div.banner', { hidden: true }), tools: h('div.tools'),
  };
  ui.box.append(ui.sideTabs, ui.sideAi, ui.toc, ui.side);
  ui.grip = sideGrip();
  ui.ruler = createRuler({
    area: () => S.eds.get(S.cur)?.el,
    target: () => {
      if (!S.cur || !ed() || S.hist || S.reader) return null;
      const { view } = ed(), { selection: { $from, node } } = view.state;
      if (node?.type.name === 'bibliography') return view.nodeDOM($from.pos)?.querySelector('p') || null;
      return $from.parent.isTextblock ? view.nodeDOM($from.before()) : null;
    },
    apply: (o) => setPicked(formatCtx(), o),
  });
  ui.stage.append(ui.banner, ui.grip, ui.box, ui.viewer, ui.ruler.el);
  app.replaceChildren(h('div.work', {}, h('header', {},
    h('button.plain', { onclick: () => { location.hash = ''; } }, '← プロジェクト'), h('b', {}, S.p.meta.title), ui.tabs, h('button.plain', { onclick: guard(addDoc), title: '文書を追加', 'aria-label': '文書を追加' }, '＋'),
    h('button', { onclick: guard(importWord) }, 'Word 読み込み'), h('button', { onclick: guard(exportWord) }, 'Word 書き出し'), ui.status, ui.points), ui.stage, ui.tools, ui.saving));
  watchMouse(ui.stage);
  setSideWidth(S.sideW);
  setSideZoom(S.sideZ);
  const zoom = zoomBar(() => S.zoom, setZoom), sideZoom = zoomBar(() => S.sideZ, setSideZoom);
  pops = createPops(app.firstChild, {
    areas: () => [{ el: (S.hist || S.eds.get(S.cur))?.el, skip: 'cite' }, { name: 'side', el: S.side === 'comments' ? ui.box : null, skip: 'button,textarea' }], avoid: () => [ui.tools, ui.banner.hidden ? null : ui.banner, document.querySelector('.linkpop')],
    defs: [
      { side: -1, below: false, icon: icon(ICONS.toc), title: '目次・参考資料', items: [
        { name: 'toc', title: '目次', icon: icon(ICONS.toc), panel: tocPanel, click: () => setSide(S.side === 'toc' ? '' : 'toc') }, { name: 'refs', title: '参考資料', icon: icon(ICONS.refs), panel: refsPanel }] },
      { area: [undefined, 'side'], side: 1, below: false, icon: icon(ICONS.save), title: '保存・版・コメント・再読み込み', items: [
        { name: 'save', title: '保存・版', icon: icon(ICONS.save), panel: savePanel, foot: true }, { name: 'comment', title: 'コメント', icon: icon(ICONS.comment), panel: commentPanel, click: () => setComments(S.side !== 'comments') },
        { name: 'reload', title: '再読み込み', icon: icon(ICONS.reload), click: guard(reload) }] },
      { side: 1, below: true, icon: icon(ICONS.zoom), title: '拡大・縮小', bar: zoom.el, onopen: zoom.sync, items: [
        { name: 'format', title: '書式', icon: icon(ICONS.format), panel: formatPanel }, { name: 'read', title: '原稿確認', icon: icon(ICONS.read), panel: readPanel, click: () => (S.reader ? stopReading() : startReading()) }] },
      { area: 'side', side: 1, below: true, icon: icon(ICONS.zoom), title: 'コメント欄の拡大・縮小', bar: sideZoom.el, onopen: sideZoom.sync, items: [] },
    ],
  });
  setSide(S.side);
}
const meta = (id = S.cur) => S.p.meta.docs.find((d) => d.id === id);
const ed = () => S.eds.get(S.cur)?.ed;

function show(id) {
  stopReading();
  if (S.hist) closeHistory();
  hideTools();
  hideCite();
  S.cur = id;
  if (!S.eds.has(id)) {
    const el = h('div.scroll'), did = (f) => () => { f(); return true; };
    ui.stage.insertBefore(el, ui.grip);
    const e = new Editor(el, S.p.texts.get(id), {
      library: () => S.p.library, format: () => ({ style: styleOf(meta(id).style), levels: S.p.levels }), editable: () => !S.reader, onChange: () => { keepSpots(id); changed(); },
      spots: () => (S.p.comments.get(id) || []).filter((c) => c.spot).map((c) => ({ id: c.id, ...c.spot })), onSelect: () => { tocSoon(); ui.ruler.soon(); if (!mouse.down) placeTools(); },
      keys: {
        'Mod-s': did(() => guard(save)()), 'Mod-Shift-e': did(() => guard(insertCite)()), 'Mod-Alt-m': did(() => newComment()),
        'Mod-Alt-ArrowRight': did(() => step(1)), 'Mod-Alt-ArrowLeft': did(() => step(-1)),
      },
    });
    el.addEventListener('click', clickMark);
    watchCite(el);
    el.addEventListener('scroll', () => { if (tocPick && Date.now() - tocPick.at > 300) tocPick = null; tocSoon(); ui.ruler.soon(); }, { passive: true });
    if (window.ResizeObserver) new ResizeObserver(() => ui.ruler?.soon()).observe(el);
    S.eds.set(id, { ed: e, el });
  }
  S.eds.forEach((x, k) => { x.el.hidden = k !== id; });
  applyStyle(S.eds.get(id).el, meta(id).style);
  applyDiff();
  drawTabs();
  drawComments();
  drawToc(true);
  status();
}
function step(n) {
  const d = S.p.meta.docs, i = d.findIndex((x) => x.id === S.cur);
  show(d[(i + n + d.length) % d.length].id);
  ed().view.focus();
}
function drawTabs() {
  const edit = (d) => guard(async () => {
    const name = h('input', { type: 'text', value: d.title, 'aria-label': '名前' });
    const v = await dialog('文書の設定', (close) => h('form', { onsubmit: (e) => { e.preventDefault(); close('ok'); } }, h('label.field', {}, h('span', {}, '名前'), name),
      h('div.actions', {}, h('button', { type: 'button', disabled: S.p.meta.docs.length < 2, title: '最後の 1 つは削除不可', style: 'margin-right:auto', onclick: () => close('rm') }, '文書を削除'),
        h('button', { type: 'button', onclick: () => close() }, 'キャンセル'), h('button.main', { type: 'submit' }, '決定'))));
    if (v === 'ok' && name.value.trim()) { d.title = name.value.trim(); drawTabs(); changed(); }
    if (v !== 'rm') return;
    const sure = await dialog(`「${d.title}」の削除`, (close) => [h('p', {}, 'プロジェクトの文書一覧から削除。保存済みの版は、GitHub の履歴に残存。'),
      h('div.actions', {}, h('button', { onclick: () => close(false) }, 'キャンセル'), h('button.main', { onclick: () => close(true) }, '削除'))]);
    if (!sure) return;
    if (S.hist) closeHistory();
    S.p.removeDoc(d.id);
    if (S.cur === d.id) show(S.p.meta.docs[0].id);
    const x = S.eds.get(d.id);
    if (x) { x.ed.destroy(); x.el.remove(); S.eds.delete(d.id); }
    drawTabs();
    changed();
  });
  ui.tabs.replaceChildren(...S.p.meta.docs.map((d) => h('button', { class: d.id === S.cur ? 'on' : '', onclick: () => { if (d.id !== S.cur || S.hist) show(d.id); }, ondblclick: edit(d), title: keys('ダブルクリックで名前の変更・削除（切り替え：⌘⌥← →）') }, d.title)));
}
function applyStyle(el, given) {
  const st = styleOf(given);
  el.style.setProperty('--font', `${fontCSS(st.latin, st.ja)},serif`);
  for (const k of ['size', 'line', 'align', 'left', 'right', 'first', 'before', 'after']) el.style.setProperty(`--${k}`, st[k]);
  el.style.setProperty('--z', S.zoom);
}
function restyle() { // 文書全体の書式・レベルを変えたあとの描き直し
  S.eds.forEach((x, id) => { if (meta(id)) { applyStyle(x.el, meta(id).style); refresh(x.ed.view); } });
  if (S.hist) { applyStyle(S.hist.el, meta().style); refresh(S.hist.ed.view); }
  ui.ruler.soon();
}
// 対象の文章が消えたコメントの場所を、コメントと一緒に保存する
function keepSpots(id) {
  const e = S.eds.get(id)?.ed, list = S.p.comments.get(id);
  if (!e || !list?.length) return;
  const lost = e.lostSpots();
  for (const c of list) { const s = lost.get(c.id); if (s) c.spot = { b: s.b, o: s.o }; else if (c.spot) delete c.spot; }
}
let cTimer, sTimer;
function changed() {
  S.p.draftSoon();
  clearTimeout(sTimer);
  sTimer = setTimeout(status, 400);
  if (S.side === 'comments') { clearTimeout(cTimer); cTimer = setTimeout(drawComments, 500); }
  tocSoon();
}
function status() {
  if (!S.p || !S.cur) return;
  const d = S.p.isDirty();
  ui.status.textContent = S.p.saving ? '保存中…' : d ? '未保存（下書きは自動保存）' : '保存済み';
  pops.mark('save', d);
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
    h('p.note', {}, '執筆分は保存時に加算。日付の切り替えは午前 5 時。量の単位：日本語 1 文字 = 1、英語 1 語 = 2。'),
    h('div.actions', {}, h('button.main', { onclick: () => close() }, '閉じる'))]);
}
async function addDoc() {
  const v = await ask('文書を追加', [{ label: '名前' }], '追加');
  if (v?.[0]) { show(S.p.addDoc(v[0])); changed(); }
}

/* ---------- マウスの動き ---------- */
const mouse = { down: false };
function watchMouse(stage) {
  stage.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.linkpop')) document.querySelector('.linkpop')?.remove();
    if (!e.target.closest('.citepop,cite')) hideCite();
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
window.addEventListener('pagehide', () => { keepPlace(); S.p?.draft(); });

/* ---------- 左上：目次とレイアウトレベル ---------- */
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
  const { $from } = ed().view.state.selection, lv = $from.parent.type.name === 'heading' ? $from.parent.attrs.lv : null;
  return [
    h('div.row', {}, h('button', { disabled: k <= 0, onclick: () => go(k - 1) }, '← 前の見出し'), h('button', { disabled: k >= hs.length - 1, onclick: () => go(k + 1) }, '次の見出し →')),
    h('h3', {}, '目次'),
    hs.length ? hs.map((x, i) => h('button.item', { class: i === k ? 'on' : '', style: `padding-left:${8 + Math.min(x.depth, 8) * 14}px`, title: S.p.levels.find((l) => l.id === x.lv)?.name || '', onclick: () => go(i) }, x.text))
      : h('p.note', {}, '見出しなし'),
    $from.depth > 1 ? null : [h('h3', {}, '選択中の段落のレベル'), h('div.row', {}, levelNames().map(([v, name], i) => h('button', { class: v === lv ? 'on' : '', title: i < 10 ? keys(`⌘⌥${i}`) : '', onclick: () => { cmd(setLevel(v)); box.redraw(); } }, name)))],
    h('div.row', { style: 'margin-top:10px' }, h('button', { onclick: guard(editLevels) }, 'レイアウトレベルの設定…')),
  ];
}
const levelNames = () => [[null, '本文'], ...S.p.levels.map((l) => [l.id, l.name])];
// 右側の目次。見出しへの移動、レベルの変更、見出しの解除
let tocTimer, tocPick = null; // tocPick: 目次で選んだ見出し。次に画面を動かすまで、強調をそこに置く
function tocSoon() { if (S.side === 'toc') { clearTimeout(tocTimer); tocTimer = setTimeout(drawToc, 150); } }
function drawToc(now) {
  if (S.side !== 'toc' || !S.p || !S.cur || !ed() || S.hist) return;
  if (now !== true && document.activeElement?.tagName === 'SELECT' && ui.toc.contains(document.activeElement)) return; // 一覧を開いている途中では、描き直さない
  const e = ed(), hs = e.headings(), picked = hs.findIndex((x) => x.id === tocPick?.id), k = picked >= 0 ? picked : currentHeading(hs), { $from } = e.view.state.selection, top = ui.box.scrollTop;
  const put = (id, lv) => {
    e.doc.forEach((n, pos) => { if (n.attrs.id === id) e.view.dispatch(levelAt(e.view.state.tr, pos, n, lv)); });
    drawToc(true);
  };
  // 階層は字下げで示し、名称は出さない。変更のボタンは、行に乗せたときだけ出す
  const shift = (x, n, mark, tip) => { const to = S.p.levels[x.depth + n]; return h('button.plain', { disabled: !to, title: tip, 'aria-label': `「${x.text}」の${tip}`, onclick: () => put(x.id, to.id) }, mark); };
  const choose = (list, now2, label, f) => h('select', { 'aria-label': label, title: label, onchange: (ev) => f(ev.target.value || null) }, list.map(([v, t]) => h('option', { value: v ?? '', selected: v === now2 }, t)));
  ui.toc.replaceChildren(
    ...(hs.length ? hs.map((x, i) => h('div.tocrow', { class: i === k ? 'on' : '', style: `padding-left:${Math.min(x.depth, 6) * 14}px` },
      h('button.item', { onclick: () => { e.scrollTo(x.pos); const { el } = S.eds.get(S.cur), d = e.view.nodeDOM(x.pos); el.scrollTop += d.getBoundingClientRect().top - el.getBoundingClientRect().top - 60; tocPick = { id: x.id, at: Date.now() }; drawToc(true); } }, x.text),
      h('span.toc-acts', {}, shift(x, -1, '←', 'レベルを上げる'), shift(x, 1, '→', 'レベルを下げる'), h('button.plain', { title: '見出しを解除（本文に戻す）', 'aria-label': `「${x.text}」の見出しを解除`, onclick: () => { put(x.id, null); toast(keys('見出しを解除（文章は残存、取り消しは ⌘Z）')); e.view.focus(); } }, '×'))))
      : [h('p.note', {}, '見出しなし。段落を選択し、下の「選択中の段落」でレベルを設定。')]),
    h('div.side-foot', {}, $from.depth === 1 && h('label.line', {}, '選択中の段落', choose(levelNames(), $from.parent.type.name === 'heading' ? $from.parent.attrs.lv : null, '選択中の段落のレベル', (lv) => { cmd(setLevel(lv)); drawToc(true); })),
      h('button', { onclick: guard(editLevels) }, 'レイアウトレベルの設定…')));
  ui.box.scrollTop = top;
}
async function editLevels() {
  pops.hide();
  setSide('toc'); // 結果を見ながら設定できるように、目次を出しておく
  const done = await levelDialog(S.p, (id, moves) => {
    const x = S.eds.get(id), text = docText(moveLevels(x ? x.ed.doc : parseDoc(S.p.text(id)), moves));
    if (x) x.ed.replace(text); else S.p.texts.set(id, text);
  });
  if (!done) return;
  restyle();
  changed();
  drawToc(true);
}
const cmd = (c) => { const v = ed().view; c(v.state, v.dispatch, v); v.focus(); };

/* ---------- 左上：参考資料 ---------- */
// 分類は、すべてユーザーが決める。以前の版が自動で入れた分類は、使われていなければ表示しない
const AUTO_CATS = { fig: '図', pdf: '参考文献' };
const catsOf = (m) => m.cats.filter((c) => AUTO_CATS[c.id] !== c.name || m.refs.some((r) => r.cat === c.id) || m.cats.some((x) => x.parent === c.id));
function refsPanel(box) {
  const m = S.p.meta, pid = S.p.id;
  const done = () => { S.p.draftSoon(); status(); box.redraw(); };
  const row = (r) => h('div.refrow', { draggable: true, ondragstart: (e) => e.dataTransfer.setData('text/x-ref', r.id) },
    h('button.item', { onclick: guard(() => openRef(r)) }, r.name, h('small', {}, r.url ? 'クラウド' : r.file)),
    h('button.plain', { title: '名前・分類の変更', 'aria-label': `${r.name} の名前・分類の変更`, onclick: () => editRef(r) }, icon(ICONS.pen)),
    h('button.plain', { title: '一覧から削除（ファイル自体は残存）', 'aria-label': `${r.name} を一覧から削除`, onclick: () => { m.refs = m.refs.filter((x) => x.id !== r.id); done(); } }, '×'));
  const drop = (cid) => ({
    ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); },
    ondragleave: (e) => e.currentTarget.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); const r = m.refs.find((x) => x.id === e.dataTransfer.getData('text/x-ref')); if (r) { r.cat = cid; done(); } },
  });
  const cats = catsOf(m), tree = (parent) => cats.filter((c) => (c.parent || null) === parent).map((c) => {
    const here = m.refs.filter((r) => r.cat === c.id);
    return h('details', { open: true }, h('summary.cat', drop(c.id), c.name, h('small', {}, ` ${here.length}`),
      h('button.plain', { title: '分類の名前・階層の変更', 'aria-label': `分類「${c.name}」の変更`, onclick: () => editCat(c) }, icon(ICONS.pen)),
      h('button.plain', { title: '分類を削除（中の資料と下位の分類は、ひとつ上へ移動）', 'aria-label': `分類「${c.name}」を削除`, onclick: () => removeCat(c) }, '×')), h('div', { style: 'padding-left:14px' }, tree(c.id), here.map(row)));
  });
  // 選択肢は、上位の分類の名前も付けて示す。without の分類と、その下位は除く
  const optsOf = (without) => { const list = (p, path) => cats.filter((c) => (c.parent || null) === p && c !== without).flatMap((c) => [[c.id, path + c.name], ...list(c.id, `${path}${c.name} / `)]); return [['', '（なし）'], ...list(null, '')]; };
  const catFields = (value) => [cats.length && { label: '分類', options: optsOf(), value }, { label: cats.length ? '新しい分類を作る場合の名前' : '分類（任意）' }].filter(Boolean);
  const pickCat = (v) => { // catFields の答え → 分類の id
    const name = v.at(-1), parent = null;
    if (!name) return (v.length > 1 && v.at(-2)) || null;
    const same = cats.find((c) => c.name === name && !c.parent);
    if (same) return same.id;
    const c = { id: newId('k'), name, parent };
    m.cats.push(c);
    return c.id;
  };
  const editRef = guard(async (r) => { const v = await ask('名前・分類の変更', [{ label: '名前', value: r.name }, ...catFields(r.cat || '')]); if (v) { if (v[0]) r.name = v[0]; r.cat = pickCat(v.slice(1)); done(); } });
  const editCat = guard(async (c) => { const v = await ask('分類の変更', [{ label: '名前', value: c.name }, { label: '上位の分類', options: optsOf(c), value: c.parent || '' }]); if (v) { if (v[0]) c.name = v[0]; c.parent = v[1] || null; done(); } });
  const removeCat = (c) => { for (const r of m.refs) if (r.cat === c.id) r.cat = c.parent || null; for (const x of m.cats) if (x.parent === c.id) x.parent = c.parent || null; m.cats = m.cats.filter((x) => x !== c); done(); };
  const add = (list) => { m.refs.push(...list); S.p.count('refs', list.length); done(); };
  const addFiles = guard(async () => {
    if (!files.canLink()) throw new Error('この PC のファイルへのリンクは、Chrome か Edge のみ対応');
    const hs = await window.showOpenFilePicker({ multiple: true });
    const v = await ask('分類の選択', catFields(), '追加');
    if (!v) return;
    const cat = pickCat(v), list = hs.map((x) => ({ id: newId('r'), name: x.name.replace(/\.[^.]+$/, ''), file: x.name, cat }));
    await Promise.all(list.map((r, i) => files.link(pid, r.id, hs[i])));
    add(list);
  });
  const addURL = guard(async () => {
    const v = await ask('クラウドの共有リンク', [{ label: '名前' }, { label: 'リンク（https://…）' }, ...catFields()], '追加');
    if (!v) return;
    if (!/^https?:\/\//.test(v[1])) throw new Error('リンクは https:// で始まる形式のみ');
    add([{ id: newId('r'), name: v[0] || v[1], url: v[1], cat: pickCat(v.slice(2)) }]);
  });
  const addCat = guard(async () => {
    const v = await ask('分類を追加', [{ label: '名前' }, { label: '上位の分類', options: optsOf() }], '追加');
    if (v?.[0]) { m.cats.push({ id: newId('k'), name: v[0], parent: v[1] || null }); done(); }
  });
  const addFolder = guard(async () => toast(`検索フォルダに「${await files.addFolder(pid)}」を登録`));
  return [
    h('h3', {}, '参考資料'), tree(null), m.refs.filter((r) => !cats.some((c) => c.id === r.cat)).map(row), !cats.length && !m.refs.length && h('p.note', {}, '登録なし'),
    h('h3', {}, '追加'),
    h('div.row', {}, h('button', { onclick: addFiles }, 'この PC のファイル'), h('button', { onclick: addURL }, '共有リンク'), h('button', { onclick: addCat }, '分類'),
      files.canLink() && h('button', { title: '共同編集者が追加した資料を、同名ファイルで検索するフォルダ', onclick: addFolder }, '検索フォルダを登録')),
    h('p.note', {}, 'ファイル本体は Git の対象外。共有されるのは名前と分類のみ。分類の変更はドラッグで可能。'),
  ];
}
async function openRef(r) {
  if (r.url) { if (/^https?:\/\//.test(r.url)) window.open(r.url, '_blank', 'noopener'); return; }
  if (!files.canLink()) throw new Error('この PC のファイルの表示は、Chrome か Edge のみ対応');
  let f = await files.resolve(S.p.id, r);
  if (!f) {
    const hd = await dialog(`「${r.file}」の場所が未登録`, (close) => [
      h('p', {}, 'この PC に保存したファイルを選択してください。次回からは自動で表示。'),
      h('div.actions', {}, h('button', { onclick: () => close(null) }, 'キャンセル'), h('button.main', { onclick: guard(async () => { const [x] = await window.showOpenFilePicker(); close(x); }) }, 'ファイルを選択'))]);
    if (!hd) return;
    await files.link(S.p.id, r.id, hd);
    f = await hd.getFile();
  }
  ui.viewer.hidden = false;
  files.show(ui.viewer, f, () => { ui.viewer.hidden = true; ui.viewer.replaceChildren(); });
}

/* ---------- 右上：保存と版 ---------- */
// 入力途中のコメントと返信を確定する。返すのは [確定した件数, 対象の文章が無くて確定できなかった件数]
function commitWriting() {
  const writing = () => [...ui.side.querySelectorAll('textarea')].filter((t) => t.value.trim()), boxes = writing();
  for (const t of boxes) { t.blur(); t.commit(); } // blur で、日本語の変換を終わらせる
  const left = writing().length;
  return [boxes.length - left, left];
}
async function save(message) {
  const { p } = S;
  if (p.saving) return;
  const [wrote, left] = commitWriting(), more = `${wrote ? `　入力途中のコメント ${wrote} 件も確定` : ''}${left ? `　対象の文章が削除されたコメント ${left} 件は未保存（入力欄に残存）` : ''}`;
  ui.status.textContent = '保存しています…';
  ui.saving.hidden = false;
  const old = new Map(p.meta.docs.map((d) => [d.id, p.baseText(d.id)]));
  try {
    const r = await p.save(message);
    if (S.p !== p || !r) return;
    if (r.none) toast(`前回の保存からの変更なし${more}`, left ? 9000 : undefined);
    else toast(`保存完了${more}${r.gained ? `　+${r.gained} pt` : ''}${r.conflicts ? `　同じ段落の同時編集：${r.conflicts} か所。コメントを確認してください` : ''}`, r.conflicts || left ? 9000 : 4000);
    S.log = null;
    old.forEach((t, id) => { if (t && t !== p.baseText(id)) S.prior.set(id, t); }); // 保存しても、差分の印は消さない
    if (!S.hist) applyDiff();
    drawTabs();
    drawComments();
  } finally { ui.saving.hidden = true; if (S.p === p) { status(); pops.redraw('save'); } }
}
const noteOf = (v) => { const m = v.message.split('\n')[0]; return m === NO_MESSAGE ? '' : m; };
function savePanel(box) {
  const go = () => guard(save)(msg.value.trim());
  const msg = h('input', { type: 'text', placeholder: 'メモ（空欄なら変更内容を自動で記録）', 'aria-label': '保存のメモ', style: 'width:100%', onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) go(); } });
  const list = h('div.vers', {}, h('p.note', {}, '読み込み中…'));
  const id = S.cur, pid = S.p.id;
  const row = (v, i) => h('button.item', { class: S.hist?.i === i ? 'on' : '', onclick: guard(async () => { await openHistory(i); box.redraw(); }) }, noteOf(v) ? [noteOf(v), h('small', {}, `${when(v.at)}　${v.author}`)] : [when(v.at), h('small', {}, v.author)]);
  guard(async () => {
    if (S.log?.id !== id) S.log = { id, rows: await S.store.log(pid, `docs/${id}.html`) };
    list.replaceChildren(...(S.log.rows.length ? S.log.rows.map(row) : [h('p.note', {}, '保存した版なし')]));
  })();
  const acts = [
    msg,
    h('div.row', { style: 'margin-top:8px' }, h('button.main.grow', { onclick: go }, keys('保存（⌘S）')),
      h('button', { class: S.diff && !S.hist ? 'on' : '', onclick: () => { const past = S.hist; if (past) closeHistory(); setDiff(past ? true : !S.diff); box.redraw(); } }, '差分を表示')),
  ], past = [h('h3', {}, `「${meta().title}」の版`), list];
  return box.up ? [...past, ...acts] : [...acts, ...past];
}
function setDiff(on) {
  S.diff = on;
  S.prior.clear();
  applyDiff();
}
// 比較相手は、未保存の変更があれば最後の保存。なければ、ひとつ前の版（S.prior）
function applyDiff() {
  const v = ed()?.view;
  if (!v) return;
  const saved = S.p.baseText(S.cur), prior = S.prior.get(S.cur), base = S.diff ? prior || saved : null;
  const wait = S.diff && !S.prior.has(S.cur) && saved && S.p.text(S.cur) === saved;
  if (wait) guard(loadPrior)(S.cur);
  if (base) setBase(v, parseDoc(base)); else if (diffKey.getState(v.state).base) setBase(v, null);
  drawBanner(S.diff ? [wait ? 'ひとつ前の版を読み込み中…' : prior ? 'ひとつ前の版との差分' : '最後の保存との差分', jump(() => ed()), h('button', { onclick: () => setDiff(false) }, '非表示')] : null);
}
async function loadPrior(id) {
  const { p } = S, saved = p.baseText(id), path = `docs/${id}.html`;
  let text;
  try {
    const rows = S.log?.id === id ? S.log.rows : await S.store.log(p.id, path);
    text = rows[1] ? await S.store.read(p.id, rows[1].sha, path) : ''; // '' は、前の版なし
  } catch (e) {
    if (S.p === p && S.diff && !S.prior.has(id) && S.cur === id && !S.hist) setDiff(false); // もう一度押せば、読み直す
    throw e;
  }
  if (S.p !== p || !S.diff || S.prior.has(id) || p.baseText(id) !== saved || p.text(id) !== saved) return; // 読み込む間に、状態が変わった
  S.prior.set(id, text);
  if (S.cur === id && !S.hist && !S.reader) applyDiff();
}
function drawBanner(kids) {
  ui.banner.hidden = !kids;
  ui.ruler.soon();
  if (kids) ui.banner.replaceChildren(h('div.row', {}, kids));
}
function jump(get) { // 変更のある所を順にたどる
  let i = -1;
  const go = (n) => {
    const e = get(), c = diffKey.getState(e.view.state).changes;
    if (!c.length) { toast('変更なし'); return; }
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
  ui.stage.insertBefore(el, ui.grip);
  S.eds.get(doc).el.hidden = true;
  S.hist = { i, el, on, ed: new Editor(el, text, { library: () => p.library, format: () => ({ style: styleOf(meta(doc).style), levels: p.levels }), editable: () => false }) };
  applyStyle(el, meta().style);
  watchCite(el);
  const restore = () => {
    closeHistory();
    ed().replace(text);
    p.pointBase[doc] = docText(ed().doc); // 戻した文章は、書いた量に数えない
    toast(keys('この版の内容を復元（取り消しは ⌘Z、確定は保存）'), 7000);
  };
  const paint = () => {
    const show2 = S.hist.on && base;
    setBase(S.hist.ed.view, show2 ? base : null);
    drawBanner([h('span', {}, `${when(v.at)} の版${noteOf(v) && `：${noteOf(v)}`}`),
      prev ? h('button', { class: S.hist.on ? 'on' : '', onclick: () => { S.hist.on = !S.hist.on; paint(); } }, '直前の版との差分') : h('small', {}, '最初の版'), show2 && jump(() => S.hist.ed),
      h('button', { disabled: !prev, onclick: guard(() => openHistory(i + 1)) }, '古い版'), h('button', { disabled: !i, onclick: guard(() => openHistory(i - 1)) }, '新しい版'),
      h('button', { title: '現在の文書をこの版の内容に置き換え（過去の版は残存）', onclick: restore }, 'この版を復元'), h('button.main', { onclick: () => closeHistory() }, '編集に戻る')]);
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
function zoomBar(get, set) {
  const out = h('button.plain.zp-val', { type: 'button', title: '100% に戻す', onclick: () => setZ(1) }), range = h('input', { type: 'range', min: 0, max: 1, step: 0.005, 'aria-label': '倍率', oninput: () => setZ(0.5 * 6 ** +range.value) }); // 50〜300%。同じ長さを動かせば同じ割合で変わる
  const sync = () => { out.textContent = `${Math.round(get() * 100)}%`; range.value = Math.log(get() / 0.5) / Math.log(6); };
  const setZ = (z) => { set(Math.round(z * 100) / 100); sync(); };
  sync();
  return { el: h('span.zp-zoom', {}, range, out), sync };
}
function setZoom(z) {
  // カーソルを止めた場所の文字が、動かないようにする
  const x = S.hist || S.eds.get(S.cur), v = x.ed.view, at = pops.at(), pos = at && v.posAtCoords({ left: at.x, top: at.y })?.pos, was = pos === undefined || pos === null ? null : v.coordsAtPos(pos);
  S.zoom = z;
  localStorage.zoom = S.zoom;
  [...S.eds.values(), S.hist].filter(Boolean).forEach((e) => e.el.style.setProperty('--z', S.zoom));
  if (was) { const c = v.coordsAtPos(pos); x.el.scrollTop += c.top - was.top; x.el.scrollLeft += c.left - was.left; }
  ui.ruler.soon();
}
const formatState = { scope: 'doc' };
const formatCtx = () => ({ ed, style: () => meta().style, setStyle: (o) => { meta().style = o; restyle(); changed(); }, levels: () => S.p.levels, icon: (k) => icon(ICONS[k]) });
function formatPanel(box) {
  if (S.hist) return [h('p.note', {}, '過去の版の表示中は変更不可')];
  return [h('h3', {}, '書式'), formatFields(formatCtx(), formatState, () => box.redraw())];
}
function readPanel() {
  const out = h('small'), r = h('input', { type: 'range', min: 100, max: 1500, step: 20, 'aria-label': '読む速さ', oninput: () => { S.speed = +r.value; localStorage.speed = r.value; draw(); } });
  const draw = () => { out.textContent = `日本語 ${S.speed} 文字／分、英語 ${Math.round(S.speed / 2)} 語／分`; };
  r.value = S.speed;
  draw();
  return [h('button.main', { style: 'width:100%', onclick: () => { pops.hide(); if (S.reader) stopReading(); else startReading(); } }, S.reader ? '原稿確認を終了' : '原稿確認を開始'), h('h3', {}, '速さ'), r, out,
    h('p.note', {}, '開始位置はカーソルの位置。左ボタンの長押しで進行、離すと停止、クリックで位置の変更。')];
}
function startReading() {
  if (S.hist) closeHistory();
  hideTools();
  hideCite();
  const e = S.eds.get(S.cur), { p } = S;
  let acc = 0;
  S.reader = new Reader({ ed: e.ed, scroller: e.el, speed: () => S.speed, onRead: (n) => { acc += n; if (acc >= 20) { p.count('read', acc); acc = 0; } } });
  S.reader.flush = () => { if (acc) p.count('read', acc); };
  e.ed.view.setProps({}); // 編集できるかどうかを読み直させる
  ui.stage.classList.add('reading');
  drawBanner(['原稿確認モード：左ボタンの長押しで進行', h('button', { onclick: () => stopReading() }, '終了（Esc）')]);
}
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !S.reader || document.querySelector('dialog[open]')) return; // 画面を開いているときの Esc は、その画面を閉じる
  e.preventDefault();
  stopReading();
}, { capture: true });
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
}

/* ---------- 文字を選ぶと、カーソルの上に出るパネル ---------- */
const COLORS = ['#c00000', '#1f4fbf', '#2a7a4b', '#b45309', '#7a3aa8'];
const COLOR_NAMES = { '#000000': '自動（黒）', '#c00000': '赤', '#1f4fbf': '青', '#2a7a4b': '緑', '#b45309': 'オレンジ', '#7a3aa8': '紫' };
function hideTools() { ui.tools?.classList.remove('on'); }
function placeTools(x, y) {
  const e = ed();
  if (!e || S.reader || S.hist || !(e.view.state.selection.to > e.view.state.selection.from)) { hideTools(); return; }
  const { state } = e.view, { from, to, $from } = state.selection, M = schema.marks;
  if (state.selection.node?.type.name === 'cite') { hideTools(); showCite(e.view.nodeDOM(from)); return; } // 引用を選んだときは、文献を出す
  if (x === undefined && ui.tools.classList.contains('on') && document.activeElement?.closest('.tb-para')) return; // 段落の欄に入力している途中では、作り直さない
  if (x !== undefined || !ui.tools.classList.contains('on')) S.more = S.para = false; // 選び直したら、詳細は閉じておく
  const st = styleOf(meta().style);
  const btn = (kids, tip, run, on) => h('button.tb', { class: on ? 'on' : '', title: tip, 'aria-label': tip, 'aria-pressed': on ? 'true' : 'false', onclick: run }, kids);
  const mk = (kids, m, tip) => btn(kids, tip, () => cmd(toggleMark(m)), state.doc.rangeHasMark(from, to, m));
  const put = (m, attrs) => {
    const tr = e.view.state.tr.removeMark(from, to, m);
    if (attrs) tr.addMark(from, to, m.create(attrs));
    e.view.dispatch(tr);
    e.view.focus();
  };
  // 選んだ範囲の現在の値。混ざっているときは空
  const now = (m, k, base) => {
    const v = new Set();
    state.doc.nodesBetween(from, to, (n) => { if (n.isText) v.add(String(m.isInSet(n.marks)?.attrs[k] ?? base)); });
    return v.size > 1 ? '' : [...v][0] ?? String(base);
  };
  const pick = (cls, tip, m, k, list, base) => {
    const cur = now(m, k, base), all = [...new Set([...list.map(String), ...(cur ? [cur] : [])])];
    if (k === 'pt') all.sort((a, b) => a - b);
    return h('span.tb-sel', { class: cls }, h('select', { title: tip, 'aria-label': tip, onchange: (ev) => put(m, ev.target.value === String(base) ? null : { [k]: k === 'pt' ? +ev.target.value : ev.target.value }) },
      cur ? null : h('option', { value: '', selected: true, disabled: true }, ''), all.map((v) => h('option', { value: v, selected: v === cur }, v))));
  };
  // 配置と段落の設定は、formatFields が受け持つ
  const para = h('div.tb-para', { hidden: !S.para });
  const drawPara = () => para.replaceChildren(...(S.para ? [formatFields(formatCtx(), {}, drawPara, true)].flat(9).filter(Boolean) : []));
  drawPara();
  let alignNow = null;
  eachFormat(state.doc, S.p.levels, (n, pos, own) => { if (alignNow === null && pos + n.nodeSize > from) alignNow = $from.depth > 1 ? $from.parent.attrs.align || CELL.align : own.align || st.align; });
  const align = (a, tip) => btn(icon(ICONS[a]), tip, () => {
    setPicked(formatCtx(), { align: a });
    e.view.focus();
  }, alignNow === a);
  const lv = $from.parent.type.name === 'heading' ? $from.parent.attrs.lv : null;
  // 文字の色：A を押すと任意の色、乗せると候補の色（スライドクリエイターと同じ）
  const color = now(M.color, 'v', '#000000');
  const setColor = (c) => put(M.color, c === '#000000' ? null : { v: c });
  const used = new Set();
  state.doc.descendants((n) => { const c = n.isText && M.color.isInSet(n.marks); if (c) used.add(c.attrs.v); });
  const menu = h('div.tb-menu', { hidden: true }, [...new Set(['#000000', ...COLORS, ...used])].map((c) => h('button', { class: c === color ? 'on' : '', style: `background:${c}`, title: COLOR_NAMES[c] || c, 'aria-label': COLOR_NAMES[c] || c, onclick: () => setColor(c) })));
  let t;
  const later = (hide, ms) => { clearTimeout(t); t = setTimeout(() => { menu.hidden = hide; }, ms); };
  const colorBox = h('span.tb-color', { onmouseenter: () => later(false, 120), onmouseleave: () => later(true, 300) },
    h('span.tb', {}, 'A', h('span.bar', { style: `background:${color || 'transparent'}` })),
    h('input', { type: 'color', value: color || '#000000', title: '文字の色', 'aria-label': '文字の色', onclick: () => later(true, 0), onchange: (ev) => setColor(ev.target.value) }), menu);
  const sep = () => h('span.tb-sep');
  const act = (ic, name, tip, run) => h('button.tb-act', { title: tip, onclick: run }, icon(ICONS[ic]), name);
  const box = ui.tools;
  // 太字・斜体などの行（main）を、常にカーソルのすぐそばに置く。詳細（extra）は、その行のカーソルと反対の側に開く
  const GAP = 12, LEAD = 94; // LEAD: パネルの左端から「I」「U」の間まで
  const place = () => {
    const [ax, ay] = box.anchor, w = box.offsetWidth, ht = box.offsetHeight, folded = box.classList.contains('folded');
    const row = folded ? ht : ht - extra.offsetHeight, above = ay - GAP - row > 4, top = above ? ay - GAP - row : ay + 24, up = above && top - extra.offsetHeight > 4;
    box.classList.toggle('up', up);
    box.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, ax - (folded ? w / 2 : LEAD)))}px`;
    box.style.top = `${Math.max(4, Math.min(window.innerHeight - ht - 4, up ? top - extra.offsetHeight : top))}px`;
  };
  const fold = (on) => { box.classList.toggle('folded', on); place(); };
  box.onmouseenter = () => { if (box.classList.contains('folded')) fold(false); };
  const grip = h('span.grip', { title: 'ドラッグで移動', onpointerdown: (ev) => {
    if (ev.button) return;
    const r = main.getBoundingClientRect(), dx = ev.clientX - box.getBoundingClientRect().left, dy = ev.clientY - r.top;
    grip.setPointerCapture(ev.pointerId);
    grip.onpointermove = (m) => {
      const x1 = Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8, m.clientX - dx)), y1 = Math.max(12, Math.min(window.innerHeight - r.height - 12, m.clientY - dy));
      box.anchor = [x1 + LEAD, y1 + r.height + GAP + 6];
      place();
    };
    grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null; };
  } }, '⠿');
  const more = h('button.tb-more', { title: '配置・段落・フォント・レベル・コメント・引用など', 'aria-expanded': String(Boolean(S.more)), onclick: () => { S.more = !S.more; extra.hidden = !S.more; more.setAttribute('aria-expanded', String(S.more)); place(); } }, '詳細');
  const main = h('div.tb-row.tb-main', {}, grip,
    mk(h('b', {}, 'B'), M.b, keys('太字（⌘B）')), mk(h('i', {}, 'I'), M.i, keys('斜体（⌘I）')), mk(h('u', {}, 'U'), M.u, keys('下線（⌘U）')),
    mk(h('span', {}, 'x', h('sup', {}, '2')), M.sup, keys('上付き（⌘.）')), mk(h('span', {}, 'x', h('sub', {}, '2')), M.sub, keys('下付き（⌘,）')), colorBox, more,
    h('button.tb-close', { title: '折りたたみ（鉛筆に乗せると再表示）', 'aria-label': '折りたたみ', onclick: () => fold(true) }, '×'));
  const extra = h('div.tb-extra', { hidden: !S.more },
    h('div.tb-row', {}, ALIGNS.map(([a, t2]) => align(a, t2)), sep(), btn([icon(ICONS.para), h('span.tb-name', {}, '段落')], '段落の設定', () => { S.para = !S.para; para.hidden = !S.para; drawPara(); place(); }, S.para)), para,
    h('div.tb-row', {}, h('span.tb-label', {}, 'フォント'),
      pick('font', 'フォント', M.font, 'name', [...LATIN, ...JAPANESE], st.latin), pick('size', 'フォントサイズ', M.size, 'pt', [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 24], st.size), h('span.tb-unit', {}, 'pt')),
    $from.depth > 1 ? '' : h('div.tb-row', {}, h('span.tb-label', {}, 'レベル'), h('span.tb-sel.level', {}, h('select', { title: 'レイアウトレベル', 'aria-label': 'レイアウトレベル', onchange: (ev) => { if (ev.target.value === '+') { placeTools(); guard(editLevels)(); } else cmd(setLevel(ev.target.value || null)); } },
      levelNames().map(([v, name]) => h('option', { value: v ?? '', selected: v === lv }, name)), h('option', { value: '+' }, 'レベルの設定…')))), // 表の中では、見出しにできない
    h('div.tb-row.tb-acts', {},
      act('comment', 'コメント', keys('選択範囲にコメント（⌘⌥M）'), () => newComment()), act('cite', '引用', keys('文献の引用を挿入（⌘⇧E）'), guard(insertCite)),
      act('link', S.linking && S.linking.doc !== S.cur ? 'ここに紐付け' : '紐付け', '別の文書の対応箇所と紐付け', guard(linkPassage)),
      act('ai', 'AI', '選択段落と目次を AI 用にコピー', guard(copyForAI)),
      act('ai', 'AI レビュー', '選択範囲をアプリ内蔵の AI でレビューしてコメントを追加', guard(aiReviewSelection))));
  box.replaceChildren(h('span.tb-pen', { title: '書式' }, icon(ICONS.pen)), main, extra);
  const shown = box.classList.contains('on');
  box.classList.add('on');
  if (x === undefined) {
    if (shown) return; // 書式を変えただけのときは、パネルを動かさない
    const c = e.view.coordsAtPos(state.selection.head);
    [x, y] = [c.left, c.top];
  }
  box.anchor = [x, y];
  fold(false);
}
document.addEventListener('mousedown', (e) => { if (e.target.closest?.('.tools') && !/SELECT|OPTION|INPUT/.test(e.target.tagName)) e.preventDefault(); }); // 選んだ範囲を保つ

/* ---------- コメント ---------- */
// 右側パネル。name: 'toc' = 目次、'comments' = コメント、'' = 非表示
function setSide(name) {
  S.side = name;
  localStorage.side = name;
  ui.box.hidden = ui.grip.hidden = !name;
  ui.sideAi.hidden = name !== 'comments';
  ui.toc.hidden = name !== 'toc';
  ui.side.hidden = name !== 'comments';
  ui.sideTabs.replaceChildren(...[['toc', '目次'], ['comments', 'コメント']].map(([k, t]) => h('button', { class: k === name ? 'on' : '', onclick: () => setSide(k) }, t)),
    h('button.plain', { style: 'margin-left:auto', title: 'パネルを閉じる', 'aria-label': 'パネルを閉じる', onclick: () => setSide('') }, '×'));
  if (name === 'comments') {
    ui.sideAi.replaceChildren(
      h('button', { title: '未解決コメントの続きを AI に確認させて返信を追加', onclick: guard((ev) => aiCheckPendingReplies(ev.currentTarget)) }, 'AI で確認'),
      h('button.plain', { title: '内蔵 AI のプロバイダー・モデル・API キー設定', onclick: guard(openAiSettings) }, 'AI 設定'),
      !S.me.trial && h('button.plain', { title: '外部 AI（Claude・Antigravity 等）との MCP 連携', onclick: guard(openMcpDialog) }, 'MCP'),
    );
  }
  ui.stage.classList.toggle('show-comments', name === 'comments');
  pops.toggle('comment', name === 'comments');
  pops.toggle('toc', name === 'toc');
  drawComments();
  drawToc(true);
}
const setComments = (on) => setSide(on ? 'comments' : '');
// 入力欄の高さの自動調整。CSS の field-sizing が使えないブラウザ用
if (!window.CSS?.supports?.('field-sizing', 'content')) document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.matches?.('.thread textarea')) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight + 2}px`; }
});
function newComment() {
  const { from, to } = ed().view.state.selection;
  if (from === to) { toast('コメントの対象となる文字を選択してください'); return; }
  hideTools();
  setComments(true);
  const e = ed(), doc = S.cur, at = e.track(from, to), quote = e.doc.textBetween(from, to, ' ').slice(0, 60), box = h('textarea', { rows: 3, placeholder: keys('コメント（⌘Enter で確定）'), onkeydown: (k) => { if (k.key === 'Enter' && (k.metaKey || k.ctrlKey)) add(); } });
  const add = () => {
    const text = box.value.trim();
    if (!text) return;
    if (at.from === at.to) { toast('コメントの対象の文章が削除されています。もう一度選び直してください'); return; }
    const id = newId('c');
    S.p.comments.get(doc).push({ id, author: S.me.login, at: new Date().toISOString(), text, replies: [] });
    e.addMark('comment', id, at.from, at.to);
    S.p.count('comments', 1);
    box.blur();
    close();
    drawComments();
    status();
  };
  box.commit = add;
  const close = () => { e.tracked.delete(at); card.remove(); };
  const card = h('div.thread.cur', { class: 'new' }, h('div.who', {}, `「${quote}」`), box,
    h('div.actions', {}, h('button', { onclick: () => { close(); drawComments(); } }, 'キャンセル'), h('button.main', { onclick: add }, '追加')));
  ui.side.prepend(card);
  box.focus();
}
// 本文の順に並べ、番号を付ける。書き直しの途中でも、元の場所の順。対象の無いものは最後
function threads() {
  const at = ed().marksOf('comment'), lost = ed().lostSpots(), pos = (c) => (at.get(c.id) || lost.get(c.id))?.from ?? Infinity;
  return (S.p.comments.get(S.cur) || []).map((c) => ({ c, pos: pos(c), gone: at.has(c.id) ? '' : lost.has(c.id) ? '対象の文章は削除済み。同じ場所に書くと、引き継ぎ' : '対象の文章は本文から削除済み' }))
    .sort((a, b) => (a.pos === b.pos ? 0 : a.pos - b.pos)).map((x, i) => ({ ...x, no: i + 1 }));
}
// 折りたたみ。解決済みは 1 行に、返信のあるものは最新だけを出し、1 件ずつさかのぼる。開いたものと、さかのぼった件数を覚えておく（書きかけの返信を消さないよう、描き直さずに切り替える）
const unfolded = new Set(), back = new Map();
function unfold(id, on = !unfolded.has(id)) {
  unfolded[on ? 'add' : 'delete'](id);
  const t = document.getElementById(`t-${id}`);
  t?.classList.toggle('open-done', on);
  t?.querySelector('.fold')?.setAttribute('aria-expanded', String(on));
}
// 過去のコメント：新しい方から n 件だけを出す。返すのは [ボタンの行, 過去のコメントの欄]
function pastOf(c, items) {
  const older = h('button.plain', { onclick: () => set(n + 1) }), every = h('button.plain', { onclick: () => set(items.length) }, 'すべて表示'), close = h('button.plain', { onclick: () => set(0) }, '閉じる');
  const nav = h('div.older', {}, older, every, close), list = h('div.past', {}, items);
  let n;
  const set = (k) => {
    n = Math.min(k, items.length);
    back.set(c.id, n);
    items.forEach((e, i) => { e.hidden = i < items.length - n; });
    list.hidden = close.hidden = !n;
    older.disabled = every.hidden = n === items.length;
    older.textContent = older.disabled ? '最初のコメントまで表示中' : `↑ 1つ前（残り ${items.length - n} 件）`;
  };
  set(back.get(c.id) || 0);
  return [nav, list];
}
// 投稿者の色。自分は青、ほかは、プロジェクトに初めて書いた順に割り当てる（どのスレッドでも同じ色）
const HUES = [28, 150, 275, 340, 185, 50, 100, 310];
function huesOf() {
  const all = [...S.p.comments.values()].flatMap((l) => l.flatMap((c) => [c, ...(c.replies || [])])).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const names = [...new Set(all.map((m) => m.author))].filter((n) => n !== S.me.login);
  return (m) => `--hue:${m.author === S.me.login ? 215 : HUES[names.indexOf(m.author) % HUES.length]}`;
}
function drawComments() {
  if (S.p && S.cur) markStyle();
  // 書きかけのコメントや返信があるときは、描き直さない
  if (S.side !== 'comments' || !S.cur || !ed() || S.hist || [...ui.side.querySelectorAll('textarea')].some((t) => t.value || t === document.activeElement || t.closest('.new'))) return;
  const doc = S.cur, list = threads(), top = ui.box.scrollTop, hue = huesOf();
  const done = () => { S.p.draftSoon(); status(); drawComments(); };
  const say = (m) => h('div.say', { style: hue(m) }, h('div.who', {}, h('b', {}, nameOf(m)), `　${when(m.at)}`), h('div.body', {}, m.text));
  const card = ({ c, no, gone }) => {
    const box = h('textarea', { rows: 1, placeholder: keys('返信（⌘Enter で確定）'), onkeydown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) reply(); } });
    const reply = () => {
      const text = box.value.trim();
      if (!text) return;
      (c.replies ||= []).push({ id: newId('c'), author: S.me.login, at: new Date().toISOString(), text });
      S.p.count('comments', 1);
      box.value = '';
      box.blur();
      done();
    };
    box.commit = reply;
    const mine = c.author === S.me.login || c.author === 'doc-manager', all = [c, ...(c.replies || [])], [nav, past] = all.length > 1 ? pastOf(c, all.slice(0, -1).map(say)) : [], name = h('span.t-no', {}, no);
    const cls = [c.resolved && 'done', c.id === S.com && 'cur', unfolded.has(c.id) && 'open-done'].filter(Boolean).join(' ');
    return h('div.thread', { class: cls, id: `t-${c.id}`, onclick: (e) => { if (!e.target.closest('button,textarea')) goComment(c.id, true); } },
      c.resolved ? h('button.plain.fold', { 'aria-expanded': String(unfolded.has(c.id)), onclick: () => unfold(c.id) }, name, h('span', {}, `解決済み　${c.text}`))
        : h('div.t-head', {}, name, nav || h('span.who', { style: hue(c) }, h('b', {}, nameOf(c)), `　${when(c.at)}`)),
      h('div.t-main', {},
        gone && h('div.who', {}, `（${gone}）`),
        c.resolved && nav, past,
        past || c.resolved ? say(all.at(-1)) : h('div.say', { style: hue(c) }, h('div.body', {}, c.text)), box,
        h('div.row', {}, h('button.plain', { onclick: reply }, '返信'),
          h('button.plain', { title: 'このスレッドの続きを内蔵 AI に返信させる', onclick: guard((ev) => aiReplyThread(c, ev.currentTarget)) }, 'AI に返信'),
          h('button.plain', { onclick: () => { c.resolved = !c.resolved; unfolded.delete(c.id); done(); } }, c.resolved ? '未解決に戻す' : '解決済み'),
          mine && h('button.plain', { onclick: () => { S.p.comments.set(doc, S.p.comments.get(doc).filter((x) => x !== c)); ed().removeMark('comment', c.id); done(); } }, '削除'))));
  };
  ui.side.replaceChildren(...(list.length ? list.map(card) : [h('p.note', {}, 'コメントなし')]));
  ui.box.scrollTop = top;
}
// 本文の側の強調。本文の要素に class を付けると、編集部品がすぐに消すため、書式で示す。対象を消した場所の目印は、解決済みなら選んだときだけ出す
const markCSS = document.head.appendChild(h('style'));
function markStyle() {
  const at = (id) => `[data-c="${id.replace(/[^\w-]/g, '')}"]`, off = (S.p.comments.get(S.cur) || []).filter((c) => c.resolved && c.id !== S.com);
  markCSS.textContent = [...off.map((c) => `.show-comments .spot${at(c.id)} { display: none; }`), S.com && `.show-comments ${at(S.com)} { background: #ffd95c; } .show-comments .spot${at(S.com)} { background: #f0b400; }`].filter(Boolean).join('\n');
}
function focusThread(id) {
  S.com = id;
  document.querySelectorAll('.cur').forEach((e) => e.classList.remove('cur'));
  const t = document.getElementById(`t-${id}`);
  t?.classList.add('cur');
  if (t?.classList.contains('done')) unfold(id, true);
  markStyle();
}
// コメント欄を、そのコメントの先頭が見える位置へ動かす。全体が見えていれば動かさない
function showThread(id) {
  const t = document.getElementById(`t-${id}`);
  if (!t) return;
  const r = t.getBoundingClientRect(), top = ui.sideTabs.getBoundingClientRect().bottom + 10;
  if (r.top < top - 10 || r.bottom > ui.box.getBoundingClientRect().bottom) ui.box.scrollTop += r.top - top;
}
// 本文の対象の箇所と、コメント欄の両方を、そのコメントに合わせる（コメント欄の中を押したときは、欄は動かさない）
function goComment(id, inSide = false) {
  if (S.side !== 'comments') setComments(true);
  focusThread(id); // 目印を出してから探す
  const x = threads().find((t) => t.c.id === id), mark = ed().view.dom.querySelector(`[data-c="${id}"]`);
  if (mark) mark.scrollIntoView({ block: 'center' }); else if (x && x.pos !== Infinity) ed().scrollTo(x.pos, false);
  if (!inSide) showThread(id);
}
// カーソルを止めると出るアイコンのパネル：未解決のコメントの一覧と、前後への移動
function commentPanel(box) {
  if (S.hist) return h('p.note', {}, '版の表示中は、コメントの一覧なし');
  const all = threads(), list = all.filter((x) => !x.c.resolved), no = all.find((x) => x.c.id === S.com)?.no ?? 0;
  const prev = list.filter((x) => x.no < no).at(-1), next = list.find((x) => x.no > no), k = list.findIndex((x) => x.no === no);
  const go = (x) => { goComment(x.c.id); box.redraw(); document.querySelector('.pop .comrow.on')?.scrollIntoView({ block: 'nearest' }); };
  const step = (x, text) => h('button', { disabled: !x, onclick: () => go(x) }, text);
  if (!list.length) return h('p.note', {}, all.length ? '未解決のコメントなし' : 'コメントなし');
  return [h('div.comnav', {}, step(prev, '↑ 前へ'), h('span', {}, `${k < 0 ? '–' : k + 1} / ${list.length}`), step(next, '↓ 次へ')),
    ...list.map((x) => { const m = [x.c, ...(x.c.replies || [])].at(-1); return h('button.item.comrow', { class: x.no === no ? 'on' : '', onclick: () => go(x) }, h('span.t-no', {}, x.no), h('span', {}, m.text, h('small', {}, `${nameOf(m)}　${when(m.at)}`))); })];
}
// パネルの左端。左右のドラッグで幅を変える（目次も同じ幅）。ダブルクリックで元の幅
const SIDE = 320;
function setSideWidth(w) {
  S.sideW = Math.round(Math.max(240, Math.min(w, Math.max(240, (ui.stage.clientWidth || 1200) - 300))));
  localStorage.sideW = S.sideW;
  document.documentElement.style.setProperty('--side', `${S.sideW}px`);
}
function sideGrip() {
  const g = h('div.side-grip', { role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': 'パネルの幅', title: 'ドラッグで幅を変更（ダブルクリックで元の幅）',
    onmousedown: (e) => e.preventDefault(), onpointerdown: (e) => { g.setPointerCapture(e.pointerId); g.classList.add('on'); },
    onpointermove: (e) => { if (g.classList.contains('on')) setSideWidth(ui.box.getBoundingClientRect().right - e.clientX); },
    onpointerup: () => g.classList.remove('on'), onpointercancel: () => g.classList.remove('on'), ondblclick: () => setSideWidth(SIDE),
    onkeydown: (e) => { const d = { ArrowLeft: 20, ArrowRight: -20 }[e.key]; if (d) { e.preventDefault(); setSideWidth(S.sideW + d); } } });
  return g;
}
function setSideZoom(z) {
  const r = ui.box.getBoundingClientRect(), seen = [...ui.side.children].filter((e) => { const q = e.getBoundingClientRect(); return q.bottom > r.top + 50 && q.top < r.bottom; });
  const t = seen.find((e) => e.classList.contains('cur')) || seen[0], was = t?.getBoundingClientRect().top;
  S.sideZ = localStorage.sideZ = z;
  ui.side.style.setProperty('--cz', z);
  if (t && ui.box.scrollTop) ui.box.scrollTop += t.getBoundingClientRect().top - was; // 読んでいたコメントを、画面に残す
}

/* ---------- 文書どうしの紐付け ---------- */
function linkPassage() {
  const { from, to } = ed().view.state.selection, k = S.linking;
  hideTools();
  if (from === to) return;
  if (!k || k.doc === S.cur || S.eds.get(k.doc)?.ed.doc !== k.snap) {
    S.linking = { doc: S.cur, from, to, snap: ed().doc };
    toast('紐付け先の文書で対応箇所を選択し、「ここに紐付け」を押してください', 7000);
    return;
  }
  const id = newId('l');
  S.eds.get(k.doc).ed.addMark('link', id, k.from, k.to);
  ed().addMark('link', id, from, to);
  S.linking = null;
  toast('紐付け完了（緑の点線をクリックで対応箇所を表示）');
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
  if (S.reader) return;
  const c = e.target.closest('[data-c]'), l = ed().view.state.selection.empty && e.target.closest('[data-l]'); // コメントは、押すときに少し動いて文字が選択されても表示する
  if (c && S.side === 'comments') { focusThread(c.dataset.c); showThread(c.dataset.c); }
  if (!l) return;
  const id = l.dataset.l, t = findLink(id);
  const pop = h('div.linkpop', { style: `left:${Math.min(e.clientX, window.innerWidth - 400)}px;top:${Math.min(e.clientY + 18, window.innerHeight - 220)}px` },
    h('small', {}, t ? `「${t.d.title}」の対応箇所` : '対応箇所なし（削除済み）'), h('p', {}, t?.text || ''),
    h('div.row', {}, t && h('button.main', { onclick: () => { pop.remove(); show(t.d.id); const at = ed().marksOf('link').get(id); if (at) ed().scrollTo(at.from); } }, '対応箇所へ移動'),
      h('button', { onclick: () => { pop.remove(); ed().removeMark('link', id); if (t) { show(t.d.id); ed().removeMark('link', id); } } }, '紐付けを解除')));
  ui.stage.append(pop);
}

/* ---------- 文献 ---------- */
// 引用に乗せる・押すと、その文献をすぐに出す
let citeTimer, citePop = null;
function hideCite() { clearTimeout(citeTimer); citePop?.remove(); citePop = null; }
function watchCite(el) {
  el.addEventListener('mouseover', (e) => {
    const c = e.target.closest('cite');
    if (!c || e.buttons || S.reader) return;
    clearTimeout(citeTimer);
    if (citePop?.of !== c) citeTimer = setTimeout(() => showCite(c), 80);
  });
  el.addEventListener('mouseout', (e) => { if (e.target.closest('cite')) leaveCite(); });
  el.addEventListener('scroll', placeCite, { passive: true });
}
function leaveCite() { clearTimeout(citeTimer); citeTimer = setTimeout(() => { if (ed()?.view.state.selection.node?.type.name !== 'cite') hideCite(); }, 250); }
function citeAt(view, dom) { let at = null; view.state.doc.descendants((n, p) => { if (at === null && n.type.name === 'cite' && view.nodeDOM(p) === dom) at = p; }); return at; }
function showCite(dom) {
  if (!dom?.isConnected) return;
  hideCite();
  const e = S.hist?.ed || ed(), at = citeAt(e.view, dom);
  if (at === null) return;
  const refs = e.doc.nodeAt(at).attrs.refs.split(',').sort((a, b) => e.order.get(a) - e.order.get(b));
  citePop = h('div.linkpop.citepop', { onmouseenter: () => clearTimeout(citeTimer), onmouseleave: leaveCite },
    h('ol.refs', {}, refs.map((id) => {
      const x = S.p.library.get(id), doi = x?.DOI;
      return h('li', {}, h('span.no', {}, `[${e.order.get(id)}]`), h('span', {}, refText(x && { ...x, DOI: undefined }), doi && [' ', h('a', { href: `https://doi.org/${encodeURI(doi)}`, target: '_blank', rel: 'noopener noreferrer' }, doi)]));
    })),
    !S.hist && h('div.actions', {}, h('button', { onclick: guard(() => { const p = citeAt(e.view, dom); hideCite(); return insertCite(p); }) }, '引用を編集')));
  citePop.of = dom;
  ui.stage.append(citePop);
  placeCite();
}
function placeCite() { // スクロールしても引用に付いて動き、引用が画面の外に出たら消す
  if (!citePop) return;
  const r = citePop.of.getBoundingClientRect(), hh = citePop.offsetHeight, box = citePop.of.closest('.scroll')?.getBoundingClientRect();
  if (!citePop.of.isConnected || (box && box.height && (r.bottom < box.top || r.top > box.bottom))) { hideCite(); return; }
  citePop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - citePop.offsetWidth - 8))}px`;
  citePop.style.top = `${r.bottom + 6 + hh > window.innerHeight - 8 && r.top - hh - 6 > 0 ? r.top - hh - 6 : r.bottom + 6}px`;
}
// at を渡すか、選択範囲に引用が 1 つだけあれば、その引用の編集。それ以外は新しい引用の挿入
async function insertCite(at) {
  hideTools();
  hideCite();
  const lib = S.p.library, e = ed(), sel = e.view.state.selection, inSel = [];
  if (typeof at !== 'number') { e.doc.nodesBetween(sel.from, sel.to, (n, p) => { if (n.type.name === 'cite') inSel.push(p); }); at = inSel.length === 1 ? inSel[0] : null; }
  const old = at === null ? null : e.doc.nodeAt(at), was = new Set(old ? old.attrs.refs.split(',') : []), chosen = new Set(was);
  const act = await dialog(old ? '引用の編集' : '引用の挿入', (close) => {
    const list = h('div.lib'), doi = h('input.grow', { type: 'text', placeholder: 'DOI か https://doi.org/…', 'aria-label': 'DOI' });
    const q = h('input', { type: 'text', placeholder: '著者・題名・年で検索', 'aria-label': '検索', style: 'width:100%', oninput: () => draw() });
    const draw = () => {
      const w = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const hit = [...lib.values()].filter((x) => { const t = refText(x).toLowerCase(); return w.every((k) => t.includes(k)); }).sort((a, b) => was.has(b.id) - was.has(a.id)); // 引用済みの文献を先頭に
      list.replaceChildren(...(hit.length ? hit.map((x) => h('label', {}, h('input', { type: 'checkbox', checked: chosen.has(x.id), onchange: (ev) => (ev.target.checked ? chosen.add(x.id) : chosen.delete(x.id)) }), h('span', {}, refText(x))))
        : [h('p.note', { style: 'padding:8px' }, lib.size ? '該当なし' : '文献なし')]));
    };
    const added = (items, pick) => {
      const before = lib.size, m = addItems(lib, items);
      if (pick) m.forEach((id) => chosen.add(id));
      if (lib.size > before) S.p.count('refs', lib.size - before);
      draw();
      changed();
      toast(`文献を ${lib.size - before} 件追加`);
    };
    const file = h('input', { type: 'file', accept: '.ris,.docx', hidden: true, onchange: guard(async () => {
      const f = file.files[0];
      if (!f) return;
      if (/\.docx$/i.test(f.name)) { const m = new Map(); await fromDocx(f, m); added([...m.values()]); } else added(parseRIS(await f.text()));
      file.value = '';
    }) });
    draw();
    return [q, list, h('div.row', {}, doi, h('button', { onclick: guard(async () => { added([await byDOI(doi.value)], true); doi.value = ''; }) }, 'DOI から追加'), h('button', { onclick: () => file.click() }, 'ファイルから追加'), file),
      h('p.note', {}, '対応ファイル：Mendeley から書き出した .ris、Mendeley Cite の引用を含む Word ファイル（Mendeley ライブラリとの紐付けを保持）'),
      h('div.actions', {}, h('button', { onclick: () => close('') }, 'キャンセル'), h('button', { onclick: () => close('bib') }, '文献リストを次の行に挿入'), h('button.main', { onclick: () => close('cite') }, old ? '変更' : '挿入'))];
  });
  const { state } = e.view;
  if (act === 'cite' && old && e.doc.nodeAt(at) === old) {
    const refs = [...[...was].filter((x) => chosen.has(x)), ...[...chosen].filter((x) => !was.has(x))].join(',');
    e.view.dispatch(refs ? state.tr.setNodeMarkup(at, null, { refs }, old.marks) : state.tr.delete(at, at + 1));
  } else if (act === 'cite' && chosen.size) e.view.dispatch(state.tr.insert(state.selection.to, schema.nodes.cite.create({ refs: [...chosen].join(',') })));
  if (act === 'bib') e.view.dispatch(state.tr.insert(state.selection.$to.after(1), schema.nodes.bibliography.create()));
  e.view.focus();
}

/* ---------- Word ---------- */
// 読み込み先を選ぶ。出すのは、選んだ方に必要な欄だけ。戻り値は { title } か { id }、キャンセルなら undefined
function askImport(file) {
  const base = file.replace(/\.docx$/i, ''), { docs } = S.p.meta, same = docs.find((d) => d.title === base); // 同じ名前の文書があれば、その更新を初めに選んでおく
  return dialog('Word ファイルの読み込み', (close) => {
    const name = h('input', { type: 'text', value: base, required: true, 'aria-label': '文書名' });
    const target = h('select', { 'aria-label': '更新する文書' }, docs.map((d) => h('option', { value: d.id, selected: d.id === (same?.id || S.cur) }, d.title)));
    const forNew = h('label.field.sub', {}, h('span', {}, '文書名'), name), forOld = h('label.field.sub', {}, h('span', {}, '更新する文書'), target, h('small', {}, '現在の内容を Word ファイルの内容に置き換え、変更箇所を赤字で表示'));
    const draw = (old) => { forNew.hidden = old; forOld.hidden = !old; name.disabled = old; };
    const radio = (old, label) => h('label.radio', {}, h('input', { type: 'radio', name: 'to', checked: old === !!same, onchange: () => draw(old) }), label);
    const isNew = radio(false, '新規文書として追加'), isOld = radio(true, '既存の文書を更新');
    draw(!!same);
    (same ? isOld : isNew).firstChild.setAttribute('autofocus', '');
    return h('form', { onsubmit: (e) => { e.preventDefault(); close(isOld.firstChild.checked ? { id: target.value } : { title: name.value.trim() || base }); } },
      h('p.note', {}, file), isNew, forNew, isOld, forOld,
      h('div.actions', {}, h('button', { type: 'button', onclick: () => close() }, 'キャンセル'), h('button.main', { type: 'submit' }, '読み込み')));
  });
}
async function importWord() {
  const f = await new Promise((ok) => { const i = h('input', { type: 'file', accept: '.docx', onchange: () => ok(i.files[0]), oncancel: () => ok(null) }); i.click(); });
  if (!f) return;
  const found = new Map(), r = await fromDocx(f, found, S.p.meta.levels);
  const v = await askImport(f.name);
  if (!v) return;
  const ids = addItems(S.p.library, [...found.values()]);
  const text = r.text.replace(/data-refs="([^"]*)"/g, (_, x) => `data-refs="${x.split(',').map((k) => ids.get(k) || k).join(',')}"`);
  if (r.mendeley) S.p.meta.mendeley = r.mendeley;
  if (JSON.stringify(r.levels) !== JSON.stringify(S.p.levels)) S.p.meta.levels = r.levels;
  if (S.hist) closeHistory();
  if (!v.id) show(S.p.addDoc(v.title, text, r.comments, r.style));
  else { show(v.id); meta().style = r.style; S.p.takeVersion(S.cur, text, r.comments); setDiff(true); drawComments(); }
  ed().renumber(true);
  restyle();
  changed();
  if (r.guessed) { setSide('toc'); toast(`Word に見出しスタイルがないため、番号と太字から見出しを ${r.guessed} か所設定。右側の目次で変更可能`, 9000); }
  if (r.notes.length) dialog('元の Word と異なる箇所', (close) => [h('ul', {}, r.notes.map((n) => h('li', {}, n))), h('p.note', {}, '元の Word ファイルに変更なし。図は参考資料として登録可能。'), h('div.actions', {}, h('button.main', { onclick: () => close() }, '閉じる'))]);
}
async function exportWord() {
  const b = await toDocx(ed().doc, { style: meta().style, levels: S.p.levels, library: S.p.library, comments: S.p.comments.get(S.cur), mendeley: S.p.meta.mendeley });
  download(b, `${S.p.meta.title}_${meta().title}_${dayKey().replace(/-/g, '')}.docx`.replace(/[\\/:*?"<>|]/g, '_'));
}

/* ---------- AI ---------- */
function outlineText() {
  return ed().headings().map((x) => `${'  '.repeat(x.depth)}${x.text}`).join('\n');
}
function threadContext(c) {
  const e = ed();
  let paragraph = '', quote = '';
  e.doc.forEach((n) => {
    let hit = false, q = '';
    n.descendants((ch) => {
      if (ch.isText && ch.marks.some((m) => m.type.name === 'comment' && m.attrs.id === c.id)) { hit = true; q += ch.text; }
    });
    if (hit) { paragraph = n.textContent; quote = q; }
    else if (!paragraph && c.spot?.b && n.attrs.id === c.spot.b) paragraph = n.textContent;
  });
  const all = [c, ...(c.replies || [])];
  return {
    title: S.p.meta.title,
    docTitle: meta().title,
    outline: outlineText(),
    paragraph,
    quote,
    thread: all.map((m) => ({ author: nameOf(m), text: m.text })),
  };
}
async function aiReviewSelection() {
  const e = ed(), { from, to } = e.view.state.selection;
  if (from === to) { toast('レビュー対象となる文字を選択してください'); return; }
  const doc = S.cur, at = e.track(from, to), quote = e.doc.textBetween(from, to, ' ').trim();
  const blocks = [];
  e.doc.nodesBetween(from, to, (n, _, parent) => { if (parent === e.doc) blocks.push(n.textContent); return false; });
  hideTools();
  setComments(true);
  toast('AI がレビュー中…', 30000);
  try {
    const r = await requestAi({
      action: 'review',
      context: { title: S.p.meta.title, docTitle: meta(doc).title, outline: outlineText(), paragraph: blocks.join('\n'), quote },
    });
    if (!r) return;
    if (at.from === at.to) { toast('レビュー対象の文章が削除されています'); return; }
    const id = newId('c'), me = aiAuthorFor(S.p, r.model, r.provider);
    S.p.comments.get(doc).push({ id, author: me.author, by: me.by, model: me.model, at: new Date().toISOString(), text: r.text, replies: [] });
    e.addMark('comment', id, at.from, at.to);
    S.p.count('ai', 1);
    S.com = id;
    S.p.draftSoon();
    drawComments();
    status();
    showThread(id);
    toast(`AI（${r.model}）がレビューコメントを追加`);
  } finally { e.tracked.delete(at); }
}
async function aiReplyThread(c, btn) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'AI 応答中…'; }
  try {
    const r = await requestAi({ action: 'reply', context: threadContext(c) });
    if (!r) return false;
    const me = aiAuthorFor(S.p, r.model, r.provider);
    (c.replies ||= []).push({ id: newId('c'), author: me.author, by: me.by, model: me.model, at: new Date().toISOString(), text: r.text });
    S.p.count('ai', 1);
    S.p.draftSoon();
    status();
    drawComments();
    toast(`AI（${r.model}）が返信`);
    return true;
  } finally { if (btn) { btn.disabled = false; btn.textContent = label; } }
}
async function aiCheckPendingReplies(btn) {
  const list = threads().map((x) => x.c).filter((c) => !c.resolved && !/^AI\b/.test(([c, ...(c.replies || [])].at(-1)?.author) || ''));
  if (!list.length) { toast('確認待ちのコメント（自分が最後に投稿した未解決コメント）はありません'); return; }
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = `確認中 (0/${list.length})…`; }
  let doneCount = 0;
  try {
    for (const c of list) {
      if (btn) btn.textContent = `確認中 (${doneCount + 1}/${list.length})…`;
      const ok = await aiReplyThread(c);
      if (!ok) break;
      doneCount++;
    }
    if (doneCount) toast(`AI が ${doneCount} 件のコメントを確認して返信しました`);
  } finally { if (btn) { btn.disabled = false; btn.textContent = label; } }
}
async function copyForAI() {
  const e = ed(), { from, to } = e.view.state.selection, hs = e.headings(), blocks = [];
  e.doc.nodesBetween(from, to, (n, _, parent) => { if (parent === e.doc) blocks.push(n); return false; });
  const where = hs.filter((x) => x.pos <= from).pop();
  await navigator.clipboard.writeText([
    '# 対象', `プロジェクト: ${S.p.id}`, `文書: ${meta().title}（docs/${S.cur}.html）`, `場所: ${where ? where.text : '冒頭'}`, `選択範囲: ${e.doc.textBetween(from, to, '\n')}`,
    '', '# 目次', ...hs.map((x) => `${'  '.repeat(x.depth)}${x.text}`),
    '', '# 選択範囲を含む段落（1 行 = 1 段落。id と data-* は変更不可）', docText(schema.node('doc', null, blocks)).trim(), '', '# 依頼', '',
  ].join('\n'));
  S.p.count('ai', 1);
  drawPoints();
  hideTools();
  toast('目次と選択段落をコピー済み。AI に貼り付けて依頼を追記してください');
}

const panel = (name) => pops.showPanel(name);
export { S, ed, show, save, trial, create, placeTools, openHistory, startReading, stopReading, setComments, setSide, showCite, askImport, panel, openAiSettings, openMcpDialog, aiReviewSelection, aiReplyThread, aiCheckPendingReplies }; // 自動の確認で使う
if (!window.__TEST__) guard(start)();
