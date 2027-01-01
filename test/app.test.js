// 画面を仮想のブラウザ（jsdom）で動かす確認。見た目・マウスの感触・本物の GitHub は確かめられない
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { indexedDB } from 'fake-indexeddb';

const dom = new JSDOM('<body><div id="app"></div><div id="toast"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
const w = dom.window;
for (const k of ['document', 'DOMParser', 'Node', 'MutationObserver', 'getComputedStyle', 'localStorage', 'sessionStorage', 'location', 'requestAnimationFrame', 'cancelAnimationFrame', 'HTMLElement']) globalThis[k] = k === 'getComputedStyle' ? w.getComputedStyle.bind(w) : w[k];
Object.assign(globalThis, { window: w, indexedDB });
let copied = '';
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => { copied = t; } }, platform: 'MacIntel', userAgent: 'x', vendor: '' }, configurable: true });
w.__TEST__ = true;
w.JSZip = JSZip;
const rect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
w.Range.prototype.getClientRects = () => [];
w.Range.prototype.getBoundingClientRect = rect;
w.Element.prototype.scrollIntoView = () => {};
w.document.elementFromPoint = () => null;
w.HTMLDialogElement.prototype.showModal = function f() { this.open = true; };
w.HTMLDialogElement.prototype.close = function f() { this.open = false; };

const A = await import('../web/app.js');
const { TextSelection, undo } = await import('../web/vendor/pm.js');
const { LocalStore, Conflict } = await import('../web/store.js');
const { idb } = await import('../web/idb.js');
const { newProjectFiles } = await import('../web/project.js');
const { computeDiff } = await import('../web/diff.js');
const { S } = A;
const $ = (q) => document.querySelector(q), $$ = (q) => [...document.querySelectorAll(q)];
const wait = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
const click = (text, root = document) => { const b = [...root.querySelectorAll('button')].find((x) => x.textContent.includes(text)); assert.ok(b, `ボタン「${text}」`); b.click(); };
const type = (t) => { const v = A.ed().view; v.dispatch(v.state.tr.insertText(t)); };
const select = (word) => { const v = A.ed().view; let at; v.state.doc.descendants((n, p) => { if (n.isText && n.text.includes(word)) at ??= p + n.text.indexOf(word); }); assert.ok(at !== undefined, word); v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, at, at + word.length))); };
const hover = (name) => A.panel(name);
const errors = [];
console.error = (e) => errors.push(e);

test('作る → 書く → 保存 → 版の差分 → 戻す', async () => {
  await A.trial();
  assert.match($('#app').textContent, /プロジェクトなし/);
  const id = await S.store.create('p1', '試し', newProjectFiles('試し'));
  location.hash = `/${id}`;
  await wait(80);
  assert.ok(A.ed(), $('#app').textContent);
  assert.match($('.work header').textContent, /保存で \+100/);
  let v = A.ed().view;
  v.dispatch(v.state.tr.setSelection(TextSelection.atEnd(v.state.doc)));
  type('The scaffold was sintered at 900 degrees and then cooled slowly in air.');
  await A.save('1 回目');
  assert.equal(S.p.isDirty(), false);
  assert.equal(S.p.points, 100 + 10); // 13 語 = 量 26
  select('slowly'); type('quickly');
  hover('save'); await wait();
  click('差分を表示'); await wait();
  assert.equal($('.ProseMirror .ins').textContent, 'quickly');
  assert.equal($('.ProseMirror del').textContent, 'slowly');
  await A.save('');
  assert.equal($('.ProseMirror .ins').textContent, 'quickly'); // 保存しても消えない
  assert.match($('.banner').textContent, /ひとつ前の版/);
  click('非表示', $('.banner')); assert.equal($$('.ProseMirror .ins').length, 0);
  hover('save'); await wait(); click('差分を表示'); await wait(50); // 保存済みでも、ひとつ前の版と比べる
  assert.equal($('.ProseMirror .ins').textContent, 'quickly');
  hover('save'); await wait();
  assert.match($('.pop').textContent, /本文 1 段落.*1 回目.*プロジェクトを作成/s);
  assert.doesNotMatch($('.pop').textContent, /コメントはありません/);
  await A.openHistory(0);
  assert.equal($('.scroll:not([hidden]) .ins').textContent, 'quickly');
  await A.openHistory(1);
  click('この版を復元', $('.banner'));
  assert.match(A.ed().doc.textContent, /slowly/);
  v = A.ed().view;
  assert.equal(S.p.isDirty(), true);
});
test('キーの表記は、Mac 以外では Ctrl・Alt・Shift', async () => {
  const { keys } = await import('../web/ui.js');
  assert.equal(keys('保存（⌘S）', false), '保存（Ctrl+S）'); assert.equal(keys('⌘⌥M ⌘⇧E', false), 'Ctrl+Alt+M Ctrl+Shift+E'); assert.equal(keys('⌘S', true), '⌘S');
});
test('選択パネル・見出し・コメント・返信・対応付け・AI', async () => {
  select('scaffold'); await wait();
  assert.ok($('.tools.on')); assert.ok($('.tb-extra').hidden);
  click('詳細', $('.tools')); assert.ok(!$('.tb-extra').hidden);
  assert.doesNotMatch($('.tools').textContent, /undefined|object/);
  [...$$('.tools button')].find((b) => b.title.startsWith('下付き')).click();
  assert.match(S.p.text('manuscript'), /<sub>scaffold<\/sub>/);
  click('コメント', $('.tools')); await wait();
  $('.side textarea').value = '用語は統一？'; click('追加', $('.side'));
  assert.match(S.p.text('manuscript'), /data-c="c/);
  const box = $('.thread textarea'); box.value = 'します'; click('返信', $('.side'));
  assert.equal(S.p.comments.get('manuscript')[0].replies[0].text, 'します');
  assert.match($('.side').textContent, /します/);
  const second = S.p.addDoc('別の文書');
  select('cooled'); await wait(); click('紐付け', $('.tools'));
  A.show(second); type('We cooled it.'); select('We cooled'); await wait(); click('ここに紐付け', $('.tools'));
  assert.match(S.p.text(second), /data-l="l/); assert.match(S.p.text('manuscript'), /data-l="l/);
  const vw = A.ed().view; vw.dispatch(vw.state.tr.setSelection(TextSelection.create(vw.state.doc, 1)));
  $('.scroll:not([hidden]) [data-l]').click();
  assert.match($('.linkpop').textContent, /原稿.*cooled/s); click('対応箇所へ移動');
  assert.equal(S.cur, 'manuscript');
  select('air'); await wait(); { const l = $('.tools .level select'); l.value = 'l1'; l.dispatchEvent(new w.Event('change')); };
  assert.match(S.p.text('manuscript'), /<h2 id/);
  await wait(); click('AI', $('.tools')); await wait();
  assert.match(copied, /# 目次\n（空の見出し）\n  The scaffold/);
  assert.match(hover('toc').textContent, /The scaffold.*本文タイトルセクション/s);
  assert.match(hover('refs').textContent, /登録なし/); assert.equal($$('.cat').length, 0); // 分類は、ユーザーが決める
  const rm = S.p.meta, answer = async (...v) => { await wait(); const f = $$('dialog input, dialog select'); v.forEach((x, i) => { if (x !== null) f[i].value = x; }); $('dialog form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true })); await wait(); }, press = (t) => $(`.pop [aria-label="${t}"]`).click(), cat = (n) => rm.cats.find((c) => c.name === n);
  rm.cats.push({ id: 'fig', name: '図', parent: null }); hover('toc'); hover('refs'); assert.equal($$('.cat').length, 0); rm.cats.pop(); // 以前の版が入れた分類
  click('分類', $('.pop')); await answer('先行研究', ''); click('分類', $('.pop')); await answer('骨補填材', cat('先行研究').id);
  click('共有リンク', $('.pop')); await answer('総説', 'https://example.com/a', cat('骨補填材').id, '');
  assert.match($('.pop').textContent, /先行研究 0[^]*骨補填材 1[^]*総説/);
  press('分類「骨補填材」の変更'); await answer('材料', null); assert.equal(rm.refs.at(-1).cat, cat('材料').id);
  press('分類「材料」を削除'); assert.equal(rm.refs.at(-1).cat, cat('先行研究').id);
  press('総説 の名前・分類の変更'); await answer(null, '', '読む予定'); assert.equal(rm.refs.at(-1).cat, cat('読む予定').id);
  press('総説 を一覧から削除'); press('分類「先行研究」を削除'); press('分類「読む予定」を削除'); assert.deepEqual([rm.cats, rm.refs], [[], []]);
  assert.match(hover('read').textContent, /500 文字／分/s);
  assert.match(hover('format').textContent, /文書全体.*Times New Roman/s);
  A.startReading(); assert.ok(S.reader); w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' })); assert.equal(S.reader, null);
});
test('コメントの対象を消して書き直しても、コメントが残る', async () => {
  const id = S.p.addDoc('書き直し'); A.show(id); type('Before target words after.');
  const e = A.ed(), text = () => S.p.text(id), go = (s, insert) => { select(s); const { from, to } = e.view.state.selection; e.view.dispatch(insert ? e.view.state.tr.insertText(insert, from, to) : e.view.state.tr.delete(from, to)); };
  select('target words'); { const { from, to } = e.view.state.selection; S.p.comments.get(id).push({ id: 'cz', author: 'AI', at: '', text: '直す', replies: [] }); e.addMark('comment', 'cz', from, to); }
  const c = S.p.comments.get(id)[0], marked = () => [...e.view.dom.querySelectorAll('[data-c=cz]')].map((x) => x.textContent).join('');
  go('target words'); assert.equal(marked(), ''); assert.ok(c.spot.b); // 消した：場所を覚える
  assert.equal($$('.scroll:not([hidden]) .spot[data-c=cz]').length, 1); assert.doesNotMatch(text(), /spot/); // 目印は画面だけ
  type('new'); type(' text'); assert.equal(marked(), 'new text'); assert.equal(c.spot, undefined); assert.equal($$('.scroll:not([hidden]) .spot').length, 0); // 書いた文章に引き継ぐ
  e.view.dispatch(e.view.state.tr.setSelection(TextSelection.create(e.doc, 1))); type('X'); assert.equal(marked(), 'new text'); // 別の場所は対象外
  go('new text', 'again'); assert.equal(marked(), 'again'); // 選んで打ち替え
  await wait(600); go('again'); assert.match(text(), /Before\s+after/); undo(e.view.state, e.view.dispatch.bind(e.view));
  assert.equal(marked(), 'again'); // 取り消しで元どおり
  e.removeMark('comment', 'cz'); assert.equal(marked(), ''); type('Y'); assert.equal(marked(), ''); // コメントの削除では、付け直さない
  S.p.removeDoc(id); A.show('manuscript');
});
test('コメントの番号・順次移動・折りたたみ・欄の幅', () => {
  const id = S.cur, was = S.p.comments.get(id), e = A.ed(), v = e.view, c = (k, more) => ({ id: k, author: 'AI', at: '', text: `文${k}`, replies: [], ...more });
  v.dispatch(v.state.tr.setSelection(TextSelection.atEnd(v.state.doc))); type('QWER');
  S.p.comments.set(id, [c('n3'), c('n1', { replies: [{ id: 'r1', author: 'B', at: '', text: '途中' }, { id: 'r2', author: 'B', at: '', text: '最新' }] }), c('n2', { resolved: true })]);
  for (const [t, k] of [['Q', 'n1'], ['W', 'n2'], ['E', 'n3']]) { select(t); const { from, to } = v.state.selection; e.addMark('comment', k, from, to); }
  A.setSide(''); A.setSide('comments');
  assert.deepEqual($$('.side .thread').map((t) => `${t.querySelector('.t-no').textContent}${t.id}`), ['1t-n1', '2t-n2', '3t-n3']);
  const body = (x) => x.querySelector('.body').textContent, all = $$('#t-n1 .say').map(body), seen = () => $$('#t-n1 .say').filter((x) => !x.hidden && !x.parentNode.hidden).map(body);
  assert.equal(all.length, 3); assert.deepEqual(seen(), all.slice(2));
  click('残り 2 件', $('#t-n1')); assert.deepEqual(seen(), all.slice(1));
  A.setSide(''); A.setSide('comments'); assert.deepEqual(seen(), all.slice(1));
  click('残り 1 件', $('#t-n1')); assert.deepEqual(seen(), all); assert.ok($('#t-n1 .older button').disabled);
  click('閉じる', $('#t-n1')); assert.deepEqual(seen(), all.slice(2));
  click('すべて表示', $('#t-n1')); assert.deepEqual(seen(), all); click('閉じる', $('#t-n1')); assert.deepEqual(seen(), all.slice(2));
  const hue = $$('#t-n1 .say').map((x) => x.style.cssText); assert.notEqual(hue[0], hue[1]); assert.equal(hue[1], hue[2]);
  click('解決済み', $('#t-n2')); assert.ok($('#t-n2.open-done'));
  hover('comment'); const at = () => $('.comnav span').textContent, cur = () => $('.thread.cur')?.id;
  assert.equal(at(), '– / 2'); click('次へ', $('.comnav')); assert.equal(cur(), 't-n1'); click('次へ', $('.comnav')); assert.equal(cur(), 't-n3'); assert.equal(at(), '2 / 2');
  click('前へ', $('.comnav')); assert.equal(cur(), 't-n1');
  const g = $('.side-grip'); g.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft' })); assert.equal(w.localStorage.sideW, '340'); g.dispatchEvent(new w.Event('dblclick')); assert.equal(w.localStorage.sideW, '320');
  for (const k of ['n1', 'n2', 'n3']) e.removeMark('comment', k);
  S.p.comments.set(id, was);
});
test('文献の引用と番号、文献リスト', async () => {
  S.p.library.set('x1', { id: 'x1', title: 'Alpha', issued: { 'date-parts': [[2020]] } });
  select('air');
  await wait(); click('引用', $('.tools')); await wait();
  $('dialog input[type=checkbox]').click(); click('挿入', { querySelectorAll: () => [$('dialog button.main')] }); await wait();
  assert.equal($('.ProseMirror cite').textContent, '[1]');
  select('air'); await wait(); click('引用', $('.tools')); await wait(); click('文献リストを次の行', $('dialog')); await wait();
  assert.match($('.bib').textContent, /\[1\] Alpha, \(2020\)/);
  A.showCite($('.ProseMirror cite'));
  assert.match($('.citepop').textContent, /\[1\]Alpha, \(2020\)/);
  S.p.library.set('x2', { id: 'x2', title: 'Beta' });
  click('引用を編集', $('.citepop')); await wait();
  const boxes = $$('dialog input[type=checkbox]');
  assert.deepEqual(boxes.map((b) => b.checked), [true, false]);
  boxes[1].click(); $('dialog button.main').click(); await wait();
  assert.equal($('.ProseMirror cite').textContent, '[1,2]');
  assert.equal($$('.ProseMirror cite').length, 1);
});
test('レイアウトレベルの追加・削除と、範囲ごとの書式', async () => {
  hover('toc'); click('レイアウトレベルの設定', $('.pop')); await wait();
  click('レベルを追加', $('dialog'));
  const names = $$('dialog .lvrow input[type=text]'); names[3].value = '項'; names[3].dispatchEvent(new w.Event('input'));
  $('dialog > .actions button.main').click(); await wait();
  assert.equal(S.p.meta.levels[3].name, '項');
  const v = A.ed().view, P = () => $$('.scroll:not([hidden]) .ProseMirror > p');
  v.dispatch(v.state.tr.setSelection(TextSelection.atEnd(v.state.doc)));
  v.dispatch(v.state.tr.insert(v.state.doc.content.size, v.state.schema.nodes.paragraph.create(null, v.state.schema.text('last paragraph'))));
  select('last');
  const set = (name, value) => { const i = $(`.pop [aria-label="${name}"]`); i.value = value; i.dispatchEvent(new w.Event('change')); };
  hover('format'); set('行間', '1.5');
  assert.equal(S.p.meta.docs[0].style.line, 1.5);
  const sec = $$('.pop select[aria-label="適用範囲"] option')[1]; assert.match(sec.textContent, /^セクション「/);
  set('適用範囲', sec.value); set('行間', '3');
  assert.match(S.p.text('manuscript'), /<h2 [^>]*data-scope="line:3"/);
  assert.match(P().at(-1).getAttribute('style'), /--line: ?3/);
  set('適用範囲', 'sel'); set('段落後', '2');
  assert.match(S.p.text('manuscript'), /<p id="[^"]+" data-fmt="after:2">last/);
  set('適用範囲', 'doc'); click('範囲内の個別設定を解除', $('.pop'));
  assert.doesNotMatch(S.p.text('manuscript'), /data-(scope|fmt)/);
  const { levels } = S.p; hover('toc'); click('項', $('.pop'));
  assert.match(S.p.text('manuscript'), new RegExp(`<h5 id="[^"]+" data-lv="${levels[3].id}">last`));
  hover('toc'); click('レイアウトレベルの設定', $('.pop')); await wait();
  $$('dialog .lvrow button[title="削除"]')[3].click(); await wait();
  const top = $$('dialog').at(-1); assert.match(top.textContent, /使用中の 1 か所/); top.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true })); await wait();
  $('dialog > .actions button.main').click(); await wait();
  assert.match(S.p.text('manuscript'), /<p id="[^"]+">last/); assert.equal(S.p.meta.levels.length, 3);
});
test('Word の読み込み先：選んだ方に必要な欄だけが出る', async () => {
  const shown = () => $$('dialog .field').filter((x) => !x.hidden).map((x) => x.querySelector('span').textContent);
  const pick = (i) => { const r = $$('dialog input[type=radio]')[i]; r.checked = true; r.dispatchEvent(new w.Event('change')); };
  const submit = () => $('dialog form').dispatchEvent(new w.Event('submit', { cancelable: true }));
  let v = A.askImport('draft.docx');
  assert.deepEqual(shown(), ['文書名']);
  submit(); assert.deepEqual(await v, { title: 'draft' });
  v = A.askImport('draft.docx'); pick(1);
  assert.deepEqual(shown(), ['更新する文書']);
  submit(); assert.deepEqual(await v, { id: S.cur });
  v = A.askImport('別の文書.docx'); // 同じ名前の文書がある
  assert.deepEqual(shown(), ['更新する文書']);
  submit(); assert.deepEqual(await v, { id: S.p.meta.docs.find((d) => d.title === '別の文書').id });
});
test('右側の目次から、レベルの変更と見出しの解除', () => {
  A.setSide('toc');
  const row = () => $$('.tocrow').find((x) => /The scaffold/.test(x.textContent)), n = $$('.tocrow').length;
  assert.doesNotMatch($('.side-toc .tocrow').textContent, /セクション/);
  row().querySelector('button[title="レベルを下げる"]').click();
  assert.match(S.p.text('manuscript'), /<h3 [^>]*>The /);
  row().querySelector('button[title^="見出しを解除"]').click();
  assert.match(S.p.text('manuscript'), /<p [^>]*>The /);
  assert.equal($$('.tocrow').length, n - 1);
  A.setSide('comments');
});
test('改行した段落が、書式を引き継ぐ', () => {
  const v = A.ed().view; select('last');
  v.dispatch(v.state.tr.setNodeMarkup(v.state.selection.$from.before(), null, { ...v.state.selection.$from.parent.attrs, fmt: 'first:0' }));
  v.dispatch(v.state.tr.setSelection(TextSelection.atEnd(v.state.doc)));
  v.someProp('handleKeyDown', (f) => f(v, new w.KeyboardEvent('keydown', { key: 'Enter' })));
  assert.equal(v.state.selection.$from.parent.attrs.fmt, 'first:0');
});
test('同時編集：保存がぶつかっても、両方の変更が残る', async () => {
  await A.save('ここまで');
  const other = new LocalStore({ login: 'other' }), r = await other.open(S.p.id);
  await other.commit(S.p.id, r.head, new Map([['docs/manuscript.html', `${r.files.get('docs/manuscript.html')}<p id="bother">added by other</p>\n`]]), '相手の保存');
  select('sintered'); type('SINTERED');
  await A.save('自分の保存');
  assert.match(A.ed().doc.textContent, /SINTERED.*added by other/s);
  assert.equal(S.p.isDirty(), false);
  const now = await other.open(S.p.id);
  assert.match(now.files.get('docs/manuscript.html'), /SINTERED[^]*added by other/);
  assert.equal((await other.log(S.p.id, 'docs/manuscript.html'))[1].author, 'other');
  await assert.rejects(other.commit(S.p.id, '1', new Map(), ''), Conflict);
});
test('下書きが残り、開き直すと続きから書ける', async () => {
  select('SINTERED'); type('fired');
  location.hash = ''; await wait(80);
  assert.match($('.projects').textContent, /試し/);
  location.hash = '/local/p1'; await wait(80);
  assert.match(A.ed().doc.textContent, /fired/);
  assert.equal(S.p.isDirty(), true);
  assert.equal(S.p.bonus, false);
  assert.ok((await idb.get('draft:local/p1')).base);
});
test('段落を割る・つなぐ操作で、id が重ならない', () => {
  const v = A.ed().view, base = v.state.doc;
  let at; base.descendants((n, p) => { if (n.isText) at ??= p + 3; });
  v.dispatch(v.state.tr.split(at));
  const ids = []; v.state.doc.forEach((n) => ids.push(n.attrs.id));
  assert.equal(new Set(ids).size, ids.length); assert.ok(ids.every(Boolean));
  assert.ok(computeDiff(v.state.doc, base).changes.length);
});
test('既存のプロジェクトにも、保存のときに AI 向けの説明を追加する', async () => {
  const files = new Map([...newProjectFiles('旧')].filter(([p]) => !/^(CLAUDE|README)\.md$/.test(p)).map(([p, t]) => [p, p === 'AGENTS.md' ? '# この原稿を AI が編集するときの決まり\n' : t]));
  const id = await S.store.create('p1', '旧', files);
  assert.equal(id, 'local/p1-2'); // 同じ名前があれば、番号を付ける
  location.hash = `/${id}`; await wait(80);
  const v = A.ed().view; v.dispatch(v.state.tr.insertText('text', v.state.doc.content.size - 1));
  await A.save('');
  const now = (await S.store.open(id)).files;
  assert.match(now.get('AGENTS.md'), /npx --yes/); assert.match(now.get('CLAUDE.md'), /@AGENTS\.md/); assert.match(now.get('README.md'), /# 旧/);
});
test('リモート MCP 連携ダイアログで接続 URL・トークン・設定 JSON を表示してコピーできる', async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url) === '/api/mcp/token') return new Response(JSON.stringify({ url: 'https://example.test/mcp', token: 'dm_mcp_tok123', login: 'ryo' }), { headers: { 'content-type': 'application/json' } });
      return new Response('{}', { status: 404 });
    };
    const p = A.openMcpDialog();
    await wait(30);
    assert.match($('dialog').textContent, /リモート MCP/);
    assert.match($('dialog textarea').value, /https:\/\/example\.test\/mcp/);
    assert.match($('dialog textarea').value, /Bearer dm_mcp_tok123/);
    click('設定 JSON をコピー', $('dialog'));
    await wait(20);
    assert.match(copied, /"doc-manager"/);
    click('閉じる', $('dialog'));
    await p;
  } finally {
    globalThis.fetch = origFetch;
  }
});
test('参考資料ごとに複数 PC のファイルパスや共通フォルダパスを PC 名なしで登録・変更・削除できる', async () => {
  const answer = async (...v) => {
    await wait();
    const f = $$('dialog input, dialog select, dialog textarea');
    v.forEach((x, i) => { if (x !== null) f[i].value = x; });
    $('dialog form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
    await wait();
  };
  // ファイル個別のパス編集（引用符の自動除去・改行で複数 PC）
  S.p.meta.refs.push({ id: 'rf1', name: 'figures', file: 'figures.docx', cat: null });
  hover('refs');
  $('.pop [aria-label="figures の名前・分類の変更"]').click();
  await answer(null, '', '"/Users/ryo/figures.docx"\nC:\\Users\\ryo\\figures.docx');
  assert.deepEqual(S.p.meta.refs.find((r) => r.id === 'rf1').paths, ['/Users/ryo/figures.docx', 'C:\\Users\\ryo\\figures.docx']);
  $('.pop [aria-label="figures を一覧から削除"]').click();

  // 共通フォルダパス（PC 名入力なし）
  click('共通フォルダパス', $('.pop'));
  await answer('"/Users/ryo/whisker-paper"');
  assert.equal(S.p.meta.refDirs.length, 1);
  assert.equal(S.p.meta.refDirs[0].path, '/Users/ryo/whisker-paper');
  assert.equal(S.p.meta.refDirs[0].pc, undefined);
  $('.pop [aria-label="フォルダ「/Users/ryo/whisker-paper」の変更"]').click();
  await answer('/Users/ryo/inbox/whisker-paper');
  assert.equal(S.p.meta.refDirs[0].path, '/Users/ryo/inbox/whisker-paper');
  $('.pop [aria-label="フォルダ「/Users/ryo/inbox/whisker-paper」を削除"]').click();
  assert.equal(S.p.meta.refDirs, undefined);
});
test('途中で、隠れた失敗が起きていない', () => { assert.deepEqual(errors.map(String), []); dom.window.close(); setTimeout(() => process.exit(process.exitCode || 0), 50).unref(); });
