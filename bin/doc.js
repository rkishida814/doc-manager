#!/usr/bin/env node
// AI（や人）がターミナルから原稿の一部だけを読み書きするための道具。プロジェクトのリポジトリを clone したフォルダで使う
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { splitBlocks, joinBlocks, plainOf, newId, toLines, parseJSON, levelsOf, levelOfBlock, tagOfLevel, depthOf, unescapeHTML, nameOf } from '../src/core/blocks.js';
import { unitsOf } from '../src/core/text.js';
import { guideFiles, RUN, LIMIT } from '../src/core/guide.js';
import { addDays, dayKey } from '../src/core/points.js';
import { describe } from '../src/core/changes.js';
import { TOPIC, HUB_TOPIC, HUB_DIR, formatProjectId, hubSlugsFromTree } from '../src/core/repo.js';
import { cleanPath, formatRefsLocal } from '../src/core/refs.js';
import { modelOf } from './model.js';

const USAGE = `doc は「${RUN}」の略

プロジェクトを開く（どのフォルダでも可。git か gh での GitHub へのログインが必要）
  doc list                                プロジェクトの題名の一覧
  doc open <題名>                         題名で探し、取得（取得済みなら、そのフォルダを最新にする）して、目次を表示

原稿の読み書き（どのフォルダでも可。プロジェクトのフォルダの外では、最後に使ったプロジェクトが対象）
  doc outline                             文書と見出しの一覧
  doc read <id>                           見出しの id ならその節、段落の id ならその段落
  doc find <語>                           語を含む段落
  doc refs                                参考資料の一覧と、この PC 上のフルパスを自動解決して表示（図や PDF を確認するときに AI が自分で実行）
  doc refs set <資料の id> "<パス>"       資料ごとのパスを明示追加（複数 PC 可、PC 名不要）
  doc refs add-dir "<フォルダ>"           共通フォルダのパスを追加（任意、PC 名不要）
  doc refs rm-dir <id または パス>        登録済みの共通フォルダを削除
  doc set <id>            < 標準入力      段落の中身を置き換え
  doc insert <id>         < 標準入力      その後ろに追加（1 行 = 1 段落）
  doc rm <id>                             段落を削除
  doc comments [<id>] [all]               未解決のコメントの一覧（最新の 1 件だけ。長いものは途中まで）。id を付けるとその節か段落だけ、all で解決済みも
  doc thread <コメントの id> [範囲]       コメントのやりとり。範囲なし = 最新だけ、3 = 3 件目、1-3 = 1〜3 件目、all = 全部
  doc comment <id> "<対象の語句>" "<コメント>"
  doc reply <コメントの id> "<返信>"
                                          どちらも 1 件 ${LIMIT} 字まで（半角は 0.5 字）。ユーザーが認めたときだけ、末尾に --max <字数>
                                          投稿者名（AI #1、AI #2…）は会話ごとに自動で付く。番号を求められたときだけ、末尾に --as <番号 | new>
                                          モデル名も自動で付く。求められたときだけ、末尾に --model "<モデル名>"（ローカルのモデルなら量子化も。例："Qwen3 32B Q4_K_M"）
  doc save                                commit と push（変更の内容は自動で記録）。フォルダの外では、変更のあるプロジェクトが対象

フォルダを指定するときは、末尾に -C <フォルダ>`;

const fail = (m) => { console.error(m); process.exit(1); };

// GitHub へのログイン。環境変数 → gh → git（Windows では、Git に付属の Git Credential Manager）の順に、使えるものを使う。
// 鍵は GitHub への要求だけに使い、表示も保存もしない
const quiet = (file, a, o) => { try { return execFileSync(file, a, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], ...o }).trim(); } catch { return ''; } };
const TOKENS = [
  () => process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
  () => quiet('gh', ['auth', 'token'], { timeout: 10000 }),
  () => {
    console.error('git に保存された GitHub のログインを使用（ログイン画面が出たら、ログインしてください）');
    return quiet('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '' }, timeout: 180000 }).match(/^password=(.+)$/m)?.[1];
  },
];
async function login() {
  for (const get of TOKENS) {
    const token = get();
    if (!token) continue;
    const api = (url, accept = 'application/vnd.github+json') => fetch(`https://api.github.com${url}`, { headers: { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'doc-manager', Authorization: `Bearer ${token}` } });
    let r;
    try { r = await api('/user'); } catch { return fail('GitHub に接続できません。通信状態を確認してください'); }
    if (r.ok) return { api, name: (await r.json()).login };
  }
  return fail('GitHub にログインしていません。Windows では git credential-manager github login、gh がある PC では gh auth login を実行してください');
}
// git の認証が未設定でも、gh があればそのログインを使う
const AUTH = quiet('gh', ['--version']) ? ['-c', 'credential.https://github.com.helper=!gh auth git-credential'] : [];
const START_CWD = process.cwd();
let [cmd, ...args] = process.argv.slice(2);
const c = args.indexOf('-C'), into = c >= 0 && c < args.length - 1 ? args.splice(c, 2)[1] : ''; // ほかの指定より前でも後ろでもよい
if (into) try { process.chdir(into); } catch { fail(`フォルダがありません：${into}`); }

// 使ったプロジェクトのフォルダを、新しい順に覚える。コマンドにフォルダ名を書かずに済むので、会話や原稿が変わっても同じコマンドになる
const MEMO = path.join(homedir(), '.doc-manager', 'folders.json');
const folders = () => { try { return JSON.parse(readFileSync(MEMO, 'utf8')).filter((d) => existsSync(path.join(d, 'project.json'))); } catch { return []; } };
function remember() {
  const now = folders(), dir = process.cwd();
  if (now[0] === dir) return;
  try { mkdirSync(path.dirname(MEMO), { recursive: true }); writeFileSync(MEMO, JSON.stringify([dir, ...now.filter((d) => d !== dir)], null, 1)); } catch { /* 書けない PC では、フォルダの中で実行する */ }
}
const OURS = ['project.json', 'library.json', 'docs', 'comments', 'points'];
if (!cmd || cmd === 'help') { console.log(USAGE); process.exit(0); }

// GitHub にある自分のプロジェクトを、題名で探す（個別リポジトリとまとめリポジトリの両方）
async function projects() {
  const { api } = await login(), all = [];
  for (let page = 1; ; page++) {
    const l = await (await api(`/user/repos?per_page=100&sort=pushed&page=${page}`)).json();
    all.push(...l);
    if (l.length < 100) break;
  }
  const solo = await Promise.all(all.filter((r) => r.topics?.includes(TOPIC)).map(async (r) => {
    const res = await api(`/repos/${r.full_name}/contents/project.json`, 'application/vnd.github.raw+json');
    return { id: r.full_name, repo: r.full_name, slug: '', title: (res.ok ? parseJSON(await res.text(), {}).title : '') || r.name };
  }));
  const hubs = (await Promise.all(all.filter((r) => r.topics?.includes(HUB_TOPIC)).map(async (r) => {
    try {
      const branch = r.default_branch || (await (await api(`/repos/${r.full_name}`)).json()).default_branch;
      const head = (await (await api(`/repos/${r.full_name}/git/ref/heads/${branch}`)).json()).object.sha;
      const tree = await (await api(`/repos/${r.full_name}/git/trees/${head}?recursive=1`)).json();
      return Promise.all(hubSlugsFromTree(tree.tree).map(async (slug) => {
        const res = await api(`/repos/${r.full_name}/contents/${HUB_DIR}/${slug}/project.json`, 'application/vnd.github.raw+json');
        return { id: formatProjectId(r.full_name, slug), repo: r.full_name, slug, title: (res.ok ? parseJSON(await res.text(), {}).title : '') || slug };
      }));
    } catch { return []; }
  }))).flat();
  return [...solo, ...hubs];
}
const showList = (l) => l.map((x) => `  ${x.title}（${x.id}）`).join('\n');
if (cmd === 'list') { const l = await projects(); console.log(l.length ? showList(l) : 'プロジェクトなし'); process.exit(0); }
if (cmd === 'open') {
  const q = args.join(' ').normalize('NFKC').trim().toLowerCase(), l = await projects(), key = (s) => s.normalize('NFKC').toLowerCase();
  if (!q) fail(`題名を指定してください\n${showList(l)}`);
  const same = l.filter((x) => [x.id, x.title, x.repo, x.repo.split('/')[1], x.slug].filter(Boolean).some((s) => key(s) === q)), hit = same.length ? same : l.filter((x) => key(x.title).includes(q));
  if (hit.length !== 1) fail(`${hit.length ? `「${args.join(' ')}」に当てはまるプロジェクトが複数あります。doc open <ID> で指定してください` : `「${args.join(' ')}」というプロジェクトはありません`}\n${showList(hit.length ? hit : l)}`);
  const [{ repo, slug, title }] = hit, here = path.resolve(repo.split('/')[1]);
  const isRepo = (d) => quiet('git', ['-C', d, 'remote', 'get-url', 'origin']).replace(/\.git$/, '').toLowerCase().endsWith(`/${repo.toLowerCase()}`);
  const savedRoot = folders().map((d) => quiet('git', ['-C', d, 'rev-parse', '--show-toplevel']) || d).find(isRepo);
  const repoDir = into || existsSync(here) ? here : savedRoot || here; // 別の場所に取得済みなら、それを使う
  const git = (...a) => execFileSync('git', ['-C', repoDir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  if (existsSync(repoDir)) {
    if (!isRepo(repoDir)) fail(`同じ名前の別のフォルダがあります。別の場所で実行してください：${repoDir}`);
    try { git(...AUTH, 'pull', '--ff-only', '-q'); } catch { fail(`最新にできませんでした。保存していない変更がないか、git status で確かめてください：${repoDir}`); }
  } else try { execFileSync('git', [...AUTH, 'clone', '-q', `https://github.com/${repo}.git`, repoDir], { stdio: ['ignore', 'ignore', 'inherit'] }); } catch { fail(`取得できませんでした：${repo}`); }
  const dir = slug ? path.join(repoDir, HUB_DIR, slug) : repoDir;
  if (!existsSync(path.join(dir, 'project.json'))) fail(`プロジェクトのフォルダが見つかりません：${dir}`);
  console.log(`${title} を開きました。フォルダ：${dir}\n以後のコマンドは、どのフォルダからでも実行できます（cd などは不要）。保存：${RUN} save\n`);
  process.chdir(dir);
  cmd = 'outline';
}
if (!existsSync('project.json') && !into && !['list', 'open'].includes(cmd)) {
  const all = folders(), hit = cmd === 'save' ? all.filter((d) => quiet('git', ['-C', d, 'status', '--porcelain', '--', ...OURS])) : all.slice(0, 1);
  if (hit.length > 1) fail(`変更のあるプロジェクトが複数あります。保存するものを指定してください\n${hit.map((d) => `  ${RUN} save -C "${d}"`).join('\n')}`);
  if (all.length && !hit.length) { console.log('変更なし'); process.exit(0); }
  if (hit.length) { process.chdir(hit[0]); console.error(`対象：${hit[0]}`); }
}
if (!existsSync('project.json')) fail('project.json がありません。doc open <題名> で開くか、プロジェクトのフォルダで実行してください');
remember();
const meta = JSON.parse(readFileSync('project.json', 'utf8'));
const docs = meta.docs.map((d) => {
  const file = `docs/${d.id}.html`;
  return { ...d, file, blocks: splitBlocks(existsSync(file) ? readFileSync(file, 'utf8') : '') };
});
const levels = levelsOf(meta, docs.map((d) => d.blocks.map((b) => b.val).join('\n')));
const depth = (b) => { const lv = levelOfBlock(b); return lv === null ? null : depthOf(levels, lv); };
const locate = (id) => {
  if (!id) fail(USAGE);
  for (const d of docs) { const i = d.blocks.findIndex((b) => b.id === id); if (i >= 0) return { d, i, b: d.blocks[i] }; }
  return fail(`id「${id}」が見つかりません。doc outline か doc find で確かめてください`);
};
const write = (d) => writeFileSync(d.file, joinBlocks(d.blocks));
const stdin = () => readFileSync(0, 'utf8').replace(/\s*\r?\n\s*/g, '\n').trim();

// 使える書式だけかどうかと、閉じ忘れを確かめる
const OK = /^(b|i|u|s|sub|sup|br|cite|span)$/;
function check(html) {
  const stack = [];
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [, end, name, attrs] = m;
    if (!OK.test(name)) fail(`<${name}> は使えません（使えるもの：b i u s sub sup br cite span）`);
    if (attrs && !/^(\s+data-(refs|c|l|font|pt|color)="[^"<>]*")*\s*\/?$/.test(attrs)) fail(`使えない属性があります：<${name}${attrs}>`);
    if (name === 'br') continue;
    if (!end) stack.push(name); else if (stack.pop() !== name) fail(`タグの閉じ方が合いません：</${name}>`);
  }
  if (stack.length) fail(`閉じていないタグがあります：<${stack.pop()}>`);
  if (/<(?!\/?[a-zA-Z])/.test(html)) fail('「<」は &lt; と書いてください');
  return html;
}
// 対象の語句にコメントの印を付ける。書式の切れ目をまたぐときは、切れ目ごとに同じ印を付ける
const fold = (s) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\u00a0/g, ' ');
function markQuote(html, quote, cid) {
  const parts = html.split(/(<[^>]*>)/), at = []; // 奇数番目がタグ
  let text = '';
  parts.forEach((s, k) => { if (k % 2 === 0) for (const m of s.matchAll(/&(?:amp|lt|gt|quot|nbsp|#39);|[^]/g)) { at.push([k, m.index, m.index + m[0].length]); text += unescapeHTML(m[0]); } });
  const i = quote ? fold(text).indexOf(fold(quote)) : -1;
  if (i < 0) return null;
  const span = new Map();
  for (const [k, a, z] of at.slice(i, i + quote.length)) span.set(k, [span.get(k)?.[0] ?? a, z]);
  for (const [k, [a, z]] of span) parts[k] = `${parts[k].slice(0, a)}<span data-c="${cid}">${parts[k].slice(a, z)}</span>${parts[k].slice(z)}`;
  return parts.join('');
}
const marksIn = (html) => [...html.matchAll(/data-(refs|c|l)="([^"]*)"/g)].map((m) => `${m[1]}=${m[2]}`);
const comPath = (d) => `comments/${d.id}.json`;
const comments = (d) => parseJSON(existsSync(comPath(d)) ? readFileSync(comPath(d), 'utf8') : '', []);
const saveComments = (d, list) => { mkdirSync('comments', { recursive: true }); writeFileSync(comPath(d), toLines(list)); };

// 保存の記録。コマンドに説明を書かずに済むよう、前の保存との違いから作る（コマンドが毎回同じなら、AI のアプリでの実行の許可が一度で済む）
function summary() {
  const old = (p) => quiet('git', ['show', `HEAD:./${p}`], { maxBuffer: 5e7 }), now = (p) => (existsSync(p) ? readFileSync(p, 'utf8').trim() : '');
  return `AI：${describe(old, now, docs)}`;
}

// 見出しの id ならその節、段落の id ならその段落
function section(id) {
  const { d, i, b } = locate(id);
  let end = i + 1;
  if (depth(b) !== null) while (end < d.blocks.length && !(depth(d.blocks[end]) !== null && depth(d.blocks[end]) <= depth(b))) end++;
  return d.blocks.slice(i, end);
}
// コメントの見出しの行（対象の箇所と語句）と、やりとり（古い順）
function headOf(d, c) {
  const b = d.blocks.find((x) => x.val.includes(`data-c="${c.id}"`)), at = b?.id || c.spot?.b;
  const q = [...(b?.val || '').matchAll(new RegExp(`<span data-c="${c.id}">(.*?)</span>`, 'g'))].map((m) => m[1]).join('');
  return { at, head: `(${c.id}) ${d.title} [${b?.id || (c.spot ? `${c.spot.b}（対象の文章は削除済み）` : '本文から消えた箇所')}]「${plainOf(q)}」${c.resolved ? '解決済み' : ''}` };
}
const talk = (c) => [c, ...(c.replies || [])];
// 字数（半角は 0.5 字）。コメントと返信は LIMIT 字まで、一覧に出すのも LIMIT 字まで
const width = (ch) => (/[\u0020-\u024f\uff61-\uff9f]/.test(ch) ? 0.5 : 1);
const size = (s) => Math.ceil([...s].reduce((n, ch) => n + width(ch), 0));
function cut(s) {
  let n = 0;
  const end = [...s].findIndex((ch) => (n += width(ch)) > LIMIT);
  return end < 0 ? s : `${[...s].slice(0, end).join('')}…（全 ${size(s)} 字）`;
}
// 投稿者名。AI の会話（セッション）ごとに AI #1、AI #2… と番号を付ける。会話の ID が環境変数にあれば、それで見分ける（記録するのは、元に戻せない短い符号だけ）
const SESSION = ['CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID', ...Object.keys(process.env).filter((k) => /^(CLAUDE|CODEX|GEMINI|ANTIGRAVITY|CURSOR|COPILOT|WINDSURF)\w*_(SESSION|THREAD|CONVERSATION)_ID$/.test(k)).sort()].map((k) => process.env[k]).find(Boolean);
const BY = SESSION && createHash('sha256').update(SESSION).digest('hex').slice(0, 10);
const posts = () => docs.flatMap((d) => comments(d).flatMap(talk));
const noOf = (m) => Number(/^AI #(\d+)(?:（|$)/.exec(m.author)?.[1] || 0);
const whoIs = (m) => `${nameOf(m)}${BY && m.by === BY ? '（この会話）' : ''}`;
const UNKNOWN = 'モデル不明';
async function takeMe() {
  const opt = (k) => { const i = args.indexOf(k); return i < 0 ? '' : args.splice(i, 2)[1]?.trim() || '?'; };
  const want = opt('--as'), said = opt('--model'), all = posts(), next = Math.max(0, ...all.map(noOf)) + 1, no = Number(want.replace(/^#/, ''));
  const me = BY ? { author: all.find((m) => m.by === BY && noOf(m))?.author || `AI #${next}`, by: BY }
    : want === 'new' ? { author: `AI #${next}`, fresh: next }
      : no && all.some((m) => noOf(m) === no && !m.by) ? { author: `AI #${no}` } : null;
  if (me) {
    if (said === '?' || said.startsWith('--') || said.length > 60 || /[\r\n]/.test(said)) fail('投稿していません。--model には、モデル名を 60 文字以内で指定してください');
    // AI のアプリの記録にあるモデル名を優先する。取得できないときだけ AI の申告を使い、2 回目からは、同じ会話の直前の投稿と同じにする（「不明」は引き継がない）
    me.model = await modelOf(SESSION) || (said === '不明' ? UNKNOWN : said) || (me.fresh ? '' : all.filter((m) => m.author === me.author && m.by === me.by && m.model && m.model !== UNKNOWN).sort((a, b) => (a.at < b.at ? 1 : -1))[0]?.model);
    if (me.model) return me;
    fail(`投稿していません。モデル名を自動で取得できないため、末尾にモデル名を付けて、もう一度実行してください（次からは自動で付く）。
  --model "<モデル名>"　例："Claude Opus 5.6"。ローカルのモデルなら量子化も："Qwen3 32B Q4_K_M"
システムの指示や設定に書かれた、自分のモデル名を書いてください。推測では書かず、どこにも無いときだけ --model 不明`);
  }
  return fail(`投稿していません。${want ? `「--as ${want}」は使えません。` : ''}どの会話からの投稿かを区別するため、末尾に番号を付けて、もう一度実行してください。
  この会話で初めての投稿：--as new --model "<モデル名>"（番号が決まり、表示される。ローカルのモデルなら量子化も書く。分からなければ 不明）
  2 回目から：--as <この会話で表示された番号>
ほかの会話の番号は使わないでください。`);
}
const told = (me) => `（投稿者名：${nameOf(me)}${me.fresh ? `。この会話の次の投稿からは、末尾に --as ${me.fresh} を付けてください` : ''}）`;
// 長いコメントを止める。返信を分けて書いても、直前に同じ会話が続けて書いた分（10 分以内）は合計で数える
function checkSize(text, max, me, before = []) {
  const k = before.findLastIndex((m) => m.author !== me.author || Date.now() - Date.parse(m.at) > 6e5), run = before.slice(k + 1).reduce((n, m) => n + size(m.text), 0), n = size(text) + run;
  if (n <= max) return;
  fail(`投稿していません。${n} 字あり、上限の ${max} 字を超えています${run ? `（直前に続けて書いた ${run} 字を含む）` : ''}。
要点だけに短くしてください。分けて投稿しないでください。
どうしても短くできないときは、ユーザーに「理由」と「必要な字数」を伝えて許可を求め、認められたら末尾に --max <認められた字数> を付けて実行してください。許可なしに --max を使わないでください。`);
}
function takeMax() {
  const i = args.indexOf('--max');
  if (i < 0) return LIMIT;
  const [, v] = args.splice(i, 2);
  return /^[1-9]\d*$/.test(v) ? Number(v) : fail('--max には字数を指定してください');
}

const run = {
  outline() {
    console.log(`レイアウトレベル：${levels.map((l) => `${l.name} = <${tagOfLevel(l.id)}${tagOfLevel(l.id) === 'h5' ? ` data-lv="${l.id}"` : ''}>`).join('、')}`);
    for (const d of docs) {
      console.log(`■ ${d.title}（${d.file}、${d.blocks.length} ブロック、量 ${unitsOf(d.blocks.map((b) => plainOf(b.val)).join('\n'))}）`);
      d.blocks.forEach((b, i) => {
        if (depth(b) === null) return;
        let n = 0;
        for (let k = i + 1; k < d.blocks.length && depth(d.blocks[k]) === null; k++) n += unitsOf(plainOf(d.blocks[k].val));
        console.log(`${'  '.repeat(depth(b) + 1)}[${b.id}] ${plainOf(b.val) || '（空）'}　${levels[depth(b)]?.name || '見出し'}、量 ${n}`);
      });
    }
  },
  read() { console.log(section(args[0]).map((x) => x.val).join('\n')); },
  find() {
    const q = args.join(' ').toLowerCase();
    if (!q) fail(USAGE);
    for (const d of docs) for (const b of d.blocks) { const t = plainOf(b.val), k = t.toLowerCase().indexOf(q); if (k >= 0) console.log(`[${b.id}] ${d.title}：…${t.slice(Math.max(0, k - 40), k + q.length + 60)}…`); }
  },
  set() {
    const { d, i, b } = locate(args[0]);
    if (['table', 'div', 'hr'].includes(b.tag)) fail('表・文献リスト・改ページは、アプリの画面で編集してください');
    let html = stdin().replace(/\n/g, ' ');
    const m = html.match(/^<(p|h[1-5])\b[^>]*>(.*)<\/\1>$/);
    if (m) [, , html] = m;
    check(html);
    const lost = marksIn(b.val).filter((x) => !marksIn(html).includes(x));
    d.blocks[i].val = b.val.replace(/^(<[^>]+>).*(<\/\w+>)$/, (_, a, z) => a + html + z);
    write(d);
    console.log(`変更：[${b.id}]${lost.length ? `\n注意：次の印が無くなりました（refs = 引用、c = コメント、l = 紐付け）：${lost.join('、')}` : ''}`);
  },
  insert() {
    const { d, i } = locate(args[0]);
    const add = stdin().split('\n').filter(Boolean).map((line) => {
      const m = line.match(/^<(p|h[1-5])\b([^>]*)>(.*)<\/\1>$/), tag = m ? m[1] : 'p', id = newId(), lv = tag === 'h5' ? m[2].match(/\sdata-lv="([\w-]+)"/)?.[1] : null;
      if (tag === 'h5' && !levels.some((l) => l.id === lv)) fail('<h5> には、doc outline に出る data-lv が必要です');
      return { id, tag, val: `<${tag} id="${id}"${lv ? ` data-lv="${lv}"` : ''}>${check(m ? m[3] : line)}</${tag}>` };
    });
    d.blocks.splice(i + 1, 0, ...add);
    write(d);
    console.log(`追加：${add.map((b) => `[${b.id}]`).join(' ')}`);
  },
  rm() { const { d, i } = locate(args[0]); d.blocks.splice(i, 1); write(d); console.log('削除'); },
  comments() {
    const id = args.find((a) => a !== 'all'), only = id && new Set(section(id).map((b) => b.id));
    let n = 0;
    for (const d of docs) for (const c of comments(d)) {
      const { at, head } = headOf(d, c), all = talk(c), m = all.at(-1);
      if ((c.resolved && !args.includes('all')) || (only && !only.has(at))) continue;
      n++;
      console.log(`${head}\n  ${all.length}/${all.length} ${whoIs(m)}：${cut(m.text)}`);
    }
    console.log(n ? '\n「3/3」は、3 件のやりとりの 3 件目（最新）。続きや前のやりとりは doc thread <コメントの id> [範囲]' : 'コメントなし');
  },
  thread() {
    const [cid, want = ''] = args;
    if (!cid) fail(USAGE);
    for (const d of docs) {
      const c = comments(d).find((x) => x.id === cid);
      if (!c) continue;
      const all = talk(c), n = all.length, m = want.match(/^(\d+)(?:-(\d+))?$/);
      if (want && want !== 'all' && !m) fail('範囲は、3、1-3、all のどれかで指定してください');
      const a = want === 'all' ? 1 : m ? Number(m[1]) : n, z = want === 'all' ? n : m ? Math.min(Number(m[2] ?? m[1]), n) : n;
      if (a < 1 || a > z) fail(`このコメントのやりとりは ${n} 件です（1〜${n} で指定）`);
      console.log(`${headOf(d, c).head}\n${all.slice(a - 1, z).map((x, i) => `  ${a + i}/${n} ${whoIs(x)}（${(x.at || '').slice(0, 10)}）：${x.text}`).join('\n')}`);
      if (a > 1) console.log(`\n1 つ前：doc thread ${cid} ${a - 1}${a > 2 ? `　最初：doc thread ${cid} 1` : ''}`);
      return;
    }
    fail('そのコメントは見つかりません');
  },
  async comment() {
    const max = takeMax(), me = await takeMe(), [id, quote, text] = args, { d, i, b } = locate(id);
    if (!text) fail(USAGE);
    checkSize(text, max, me);
    const cid = newId('c'), val = markQuote(b.val, quote, cid);
    if (!val) fail('対象の語句が、この段落の中に見つかりません。本文にあるとおりに書いてください（引用番号は含めない）');
    d.blocks[i].val = val;
    write(d);
    saveComments(d, [...comments(d), { id: cid, author: me.author, by: me.by, model: me.model, at: new Date().toISOString(), text, replies: [] }]);
    console.log(`コメント追加：(${cid})${told(me)}`);
  },
  async reply() {
    const max = takeMax(), me = await takeMe(), [cid, text] = args;
    if (!text) fail(USAGE);
    for (const d of docs) {
      const list = comments(d), c = list.find((x) => x.id === cid);
      if (!c) continue;
      checkSize(text, max, me, talk(c));
      (c.replies ||= []).push({ id: newId('c'), author: me.author, by: me.by, model: me.model, at: new Date().toISOString(), text });
      saveComments(d, list);
      console.log(`返信追加${told(me)}`);
      return;
    }
    fail('そのコメントは見つかりません');
  },
  refs() {
    const sub = args[0];
    if (!sub) { console.log(formatRefsLocal(meta, { cwd: START_CWD, projectDir: process.cwd() })); return; }
    if (sub === 'set') {
      const [rid, raw] = args.slice(1);
      if (!rid || !raw) fail('資料の id とパスを指定してください：doc refs set <資料の id> "<パス>"');
      const r = (meta.refs || []).find((x) => x.id === rid);
      if (!r) fail(`資料「${rid}」が見つかりません。doc refs で id を確かめてください`);
      const cleaned = cleanPath(raw), full = path.isAbsolute(cleaned) ? cleaned : path.resolve(START_CWD, cleaned);
      r.paths = [...new Set([...(r.paths || []), ...(r.path ? [r.path] : []), full])];
      delete r.path;
      writeFileSync('project.json', `${JSON.stringify(meta, null, 1)}\n`);
      console.log(`登録：[${r.id}] ${r.name} → ${full}\n保存するには ${RUN} save を実行してください`);
      return;
    }
    if (sub === 'add-dir') {
      const raw = args[1];
      if (!raw) fail('フォルダパスを指定してください：doc refs add-dir "<フォルダ>"');
      const cleaned = cleanPath(raw), dirPath = path.isAbsolute(cleaned) ? cleaned : path.resolve(START_CWD, cleaned);
      meta.refDirs ||= [];
      const dup = meta.refDirs.find((d) => cleanPath(d.path) === dirPath);
      if (dup) { console.log(`すでに登録済み：[${dup.id}] ${dup.path}`); return; }
      const item = { id: newId('p'), path: dirPath };
      meta.refDirs.push(item);
      writeFileSync('project.json', `${JSON.stringify(meta, null, 1)}\n`);
      console.log(`登録：[${item.id}] ${item.path}\n保存するには ${RUN} save を実行してください`);
      return;
    }
    if (sub === 'rm-dir') {
      const target = cleanPath(args[1]);
      if (!target) fail('削除する id またはパスを指定してください：doc refs rm-dir <id または パス>');
      const before = (meta.refDirs || []).length;
      meta.refDirs = (meta.refDirs || []).filter((d) => d.id !== target && cleanPath(d.path) !== target);
      if (meta.refDirs.length === before) fail(`見つかりません：${target}`);
      if (!meta.refDirs.length) delete meta.refDirs;
      writeFileSync('project.json', `${JSON.stringify(meta, null, 1)}\n`);
      console.log('削除しました');
      return;
    }
    fail(USAGE);
  },
  async save() {
    const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    const ours = OURS.filter((p) => existsSync(p));
    if (!git('status', '--porcelain', '--', ...ours).trim()) { console.log('変更なし'); return; }
    const note = args.join(' ') || summary(), { name: me } = await login(), file = `points/${me}.json`;
    mkdirSync('points', { recursive: true });
    const days = parseJSON(existsSync(file) ? readFileSync(file, 'utf8') : '', {});
    writeFileSync(file, `${JSON.stringify(addDays(days, { [dayKey()]: { ai: 1 } }), null, 1)}\n`);
    const guides = guideFiles(meta.title || path.basename(process.cwd()), (p) => (existsSync(p) ? readFileSync(p, 'utf8') : undefined));
    for (const [p, t] of guides) writeFileSync(p, t);
    git('add', '--', ...new Set([...ours, 'points', ...guides.map(([p]) => p)]));
    let who = [];
    try { git('config', 'user.email'); } catch { who = ['-c', `user.name=${me}`, '-c', `user.email=${me}@users.noreply.github.com`]; } // git の名前が未設定の PC
    git(...who, 'commit', '-q', '-m', note);
    try { git(...who, ...AUTH, 'pull', '--rebase', '-q'); git(...AUTH, 'push', '-q'); } catch { fail('commit はしましたが、push できませんでした。git status で状態を確かめてください'); }
    console.log(`保存完了（${note}）`);
  },
};
if (!Object.hasOwn(run, cmd)) fail(USAGE);
await run[cmd]();
