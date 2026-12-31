// 開いているプロジェクトの状態と、保存・下書き・統合
import { idb } from './idb.js';
import { Conflict } from './store.js';
import { parseDoc, docText } from './schema.js';
import { splitBlocks, joinBlocks, merge3, newId, toLines, parseJSON, writtenUnits, alignIds, levelsOf } from '../src/core/blocks.js';
import { STYLE } from './format.js';
import { mergeFiles, mergeComments } from '../src/core/merge.js';
import { addDays, dayKey, totalPoints } from '../src/core/points.js';

export const NO_MESSAGE = 'コメントはありません';
const docPath = (id) => `docs/${id}.html`, comPath = (id) => `comments/${id}.json`;
const EMPTY = () => `<p id="${newId()}"></p>\n`;

export const AGENTS = `# この原稿を AI が編集するときの決まり

- 原稿は \`docs/*.html\`。1 行が 1 ブロック（段落・見出し・表）で、行ごとに変わらない \`id\` を持つ。
- 全文を読まない。doc-manager の \`bin/doc.js\` を、このフォルダで実行し、目次 → 必要な節だけ、の順に読む。
  - \`doc outline\`：文書と見出しの一覧（id と量）
  - \`doc read <id>\`：見出しの id ならその節、段落の id ならその段落だけ
  - \`doc find <語>\`：語を含む段落
  - \`doc set <id>\`：段落の中身を、標準入力の文で置き換える
  - \`doc insert <id>\`：その後ろに、標準入力の段落を追加　\`doc rm <id>\`：段落を削除
  - \`doc comments\`、\`doc comment <id> "<対象の語句>" "<コメント>"\`、\`doc reply <コメントの id> "<返信>"\`
  - \`doc save "<何をしたか>"\`：commit と push。AI との作業 1 回として記録される
- \`id\`、\`<cite data-refs>\`（引用）、\`<span data-c>\`（コメント）、\`<span data-l>\`（紐付け）は、削除も書き換えもしない。
- 見出しは \`<h1>\`〜\`<h5 data-lv>\`。レイアウトレベルの名前と順番は \`project.json\` の \`levels\`（無ければ初期値）。
- \`data-fmt\`（その段落の書式）と \`data-scope\`（見出し以下の範囲の書式）は、書式の変更を頼まれたとき以外は変えない。
`;

export function newProjectFiles(title) {
  const docs = [{ id: 'manuscript', title: '原稿', style: STYLE }];
  const p = { title, docs, cats: [{ id: 'fig', name: '図', parent: null }, { id: 'pdf', name: '参考文献', parent: null }], refs: [] };
  return new Map([
    ['project.json', `${JSON.stringify(p, null, 1)}\n`], ['library.json', '[]\n'], ['AGENTS.md', AGENTS],
    ['docs/manuscript.html', `<h1 id="${newId()}"></h1>\n${EMPTY()}`], ['comments/manuscript.json', '[]\n'],
  ]);
}

const mergeMeta = (b, m, t) => {
  const one = (x) => new Map([['project.json', JSON.stringify(x)]]);
  return JSON.parse(mergeFiles(one(b), one(m), one(t)).files.get('project.json'));
};

export class Project {
  // ui: { text(docId) → いまの本文か undefined、apply(docId, 本文, 取り消せるか) → 画面の本文を入れ替える }
  constructor(store, id, me, ui) { Object.assign(this, { store, id, me, ui, pending: {}, pointBase: {}, saving: false }); }
  get pointPath() { return `points/${this.me.login}.json`; }

  async load() {
    const remote = await this.store.open(this.id), draft = await idb.get(`draft:${this.id}`);
    this.head = remote.head;
    this.base = this.normal(remote.files);
    let files = this.base, conflicts = 0;
    if (draft) {
      this.pending = draft.pending || {};
      if (draft.head === remote.head) { files = draft.files; this.pointBase = draft.pointBase || {}; } else {
        // 別の PC や共同編集者の保存が先に進んでいる：下書きと合わせる
        ({ files, conflicts } = mergeFiles(draft.base, draft.files, this.base));
      }
    }
    this.read(files);
    this.days = parseJSON(this.base.get(this.pointPath), {});
    const day = dayKey();
    this.bonus = !this.days[day]?.login && !this.pending[day]?.login;
    if (this.bonus) this.count('login', 1);
    return conflicts;
  }
  // 書き方の揺れ（AI や手作業での編集）で「変更あり」にならないよう、アプリの書き方にそろえる
  normal(files) {
    const out = new Map();
    for (const [p, t] of files) {
      if (p.startsWith('docs/')) out.set(p, docText(parseDoc(t)));
      else if (p === 'project.json') out.set(p, `${JSON.stringify(JSON.parse(t), null, 1)}\n`);
      else if (p === 'library.json' || p.startsWith('comments/')) out.set(p, toLines(parseJSON(t, [])));
      else out.set(p, t);
    }
    return out;
  }
  read(files) {
    this.meta = parseJSON(files.get('project.json'), {});
    for (const k of ['docs', 'cats', 'refs']) this.meta[k] ||= [];
    this.library = new Map(parseJSON(files.get('library.json'), []).map((x) => [x.id, x]));
    this.comments = new Map(this.meta.docs.map((d) => [d.id, parseJSON(files.get(comPath(d.id)), [])]));
    this.old4 = null;
    this.texts = new Map(this.meta.docs.map((d) => [d.id, files.get(docPath(d.id)) || EMPTY()]));
  }
  get levels() { return levelsOf(this.meta, this.old4 ||= [...this.texts.values()].filter((t) => /^<h4[ >]/m.test(t))); }
  text(id) { return this.ui.text(id) ?? this.texts.get(id); }
  baseText(id) { return this.base.get(docPath(id)); }

  files() {
    const out = new Map(this.base);
    out.set('project.json', `${JSON.stringify(this.meta, null, 1)}\n`);
    out.set('library.json', toLines([...this.library.values()]));
    for (const d of this.meta.docs) {
      out.set(docPath(d.id), this.text(d.id));
      out.set(comPath(d.id), toLines(this.comments.get(d.id) || []));
    }
    return out;
  }
  count(kind, n) {
    this.pending = addDays(this.pending, { [dayKey()]: { [kind]: n } });
    this.draftSoon();
  }
  get points() { return totalPoints(this.days); }
  get pendingPoints() { return totalPoints(addDays(this.days, this.pending)) - this.points; }
  isDirty() { return [...this.files()].some(([p, t]) => this.base.get(p) !== t); }

  draftSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.draft(), 800);
  }
  async draft() {
    clearTimeout(this.timer);
    await idb.set(`draft:${this.id}`, { head: this.head, base: this.base, files: this.files(), pending: this.pending, pointBase: this.pointBase });
  }

  // 保存（commit と push）。先に別の人が保存していたら、合わせてから保存する
  async save(message) {
    if (this.saving) return null;
    this.saving = true;
    try {
      const snap = this.files(), counted = this.pending;
      let w = 0;
      for (const d of this.meta.docs) w += writtenUnits(this.pointBase[d.id] ?? this.baseText(d.id) ?? '', snap.get(docPath(d.id)));
      const gain = w ? addDays(counted, { [dayKey()]: { written: w } }) : counted;
      let mine = snap, { base, head } = this, conflicts = 0, sha, before;
      for (let n = 0; ; n++) {
        const change = new Map([...mine].filter(([p, t]) => base.get(p) !== t));
        before = parseJSON(base.get(this.pointPath), {});
        if (Object.keys(gain).length) change.set(this.pointPath, `${JSON.stringify(addDays(before, gain), null, 1)}\n`);
        if (!change.size) return { none: true };
        try {
          sha = await this.store.commit(this.id, head, change, message || NO_MESSAGE);
          mine = new Map([...mine, ...change]);
          break;
        } catch (e) {
          if (!(e instanceof Conflict) || n >= 3) throw e;
          const r = await this.store.open(this.id), theirs = this.normal(r.files);
          const m = mergeFiles(base, mine, theirs);
          mine = m.files;
          conflicts += m.conflicts;
          base = theirs;
          head = r.head;
        }
      }
      this.settle(snap, mine);
      this.head = sha;
      this.base = mine;
      this.days = parseJSON(mine.get(this.pointPath), {});
      this.pending = addDays(this.pending, counted, -1);
      this.pointBase = {};
      await this.draft();
      return { gained: totalPoints(this.days) - totalPoints(before), conflicts };
    } finally { this.saving = false; }
  }
  // 保存している間に打った文字を残したまま、他の人の変更を画面に入れる
  settle(snap, saved) {
    if (snap.get('project.json') !== saved.get('project.json')) this.meta = mergeMeta(JSON.parse(snap.get('project.json')), this.meta, JSON.parse(saved.get('project.json')));
    for (const x of parseJSON(saved.get('library.json'), [])) if (!this.library.has(x.id)) this.library.set(x.id, x);
    for (const d of this.meta.docs) {
      const p = docPath(d.id), a = snap.get(p) ?? '', b = saved.get(p) ?? a;
      this.comments.set(d.id, mergeComments(parseJSON(snap.get(comPath(d.id)), []), this.comments.get(d.id) || [], parseJSON(saved.get(comPath(d.id)), [])));
      if (a === b) continue;
      const cur = this.text(d.id);
      const next = cur === undefined || cur === a ? b : joinBlocks(merge3(splitBlocks(a), splitBlocks(cur), splitBlocks(b), (_, x) => [x]));
      this.texts.set(d.id, next);
      this.ui.apply(d.id, next);
    }
  }

  removeDoc(id) { // 一覧から除くだけで、保存先のファイルと過去の版は残る
    this.meta.docs = this.meta.docs.filter((d) => d.id !== id);
    this.draftSoon();
  }
  addDoc(title, text, comments = [], style = STYLE) {
    const id = newId('d');
    this.meta.docs.push({ id, title, style });
    this.texts.set(id, text ? docText(parseDoc(text)) : EMPTY());
    this.comments.set(id, comments);
    if (text) this.pointBase[id] = this.texts.get(id); // 取り込んだ文章は、書いた量に数えない
    this.draftSoon();
    return id;
  }
  // 別に直された原稿を、いまの原稿の新しい版として取り込む
  takeVersion(id, text, comments) {
    const next = joinBlocks(alignIds(splitBlocks(this.text(id)), splitBlocks(docText(parseDoc(text)))));
    this.texts.set(id, next);
    this.ui.apply(id, next, true);
    this.comments.set(id, [...(this.comments.get(id) || []), ...comments]);
    this.pointBase[id] = this.text(id);
    this.draftSoon();
  }
}
