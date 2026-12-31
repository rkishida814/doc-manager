// プロジェクトの置き場所。GitHub 版と、ログインなしで試すためのブラウザ内の版が、同じ形の操作を持つ
import { idb } from './idb.js';
import { parseJSON } from '../src/core/blocks.js';
import { totalPoints } from '../src/core/points.js';

export class Conflict extends Error {}
const TOPIC = 'doc-manager';
const OURS = /^(project\.json|library\.json|AGENTS\.md|docs\/[\w-]+\.html|comments\/[\w-]+\.json|points\/[\w-]+\.json)$/;

export async function call(method, url, body, raw) {
  const r = await fetch(`/gh${url}`, { method, headers: { 'X-Doc-Manager': '1', ...(raw ? { 'X-Raw': '1' } : {}) }, body: body && JSON.stringify(body) });
  if (!r.ok) {
    const e = new Error((await r.json().catch(() => ({}))).message || `GitHub ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return raw ? r.text() : r.json();
}

export class GitHubStore {
  constructor(me) { this.me = me; this.branch = new Map(); }

  async list() {
    const out = [];
    for (let page = 1; page <= 10; page++) {
      const l = await call('GET', `/user/repos?per_page=100&sort=pushed&page=${page}`);
      out.push(...l.filter((r) => r.topics?.includes(TOPIC)));
      if (l.length < 100) break;
    }
    return Promise.all(out.map(async (r) => {
      const get = (p) => call('GET', `/repos/${r.full_name}/contents/${p}`, null, true).catch(() => '');
      const [pj, pt] = await Promise.all([get('project.json'), get(`points/${this.me.login}.json`)]);
      return { id: r.full_name, title: parseJSON(pj, {}).title || r.name, at: r.pushed_at, days: parseJSON(pt, {}), points: totalPoints(parseJSON(pt, {})), url: r.html_url };
    }));
  }

  async create(name, title, files) {
    const r = await call('POST', '/user/repos', { name, private: true, auto_init: true, description: 'doc-manager project' });
    const id = r.full_name;
    let cur;
    for (let i = 0; ; i++) { // 作った直後は、まだ読めないことがある
      try { cur = await this.open(id); break; } catch (e) { if (i >= 5) throw e; await new Promise((ok) => setTimeout(ok, 800)); }
    }
    await this.commit(id, cur.head, files, 'プロジェクトを作成');
    await call('PUT', `/repos/${id}/topics`, { names: [TOPIC] });
    return id;
  }

  async head(id) {
    if (!this.branch.has(id)) this.branch.set(id, (await call('GET', `/repos/${id}`)).default_branch);
    return (await call('GET', `/repos/${id}/git/ref/heads/${this.branch.get(id)}`)).object.sha;
  }

  async open(id) {
    const head = await this.head(id);
    const tree = await call('GET', `/repos/${id}/git/trees/${head}?recursive=1`);
    const files = new Map(await Promise.all(tree.tree.filter((t) => t.type === 'blob' && OURS.test(t.path))
      .map(async (t) => [t.path, await call('GET', `/repos/${id}/git/blobs/${t.sha}`, null, true)])));
    return { head, files };
  }

  async commit(id, head, changes, message) {
    if (!this.branch.has(id)) await this.head(id);
    const base = await call('GET', `/repos/${id}/git/commits/${head}`);
    const tree = await call('POST', `/repos/${id}/git/trees`, { base_tree: base.tree.sha, tree: [...changes].map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) });
    const c = await call('POST', `/repos/${id}/git/commits`, { message, tree: tree.sha, parents: [head] });
    try { await call('PATCH', `/repos/${id}/git/refs/heads/${this.branch.get(id)}`, { sha: c.sha, force: false }); } catch (e) {
      if (e.status === 422 || e.status === 409) throw new Conflict('先に別の保存がありました');
      throw e;
    }
    return c.sha;
  }

  async log(id, path) {
    return (await call('GET', `/repos/${id}/commits?per_page=100&path=${encodeURIComponent(path)}`))
      .map((c) => ({ sha: c.sha, message: c.commit.message, author: c.author?.login || c.commit.author.name, at: c.commit.author.date }));
  }
  read(id, sha, path) { return call('GET', `/repos/${id}/contents/${path}?ref=${sha}`, null, true); }
}

export class LocalStore {
  constructor(me) { this.me = me; }
  async all() { return (await idb.get('local')) || {}; }
  async list() {
    return Object.entries(await this.all()).map(([id, p]) => {
      const f = p.versions[p.versions.length - 1].files, days = parseJSON(f.get(`points/${this.me.login}.json`), {});
      return { id, title: parseJSON(f.get('project.json'), {}).title, at: p.versions[p.versions.length - 1].at, days, points: totalPoints(days) };
    });
  }
  async create(name, title, files) {
    const all = await this.all(), id = `local/${name}`;
    if (all[id]) throw new Error('同じ名前のプロジェクトがあります');
    all[id] = { versions: [{ sha: '1', message: 'プロジェクトを作成', author: this.me.login, at: new Date().toISOString(), files: new Map(files), paths: [...files.keys()] }] };
    await idb.set('local', all);
    return id;
  }
  async open(id) {
    const p = (await this.all())[id];
    if (!p) throw new Error('プロジェクトがありません');
    const v = p.versions[p.versions.length - 1];
    return { head: v.sha, files: new Map(v.files) };
  }
  async commit(id, head, changes, message) {
    const all = await this.all(), vs = all[id].versions, last = vs[vs.length - 1];
    if (last.sha !== head) throw new Conflict('先に別の保存がありました');
    const sha = String(vs.length + 1);
    vs.push({ sha, message, author: this.me.login, at: new Date().toISOString(), files: new Map([...last.files, ...changes]), paths: [...changes.keys()] });
    await idb.set('local', all);
    return sha;
  }
  async log(id, path) { return (await this.all())[id].versions.filter((v) => v.paths.includes(path)).reverse(); }
  async read(id, sha, path) { return (await this.all())[id].versions.find((v) => v.sha === sha).files.get(path) || ''; }
}
