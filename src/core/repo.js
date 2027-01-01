// プロジェクトの置き場所（個別リポジトリと、1 リポジトリ内の原稿フォルダ）を共通の形で扱う
import { repoName } from './guide.js';

export const TOPIC = 'doc-manager';
export const HUB_TOPIC = 'doc-manager-hub';
export const DEFAULT_HUB = 'doc-manager-projects';
export const HUB_DIR = 'projects';
export const OURS = /^(project\.json|library\.json|(AGENTS|CLAUDE|README)\.md|docs\/[\w-]+\.html|comments\/[\w-]+\.json|points\/[\w-]+\.json)$/;

// プロジェクト ID の形式：
//   個別リポジトリ: "owner/repo"
//   まとめリポジトリ内のフォルダ: "owner/repo::slug"
export function parseProjectId(id) {
  const s = String(id || '');
  const i = s.indexOf('::');
  if (i < 0) return { id: s, repo: s, slug: '', prefix: '' };
  const repo = s.slice(0, i), slug = s.slice(i + 2);
  return { id: s, repo, slug, prefix: slug ? `${HUB_DIR}/${slug}/` : '' };
}

export const formatProjectId = (repo, slug = '') => (slug ? `${repo}::${slug}` : repo);

export const joinPrefix = (prefix, rel) => (prefix ? `${prefix}${rel}` : rel);

export function stripPrefix(prefix, full) {
  if (!prefix) return full;
  return full.startsWith(prefix) ? full.slice(prefix.length) : null;
}

export function isProjectFile(full, prefix = '') {
  const rel = stripPrefix(prefix, full);
  return rel !== null && OURS.test(rel);
}

// まとめリポジトリのツリーから、含まれる原稿フォルダ名（slug）の一覧を取り出す
export function hubSlugsFromTree(tree) {
  const re = new RegExp(`^${HUB_DIR}/([\\w.-]+)/project\\.json$`);
  const out = [];
  for (const t of tree || []) {
    if (t.type !== 'blob') continue;
    const m = re.exec(t.path);
    if (m) out.push(m[1]);
  }
  return out;
}

// 題名から安全なフォルダ名・リポジトリ名を作る
export const projectSlug = (title, day) => repoName(title, day);
