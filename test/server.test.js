import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
process.env.GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_SECRET = process.env.SESSION_SECRET = 'x';
process.env.BASE_URL = 'https://example.test';
const { handle } = await import('../server.js');
const seen = [];
globalThis.fetch = async (url, init = {}) => { seen.push([init.method || 'GET', String(url), init.headers]); return new Response(JSON.stringify(String(url).includes('access_token') ? { access_token: 'TOKEN' } : { login: 'ryo', name: null }), { headers: { 'content-type': 'application/json' } }); };
const go = async (method, url, headers = {}, body = '') => {
  const req = Object.assign(Readable.from([Buffer.from(body)]), { method, url, headers: { host: 'example.test', ...headers } });
  const r = {};
  await handle(req, { writeHead: (c, h) => { r.code = c; r.h = h; }, end: (b) => { r.body = String(b ?? ''); } });
  return r;
};
const X = { 'x-doc-manager': '1' };
test('画面の配信と、外のファイルを出さないこと', async () => {
  assert.match((await go('GET', '/')).body, /app\.js/);
  assert.equal((await go('GET', '/src/core/text.js')).code, 200);
  for (const u of ['/server.js', '/.env', '/web/../server.js', '/web/%2e%2e/server.js', '/web/%2e%2e%2fserver.js', '/package.json']) assert.equal((await go('GET', u)).code, 404, u);
});
test('ログインと中継', async () => {
  assert.equal((await go('GET', '/api/me')).code, 401);
  const l = await go('POST', '/auth/login', X), state = l.h['Set-Cookie'].match(/dm_state=(\w+)/)[1];
  assert.match(JSON.parse(l.body).url, /^https:\/\/github\.com\/login/);
  assert.equal((await go('GET', '/auth/callback?code=c&state=bad', { cookie: `dm_state=${state}` })).h.Location, '/?error=1');
  const c = await go('GET', `/auth/callback?code=c&state=${state}`, { cookie: `dm_state=${state}` });
  const set = c.h['Set-Cookie'][0], ck = { cookie: set.split(';')[0], ...X };
  assert.match(set, /HttpOnly.*Secure/); assert.doesNotMatch(set, /TOKEN/);
  assert.equal(JSON.parse((await go('GET', '/api/me', ck)).body).login, 'ryo');
  assert.equal((await go('GET', '/gh/repos/a/b/commits?path=docs%2Fx.html', ck)).code, 200);
  assert.equal(seen.at(-1)[1], 'https://api.github.com/repos/a/b/commits?path=docs%2Fx.html');
  assert.equal(seen.at(-1)[2].Authorization, 'Bearer TOKEN');
  assert.equal((await go('GET', '/gh/repos/a/b/commits', ck)).h['X-From'], 'github');
  assert.equal((await go('POST', '/gh/repos/a/b/git/trees', ck, '{}')).code, 200);
  assert.equal((await go('PATCH', '/gh/repos/a/b/git/refs/heads/main', ck, '{}')).code, 200);
  for (const [m, u] of [['DELETE', '/gh/repos/a/b'], ['GET', '/gh/user/keys'], ['GET', '/gh/repos/a/b/contents/..%2f..%2fx'], ['PUT', '/gh/repos/a/b/collaborators/z']]) assert.equal((await go(m, u, ck)).code, 403, u);
  assert.equal((await go('GET', '/gh/user/repos', { cookie: ck.cookie })).code, 403);
});
