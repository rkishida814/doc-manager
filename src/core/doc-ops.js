// 原稿の読み書き・コメント処理の共通ロジック（bin/doc.js・MCP サーバー・アプリ内 AI で共有）
import { createHash } from 'node:crypto';
import { splitBlocks, joinBlocks, plainOf, newId, toLines, parseJSON, levelsOf, levelOfBlock, tagOfLevel, depthOf, unescapeHTML, nameOf } from './blocks.js';
import { unitsOf } from './text.js';
import { LIMIT } from './guide.js';

const OK_TAG = /^(b|i|u|s|sub|sup|br|cite|span)$/;
const OK_ATTR = /^(\s+data-(refs|c|l|font|pt|color)="[^"<>]*")*\s*\/?$/;

// 使える書式だけかどうかと、閉じ忘れを確かめる
export function checkHtml(html) {
  const stack = [];
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [, end, name, attrs] = m;
    if (!OK_TAG.test(name)) throw new Error(`<${name}> は使えません（使えるもの：b i u s sub sup br cite span）`);
    if (attrs && !OK_ATTR.test(attrs)) throw new Error(`使えない属性があります：<${name}${attrs}>`);
    if (name === 'br') continue;
    if (!end) stack.push(name);
    else if (stack.pop() !== name) throw new Error(`タグの閉じ方が合いません：</${name}>`);
  }
  if (stack.length) throw new Error(`閉じていないタグがあります：<${stack.pop()}>`);
  if (/<(?!\/?[a-zA-Z])/.test(html)) throw new Error('「<」は &lt; と書いてください');
  return html;
}

// 対象の語句にコメントの印を付ける。書式の切れ目をまたぐときは、切れ目ごとに同じ印を付ける
const fold = (s) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\u00a0/g, ' ');
export function markQuote(html, quote, cid) {
  const parts = html.split(/(<[^>]*>)/), at = []; // 奇数番目がタグ
  let text = '';
  parts.forEach((s, k) => {
    if (k % 2 === 0) {
      for (const m of s.matchAll(/&(?:amp|lt|gt|quot|nbsp|#39);|[^]/g)) {
        at.push([k, m.index, m.index + m[0].length]);
        text += unescapeHTML(m[0]);
      }
    }
  });
  const i = quote ? fold(text).indexOf(fold(quote)) : -1;
  if (i < 0) return null;
  const span = new Map();
  for (const [k, a, z] of at.slice(i, i + quote.length)) span.set(k, [span.get(k)?.[0] ?? a, z]);
  for (const [k, [a, z]] of span) parts[k] = `${parts[k].slice(0, a)}<span data-c="${cid}">${parts[k].slice(a, z)}</span>${parts[k].slice(z)}`;
  return parts.join('');
}

export const marksIn = (html) => [...html.matchAll(/data-(refs|c|l)="([^"]*)"/g)].map((m) => `${m[1]}=${m[2]}`);

// 字数（半角は 0.5 字）
const width = (ch) => (/[\u0020-\u024f\uff61-\uff9f]/.test(ch) ? 0.5 : 1);
export const sizeOf = (s) => Math.ceil([...String(s || '')].reduce((n, ch) => n + width(ch), 0));
export function cutText(s, limit = LIMIT) {
  let n = 0;
  const end = [...s].findIndex((ch) => (n += width(ch)) > limit);
  return end < 0 ? s : `${[...s].slice(0, end).join('')}…（全 ${sizeOf(s)} 字）`;
}

export const talkOf = (c) => [c, ...(c.replies || [])];
export const aiNumberOf = (m) => Number(/^AI #(\d+)(?:（|$)/.exec(m?.author || '')?.[1] || 0);
export const hashSession = (s) => (s ? createHash('sha256').update(String(s)).digest('hex').slice(0, 10) : undefined);

// プロジェクトのファイル Map から操作しやすい構造を作る
export function loadProjectState(files) {
  const meta = parseJSON(files.get('project.json'), {});
  meta.docs ||= [];
  const docs = meta.docs.map((d) => {
    const file = `docs/${d.id}.html`;
    return {
      ...d,
      file,
      comFile: `comments/${d.id}.json`,
      blocks: splitBlocks(files.get(file) || ''),
      comments: parseJSON(files.get(`comments/${d.id}.json`), []),
    };
  });
  const levels = levelsOf(meta, docs.map((d) => d.blocks.map((b) => b.val).join('\n')));
  const depth = (b) => { const lv = levelOfBlock(b); return lv === null ? null : depthOf(levels, lv); };
  return { meta, docs, levels, depth };
}

export function locateBlock(state, id) {
  for (const d of state.docs) {
    const i = d.blocks.findIndex((b) => b.id === id);
    if (i >= 0) return { d, i, b: d.blocks[i] };
  }
  throw new Error(`id「${id}」が見つかりません。outline か find で確かめてください`);
}

export function sectionOf(state, id) {
  const { d, i, b } = locateBlock(state, id);
  let end = i + 1;
  if (state.depth(b) !== null) {
    while (end < d.blocks.length && !(state.depth(d.blocks[end]) !== null && state.depth(d.blocks[end]) <= state.depth(b))) end++;
  }
  return d.blocks.slice(i, end);
}

export function headOfComment(d, c) {
  const b = d.blocks.find((x) => x.val.includes(`data-c="${c.id}"`)), at = b?.id || c.spot?.b;
  const q = [...(b?.val || '').matchAll(new RegExp(`<span data-c="${c.id}">(.*?)</span>`, 'g'))].map((m) => m[1]).join('');
  return { at, quote: plainOf(q), head: `(${c.id}) ${d.title} [${b?.id || (c.spot ? `${c.spot.b}（対象の文章は削除済み）` : '本文から消えた箇所')}]「${plainOf(q)}」${c.resolved ? '解決済み' : ''}` };
}

export function formatOutline(state) {
  const lines = [`レイアウトレベル：${state.levels.map((l) => `${l.name} = <${tagOfLevel(l.id)}${tagOfLevel(l.id) === 'h5' ? ` data-lv="${l.id}"` : ''}>`).join('、')}`];
  for (const d of state.docs) {
    lines.push(`■ ${d.title}（${d.file}、${d.blocks.length} ブロック、量 ${unitsOf(d.blocks.map((b) => plainOf(b.val)).join('\n'))}）`);
    d.blocks.forEach((b, i) => {
      const dep = state.depth(b);
      if (dep === null) return;
      let n = 0;
      for (let k = i + 1; k < d.blocks.length && state.depth(d.blocks[k]) === null; k++) n += unitsOf(plainOf(d.blocks[k].val));
      lines.push(`${'  '.repeat(dep + 1)}[${b.id}] ${plainOf(b.val) || '（空）'}　${state.levels[dep]?.name || '見出し'}、量 ${n}`);
    });
  }
  return lines.join('\n');
}

export function formatFind(state, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) throw new Error('検索語を指定してください');
  const lines = [];
  for (const d of state.docs) {
    for (const b of d.blocks) {
      const t = plainOf(b.val), k = t.toLowerCase().indexOf(q);
      if (k >= 0) lines.push(`[${b.id}] ${d.title}：…${t.slice(Math.max(0, k - 40), k + q.length + 60)}…`);
    }
  }
  return lines.length ? lines.join('\n') : '該当なし';
}

export function formatComments(state, { id = '', all = false, by = '' } = {}) {
  const only = id ? new Set(sectionOf(state, id).map((b) => b.id)) : null;
  const whoIs = (m) => `${nameOf(m)}${by && m.by === by ? '（この会話）' : ''}`;
  const out = [];
  for (const d of state.docs) {
    for (const c of d.comments) {
      const { at, head } = headOfComment(d, c), list = talkOf(c), m = list.at(-1);
      if ((c.resolved && !all) || (only && !only.has(at))) continue;
      out.push(`${head}\n  ${list.length}/${list.length} ${whoIs(m)}：${cutText(m.text)}`);
    }
  }
  if (!out.length) return 'コメントなし';
  out.push('\n「3/3」は、3 件のやりとりの 3 件目（最新）。続きや前のやりとりは thread で範囲を指定してください');
  return out.join('\n');
}

export function formatThread(state, cid, range = '', by = '') {
  const whoIs = (m) => `${nameOf(m)}${by && m.by === by ? '（この会話）' : ''}`;
  for (const d of state.docs) {
    const c = d.comments.find((x) => x.id === cid);
    if (!c) continue;
    const all = talkOf(c), n = all.length, want = String(range || '').trim();
    const m = want.match(/^(\d+)(?:-(\d+))?$/);
    if (want && want !== 'all' && !m) throw new Error('範囲は、3、1-3、all のどれかで指定してください');
    const a = want === 'all' ? 1 : m ? Number(m[1]) : n;
    const z = want === 'all' ? n : m ? Math.min(Number(m[2] ?? m[1]), n) : n;
    if (a < 1 || a > z) throw new Error(`このコメントのやりとりは ${n} 件です（1〜${n} で指定）`);
    const lines = [
      headOfComment(d, c).head,
      ...all.slice(a - 1, z).map((x, i) => `  ${a + i}/${n} ${whoIs(x)}（${(x.at || '').slice(0, 10)}）：${x.text}`),
    ];
    if (a > 1) lines.push(`\n1 つ前：range="${a - 1}"${a > 2 ? `　最初：range="1"` : ''}`);
    return lines.join('\n');
  }
  throw new Error('そのコメントは見つかりません');
}

export function resolveAiIdentity(state, { session = '', model = '' } = {}) {
  const all = state.docs.flatMap((d) => d.comments.flatMap(talkOf));
  const next = Math.max(0, ...all.map(aiNumberOf)) + 1;
  const by = hashSession(session || `mcp:${model || 'default'}`);
  const prev = all.find((m) => m.by === by && aiNumberOf(m));
  const cleanModel = String(model || '').trim();
  if (cleanModel.length > 60 || /[\r\n]/.test(cleanModel)) throw new Error('model は 60 文字以内で指定してください');
  return { author: prev?.author || `AI #${next}`, by, model: cleanModel || prev?.model || 'AI' };
}

export function checkCommentSize(text, max = LIMIT, me = {}, before = []) {
  const k = before.findLastIndex((m) => m.author !== me.author || Date.now() - Date.parse(m.at) > 6e5);
  const run = before.slice(k + 1).reduce((n, m) => n + sizeOf(m.text), 0);
  const n = sizeOf(text) + run;
  if (n <= max) return;
  throw new Error(`投稿していません。${n} 字あり、上限の ${max} 字を超えています${run ? `（直前に続けて書いた ${run} 字を含む）` : ''}。要点だけに短くするか、ユーザーの許可を得て max を指定してください。`);
}

export function applyAddComment(state, { blockId, quote, text, model, session, max = LIMIT }) {
  const { d, i, b } = locateBlock(state, blockId);
  const clean = String(text || '').trim();
  if (!clean) throw new Error('コメント本文を指定してください');
  const me = resolveAiIdentity(state, { session, model });
  checkCommentSize(clean, max, me);
  const cid = newId('c'), val = markQuote(b.val, quote, cid);
  if (!val) throw new Error('対象の語句が、この段落の中に見つかりません。本文にあるとおりに書いてください（引用番号は含めない）');
  d.blocks[i].val = val;
  d.comments.push({ id: cid, author: me.author, by: me.by, model: me.model, at: new Date().toISOString(), text: clean, replies: [] });
  return { cid, me, changes: new Map([[d.file, joinBlocks(d.blocks)], [d.comFile, toLines(d.comments)]]) };
}

export function applyAddReply(state, { commentId, text, model, session, max = LIMIT }) {
  const clean = String(text || '').trim();
  if (!clean) throw new Error('返信本文を指定してください');
  const me = resolveAiIdentity(state, { session, model });
  for (const d of state.docs) {
    const c = d.comments.find((x) => x.id === commentId);
    if (!c) continue;
    checkCommentSize(clean, max, me, talkOf(c));
    (c.replies ||= []).push({ id: newId('c'), author: me.author, by: me.by, model: me.model, at: new Date().toISOString(), text: clean });
    return { me, changes: new Map([[d.comFile, toLines(d.comments)]]) };
  }
  throw new Error('そのコメントは見つかりません');
}

export function applySetBlock(state, { blockId, html }) {
  const { d, i, b } = locateBlock(state, blockId);
  if (['table', 'div', 'hr'].includes(b.tag)) throw new Error('表・文献リスト・改ページは、アプリの画面で編集してください');
  let body = String(html || '').replace(/\s*\r?\n\s*/g, ' ').trim();
  const m = body.match(/^<(p|h[1-5])\b[^>]*>(.*)<\/\1>$/);
  if (m) [, , body] = m;
  checkHtml(body);
  const lost = marksIn(b.val).filter((x) => !marksIn(body).includes(x));
  d.blocks[i].val = b.val.replace(/^(<[^>]+>).*(<\/\w+>)$/, (_, a, z) => a + body + z);
  return { id: b.id, lost, changes: new Map([[d.file, joinBlocks(d.blocks)]]) };
}

export function applyInsertBlocks(state, { afterId, lines }) {
  const { d, i } = locateBlock(state, afterId);
  const items = (Array.isArray(lines) ? lines : String(lines || '').split('\n')).map((l) => l.trim()).filter(Boolean);
  if (!items.length) throw new Error('追加する段落を指定してください');
  const add = items.map((line) => {
    const m = line.match(/^<(p|h[1-5])\b([^>]*)>(.*)<\/\1>$/);
    const tag = m ? m[1] : 'p', id = newId(), lv = tag === 'h5' ? m[2].match(/\sdata-lv="([\w-]+)"/)?.[1] : null;
    if (tag === 'h5' && !state.levels.some((l) => l.id === lv)) throw new Error('<h5> には、outline に出る data-lv が必要です');
    return { id, tag, val: `<${tag} id="${id}"${lv ? ` data-lv="${lv}"` : ''}>${checkHtml(m ? m[3] : line)}</${tag}>` };
  });
  d.blocks.splice(i + 1, 0, ...add);
  return { ids: add.map((b) => b.id), changes: new Map([[d.file, joinBlocks(d.blocks)]]) };
}

export function applyDeleteBlock(state, { blockId }) {
  const { d, i } = locateBlock(state, blockId);
  d.blocks.splice(i, 1);
  return { changes: new Map([[d.file, joinBlocks(d.blocks)]]) };
}
