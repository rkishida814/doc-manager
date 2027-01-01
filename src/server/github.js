// サーバー側から GitHub 上の doc-manager プロジェクトを読み書きする（リモート MCP で使用）
import { parseJSON } from '../core/blocks.js';
import { mergeFiles } from '../core/merge.js';
import { guideFiles } from '../core/guide.js';
import { describe } from '../core/changes.js';
import { addDays, dayKey } from '../core/points.js';
import { TOPIC, HUB_TOPIC, parseProjectId, formatProjectId, joinPrefix, stripPrefix, isProjectFile, hubSlugsFromTree } from '../core/repo.js';

export class ConflictError extends Error {}

async function ghReq(token, method, url, body, raw = false) {
  const headers = {
    Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'doc-manager',
    Authorization: `Bearer ${token}`,
  };
  const init = { method, headers };
  if (body !== undefined && method !== 'GET') {
    init.body = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }
  const r = await fetch(`https://api.github.com${url}`, init);
  if (!r.ok) {
    const err = new Error((await r.json().catch(() => ({}))).message || `GitHub ${r.status}`);
    err.status = r.status;
    throw err;
  }
  return raw ? r.text() : r.json();
}

export async function listProjects(token) {
  const repos = [];
  for (let page = 1; page <= 10; page++) {
    const l = await ghReq(token, 'GET', `/user/repos?per_page=100&sort=pushed&page=${page}`);
    repos.push(...l);
    if (l.length < 100) break;
  }
  const solo = repos.filter((r) => r.topics?.includes(TOPIC));
  const hubs = repos.filter((r) => r.topics?.includes(HUB_TOPIC));

  const soloItems = await Promise.all(solo.map(async (r) => {
    const pj = await ghReq(token, 'GET', `/repos/${r.full_name}/contents/project.json`, undefined, true).catch(() => '');
    return { id: r.full_name, title: parseJSON(pj, {}).title || r.name, mode: 'repo', updatedAt: r.pushed_at };
  }));

  const hubItems = (await Promise.all(hubs.map(async (r) => {
    try {
      const branch = r.default_branch || (await ghReq(token, 'GET', `/repos/${r.full_name}`)).default_branch;
      const head = (await ghReq(token, 'GET', `/repos/${r.full_name}/git/ref/heads/${branch}`)).object.sha;
      const tree = await ghReq(token, 'GET', `/repos/${r.full_name}/git/trees/${head}?recursive=1`);
      return Promise.all(hubSlugsFromTree(tree.tree).map(async (slug) => {
        const id = formatProjectId(r.full_name, slug), { prefix } = parseProjectId(id);
        const pj = await ghReq(token, 'GET', `/repos/${r.full_name}/contents/${joinPrefix(prefix, 'project.json')}`, undefined, true).catch(() => '');
        return { id, title: parseJSON(pj, {}).title || slug, mode: 'hub', updatedAt: r.pushed_at };
      }));
    } catch { return []; }
  }))).flat();

  return [...soloItems, ...hubItems].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

export async function resolveProject(token, query) {
  const q = String(query || '').normalize('NFKC').trim().toLowerCase();
  if (!q) throw new Error('プロジェクト名または ID を指定してください');
  const list = await listProjects(token);
  const key = (s) => String(s || '').normalize('NFKC').toLowerCase();
  const exact = list.filter((x) => {
    const { repo, slug } = parseProjectId(x.id);
    return [x.id, x.title, repo, repo.split('/')[1], slug].filter(Boolean).some((s) => key(s) === q);
  });
  const hit = exact.length ? exact : list.filter((x) => key(x.title).includes(q) || key(x.id).includes(q));
  if (hit.length === 1) return hit[0];
  const names = (hit.length ? hit : list).map((x) => `  ${x.title}（${x.id}）`).join('\n');
  throw new Error(hit.length ? `「${query}」に当てはまるプロジェクトが複数あります。ID で指定してください：\n${names}` : `「${query}」が見つかりません：\n${names || '（プロジェクトなし）'}`);
}

export async function openProject(token, id) {
  const { repo, prefix } = parseProjectId(id);
  const branch = (await ghReq(token, 'GET', `/repos/${repo}`)).default_branch;
  const head = (await ghReq(token, 'GET', `/repos/${repo}/git/ref/heads/${branch}`)).object.sha;
  const tree = await ghReq(token, 'GET', `/repos/${repo}/git/trees/${head}?recursive=1`);
  const files = new Map(await Promise.all(tree.tree.filter((t) => t.type === 'blob' && isProjectFile(t.path, prefix))
    .map(async (t) => [stripPrefix(prefix, t.path), await ghReq(token, 'GET', `/repos/${repo}/git/blobs/${t.sha}`, undefined, true)])));
  return { head, branch, files };
}

export async function commitProject(token, id, head, branch, changes, message) {
  const { repo, prefix } = parseProjectId(id);
  const base = await ghReq(token, 'GET', `/repos/${repo}/git/commits/${head}`);
  const tree = await ghReq(token, 'POST', `/repos/${repo}/git/trees`, {
    base_tree: base.tree.sha,
    tree: [...changes].map(([p, content]) => ({ path: joinPrefix(prefix, p), mode: '100644', type: 'blob', content })),
  });
  const commit = await ghReq(token, 'POST', `/repos/${repo}/git/commits`, { message, tree: tree.sha, parents: [head] });
  try {
    await ghReq(token, 'PATCH', `/repos/${repo}/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
  } catch (e) {
    if (e.status === 422 || e.status === 409) throw new ConflictError('別の保存との競合');
    throw e;
  }
  return commit.sha;
}

// 読み込み → 変更 → 自動ポイント・ガイド更新・コミット（競合時は 3-way マージで再試行）
export async function editProject(token, id, login, mutate) {
  let opened = await openProject(token, id);
  const result = mutate(new Map(opened.files));
  if (!result.changes?.size) return { ...result, note: '変更なし' };

  let base = opened.files, mine = new Map([...base, ...result.changes]), { head, branch } = opened;
  const pointPath = `points/${login}.json`;
  for (let n = 0; ; n++) {
    const change = new Map([...mine].filter(([p, t]) => base.get(p) !== t));
    const beforePt = parseJSON(base.get(pointPath), {});
    change.set(pointPath, `${JSON.stringify(addDays(beforePt, { [dayKey()]: { ai: 1 } }), null, 1)}\n`);
    const meta = parseJSON(mine.get('project.json'), {});
    for (const [p, t] of guideFiles(meta.title || id, (p) => base.get(p))) change.set(p, t);
    const note = `AI：${describe((p) => base.get(p) || '', (p) => mine.get(p) || '', meta.docs || [])}`;
    try {
      const sha = await commitProject(token, id, head, branch, change, note);
      return { ...result, sha, note };
    } catch (e) {
      if (!(e instanceof ConflictError) || n >= 3) throw e;
      const fresh = await openProject(token, id);
      const merged = mergeFiles(base, mine, fresh.files);
      mine = merged.files;
      base = fresh.files;
      head = fresh.head;
      branch = fresh.branch;
    }
  }
}
