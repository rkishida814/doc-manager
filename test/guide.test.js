for (const k of Object.keys(process.env)) if (/_(SESSION|THREAD|CONVERSATION)_ID$/.test(k)) delete process.env[k]; // 実行する場所の会話の ID を使わない
process.env.CLAUDE_CODE_SESSION_ID = 's1';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { guideFiles, repoName } from '../src/core/guide.js';

test('題名からリポジトリ名を決める', () => {
  assert.equal(repoName('whisker-paper', '2027-01-01'), 'whisker-paper');
  assert.equal(repoName('Bone Graft: 2nd', '2027-01-01'), 'Bone-Graft-2nd');
  assert.equal(repoName('骨補填材の原稿', '2027-01-01'), 'doc-20270101');
});
test('説明ファイルは、無いものと自動で入れたものだけを書く', () => {
  const names = (now) => guideFiles('T', (p) => now[p]).map(([p]) => p);
  assert.deepEqual(names({}), ['AGENTS.md', 'CLAUDE.md', 'README.md']);
  const done = Object.fromEntries(guideFiles('T', () => undefined));
  assert.deepEqual(names(done), []);
  const old = '# この原稿を AI が編集するときの決まり\n\n- 原稿は `docs/*.html`。1 行が…\n  - `doc outline`：…\n';
  assert.deepEqual(names({ ...done, 'AGENTS.md': old, 'README.md': '# paper-1\ndoc-manager project' }), ['AGENTS.md', 'README.md']);
  assert.deepEqual(names({ 'AGENTS.md': `${old}- 自分で足した決まり\n`, 'CLAUDE.md': '自分用', 'README.md': '# paper-1\n自分の説明' }), []);
});
const withModel = (a) => (/^(comment|reply)$/.test(a[0]) && !a.includes('--model') ? [...a, '--model', 'M'] : a[0] === 'raw' ? a.slice(1) : a);
test('コメントの対象は、書式の切れ目をまたいでもよい', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dm-'));
  try {
    mkdirSync(path.join(dir, 'docs'));
    writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ title: 'T', docs: [{ id: 'm', title: 'M' }] }));
    writeFileSync(path.join(dir, 'docs/m.html'), '<p id="x">Student’s <i>t</i>-test, <i>p</i> &lt; 0.05.</p>\n');
    const doc = (...a) => execFileSync(process.execPath, [path.resolve('bin/doc.js'), ...withModel(a)], { cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir } });
    doc('comment', 'x', "Student's t-test", 'A'); doc('comment', 'x', 'p < 0.05', 'B');
    const text = readFileSync(path.join(dir, 'docs/m.html'), 'utf8');
    assert.equal(text.replace(/<\/?span[^>]*>/g, ''), '<p id="x">Student’s <i>t</i>-test, <i>p</i> &lt; 0.05.</p>\n');
    assert.match(doc('comments'), /「Student’s t-test」[^]*「p < 0\.05」/);
  } finally { rmSync(dir, { recursive: true }); }
});
test('コメントは最新だけを出し、必要な分だけさかのぼる', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dm-'));
  try {
    for (const d of ['docs', 'comments']) mkdirSync(path.join(dir, d));
    writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ title: 'T', docs: [{ id: 'm', title: 'M' }] }));
    writeFileSync(path.join(dir, 'docs/m.html'), '<h1 id="h1">A</h1>\n<p id="x"><span data-c="c1">One</span>.</p>\n<h1 id="h2">B</h1>\n<p id="y"><span data-c="c2">Two</span> <span data-c="c3">Three</span>.</p>\n');
    const at = '2027-01-01T00:00:00Z', say = (id, text) => ({ id, author: 'A', at, text });
    writeFileSync(path.join(dir, 'comments/m.json'), JSON.stringify([{ ...say('c1', '最初'), replies: [say('r1', '途中'), say('r2', `最新${'あ'.repeat(200)}終わり`)] }, { ...say('c2', '別件'), replies: [] }, { ...say('c3', '済み'), resolved: true, replies: [] }]));
    const doc = (...a) => { const r = spawnSync(process.execPath, [path.resolve('bin/doc.js'), ...withModel(a)], { cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir } }); return r.stdout + r.stderr; };
    const has = (out, yes, no) => { for (const s of yes) assert.ok(out.includes(s), `${s} がない：${out}`); for (const s of no) assert.ok(!out.includes(s), `${s} がある：${out}`); };
    has(doc('comments'), ['3/3 A：最新', '全 205 字', '別件'], ['最初', '途中', '終わり', '済み']);
    has(doc('comments', 'h1'), ['(c1)'], ['(c2)']);
    has(doc('comments', 'h2', 'all'), ['(c2)', '(c3)', '解決済み'], ['(c1)']);
    has(doc('thread', 'c1'), ['終わり', 'doc thread c1 2', 'doc thread c1 1'], ['途中']);
    has(doc('thread', 'c1', '2'), ['2/3 A（2027-01-01）：途中'], ['終わり']);
    has(doc('thread', 'c1', '1'), ['1/3', '最初'], ['途中', '1 つ前']);
    has(doc('thread', 'c1', '1-2'), ['最初', '途中'], ['終わり']);
    has(doc('thread', 'c1', 'all'), ['最初', '途中', '終わり'], ['1 つ前']);
    has(doc('thread', 'c1', '4'), ['3 件です'], ['最初']);
    has(doc('thread', 'c9'), ['見つかりません'], []);
    const file = () => readFileSync(path.join(dir, 'comments/m.json'), 'utf8') + readFileSync(path.join(dir, 'docs/m.html'), 'utf8'), was = file();
    has(doc('comment', 'x', 'One', 'い'.repeat(201)), ['投稿していません', '201 字', '--max'], ['コメント追加']);
    has(doc('reply', 'c2', 'い'.repeat(201)), ['投稿していません'], ['返信追加']);
    has(doc('reply', 'c2', 'い', '--max'), ['字数を指定'], ['返信追加']);
    assert.equal(file(), was);
    has(doc('reply', 'c2', 'a'.repeat(400)), ['返信追加'], []);
    has(doc('reply', 'c2', 'い'), ['投稿していません', '続けて書いた 200 字'], ['返信追加']);
    has(doc('reply', 'c1', 'い'.repeat(300), '--max', '300'), ['返信追加'], []);
    has(doc('comment', 'y', 'Two', 'い'.repeat(200)), ['コメント追加'], []);
  } finally { rmSync(dir, { recursive: true }); }
});
test('フォルダの外でも、同じコマンドで使える', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'dm-')), env = { ...process.env, HOME: home, USERPROFILE: home };
  const doc = (cwd, ...a) => { const r = spawnSync(process.execPath, [path.resolve('bin/doc.js'), ...withModel(a)], { cwd, encoding: 'utf8', env }); return r.stdout + r.stderr; };
  try {
    const [a, b] = ['a', 'b'].map((n) => {
      const d = path.join(home, n);
      mkdirSync(path.join(d, 'docs'), { recursive: true });
      writeFileSync(path.join(d, 'project.json'), JSON.stringify({ title: n, docs: [{ id: 'm', title: `文書${n}` }] }));
      writeFileSync(path.join(d, 'docs/m.html'), `<p id="x${n}">Text ${n}.</p>\n`);
      const git = (...x) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...x]);
      git('init', '-q'); git('add', '.'); git('commit', '-q', '-m', 'x');
      return d;
    });
    assert.match(doc(home, 'save'), /project\.json がありません/);
    doc(a, 'outline'); doc(b, 'outline');
    assert.match(doc(home, 'outline'), /文書b/);
    assert.match(doc(home, 'outline', '-C', a), /文書a/);
    assert.match(doc(home, 'save'), /変更なし/);
    doc(home, 'comment', 'xa', 'Text', 'A', '-C', a); doc(home, 'comment', 'xb', 'Text', 'B', '-C', b);
    const out = doc(home, 'save');
    assert.match(out, /複数あります/);
    assert.ok(out.includes('a"') && out.includes('b"'));
  } finally { rmSync(home, { recursive: true }); }
});
test('AI の投稿者名は、会話ごとに番号が分かれる', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dm-'));
  try {
    for (const d of ['docs', 'comments']) mkdirSync(path.join(dir, d));
    writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ title: 'T', docs: [{ id: 'm', title: 'M' }, { id: 'n', title: 'N' }] }));
    writeFileSync(path.join(dir, 'docs/m.html'), '<p id="x">One.</p>\n');
    writeFileSync(path.join(dir, 'docs/n.html'), '<p id="y">Two.</p>\n');
    writeFileSync(path.join(dir, 'comments/m.json'), JSON.stringify([{ id: 'c1', author: 'AI', at: '', text: '以前の投稿', replies: [] }]));
    const as = (env) => (...a) => { const r = spawnSync(process.execPath, [path.resolve('bin/doc.js'), ...withModel(a)], { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: '', HOME: dir, USERPROFILE: dir, ...env } }); return r.stdout + r.stderr; };
    const a = as({ CLAUDE_CODE_SESSION_ID: 'sess-a' }), b = as({ CODEX_THREAD_ID: 'sess-b' }), c = as({});
    assert.match(a('comment', 'x', 'One', 'A'), /AI #1（M）/);
    assert.match(b('comment', 'y', 'Two', 'い'.repeat(150)), /AI #2（M）/); // 別の文書でも番号は通し
    assert.match(a('reply', 'c1', 'い'.repeat(150)), /AI #1（M）/);
    assert.match(b('reply', 'c1', 'い'.repeat(150)), /AI #2（M）/); // 字数の合計は、会話ごと
    assert.match(b('reply', 'c1', 'い'.repeat(150)), /投稿していません/);
    assert.match(c('reply', 'c1', 'C'), /投稿していません[^]*--as new/);
    assert.match(c('reply', 'c1', 'C', '--as', '2'), /使えません/); // ほかの会話の番号
    assert.match(c('reply', 'c1', 'C', '--as', 'new'), /AI #3[^]*--as 3/);
    assert.match(c('reply', 'c1', 'D', '--as', '3', '--max', '300'), /AI #3（M）/);
    assert.match(a('thread', 'c1', 'all'), /1\/5 AI（[^]*2\/5 AI #1（M）（この会話）[^]*3\/5 AI #2（[^]*5\/5 AI #3/);
    assert.ok(!readFileSync(path.join(dir, 'comments/m.json'), 'utf8').includes('sess-a'));
  } finally { rmSync(dir, { recursive: true }); }
});
test('AI の投稿に、モデル名が付く', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dm-'));
  try {
    mkdirSync(path.join(dir, 'docs'));
    writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ title: 'T', docs: [{ id: 'm', title: 'M' }] }));
    writeFileSync(path.join(dir, 'docs/m.html'), '<p id="x">One two.</p>\n');
    const as = (id) => (...a) => { const r = spawnSync(process.execPath, [path.resolve('bin/doc.js'), ...a], { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: id, HOME: dir, USERPROFILE: dir } }); return r.stdout + r.stderr; };
    const a = as('a'), c = as('');
    assert.match(a('comment', 'x', 'One', 'A'), /投稿していません[^]*--model/);
    assert.match(a('comment', 'x', 'One', 'A', '--model', 'Claude Opus 5.6'), /AI #1（Claude Opus 5\.6）/);
    assert.match(a('comment', 'x', 'two', 'B'), /AI #1（Claude Opus 5\.6）/);
    const [{ id }] = JSON.parse(readFileSync(path.join(dir, 'comments/m.json'), 'utf8'));
    assert.match(c('reply', id, 'C', '--as', 'new'), /投稿していません[^]*--model/);
    assert.match(c('reply', id, 'C', '--as', 'new', '--model', 'Qwen3 32B Q4_K_M'), /AI #2（Qwen3 32B Q4_K_M）/);
    assert.match(c('reply', id, 'D', '--as', '2'), /AI #2（Qwen3 32B Q4_K_M）/);
    assert.match(a('reply', id, 'E', '--model', '不明'), /AI #1（モデル不明）/);
    assert.match(a('comments'), /AI #1（モデル不明）（この会話）：E/);
  } finally { rmSync(dir, { recursive: true }); }
});
