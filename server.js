// 画面の配信、GitHub ログイン、GitHub API の中継。文章はサーバーに保存しない（すべて GitHub に置く）。
// 鍵（トークン）は暗号化した HttpOnly クッキーだけに入れ、画面の JavaScript には渡さない
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeMcpToken, readMcpToken, processMcpMessage } from './src/server/mcp.js';
import { callAi, serverAiInfo } from './src/server/ai.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
if (existsSync(path.join(ROOT, '.env'))) {
  for (const l of readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}
const PORT = Number(process.env.PORT) || 8790;
const { GITHUB_CLIENT_ID: CID, GITHUB_CLIENT_SECRET: SECRET } = process.env;
const OAUTH = Boolean(CID && SECRET); // 無ければ「自分の Mac で使う」形（gh コマンドのログインを使う）
const BASE = process.env.BASE_URL || `http://localhost:${PORT}`;
if (OAUTH && !process.env.SESSION_SECRET) throw new Error('SESSION_SECRET を設定してください');
const KEY = crypto.createHash('sha256').update(process.env.SESSION_SECRET || crypto.randomBytes(32)).digest();
const SECURE = BASE.startsWith('https:') ? '; Secure' : '';

const seal = (s) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const e = Buffer.concat([c.update(s, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), e]).toString('base64url');
};
const open = (s) => {
  try {
    const b = Buffer.from(s, 'base64url'), d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return d.update(b.subarray(28), undefined, 'utf8') + d.final('utf8');
  } catch { return null; }
};
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
const cookie = (k, v, age) => `${k}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${SECURE}`;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const CSP = "default-src 'self'; img-src 'self' blob: data: https://avatars.githubusercontent.com; style-src 'self' 'unsafe-inline'; frame-src blob:; connect-src 'self' https://api.crossref.org; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
function send(res, code, body = '', headers = {}) {
  res.writeHead(code, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': CSP, ...headers });
  res.end(body);
}
const json = (res, code, x, headers) => send(res, code, JSON.stringify(x), { 'Content-Type': 'application/json; charset=utf-8', ...headers });
const redirect = (res, to, set) => send(res, 302, '', { Location: to, ...(set ? { 'Set-Cookie': set } : {}) });

const gh = (token, url, init = {}) => fetch(`https://api.github.com${url}`, {
  ...init,
  headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'doc-manager', ...init.headers, Authorization: `Bearer ${token}` },
});

// 中継するのは、このアプリが使う操作だけ
const R = '/repos/[\\w.-]+/[\\w.-]+';
const ALLOW = [
  ['GET', /^\/user\/repos$/], ['POST', /^\/user\/repos$/],
  ['GET', new RegExp(`^${R}$`)], ['GET', new RegExp(`^${R}/commits$`)],
  ['GET', new RegExp(`^${R}/git/(ref/heads/[\\w./-]+|(commits|trees|blobs)/[0-9a-f]{40})$`)],
  ['GET', new RegExp(`^${R}/contents/[\\w./-]+$`)],
  ['POST', new RegExp(`^${R}/git/(trees|commits)$`)],
  ['PATCH', new RegExp(`^${R}/git/refs/heads/[\\w./-]+$`)],
  ['PUT', new RegExp(`^${R}/topics$`)],
];

async function readBody(req) {
  const parts = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > 20e6) throw new Error('サイズ超過'); parts.push(c); }
  return Buffer.concat(parts);
}

export async function handle(req, res) {
  // 手元で動かすときは、別のサイトの名前からの呼び出しを受け付けない
  if (!OAUTH && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return send(res, 403, 'forbidden');
  const u = new URL(req.url, BASE), p = u.pathname;
  const ck = cookies(req), token = ck.dm ? open(ck.dm) : null;

  if (p === '/auth/login' && req.method === 'POST') {
    if (req.headers['x-doc-manager'] !== '1') return json(res, 403, {});
    if (OAUTH) {
      const state = crypto.randomBytes(16).toString('hex');
      const q = new URLSearchParams({ client_id: CID, redirect_uri: `${BASE}/auth/callback`, scope: 'repo', state });
      return json(res, 200, { url: `https://github.com/login/oauth/authorize?${q}` }, { 'Set-Cookie': cookie('dm_state', state, 600) });
    }
    try {
      const { stdout } = await promisify(execFile)('gh', ['auth', 'token'], { timeout: 10000 });
      return json(res, 200, { url: '/' }, { 'Set-Cookie': cookie('dm', seal(stdout.trim()), 86400 * 30) });
    } catch { return json(res, 500, { message: 'gh コマンドが未ログイン。ターミナルで gh auth login を実行してください' }); }
  }
  if (p === '/auth/callback' && OAUTH) {
    if (!ck.dm_state || ck.dm_state !== u.searchParams.get('state')) return redirect(res, '/?error=1');
    const r = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: CID, client_secret: SECRET, code: u.searchParams.get('code'), redirect_uri: `${BASE}/auth/callback` }),
    });
    const t = (await r.json()).access_token;
    if (!t) return redirect(res, '/?error=1');
    return redirect(res, '/', [cookie('dm', seal(t), 86400 * 30), cookie('dm_state', '', 0)]);
  }
  if (p === '/auth/logout' && req.method === 'POST') return json(res, 200, {}, { 'Set-Cookie': cookie('dm', '', 0) });

  if (p === '/api/me') {
    if (!token) return json(res, 401, { local: !OAUTH });
    const r = await gh(token, '/user');
    if (!r.ok) return json(res, 401, { local: !OAUTH });
    const x = await r.json();
    return json(res, 200, { login: x.login, name: x.name || x.login, avatar: x.avatar_url });
  }
  if (p === '/api/ai/status' && req.method === 'GET') {
    return json(res, 200, serverAiInfo(process.env, !OAUTH));
  }
  if (p === '/api/ai' && req.method === 'POST') {
    if (req.headers['x-doc-manager'] !== '1') return json(res, 403, {});
    let body;
    try { body = JSON.parse((await readBody(req)).toString('utf8')); } catch { return json(res, 400, { message: 'リクエストの形式が不正です' }); }
    try {
      return json(res, 200, await callAi(body, { env: process.env, allowCustomBaseUrl: !OAUTH }));
    } catch (e) {
      return json(res, 400, { message: e.message || 'AI の呼び出しに失敗しました' });
    }
  }
  if (p === '/api/mcp/token' && req.method === 'POST') {
    if (!token) return json(res, 401, { message: 'GitHub にログインしてください' });
    if (req.headers['x-doc-manager'] !== '1') return json(res, 403, {});
    const r = await gh(token, '/user');
    if (!r.ok) return json(res, 401, { message: 'ログインの有効期限切れ' });
    const x = await r.json();
    return json(res, 200, { url: `${BASE}/mcp`, token: makeMcpToken(seal, { token, login: x.login }), login: x.login });
  }
  if (p === '/mcp') {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
    if (req.method === 'OPTIONS') return send(res, 204, '', cors);
    if (req.method !== 'POST') return send(res, 405, '', cors);
    const auth = readMcpToken(open, req.headers.authorization);
    if (!auth) return json(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: '認証トークンが無効または期限切れです' } }, { ...cors, 'WWW-Authenticate': 'Bearer' });
    let msg;
    try { msg = JSON.parse((await readBody(req)).toString('utf8')); } catch {
      return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, cors);
    }
    const out = await processMcpMessage(auth, msg);
    return out.body === null ? send(res, out.status, '', cors) : json(res, out.status, out.body, cors);
  }
  if (p.startsWith('/gh/')) {
    if (!token) return json(res, 401, { message: 'ログインの有効期限切れ' });
    if (req.headers['x-doc-manager'] !== '1') return json(res, 403, {});
    const target = p.slice(3);
    if (target.includes('..') || target.includes('%') || !ALLOW.some(([m, re]) => m === req.method && re.test(target))) return json(res, 403, { message: '許可されていない操作' });
    const init = { method: req.method, headers: {} };
    if (req.headers['x-raw']) init.headers.Accept = 'application/vnd.github.raw+json';
    if (req.method !== 'GET') { init.body = await readBody(req); init.headers['Content-Type'] = 'application/json'; }
    const r = await gh(token, target + u.search, init);
    return send(res, r.status, Buffer.from(await r.arrayBuffer()), { 'Content-Type': r.headers.get('content-type') || 'application/json', 'X-From': 'github' });
  }

  if (req.method !== 'GET') return send(res, 405);
  const rel = p === '/' ? '/web/index.html' : p;
  const file = path.normalize(path.join(ROOT, decodeURIComponent(rel)));
  if (![path.join(ROOT, 'web') + path.sep, path.join(ROOT, 'src', 'core') + path.sep].some((d) => file.startsWith(d))) return send(res, 404, 'not found');
  try { return send(res, 200, await readFile(file), { 'Content-Type': `${TYPES[path.extname(file)] || 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-cache' }); } catch { return send(res, 404, 'not found'); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) http.createServer((req, res) => handle(req, res).catch((e) => { console.error(e.message); if (!res.headersSent) json(res, 502, { message: '通信エラー' }); else res.end(); }))
  .listen(PORT, OAUTH ? '0.0.0.0' : '127.0.0.1', () => console.log(`${BASE}  （${OAUTH ? 'GitHub ログイン' : 'この Mac だけで使う形。gh のログインを使います'}）`));
