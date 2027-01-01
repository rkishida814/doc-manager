// プロジェクトの置き場所。GitHub 版と、ログインなしで試すためのブラウザ内の版が、同じ形の操作を持つ
import { idb } from './idb.js';
import { parseJSON } from '../src/core/blocks.js';
import { totalPoints } from '../src/core/points.js';
import { TOPIC, HUB_TOPIC, DEFAULT_HUB, parseProjectId, formatProjectId, joinPrefix, stripPrefix, isProjectFile, hubSlugsFromTree } from '../src/core/repo.js';

export class Conflict extends Error {}

const RETRY = [500, 1500, 4000, 8000]; // 読み込みが一時的に失敗したときに、待ってから試し直す間隔（ミリ秒）。休止中のサーバーの起動には 10 秒ほどかかる
export async function call(method, url, body, raw) {
  let r;
  for (let n = 0; ; n++) {
    const more = method === 'GET' && n < RETRY.length; // 書き込みは、二重にならないように試し直さない
    try {
      r = await fetch(`/gh${url}`, { method, headers: { 'X-Doc-Manager': '1', ...(raw ? { 'X-Raw': '1' } : {}) }, body: body && JSON.stringify(body) });
      if (!more || ![502, 503, 504].includes(r.status)) break;
    } catch (e) { if (!more) throw new Error('サーバーに接続できません。通信状態を確認してください', { cause: e }); }
    await new Promise((ok) => setTimeout(ok, RETRY[n]));
  }
  if (!r.ok) {
    const who = r.headers.get('x-from') === 'github' ? 'GitHub' : 'サーバー';
    const e = new Error(r.status >= 500 ? `${who}が一時的に応答していません（${r.status}）。しばらくしてから、もう一度試してください` : (await r.json().catch(() => ({}))).message || `${who} ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return raw ? r.text() : r.json();
}

export class GitHubStore {
  constructor(me) { this.me = me; this.branch = new Map(); this.hubs = []; }

  async fetchRepos() {
    const out = [];
    for (let page = 1; page <= 10; page++) {
      const l = await call('GET', `/user/repos?per_page=100&sort=pushed&page=${page}`);
      out.push(...l);
      if (l.length < 100) break;
    }
    return out;
  }

  async list() {
    const all = await this.fetchRepos();
    const standalone = all.filter((r) => r.topics?.includes(TOPIC));
    const hubs = all.filter((r) => r.topics?.includes(HUB_TOPIC));
    this.hubs = hubs.map((r) => r.full_name);

    const soloItems = await Promise.all(standalone.map(async (r) => {
      const get = (p) => call('GET', `/repos/${r.full_name}/contents/${p}`, null, true).catch(() => '');
      const [pj, pt] = await Promise.all([get('project.json'), get(`points/${this.me.login}.json`)]);
      return { id: r.full_name, title: parseJSON(pj, {}).title || r.name, at: r.pushed_at, days: parseJSON(pt, {}), points: totalPoints(parseJSON(pt, {})), url: r.html_url, mode: 'repo' };
    }));

    const hubItems = (await Promise.all(hubs.map(async (r) => {
      if (r.default_branch) this.branch.set(r.full_name, r.default_branch);
      let head, tree;
      try {
        head = await this.head(r.full_name);
        tree = await call('GET', `/repos/${r.full_name}/git/trees/${head}?recursive=1`);
      } catch { return []; }
      const slugs = hubSlugsFromTree(tree.tree);
      return Promise.all(slugs.map(async (slug) => {
        const id = formatProjectId(r.full_name, slug), { prefix } = parseProjectId(id);
        const get = (p) => call('GET', `/repos/${r.full_name}/contents/${joinPrefix(prefix, p)}`, null, true).catch(() => '');
        const [pj, pt] = await Promise.all([get('project.json'), get(`points/${this.me.login}.json`)]);
        return {
          id, title: parseJSON(pj, {}).title || slug, at: r.pushed_at,
          days: parseJSON(pt, {}), points: totalPoints(parseJSON(pt, {})),
          url: `${r.html_url}/tree/${this.branch.get(r.full_name) || 'main'}/projects/${slug}`,
          mode: 'hub', hub: r.full_name, slug,
        };
      }));
    }))).flat();

    return [...soloItems, ...hubItems].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }

  async ensureHub(hubRepo) {
    if (hubRepo) return hubRepo;
    if (this.hubs.length) return this.hubs[0];
    const all = await this.fetchRepos();
    const existing = all.find((r) => r.topics?.includes(HUB_TOPIC));
    if (existing) {
      this.hubs = [existing.full_name];
      return existing.full_name;
    }
    let r;
    for (let n = 1; !r; n++) {
      try {
        r = await call('POST', '/user/repos', {
          name: n > 1 ? `${DEFAULT_HUB}-${n}` : DEFAULT_HUB,
          private: true, auto_init: true, description: 'doc-manager まとめリポジトリ（複数原稿をフォルダごとに管理）',
        });
      } catch (e) { if (e.status !== 422 || n >= 9) throw e; }
    }
    const id = r.full_name;
    let cur;
    for (let i = 0; ; i++) {
      try { cur = await this.head(id); break; } catch (e) { if (i >= 5) throw e; await new Promise((ok) => setTimeout(ok, 800)); }
    }
    await this.commit(id, cur, new Map([['README.md', '# doc-manager まとめリポジトリ\n\n`projects/<原稿名>/` に各プロジェクトを保存します。\n']]), 'まとめリポジトリを作成');
    await call('PUT', `/repos/${id}/topics`, { names: [HUB_TOPIC] });
    this.hubs = [id];
    return id;
  }

  async create(name, title, files, opts = {}) {
    if (opts.mode === 'hub') {
      const repo = await this.ensureHub(opts.hub);
      const head = await this.head(repo);
      const tree = await call('GET', `/repos/${repo}/git/trees/${head}?recursive=1`);
      const used = new Set(hubSlugsFromTree(tree.tree));
      let slug = name;
      for (let n = 2; used.has(slug); n++) slug = `${name}-${n}`;
      const id = formatProjectId(repo, slug);
      await this.commit(id, head, files, `プロジェクトを作成：${title}`);
      return id;
    }
    let r;
    for (let n = 1; !r; n++) { // 同じ名前があれば、番号を付ける
      try { r = await call('POST', '/user/repos', { name: n > 1 ? `${name}-${n}` : name, private: true, auto_init: true, description: title.slice(0, 300) }); } catch (e) { if (e.status !== 422 || n >= 9) throw e; }
    }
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
    const { repo } = parseProjectId(id);
    if (!this.branch.has(repo)) this.branch.set(repo, (await call('GET', `/repos/${repo}`)).default_branch);
    return (await call('GET', `/repos/${repo}/git/ref/heads/${this.branch.get(repo)}`)).object.sha;
  }

  async open(id) {
    const { repo, prefix } = parseProjectId(id);
    const head = await this.head(id);
    const tree = await call('GET', `/repos/${repo}/git/trees/${head}?recursive=1`);
    const files = new Map(await Promise.all(tree.tree.filter((t) => t.type === 'blob' && isProjectFile(t.path, prefix))
      .map(async (t) => [stripPrefix(prefix, t.path), await call('GET', `/repos/${repo}/git/blobs/${t.sha}`, null, true)])));
    return { head, files };
  }

  async commit(id, head, changes, message) {
    const { repo, prefix } = parseProjectId(id);
    if (!this.branch.has(repo)) await this.head(id);
    const base = await call('GET', `/repos/${repo}/git/commits/${head}`);
    const tree = await call('POST', `/repos/${repo}/git/trees`, {
      base_tree: base.tree.sha,
      tree: [...changes].map(([p, content]) => ({ path: joinPrefix(prefix, p), mode: '100644', type: 'blob', content })),
    });
    const c = await call('POST', `/repos/${repo}/git/commits`, { message, tree: tree.sha, parents: [head] });
    try { await call('PATCH', `/repos/${repo}/git/refs/heads/${this.branch.get(repo)}`, { sha: c.sha, force: false }); } catch (e) {
      if (e.status === 422 || e.status === 409) throw new Conflict('別の保存との競合');
      throw e;
    }
    return c.sha;
  }

  async log(id, path) {
    const { repo, prefix } = parseProjectId(id);
    return (await call('GET', `/repos/${repo}/commits?per_page=100&path=${encodeURIComponent(joinPrefix(prefix, path))}`))
      .map((c) => ({ sha: c.sha, message: c.commit.message, author: c.author?.login || c.commit.author.name, at: c.commit.author.date }));
  }
  read(id, sha, path) {
    const { repo, prefix } = parseProjectId(id);
    return call('GET', `/repos/${repo}/contents/${joinPrefix(prefix, path)}?ref=${sha}`, null, true);
  }
}

export class LocalStore {
  constructor(me) { this.me = me; }
  async all() { return (await idb.get('local')) || {}; }
  async list() {
    return Object.entries(await this.all()).map(([id, p]) => {
      const f = p.versions[p.versions.length - 1].files, days = parseJSON(f.get(`points/${this.me.login}.json`), {});
      return { id, title: parseJSON(f.get('project.json'), {}).title, at: p.versions[p.versions.length - 1].at, days, points: totalPoints(days), mode: 'local' };
    });
  }
  async create(name, title, files) {
    const all = await this.all();
    let id = `local/${name}`;
    for (let n = 2; all[id]; n++) id = `local/${name}-${n}`;
    all[id] = { versions: [{ sha: '1', message: 'プロジェクトを作成', author: this.me.login, at: new Date().toISOString(), files: new Map(files), paths: [...files.keys()] }] };
    await idb.set('local', all);
    return id;
  }
  async open(id) {
    const p = (await this.all())[id];
    if (!p) throw new Error('プロジェクトが存在しない');
    const v = p.versions[p.versions.length - 1];
    return { head: v.sha, files: new Map(v.files) };
  }
  async commit(id, head, changes, message) {
    const all = await this.all(), vs = all[id].versions, last = vs[vs.length - 1];
    if (last.sha !== head) throw new Conflict('別の保存との競合');
    const sha = String(vs.length + 1);
    vs.push({ sha, message, author: this.me.login, at: new Date().toISOString(), files: new Map([...last.files, ...changes]), paths: [...changes.keys()] });
    await idb.set('local', all);
    return sha;
  }
  async log(id, path) { return (await this.all())[id].versions.filter((v) => v.paths.includes(path)).reverse(); }
  async read(id, sha, path) { return (await this.all())[id].versions.find((v) => v.sha === sha).files.get(path) || ''; }
}
