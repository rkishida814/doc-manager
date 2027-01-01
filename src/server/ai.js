// アプリ内蔵の AI レビュー・コメント返信の中継。サーバーは原稿も利用者の API キーも保存しない
import { LIMIT } from '../core/guide.js';

export const DEFAULTS = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-4-20250514',
};

// サーバーの環境変数に既定の AI キーが入っているかを調べる（キー自体は絶対に返さない）
export function serverAiConfig(env = process.env) {
  const explicit = (env.AI_PROVIDER || '').toLowerCase();
  const pick = (p, key) => (key ? { provider: p, apiKey: key, model: env.AI_MODEL || DEFAULTS[p], baseUrl: env.AI_BASE_URL || '' } : null);
  const byName = {
    gemini: pick('gemini', env.GEMINI_API_KEY),
    openai: pick('openai', env.OPENAI_API_KEY),
    anthropic: pick('anthropic', env.ANTHROPIC_API_KEY),
  };
  if (explicit && byName[explicit]) return byName[explicit];
  return byName.gemini || byName.openai || byName.anthropic || null;
}

export function serverAiInfo(env = process.env, local = false) {
  const cfg = serverAiConfig(env);
  return {
    available: Boolean(cfg),
    provider: cfg?.provider || '',
    model: cfg?.model || '',
    defaults: DEFAULTS,
    local,
  };
}

export function buildPrompts(action, context = {}, customPrompt = '') {
  const { title = '', docTitle = '', outline = '', paragraph = '', quote = '', thread = [] } = context;
  const baseRule = [
    'あなたは学術論文や専門文書の編集を支援する AI レビュアーです。',
    `回答は原則 ${LIMIT} 字以内（半角は 0.5 字）で、問題点・判断・具体的な直し方だけを簡潔に書いてください。`,
    '前置き・挨拶・褒め言葉・本文の長い引用や繰り返しは書かないでください。',
    'コメント本文のみをプレーンテキストで出力してください（見出し記号や「AIとして」などの名乗りは不要）。',
    customPrompt ? `追加の指示：${customPrompt}` : '',
  ].filter(Boolean).join('\n');

  if (action === 'reply') {
    const history = thread.map((m, i) => `${i + 1}. ${m.author}：${m.text}`).join('\n');
    const user = [
      title && `プロジェクト：${title}`,
      docTitle && `文書：${docTitle}`,
      outline && `目次：\n${outline}`,
      paragraph && `対象の段落：\n${paragraph}`,
      quote && `コメント対象語句：「${quote}」`,
      `これまでのやりとり：\n${history}`,
      '最新の投稿を踏まえて、簡潔に返信してください。',
    ].filter(Boolean).join('\n\n');
    return { system: baseRule, user };
  }

  const user = [
    title && `プロジェクト：${title}`,
    docTitle && `文書：${docTitle}`,
    outline && `目次：\n${outline}`,
    paragraph && `対象の段落：\n${paragraph}`,
    quote && `レビュー対象箇所：「${quote}」`,
    '対象箇所について、論理・表現・明確さ・整合性の観点から改善点があれば具体的に指摘してください。問題がなければその旨と根拠を簡潔に書いてください。',
  ].filter(Boolean).join('\n\n');
  return { system: baseRule, user };
}

export async function callAi(req, { env = process.env, allowCustomBaseUrl = false } = {}) {
  const srv = serverAiConfig(env);
  const provider = String(req.provider || srv?.provider || 'gemini').toLowerCase();
  if (!['gemini', 'openai', 'anthropic'].includes(provider)) throw new Error('対応していない AI プロバイダーです（gemini / openai / anthropic）');
  const apiKey = String(req.apiKey || '').trim() || (srv?.provider === provider ? srv.apiKey : '');
  const model = String(req.model || '').trim() || (srv?.provider === provider ? srv.model : DEFAULTS[provider]);
  if (!/^[a-zA-Z0-9._:/-]{1,80}$/.test(model)) throw new Error('モデル名の形式が不正です');

  // SSRF 防止：公開サーバー（OAUTH）では利用者が任意の接続先 URL を指定できないようにする
  let baseUrl = '';
  if (req.baseUrl) {
    if (!allowCustomBaseUrl) throw new Error('カスタム接続先 URL はローカル起動時のみ指定できます');
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(req.baseUrl)) throw new Error('ローカル接続先 URL は localhost / 127.0.0.1 のみ指定できます');
    baseUrl = req.baseUrl.replace(/\/+$/, '');
  } else if (srv?.provider === provider && srv.baseUrl) {
    baseUrl = srv.baseUrl.replace(/\/+$/, '');
  }

  if (!apiKey && !baseUrl) throw new Error('AI の API キーが未設定です。「AI 設定」から API キーを入力してください');

  const { system, user } = buildPrompts(req.action === 'reply' ? 'reply' : 'review', req.context || {}, String(req.customPrompt || '').trim());

  let text = '';
  if (provider === 'gemini') {
    const endpoint = `${baseUrl || 'https://generativelanguage.googleapis.com'}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error?.message || `Gemini API エラー（${r.status}）`);
    text = (d.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  } else if (provider === 'openai') {
    const endpoint = `${baseUrl || 'https://api.openai.com/v1'}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const r = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error?.message || `OpenAI API エラー（${r.status}）`);
    text = String(d.choices?.[0]?.message?.content || '').trim();
  } else if (provider === 'anthropic') {
    const endpoint = `${baseUrl || 'https://api.anthropic.com'}/v1/messages`;
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 600,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error?.message || `Anthropic API エラー（${r.status}）`);
    text = (d.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
  }

  if (!text) throw new Error('AI から空の応答が返りました');
  return { text, model, provider };
}
