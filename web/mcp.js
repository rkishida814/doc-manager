// 外部 AI ツール向けのリモート MCP 連携ダイアログ
import { h, toast, guard, dialog } from './ui.js';

export async function openMcpDialog() {
  const r = await fetch('/api/mcp/token', { method: 'POST', headers: { 'X-Doc-Manager': '1' } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.message || 'MCP 接続情報の作成に失敗');
  const snippet = JSON.stringify({
    mcpServers: {
      'doc-manager': {
        url: d.url,
        headers: { Authorization: `Bearer ${d.token}` },
      },
    },
  }, null, 2);
  const copy = (label, text) => guard(async () => {
    await navigator.clipboard.writeText(text);
    toast(`${label}をコピー`);
  });
  await dialog('外部 AI 連携（リモート MCP）', (close) => [
    h('p.note', {}, 'Antigravity・Claude・Cursor などの MCP 設定に一度登録すると、API キーやリポジトリごとの権限追加なしで、全プロジェクト（まとめリポジトリ・個別リポジトリの両方）を AI から直接読み書きできます。'),
    h('label.field', {}, h('span', {}, 'MCP サーバー URL'),
      h('div.row', {}, h('input.grow', { type: 'text', value: d.url, readOnly: true }), h('button', { type: 'button', onclick: copy('URL ', d.url) }, 'コピー'))),
    h('label.field', {}, h('span', {}, '接続トークン（30 日間有効・サーバー非保存）'),
      h('div.row', {}, h('input.grow', { type: 'password', value: d.token, readOnly: true }), h('button', { type: 'button', onclick: copy('トークン', d.token) }, 'コピー'))),
    h('label.field', {}, h('span', {}, 'MCP 設定 JSON'),
      h('textarea', { rows: 8, value: snippet, readOnly: true, style: 'font-family:monospace;font-size:12px' }),
      h('small', {}, 'トークンには GitHub へのアクセス権が含まれます。他人に共有しないでください。')),
    h('div.actions', {},
      h('button', { type: 'button', onclick: copy('設定 JSON ', snippet) }, '設定 JSON をコピー'),
      h('button.main', { type: 'button', onclick: () => close() }, '閉じる')),
  ]);
}
