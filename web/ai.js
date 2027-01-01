// アプリ内蔵の AI レビュー・コメント返信と、リモート MCP 連携の UI・通信
import { h, toast, guard, dialog } from './ui.js';

const KEY = 'dm_ai';
const PROVIDERS = [
  ['gemini', 'Gemini（Google）'],
  ['openai', 'OpenAI / ローカル互換'],
  ['anthropic', 'Claude（Anthropic）'],
];
const DEFAULTS = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-4-20250514',
};

let statusCache = null;

export function loadAiConfig() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}

export function saveAiConfig(cfg) {
  localStorage.setItem(KEY, JSON.stringify(cfg));
}

export async function getAiStatus(refresh = false) {
  if (statusCache && !refresh) return statusCache;
  try {
    const r = await fetch('/api/ai/status');
    if (r.ok) { statusCache = await r.json(); return statusCache; }
  } catch { /* オフライン・テスト時は既定値 */ }
  return { available: false, provider: '', model: '', defaults: DEFAULTS, local: false };
}

export async function openAiSettings() {
  const cur = loadAiConfig(), st = await getAiStatus(true);
  const saved = await dialog('AI 設定（アプリ内蔵レビュー・返信）', (close) => {
    const prov = h('select', { 'aria-label': 'プロバイダー' },
      PROVIDERS.map(([v, t]) => h('option', { value: v, selected: v === (cur.provider || st.provider || 'gemini') }, t)));
    const model = h('input', { type: 'text', value: cur.model || '', placeholder: (st.defaults || DEFAULTS)[prov.value] || '', 'aria-label': 'モデル名' });
    const apiKey = h('input', { type: 'password', value: cur.apiKey || '', placeholder: st.available ? '空欄ならサーバー既定を使用' : 'API キーを入力', 'aria-label': 'API キー', autocomplete: 'off' });
    const baseUrl = h('input', { type: 'text', value: cur.baseUrl || '', placeholder: 'http://localhost:11434/v1（Ollama など・任意）', 'aria-label': 'ローカル接続先 URL' });
    const customPrompt = h('textarea', { rows: 3, value: cur.customPrompt || '', placeholder: '例：英語論文の表現と論理の飛躍を優先して指摘してください（任意）', 'aria-label': '追加の指示' });
    prov.addEventListener('change', () => { model.placeholder = (st.defaults || DEFAULTS)[prov.value] || ''; });
    return h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const next = {
          provider: prov.value,
          model: model.value.trim(),
          apiKey: apiKey.value.trim(),
          baseUrl: st.local ? baseUrl.value.trim() : '',
          customPrompt: customPrompt.value.trim(),
        };
        saveAiConfig(next);
        close(next);
      },
    },
    st.available && h('p.note', {}, `サーバー既定の AI（${st.provider} / ${st.model}）が利用可能です。API キー空欄のまま使えます。`),
    h('label.field', {}, h('span', {}, 'プロバイダー'), prov),
    h('label.field', {}, h('span', {}, 'モデル名（空欄なら既定）'), model),
    h('label.field', {}, h('span', {}, 'API キー'), apiKey, h('small', {}, 'このブラウザの localStorage のみに保存。サーバーには保存しません。')),
    st.local && h('label.field', {}, h('span', {}, 'ローカル接続先 URL（任意）'), baseUrl, h('small', {}, 'ローカル起動時のみ localhost / 127.0.0.1 の OpenAI 互換 API に接続可能。')),
    h('label.field', {}, h('span', {}, '追加の指示（任意）'), customPrompt),
    h('div.actions', {},
      cur.apiKey && h('button', { type: 'button', style: 'margin-right:auto', onclick: () => { apiKey.value = ''; } }, 'キーを消去'),
      h('button', { type: 'button', onclick: () => close(null) }, 'キャンセル'),
      h('button.main', { type: 'submit' }, '保存')));
  });
  if (saved) toast('AI 設定を保存');
  return saved;
}

export async function requestAi({ action, context }) {
  let cfg = loadAiConfig();
  const st = await getAiStatus();
  if (!cfg.apiKey && !cfg.baseUrl && !st.available) {
    const set = await openAiSettings();
    if (!set) return null;
    cfg = set;
  }
  const r = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Doc-Manager': '1' },
    body: JSON.stringify({
      action,
      provider: cfg.provider || st.provider || 'gemini',
      model: cfg.model || '',
      apiKey: cfg.apiKey || '',
      baseUrl: cfg.baseUrl || '',
      customPrompt: cfg.customPrompt || '',
      context,
    }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.message || `AI の呼び出しに失敗（${r.status}）`);
  return d;
}

// プロジェクト内の既存コメントと整合する投稿者名（AI #1、AI #2…）を割り当てる
export function aiAuthorFor(project, model, provider) {
  const all = [...project.comments.values()].flatMap((l) => l.flatMap((c) => [c, ...(c.replies || [])]));
  const by = `web:${provider}:${model}`;
  const noOf = (m) => Number(/^AI #(\d+)(?:（|$)/.exec(m?.author || '')?.[1] || 0);
  const same = all.find((m) => m.by === by && noOf(m));
  const next = Math.max(0, ...all.map(noOf)) + 1;
  return { author: same?.author || `AI #${next}`, by, model };
}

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
    h('p.note', {}, 'Claude・Antigravity・Cursor などの MCP 設定に一度登録すると、リポジトリごとの権限追加なしで全プロジェクト（まとめリポジトリ・個別リポジトリの両方）を AI から直接読み書きできます。'),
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
