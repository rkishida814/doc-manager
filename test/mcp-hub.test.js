import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_SECRET = process.env.SESSION_SECRET = 'test-secret';
process.env.BASE_URL = 'https://example.test';

const { handle } = await import('../server.js');
const { GitHubStore } = await import('../web/store.js');
const { parseProjectId, formatProjectId, isProjectFile, stripPrefix, joinPrefix, hubSlugsFromTree } = await import('../src/core/repo.js');

const go = async (method, url, headers = {}, body = '') => {
  const req = Object.assign(Readable.from([Buffer.from(body)]), { method, url, headers: { host: 'example.test', ...headers } });
  const r = {};
  await handle(req, { writeHead: (c, h) => { r.code = c; r.h = h; }, end: (b) => { r.body = String(b ?? ''); } });
  return r;
};
const X = { 'x-doc-manager': '1' };

// インメモリの簡易 GitHub API モック（個別リポジトリ＋まとめリポジトリ＋コミット対応）
function mockGitHub() {
  const repos = new Map();
  let seq = 1;
  const sha = () => String(seq++).padStart(40, 'a');
  const putRepo = (full, { topics = [], files = {} } = {}) => {
    const head = sha();
    repos.set(full, {
      full_name: full, name: full.split('/')[1], default_branch: 'main',
      html_url: `https://github.com/${full}`, pushed_at: '2027-01-01T00:00:00Z',
      topics, head, blobs: new Map(), files: new Map(Object.entries(files)), commits: [{ sha: head, message: 'init', files: new Map(Object.entries(files)) }],
    });
  };
  const syncBlobs = (r) => {
    const tree = [];
    for (const [p, content] of r.files) {
      const s = sha();
      r.blobs.set(s, content);
      tree.push({ path: p, type: 'blob', sha: s });
    }
    return tree;
  };
  const resJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'x-from': 'github' } });
  const resText = (text, status = 200) => new Response(text, { status, headers: { 'content-type': 'text/plain', 'x-from': 'github' } });

  const handler = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (u.pathname.includes('access_token')) return resJson({ access_token: 'GH_SECRET_TOKEN' });
    if (u.pathname === '/user') return resJson({ login: 'ryo', name: 'Ryo' });
    if (u.pathname === '/user/repos' && method === 'GET') {
      return resJson([...repos.values()].map((r) => ({
        full_name: r.full_name, name: r.name, default_branch: r.default_branch,
        html_url: r.html_url, pushed_at: r.pushed_at, topics: r.topics,
      })));
    }
    if (u.pathname === '/user/repos' && method === 'POST') {
      const full = `ryo/${body.name}`;
      if (repos.has(full)) return resJson({ message: 'exists' }, 422);
      putRepo(full, { topics: [], files: { 'README.md': '# init\n' } });
      return resJson({ full_name: full, name: body.name, default_branch: 'main', html_url: `https://github.com/${full}` }, 201);
    }
    const m = u.pathname.match(/^\/repos\/([\w.-]+\/[\w.-]+)(\/.*)?$/);
    if (!m) return resJson({ message: `unhandled ${method} ${u.pathname}` }, 404);
    const r = repos.get(m[1]), rest = m[2] || '';
    if (!r) return resJson({ message: 'Not Found' }, 404);
    if (rest === '' && method === 'GET') return resJson({ full_name: r.full_name, default_branch: r.default_branch });
    if (rest === '/topics' && method === 'PUT') { r.topics = body.names; return resJson({ names: r.topics }); }
    if (rest === '/git/ref/heads/main' && method === 'GET') return resJson({ object: { sha: r.head } });
    if (rest === '/git/ref/heads/main' && method === 'PATCH') { r.head = body.sha; return resJson({ object: { sha: r.head } }); }
    if (rest.startsWith('/git/refs/heads/main') && method === 'PATCH') { r.head = body.sha; return resJson({ object: { sha: r.head } }); }
    if (rest.startsWith('/git/trees/') && method === 'GET') return resJson({ tree: syncBlobs(r) });
    if (rest === '/git/trees' && method === 'POST') {
      const tsha = sha();
      r.pendingTree = { sha: tsha, items: body.tree };
      return resJson({ sha: tsha }, 201);
    }
    if (rest.startsWith('/git/commits/') && method === 'GET') return resJson({ sha: r.head, tree: { sha: sha() } });
    if (rest === '/git/commits' && method === 'POST') {
      const csha = sha();
      for (const item of r.pendingTree?.items || []) r.files.set(item.path, item.content);
      r.commits.unshift({ sha: csha, message: body.message, files: new Map(r.files) });
      return resJson({ sha: csha }, 201);
    }
    if (rest.startsWith('/git/blobs/') && method === 'GET') {
      const bsha = rest.slice('/git/blobs/'.length);
      return resText(r.blobs.get(bsha) ?? '');
    }
    if (rest.startsWith('/contents/') && method === 'GET') {
      const p = rest.slice('/contents/'.length);
      const ref = u.searchParams.get('ref');
      const source = ref ? r.commits.find((c) => c.sha === ref)?.files : r.files;
      if (!source?.has(p)) return resJson({ message: 'Not Found' }, 404);
      return resText(source.get(p));
    }
    if (rest === '/commits' && method === 'GET') {
      const p = u.searchParams.get('path');
      return resJson(r.commits.filter((c) => !p || c.files.has(p)).map((c) => ({
        sha: c.sha, commit: { message: c.message, author: { name: 'ryo', date: '2027-01-01T00:00:00Z' } }, author: { login: 'ryo' },
      })));
    }
    return resJson({ message: `unhandled ${method} ${rest}` }, 404);
  };
  return { repos, putRepo, handler };
}

test('repo ユーティリティ：個別リポジトリとまとめフォルダ ID の変換', () => {
  assert.deepEqual(parseProjectId('ryo/paper'), { id: 'ryo/paper', repo: 'ryo/paper', slug: '', prefix: '' });
  assert.deepEqual(parseProjectId('ryo/hub::whisker'), { id: 'ryo/hub::whisker', repo: 'ryo/hub', slug: 'whisker', prefix: 'projects/whisker/' });
  assert.equal(formatProjectId('ryo/hub', 'whisker'), 'ryo/hub::whisker');
  assert.equal(joinPrefix('projects/whisker/', 'docs/m.html'), 'projects/whisker/docs/m.html');
  assert.equal(stripPrefix('projects/whisker/', 'projects/whisker/docs/m.html'), 'docs/m.html');
  assert.equal(stripPrefix('projects/whisker/', 'projects/other/docs/m.html'), null);
  assert.equal(isProjectFile('projects/whisker/docs/m.html', 'projects/whisker/'), true);
  assert.equal(isProjectFile('projects/other/docs/m.html', 'projects/whisker/'), false);
  assert.deepEqual(hubSlugsFromTree([
    { type: 'blob', path: 'projects/a/project.json' },
    { type: 'blob', path: 'projects/b/project.json' },
    { type: 'blob', path: 'projects/a/docs/m.html' },
  ]), ['a', 'b']);
});

test('GitHubStore：まとめリポジトリ（1 リポジトリ＋フォルダ）と個別リポジトリの両方を扱える', async () => {
  const gh = mockGitHub();
  gh.putRepo('ryo/solo-paper', {
    topics: ['doc-manager'],
    files: {
      'project.json': JSON.stringify({ title: '単独論文', docs: [{ id: 'm', title: '原稿' }] }),
      'docs/m.html': '<p id="p1">Solo text.</p>\n',
      'comments/m.json': '[]\n',
    },
  });
  globalThis.fetch = async (url, init = {}) => gh.handler(`https://api.github.com${String(url).replace(/^\/gh/, '')}`, init);

  const store = new GitHubStore({ login: 'ryo' });
  const id1 = await store.create('whisker', 'ウィスカー論文', new Map([
    ['project.json', JSON.stringify({ title: 'ウィスカー論文', docs: [{ id: 'm', title: '原稿' }] })],
    ['docs/m.html', '<h1 id="h1">Intro</h1>\n<p id="b1">Whisker text.</p>\n'],
    ['comments/m.json', '[]\n'],
  ]), { mode: 'hub' });
  assert.equal(id1, 'ryo/doc-manager-projects::whisker');

  // 2 本目は同じまとめリポジトリ内に別フォルダを作る
  const id2 = await store.create('second', '2 本目の論文', new Map([
    ['project.json', JSON.stringify({ title: '2 本目の論文', docs: [{ id: 'm', title: '原稿' }] })],
    ['docs/m.html', '<p id="b2">Second text.</p>\n'],
    ['comments/m.json', '[]\n'],
  ]), { mode: 'hub' });
  assert.equal(id2, 'ryo/doc-manager-projects::second');
  assert.equal(gh.repos.size, 2);

  const list = await store.list();
  assert.equal(list.length, 3);
  assert.ok(list.some((x) => x.id === 'ryo/solo-paper' && x.mode === 'repo'));
  assert.ok(list.some((x) => x.id === id1 && x.title === 'ウィスカー論文' && x.mode === 'hub'));
  assert.ok(list.some((x) => x.id === id2 && x.title === '2 本目の論文' && x.mode === 'hub'));

  // 開いてコミット・履歴参照がフォルダ単位で分離されること
  const opened = await store.open(id1);
  assert.equal(opened.files.get('docs/m.html'), '<h1 id="h1">Intro</h1>\n<p id="b1">Whisker text.</p>\n');
  assert.equal(opened.files.has('projects/second/docs/m.html'), false);
  const sha = await store.commit(id1, opened.head, new Map([['docs/m.html', '<h1 id="h1">Intro</h1>\n<p id="b1">Updated whisker.</p>\n']]), '更新');
  const reopened = await store.open(id1);
  assert.match(reopened.files.get('docs/m.html'), /Updated whisker/);
  assert.match(await store.read(id1, sha, 'docs/m.html'), /Updated whisker/);
  assert.ok((await store.log(id1, 'docs/m.html')).length >= 1);
});

test('リモート MCP サーバー：トークン発行・一覧・閲覧・コメント・返信・200字制限・本文編集', async () => {
  const gh = mockGitHub();
  gh.putRepo('ryo/doc-manager-projects', {
    topics: ['doc-manager-hub'],
    files: {
      'projects/whisker/project.json': JSON.stringify({ title: 'whisker-paper', docs: [{ id: 'm', title: '原稿' }] }),
      'projects/whisker/docs/m.html': '<h1 id="h1">Methods</h1>\n<p id="p1">The whisker was heated at 800 C.</p>\n',
      'projects/whisker/comments/m.json': '[]\n',
    },
  });
  globalThis.fetch = gh.handler;

  // ログインして MCP トークンを発行
  const l = await go('POST', '/auth/login', X), state = l.h['Set-Cookie'].match(/dm_state=(\w+)/)[1];
  const cb = await go('GET', `/auth/callback?code=c&state=${state}`, { cookie: `dm_state=${state}` });
  const ck = { cookie: cb.h['Set-Cookie'][0].split(';')[0], ...X };

  assert.equal((await go('POST', '/api/mcp/token')).code, 401);
  const tokRes = await go('POST', '/api/mcp/token', ck);
  assert.equal(tokRes.code, 200);
  const { url: mcpUrl, token: mcpToken } = JSON.parse(tokRes.body);
  assert.equal(mcpUrl, 'https://example.test/mcp');
  assert.match(mcpToken, /^dm_mcp_/);
  assert.doesNotMatch(mcpToken, /GH_SECRET_TOKEN/);

  // 未認証は 401、OPTIONS は 204
  assert.equal((await go('OPTIONS', '/mcp')).code, 204);
  assert.equal((await go('POST', '/mcp', {}, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }))).code, 401);

  const auth = { authorization: `Bearer ${mcpToken}`, 'content-type': 'application/json' };
  const rpc = async (method, params = {}, id = 1) => {
    const r = await go('POST', '/mcp', auth, JSON.stringify(id === null ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id, method, params }));
    return { code: r.code, data: r.body ? JSON.parse(r.body) : null };
  };

  assert.equal((await rpc('notifications/initialized', {}, null)).code, 202);
  const init = await rpc('initialize', { protocolVersion: '2025-03-26' });
  assert.equal(init.data.result.serverInfo.name, 'doc-manager');
  const tools = await rpc('tools/list');
  assert.ok(tools.data.result.tools.some((t) => t.name === 'list_projects'));
  assert.ok(tools.data.result.tools.some((t) => t.name === 'refs'));
  assert.ok(tools.data.result.tools.some((t) => t.name === 'reply'));

  const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).data.result;
  assert.match((await call('list_projects')).content[0].text, /whisker-paper（ryo\/doc-manager-projects::whisker）/);
  assert.match((await call('outline', { project: 'whisker-paper' })).content[0].text, /\[h1\] Methods/);
  assert.match((await call('read', { project: 'whisker-paper', id: 'h1' })).content[0].text, /800 C/);
  assert.match((await call('find', { project: 'whisker-paper', query: '800' })).content[0].text, /\[p1\]/);
  assert.match((await call('refs', { project: 'whisker-paper' })).content[0].text, /参考資料なし/);

  // 200 字超過はエラーで拒否される
  const tooLong = await call('comment', { project: 'whisker-paper', block_id: 'p1', quote: '800 C', text: 'あ'.repeat(201), model: 'Gemini 2.5', session: 's1' });
  assert.equal(tooLong.isError, true);
  assert.match(tooLong.content[0].text, /201 字/);

  // 正常コメント → 一覧 → 返信 → thread 確認
  const added = await call('comment', { project: 'whisker-paper', block_id: 'p1', quote: '800 C', text: '単位は °C に統一してください。', model: 'Gemini 2.5', session: 's1' });
  assert.ok(!added.isError);
  const cid = added.content[0].text.match(/\((c[\w]+)\)/)[1];
  assert.match((await call('comments', { project: 'whisker-paper' })).content[0].text, /AI #1（Gemini 2\.5）/);

  const replied = await call('reply', { project: 'whisker-paper', comment_id: cid, text: '了解、修正案を確認しました。', model: 'Claude Sonnet', session: 's2' });
  assert.ok(!replied.isError);
  assert.match(replied.content[0].text, /AI #2（Claude Sonnet）/);
  const th = await call('thread', { project: 'whisker-paper', comment_id: cid, range: 'all' });
  assert.match(th.content[0].text, /1\/2 AI #1（Gemini 2\.5）[^]*2\/2 AI #2（Claude Sonnet）/);

  // 段落の編集・追加・削除
  const edited = await call('set_block', { project: 'whisker-paper', block_id: 'p1', html: `The whisker was heated at <span data-c="${cid}">800 °C</span>.` });
  assert.ok(!edited.isError);
  const inserted = await call('insert_block', { project: 'whisker-paper', after_id: 'p1', lines: 'Cooling rate was 5 °C/min.' });
  const newBid = inserted.content[0].text.match(/\[(b[\w]+)\]/)[1];
  assert.match((await call('read', { project: 'whisker-paper', id: 'h1' })).content[0].text, /Cooling rate/);
  const del = await call('delete_block', { project: 'whisker-paper', block_id: newBid });
  assert.ok(!del.isError);
});

test('bin/doc.js：まとめリポジトリ内のサブフォルダ（projects/<slug>/）でもそのまま動く', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'dm-hub-'));
  try {
    const sub = path.join(root, 'projects', 'whisker');
    mkdirSync(path.join(sub, 'docs'), { recursive: true });
    mkdirSync(path.join(sub, 'comments'), { recursive: true });
    writeFileSync(path.join(sub, 'project.json'), JSON.stringify({ title: 'whisker-paper', docs: [{ id: 'm', title: '原稿' }] }));
    writeFileSync(path.join(sub, 'docs/m.html'), '<h1 id="h1">Intro</h1>\n<p id="p1">Whisker sample.</p>\n');
    writeFileSync(path.join(sub, 'comments/m.json'), '[]\n');
    const git = (...a) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a]);
    git('init', '-q'); git('add', '.'); git('commit', '-q', '-m', 'init');

    const doc = (...a) => {
      const r = spawnSync(process.execPath, [path.resolve('bin/doc.js'), ...a], {
        cwd: sub, encoding: 'utf8', env: { ...process.env, HOME: root, USERPROFILE: root, CLAUDE_CODE_SESSION_ID: 'hub-sess' },
      });
      return r.stdout + r.stderr;
    };
    assert.match(doc('outline'), /\[h1\] Intro/);
    assert.match(doc('comment', 'p1', 'Whisker', '確認しました', '--model', 'TestModel'), /コメント追加.*AI #1（TestModel）/);
    assert.match(doc('comments'), /確認しました/);
  } finally { rmSync(root, { recursive: true }); }
});

test('doc refs：事前登録・PC 名入力なしで PC 上の図・PDF を自動検出し、資料ごとの複数 PC パスも自動判別する', async () => {
  const { mergeFiles } = await import('../src/core/merge.js');
  const root = mkdtempSync(path.join(tmpdir(), 'dm-refs-'));
  try {
    const proj = path.join(root, 'paper-20261231');
    const inboxDir = path.join(root, 'inbox', 'whisker-paper');
    const altDir = path.join(root, 'elsewhere');
    mkdirSync(path.join(proj, 'docs'), { recursive: true });
    mkdirSync(inboxDir, { recursive: true });
    mkdirSync(altDir, { recursive: true });
    const figPath = path.join(inboxDir, 'figures.docx');
    const pdfPath = path.join(altDir, 'ref1.pdf');
    writeFileSync(figPath, 'dummy-fig');
    writeFileSync(pdfPath, 'dummy-pdf');
    writeFileSync(path.join(proj, 'project.json'), JSON.stringify({
      title: 'whisker-paper',
      docs: [{ id: 'm', title: '原稿' }],
      cats: [{ id: 'fig', name: '図', parent: null }],
      refs: [
        { id: 'r1', name: 'figures', file: 'figures.docx', cat: 'fig' },
        { id: 'r2', name: '先行論文', file: 'ref1.pdf', cat: null, paths: ['C:\\nonexistent\\ref1.pdf', pdfPath] },
        { id: 'r3', name: '総説', url: 'https://example.com/paper', cat: null },
      ],
    }));
    writeFileSync(path.join(proj, 'docs/m.html'), '<p id="p1">Text.</p>\n');

    const doc = (...a) => {
      const r = spawnSync(process.execPath, [path.resolve('bin/doc.js'), ...a], {
        cwd: proj, encoding: 'utf8', env: { ...process.env, HOME: root, USERPROFILE: root },
      });
      return r.stdout + r.stderr;
    };

    // 1. 事前パス登録ゼロでも、親フォルダ配下の inbox/whisker-paper/figures.docx を自動検出する
    const first = doc('refs');
    assert.ok(first.includes(figPath), first);
    assert.match(first, /自動検出/);
    // 2. r2 は Windows パスと実在パスの両方を持っていても、PC 名なしで実在パスを自動選択する
    assert.ok(first.includes(pdfPath), first);
    assert.match(first, /https:\/\/example\.com\/paper/);

    // 3. 2 回目はローカルキャッシュから即時解決される
    const second = doc('refs');
    assert.ok(second.includes(figPath), second);
    assert.doesNotMatch(second, /自動検出/);

    // 4. doc refs set で引用符付きパスを渡してもクリーンに資料ごとへ保存される
    assert.match(doc('refs', 'set', 'r1', `"${figPath}"`), /登録：\[r1\]/);
    assert.match(doc('refs', 'add-dir', inboxDir), /登録：\[p/);
    assert.match(doc('refs', 'rm-dir', inboxDir), /削除しました/);

    // 5. project.json の refDirs が 3-way マージで両方残ること
    const base = new Map([['project.json', JSON.stringify({ title: 'T', docs: [], cats: [], refs: [], refDirs: [] })]]);
    const mine = new Map([['project.json', JSON.stringify({ title: 'T', docs: [], cats: [], refs: [], refDirs: [{ id: 'pa', path: '/a' }] })]]);
    const theirs = new Map([['project.json', JSON.stringify({ title: 'T', docs: [], cats: [], refs: [], refDirs: [{ id: 'pb', path: 'C:\\b' }] })]]);
    const merged = JSON.parse(mergeFiles(base, mine, theirs).files.get('project.json'));
    assert.equal(merged.refDirs.length, 2);
  } finally { rmSync(root, { recursive: true }); }
});
