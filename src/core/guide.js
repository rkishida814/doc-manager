// プロジェクトのリポジトリに入れる説明ファイルと、リポジトリ名の決め方。アプリと bin/doc.js の両方が使う
export const RUN = 'npx --yes github:rkishida814/doc-manager';
export const LIMIT = 200; // AI のコメントと返信の、1 件の上限（字。半角は 0.5 字）
const MARK = '<!-- doc-manager が自動で更新。手で書き足す場合は、この行を消す（以後は更新しない） -->';

const AGENTS = `${MARK}
# この原稿を AI が読み書きするときの決まり

原稿の読み書きには、次のコマンドを使う。どの PC でも、事前の準備なしに、どのフォルダからでもそのまま動く。
対象は、最後に使ったプロジェクト。違うときは、先に \`doc open <題名>\` を実行するか、末尾に \`-C <フォルダ>\` を付ける。
必要なもの：Node.js 20 以上と git。GitHub へのログインは、git に保存されたものを自動で使う（\`gh\` は無くてもよい）。

\`\`\`bash
${RUN} outline
\`\`\`

以下の \`doc\` は、\`${RUN}\` の略。

- 全文を読まない。\`doc outline\`（目次）→ \`doc read <id>\`（必要な節だけ）の順に読む。
  - \`doc outline\`：文書と見出しの一覧（id と量）
  - \`doc read <id>\`：見出しの id ならその節、段落の id ならその段落だけ
  - \`doc find <語>\`：語を含む段落と、その id
  - \`doc refs\`：参考資料（図・PDF・共有リンク）の一覧と、この PC 上のフルパスを自動検出して表示する（登録パス・キャッシュ・PC 内検索で自動解決）。図や参考文献の確認が必要と判断したら、ユーザーにパスを尋ねず自分で \`doc refs\` を実行して実在ファイルを直接読む
  - \`doc refs set <資料の id> "<パス>"\`：自動検出できなかった資料のパスを記憶させる（PC 名不要）
- コメント
  - \`doc comments\`：未解決のコメントの一覧。それぞれ最新の 1 件だけが出る。\`doc comments <id>\` で、その節か段落の分だけ
  - \`doc thread <コメントの id>\`：最新の 1 件の全文。\`3\` を付けると 3 件目、\`1-3\` で 1〜3 件目、\`all\` で全部
  - 読む量は、目的に合わせて決める。最初から \`all\` で読まない。\`comments/*.json\` を直接開かない
    - 何が残っているかを知る：一覧だけ
    - 最新の 1 件だけでは指す内容が分からない（「それ」「前の案」など）：1 件ずつ前へ、分かるところまで
    - もとの依頼を確かめる（本文を直す前、返信の前など）：\`1\`（最初のコメント）と最新
    - 経緯のまとめを頼まれた、または途中の決定が食い違って見える：\`all\`
  - \`doc comment <段落の id> "<対象の語句>" "<コメント>"\`：対象の語句は、本文にあるとおりに書く。引用番号は含めない
  - \`doc reply <コメントの id> "<返信>"\`
  - コメントと返信は、1 件 ${LIMIT} 字まで（半角は 0.5 字）。超えると投稿されない。問題点と直し方だけを書き、前置き・褒め言葉・本文の繰り返しは書かない。1 つの話を分けて投稿しない
  - モデル名は自動で付く。求められたときだけ、末尾に \`--model "<モデル名>"\` を付ける（例：\`"Claude Opus 5.6"\`。ローカルのモデルなら量子化も：\`"Qwen3 32B Q4_K_M"\`）。推測では書かず、どこにも書かれていないときだけ \`--model 不明\`
  - 投稿者名は、会話ごとに \`AI #1\`、\`AI #2\` のように自動で付く。本文に、自分が誰かや立場（「別 AI 視点」「AI として」など）を書かない。ほかの AI の投稿を指すときは \`AI #1\` の名前で書く
  - 番号の指定を求められたときだけ、末尾に \`--as new\`（この会話で初めて）か \`--as <番号>\`（2 回目から。初回に表示された番号）を付ける
  - どうしても収まらないときは、投稿の前に、理由と必要な字数をユーザーに伝えて許可を求める。認められたときだけ、末尾に \`--max <認められた字数>\` を付ける。許可はその 1 件だけに有効
- 本文の変更（変更を頼まれたときだけ）
  - \`doc set <id>\`：段落の中身を、標準入力の文で置き換える
  - \`doc insert <id>\`：その後ろに、標準入力の段落を追加
  - \`doc rm <id>\`：段落を削除
- 最後に一度だけ、commit と push。ここまで行うと、アプリの画面に出る（開いている画面は再読み込み）。変更の内容は自動で記録される。
  AI のアプリでの実行の許可が一度で済むよう、次の 1 行を一字も変えずに実行する。どのフォルダからでもよい（説明やフォルダ名の追加、\`cd\`・\`Set-Location\` などとの連結、npx のキャッシュ内のファイルの直接実行はしない）。

\`\`\`bash
${RUN} save
\`\`\`

## ファイルの形

- 原稿は \`docs/*.html\`。1 行が 1 ブロック（段落・見出し・表）で、行ごとに変わらない \`id\` を持つ。使っている文書の一覧は \`project.json\` の \`docs\`。
- \`id\`、\`<cite data-refs>\`（引用）、\`<span data-c>\`（コメント）、\`<span data-l>\`（紐付け）は、削除も書き換えもしない。
- \`<hr data-page>\` は改ページ。頼まれたとき以外は、追加も削除もしない。
- 見出しは \`<h1>\`〜\`<h5 data-lv>\`。レイアウトレベルの名前と順番は \`project.json\` の \`levels\`（無ければ初期値）。
- \`data-fmt\`（その段落の書式）と \`data-scope\`（見出し以下の範囲の書式）は、書式の変更を頼まれたとき以外は変えない。
`;
const readme = (title) => `${MARK}
# ${title}

[doc-manager](https://github.com/rkishida814/doc-manager) の原稿プロジェクト。

- 人：doc-manager の画面で開く。
- AI：[AGENTS.md](AGENTS.md) の決まりに従う。
`;

// 以前の版が自動で入れたままの内容か。人が書き足した行があれば、書き換えない
const OLD_LINE = /^(# この原稿を AI が編集するときの決まり|- 原稿は `docs|- 全文を読まない。doc-manager の|  - `doc |- `id`、`<cite|- 見出しは `<h1>|- `data-fmt`)/;
const auto = {
  'AGENTS.md': (t) => t.split('\n').every((l) => !l.trim() || OLD_LINE.test(l)),
  'CLAUDE.md': () => false,
  'README.md': (t) => /^# [\w.-]+\s*(doc-manager project)?\s*$/.test(t), // GitHub が作ったままの README
};

// 追加・更新が必要な説明ファイル。get(ファイル名) は、いまの内容か undefined
export function guideFiles(title, get) {
  const want = { 'AGENTS.md': AGENTS, 'CLAUDE.md': `${MARK}\n@AGENTS.md\n`, 'README.md': readme(title) };
  return Object.entries(want).filter(([name, text]) => {
    const now = get(name)?.replace(/\r\n/g, '\n');
    return now === undefined || (now !== text && (now.startsWith(MARK) || auto[name](now)));
  });
}

// 題名からリポジトリ名を決める。GitHub で使える文字が足りない題名（日本語など）では、日付の名前にする
export function repoName(title, day) {
  const s = title.normalize('NFKC').replace(/[^\w.-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
  return /[A-Za-z]{2}/.test(s) ? s : `doc-${day.replace(/-/g, '')}`;
}
