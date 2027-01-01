// 会話の ID から、この PC にある AI のアプリの記録を探し、実際に使われているモデル名を返す（無ければ空）。
// 読むのはモデル名の項目だけ。会話の内容は、表示も保存も送信もしない
import { readdirSync, existsSync, openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const at = (...p) => path.join(homedir(), ...p);
const list = (d, o) => { try { return readdirSync(d, o); } catch { return []; } };

// claude-opus-5-6 → Claude Opus 5.6、gpt-6-astra → GPT 6 Astra
export const pretty = (id) => id.replace(/[-@]\d{8}$/, '').replace(/(\d)-(?=\d+(?:-|$))/g, '$1.').split('-').map((w) => (w === 'gpt' ? 'GPT' : w[0].toUpperCase() + w.slice(1))).join(' ');

// 大きい記録でも遅くならないように、末尾だけを読む
function tail(file, max = 4e6) {
  const f = openSync(file, 'r');
  try { const { size } = fstatSync(f), n = Math.min(size, max), b = Buffer.alloc(n); readSync(f, b, 0, n, size - n); return b.toString('utf8'); } finally { closeSync(f); }
}
const lastModel = (lines) => { const m = lines.flatMap((l) => l.match(/"model":"([A-Za-z][\w.@-]*)"/)?.[1] || []).at(-1); return m ? pretty(m) : ''; };

function claude(id) {
  const root = process.env.CLAUDE_CONFIG_DIR || at('.claude'), file = list(path.join(root, 'projects')).map((d) => path.join(root, 'projects', d, `${id}.jsonl`)).find((f) => existsSync(f));
  return file ? lastModel(tail(file).split('\n')) : '';
}
function codex(id) {
  const root = path.join(process.env.CODEX_HOME || at('.codex'), 'sessions'), f = list(root, { recursive: true }).find((x) => x.endsWith(`${id}.jsonl`));
  return f ? lastModel(tail(path.join(root, f)).split('\n').filter((l) => l.includes('"type":"turn_context"'))) : '';
}

// Antigravity の記録は SQLite の中の Protocol Buffers。応答ごとに、1 の中の 19 がモデルの ID、21 が表示名
function fields(b) {
  const out = new Map();
  let i = 0;
  const num = () => { let r = 0, m = 1, x; do { x = b[i++]; r += (x & 127) * m; m *= 128; } while (x & 128 && i < b.length); return r; };
  while (i < b.length) {
    const k = num(), w = k % 8;
    if (w === 0) num(); else if (w === 1) i += 8; else if (w === 5) i += 4;
    else if (w === 2) { const n = num(); out.set(Math.floor(k / 8), b.subarray(i, i + n)); i += n; } else break;
  }
  return out;
}
async function antigravity(id) {
  const file = ['antigravity', 'antigravity-ide'].map((d) => at('.gemini', d, 'conversations', `${id}.db`)).find((f) => existsSync(f));
  if (!file) return '';
  process.removeAllListeners('warning'); // node:sqlite の「試験的な機能」の表示を出さない
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = db.prepare('select data from gen_metadata order by idx desc limit 1').get(), f = row && fields(fields(Buffer.from(row.data)).get(1) || Buffer.alloc(0));
    const name = f?.get(21)?.toString() || '', key = f?.get(19)?.toString() || '';
    if (/\d/.test(name) || !key) return name;
    return `${pretty(key)}${name.match(/ \([^)]*\)$/)?.[0] || ''}`; // 表示名に版の番号が無いときは、ID から補う
  } finally { db.close(); }
}

export async function modelOf(id) {
  if (!/^[\w-]{1,80}$/.test(id || '')) return '';
  for (const f of [claude, codex, antigravity]) {
    try { const m = (await f(id)).trim(); if (m && m.length <= 60 && !/[\r\n]/.test(m)) return m; } catch { /* 記録の形が違うときは、AI に尋ねる */ }
  }
  return '';
}
