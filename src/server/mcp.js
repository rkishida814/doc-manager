// リモート MCP サーバー（Streamable HTTP / JSON-RPC 2.0）。サーバーは文章も鍵も保存しない
import { LIMIT } from '../core/guide.js';
import { nameOf } from '../core/blocks.js';
import {
  loadProjectState, sectionOf, formatOutline, formatFind, formatComments, formatThread,
  applyAddComment, applyAddReply, applySetBlock, applyInsertBlocks, applyDeleteBlock, hashSession,
} from '../core/doc-ops.js';
import { listProjects, resolveProject, openProject, editProject } from './github.js';
import { formatRefsRemote } from '../core/refs.js';

export const MCP_PREFIX = 'dm_mcp_';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 日
const PROTOCOL = '2025-03-26';

export function makeMcpToken(seal, { token, login }) {
  return `${MCP_PREFIX}${seal(JSON.stringify({ t: token, u: login, at: Date.now() }))}`;
}

export function readMcpToken(open, authHeader) {
  const m = /^Bearer\s+(.+)$/i.exec(String(authHeader || '').trim());
  if (!m || !m[1].startsWith(MCP_PREFIX)) return null;
  const raw = open(m[1].slice(MCP_PREFIX.length));
  if (!raw) return null;
  try {
    const x = JSON.parse(raw);
    if (!x.t || !x.u || !x.at || Date.now() - x.at > TOKEN_TTL_MS) return null;
    return { token: x.t, login: x.u };
  } catch { return null; }
}

export const TOOLS = [
  {
    name: 'list_projects',
    description: 'doc-manager のプロジェクト一覧（個別リポジトリとまとめリポジトリ内のフォルダの両方）を返す',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'outline',
    description: 'プロジェクト内の文書と見出しの一覧（id・量・レイアウトレベル）を返す。全文を読まず、まずこれで構造を把握する',
    inputSchema: { type: 'object', required: ['project'], properties: { project: { type: 'string', description: 'プロジェクト名または ID（例：whisker-paper、owner/repo、owner/repo::slug）' } } },
  },
  {
    name: 'read',
    description: '見出しの id ならその節、段落の id ならその段落を読む',
    inputSchema: { type: 'object', required: ['project', 'id'], properties: { project: { type: 'string' }, id: { type: 'string', description: 'outline や find で得たブロック id' } } },
  },
  {
    name: 'find',
    description: '語句を含む段落を検索し、id と前後の文脈を返す',
    inputSchema: { type: 'object', required: ['project', 'query'], properties: { project: { type: 'string' }, query: { type: 'string' } } },
  },
  {
    name: 'refs',
    description: '参考資料の一覧（ファイル名・共有リンク URL）と、PC ごとに登録された参考資料フォルダのパスを返す',
    inputSchema: { type: 'object', required: ['project'], properties: { project: { type: 'string' } } },
  },
  {
    name: 'comments',
    description: '未解決のコメント一覧（各スレッド最新 1 件・200 字まで）を返す。id で節・段落を絞り込み可、all=true で解決済みも表示',
    inputSchema: {
      type: 'object', required: ['project'],
      properties: {
        project: { type: 'string' },
        id: { type: 'string', description: '節または段落の id（任意）' },
        all: { type: 'boolean', description: '解決済みも含める場合は true' },
        session: { type: 'string', description: 'この会話を識別する任意の文字列（任意）' },
      },
    },
  },
  {
    name: 'thread',
    description: 'コメントのやりとりを読む。range 省略時は最新 1 件全文、"1" や "1-3" や "all" で範囲指定',
    inputSchema: {
      type: 'object', required: ['project', 'comment_id'],
      properties: {
        project: { type: 'string' },
        comment_id: { type: 'string' },
        range: { type: 'string', description: '省略で最新のみ、"1"、"1-3"、"all" のいずれか' },
        session: { type: 'string' },
      },
    },
  },
  {
    name: 'comment',
    description: `段落内の語句にコメントを付けて保存する（1 件 ${LIMIT} 字まで。問題点と直し方だけを簡潔に書く）`,
    inputSchema: {
      type: 'object', required: ['project', 'block_id', 'quote', 'text', 'model'],
      properties: {
        project: { type: 'string' },
        block_id: { type: 'string', description: '対象の段落 id' },
        quote: { type: 'string', description: '段落内の対象語句（本文どおり、引用番号は含めない）' },
        text: { type: 'string', description: `コメント本文（${LIMIT} 字まで）` },
        model: { type: 'string', description: '使用している AI のモデル名' },
        session: { type: 'string', description: '会話ごとの識別子（同じ会話で同じ番号を維持するため）' },
        max: { type: 'integer', description: 'ユーザーが長文を明示的に許可した場合の上限字数' },
      },
    },
  },
  {
    name: 'reply',
    description: `既存コメントに返信を追加して保存する（1 件 ${LIMIT} 字まで）`,
    inputSchema: {
      type: 'object', required: ['project', 'comment_id', 'text', 'model'],
      properties: {
        project: { type: 'string' },
        comment_id: { type: 'string' },
        text: { type: 'string', description: `返信本文（${LIMIT} 字まで）` },
        model: { type: 'string', description: '使用している AI のモデル名' },
        session: { type: 'string' },
        max: { type: 'integer', description: 'ユーザーが長文を明示的に許可した場合の上限字数' },
      },
    },
  },
  {
    name: 'set_block',
    description: '段落の中身を置き換えて保存する（変更を依頼されたときのみ使用。data-refs/c/l などの印は残す）',
    inputSchema: { type: 'object', required: ['project', 'block_id', 'html'], properties: { project: { type: 'string' }, block_id: { type: 'string' }, html: { type: 'string' } } },
  },
  {
    name: 'insert_block',
    description: '指定ブロックの後ろに段落を追加して保存する',
    inputSchema: { type: 'object', required: ['project', 'after_id', 'lines'], properties: { project: { type: 'string' }, after_id: { type: 'string' }, lines: { type: 'string', description: '1 行 = 1 段落' } } },
  },
  {
    name: 'delete_block',
    description: '指定ブロックを削除して保存する',
    inputSchema: { type: 'object', required: ['project', 'block_id'], properties: { project: { type: 'string' }, block_id: { type: 'string' } } },
  },
];

async function callTool(auth, name, args = {}) {
  const { token, login } = auth;
  if (name === 'list_projects') {
    const list = await listProjects(token);
    if (!list.length) return 'プロジェクトなし';
    return list.map((x) => `${x.title}（${x.id}） [${x.mode === 'hub' ? 'フォルダ保存' : '個別リポジトリ'}]`).join('\n');
  }
  const target = await resolveProject(token, args.project);

  if (['outline', 'read', 'find', 'refs', 'comments', 'thread'].includes(name)) {
    const { files } = await openProject(token, target.id);
    const state = loadProjectState(files);
    if (name === 'outline') return `${target.title}（${target.id}）\n${formatOutline(state)}`;
    if (name === 'read') return sectionOf(state, args.id).map((b) => b.val).join('\n');
    if (name === 'find') return formatFind(state, args.query);
    if (name === 'refs') return formatRefsRemote(state.meta);
    if (name === 'comments') return formatComments(state, { id: args.id, all: Boolean(args.all), by: args.session ? hashSession(args.session) : '' });
    if (name === 'thread') return formatThread(state, args.comment_id, args.range, args.session ? hashSession(args.session) : '');
  }

  if (name === 'comment') {
    const r = await editProject(token, target.id, login, (files) => applyAddComment(loadProjectState(files), {
      blockId: args.block_id, quote: args.quote, text: args.text, model: args.model, session: args.session, max: args.max || LIMIT,
    }));
    return `コメント追加・保存完了：(${r.cid}) 投稿者名：${nameOf(r.me)}（${r.note}）`;
  }
  if (name === 'reply') {
    const r = await editProject(token, target.id, login, (files) => applyAddReply(loadProjectState(files), {
      commentId: args.comment_id, text: args.text, model: args.model, session: args.session, max: args.max || LIMIT,
    }));
    return `返信追加・保存完了：投稿者名：${nameOf(r.me)}（${r.note}）`;
  }
  if (name === 'set_block') {
    const r = await editProject(token, target.id, login, (files) => applySetBlock(loadProjectState(files), { blockId: args.block_id, html: args.html }));
    return `変更・保存完了：[${r.id}]（${r.note}）${r.lost.length ? `\n注意：次の印が無くなりました：${r.lost.join('、')}` : ''}`;
  }
  if (name === 'insert_block') {
    const r = await editProject(token, target.id, login, (files) => applyInsertBlocks(loadProjectState(files), { afterId: args.after_id, lines: args.lines }));
    return `追加・保存完了：${r.ids.map((id) => `[${id}]`).join(' ')}（${r.note}）`;
  }
  if (name === 'delete_block') {
    const r = await editProject(token, target.id, login, (files) => applyDeleteBlock(loadProjectState(files), { blockId: args.block_id }));
    return `削除・保存完了（${r.note}）`;
  }
  throw new Error(`未対応のツールです：${name}`);
}

const rpcOk = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

// JSON-RPC 2.0 リクエストを処理し、{ status, body } を返す（body が null なら 202 Accepted）
export async function processMcpMessage(auth, msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return { status: 400, body: rpcErr(msg?.id, -32600, 'Invalid Request') };
  }
  const { id, method, params } = msg;
  // 通知（id なし）は 202 で受理
  if (id === undefined) return { status: 202, body: null };

  if (method === 'initialize') {
    return {
      status: 200,
      body: rpcOk(id, {
        protocolVersion: params?.protocolVersion || PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: 'doc-manager', version: '0.1.0' },
        instructions: 'doc-manager の原稿を操作する MCP サーバーです。全文を読まず list_projects → outline → read / comments → thread の順に使い、comment / reply は 200 字以内で要点のみ記述してください。',
      }),
    };
  }
  if (method === 'ping') return { status: 200, body: rpcOk(id, {}) };
  if (method === 'tools/list') return { status: 200, body: rpcOk(id, { tools: TOOLS }) };
  if (method === 'tools/call') {
    const tool = params?.name;
    if (!tool || !TOOLS.some((t) => t.name === tool)) return { status: 200, body: rpcErr(id, -32602, `Unknown tool: ${tool}`) };
    try {
      const text = await callTool(auth, tool, params?.arguments || {});
      return { status: 200, body: rpcOk(id, { content: [{ type: 'text', text }] }) };
    } catch (e) {
      return { status: 200, body: rpcOk(id, { content: [{ type: 'text', text: e.message || String(e) }], isError: true }) };
    }
  }
  return { status: 200, body: rpcErr(id, -32601, `Method not found: ${method}`) };
}
