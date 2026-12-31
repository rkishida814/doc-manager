#!/usr/bin/env node
// AI（や人）がターミナルから原稿の一部だけを読み書きするための道具。プロジェクトのリポジトリを clone したフォルダで使う
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { splitBlocks, joinBlocks, plainOf, newId, toLines, parseJSON, LEVELS, LEVEL_NAMES, escapeHTML } from '../src/core/blocks.js';
import { unitsOf } from '../src/core/text.js';
import { addDays, dayKey } from '../src/core/points.js';

const USAGE = `使い方（プロジェクトのフォルダで実行）
  doc outline                             文書と見出しの一覧
  doc read <id>                           見出しの id ならその節、段落の id ならその段落
  doc find <語>                           語を含む段落
  doc set <id>            < 標準入力      段落の中身を置き換える
  doc insert <id>         < 標準入力      その後ろに足す（1 行 = 1 段落）
  doc rm <id>                             段落を消す
  doc comments [all]                      未解決の（all ならすべての）コメント
  doc comment <id> "<対象の語句>" "<コメント>"
  doc reply <コメントの id> "<返信>"
  doc save "<何をしたか>"                 commit と push`;

const fail = (m) => { console.error(m); process.exit(1); };
const [cmd, ...args] = process.argv.slice(2);
if (!cmd || cmd === 'help') { console.log(USAGE); process.exit(0); }
if (!existsSync('project.json')) fail('project.json がありません。プロジェクトのフォルダで実行してください');
const meta = JSON.parse(readFileSync('project.json', 'utf8'));
const docs = meta.docs.map((d) => {
  const file = `docs/${d.id}.html`;
  return { ...d, file, blocks: splitBlocks(existsSync(file) ? readFileSync(file, 'utf8') : '') };
});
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
const marksIn = (html) => [...html.matchAll(/data-(refs|c|l)="([^"]*)"/g)].map((m) => `${m[1]}=${m[2]}`);
const whoami = () => { try { return execFileSync('gh', ['api', 'user', '--jq', '.login'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return fail('GitHub のユーザー名が分かりません。gh auth login を実行してください'); } };
const comPath = (d) => `comments/${d.id}.json`;
const comments = (d) => parseJSON(existsSync(comPath(d)) ? readFileSync(comPath(d), 'utf8') : '', []);
const saveComments = (d, list) => { mkdirSync('comments', { recursive: true }); writeFileSync(comPath(d), toLines(list)); };

const run = {
  outline() {
    for (const d of docs) {
      console.log(`■ ${d.title}（${d.file}、${d.blocks.length} ブロック、量 ${unitsOf(d.blocks.map((b) => plainOf(b.val)).join('\n'))}）`);
      d.blocks.forEach((b, i) => {
        if (!(b.tag in LEVELS)) return;
        let n = 0;
        for (let k = i + 1; k < d.blocks.length && !(d.blocks[k].tag in LEVELS); k++) n += unitsOf(plainOf(d.blocks[k].val));
        console.log(`${'  '.repeat(LEVELS[b.tag] + 1)}[${b.id}] ${plainOf(b.val) || '（空）'}　${LEVEL_NAMES[LEVELS[b.tag]]}、量 ${n}`);
      });
    }
  },
  read() {
    const { d, i, b } = locate(args[0]);
    let end = i + 1;
    if (b.tag in LEVELS) while (end < d.blocks.length && !(d.blocks[end].tag in LEVELS && LEVELS[d.blocks[end].tag] <= LEVELS[b.tag])) end++;
    console.log(d.blocks.slice(i, end).map((x) => x.val).join('\n'));
  },
  find() {
    const q = args.join(' ').toLowerCase();
    if (!q) fail(USAGE);
    for (const d of docs) for (const b of d.blocks) { const t = plainOf(b.val), k = t.toLowerCase().indexOf(q); if (k >= 0) console.log(`[${b.id}] ${d.title}：…${t.slice(Math.max(0, k - 40), k + q.length + 60)}…`); }
  },
  set() {
    const { d, i, b } = locate(args[0]);
    if (b.tag === 'table' || b.tag === 'div') fail('表と文献リストは、アプリの画面で直してください');
    let html = stdin().replace(/\n/g, ' ');
    const m = html.match(/^<(p|h[1-4])\b[^>]*>(.*)<\/\1>$/);
    if (m) [, , html] = m;
    check(html);
    const lost = marksIn(b.val).filter((x) => !marksIn(html).includes(x));
    d.blocks[i].val = b.val.replace(/^(<[^>]+>).*(<\/\w+>)$/, (_, a, z) => a + html + z);
    write(d);
    console.log(`直しました：[${b.id}]${lost.length ? `\n注意：次の印が無くなりました（refs = 引用、c = コメント、l = 対応付け）：${lost.join('、')}` : ''}`);
  },
  insert() {
    const { d, i } = locate(args[0]);
    const add = stdin().split('\n').filter(Boolean).map((line) => {
      const m = line.match(/^<(p|h[1-4])\b[^>]*>(.*)<\/\1>$/), tag = m ? m[1] : 'p', id = newId();
      return { id, tag, val: `<${tag} id="${id}">${check(m ? m[2] : line)}</${tag}>` };
    });
    d.blocks.splice(i + 1, 0, ...add);
    write(d);
    console.log(`足しました：${add.map((b) => `[${b.id}]`).join(' ')}`);
  },
  rm() { const { d, i } = locate(args[0]); d.blocks.splice(i, 1); write(d); console.log('消しました'); },
  comments() {
    for (const d of docs) for (const c of comments(d)) {
      if (c.resolved && args[0] !== 'all') continue;
      const b = d.blocks.find((x) => x.val.includes(`data-c="${c.id}"`));
      const q = b?.val.match(new RegExp(`<span data-c="${c.id}">(.*?)</span>`));
      console.log(`(${c.id}) ${d.title} [${b?.id || '本文から消えた箇所'}]「${q ? plainOf(q[1]) : ''}」\n  ${c.author}：${c.text}${(c.replies || []).map((r) => `\n    ${r.author}：${r.text}`).join('')}`);
    }
  },
  comment() {
    const [id, quote, text] = args, { d, i, b } = locate(id);
    if (!text) fail(USAGE);
    const cid = newId('c'), q = escapeHTML(quote).replace(/&quot;/g, '"');
    // タグの中ではない所から、対象の語句を探す
    let done = false;
    const val = b.val.split(/(<[^>]*>)/).map((s) => { if (done || s.startsWith('<') || !q || !s.includes(q)) return s; done = true; return s.replace(q, () => `<span data-c="${cid}">${q}</span>`); }).join('');
    if (!done) fail('対象の語句が、この段落の中に（書式の切れ目をまたがずに）見つかりません');
    d.blocks[i].val = val;
    write(d);
    saveComments(d, [...comments(d), { id: cid, author: 'AI', at: new Date().toISOString(), text, replies: [] }]);
    console.log(`コメントしました：(${cid})`);
  },
  reply() {
    const [cid, text] = args;
    if (!text) fail(USAGE);
    for (const d of docs) {
      const list = comments(d), c = list.find((x) => x.id === cid);
      if (!c) continue;
      (c.replies ||= []).push({ id: newId('c'), author: 'AI', at: new Date().toISOString(), text });
      saveComments(d, list);
      console.log('返信しました');
      return;
    }
    fail('そのコメントは見つかりません');
  },
  save() {
    const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    const ours = ['project.json', 'library.json', 'docs', 'comments', 'points'].filter((p) => existsSync(p));
    if (!git('status', '--porcelain', '--', ...ours).trim()) { console.log('変更はありません'); return; }
    const me = whoami(), file = `points/${me}.json`;
    mkdirSync('points', { recursive: true });
    const days = parseJSON(existsSync(file) ? readFileSync(file, 'utf8') : '', {});
    writeFileSync(file, `${JSON.stringify(addDays(days, { [dayKey()]: { ai: 1 } }), null, 1)}\n`);
    git('add', '--', ...new Set([...ours, 'points']));
    git('commit', '-m', args.join(' ') || 'コメントはありません');
    try { git('pull', '--rebase'); git('push'); } catch { fail('commit はしましたが、push できませんでした。git status で状態を確かめてください'); }
    console.log('保存しました');
  },
};
if (!Object.hasOwn(run, cmd)) fail(USAGE);
run[cmd]();
