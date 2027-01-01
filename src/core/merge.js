// プロジェクトのファイル一式の統合。自分の編集と、同じ間に他の人が保存した編集を合わせる
import { splitBlocks, joinBlocks, merge3, newId, toLines, parseJSON } from './blocks.js';

const wrap = (list) => list.map((x) => ({ id: x.id, val: JSON.stringify(x), x }));
const unwrap = (list) => list.map((o) => o.x);
const byId = (b, m, t, both = (_, y) => [y]) => unwrap(merge3(wrap(b), wrap(m), wrap(t), both));

export function mergeComments(b, m, t) {
  return byId(b, m, t, (bb, mm, tt) => {
    const replies = byId(bb?.x.replies || [], mm.x.replies || [], tt.x.replies || []);
    const x = { ...tt.x, ...mm.x, resolved: mm.x.resolved !== bb?.x.resolved ? mm.x.resolved : tt.x.resolved, replies };
    return [{ id: x.id, val: '', x }];
  });
}

export function mergeFiles(base, mine, theirs) {
  const out = new Map(theirs), notes = [];
  for (const [path, m] of mine) {
    const b = base.get(path) ?? '', t = theirs.get(path) ?? '';
    if (m === t || m === b) continue;
    if (t === b) { out.set(path, m); continue; }
    if (path.startsWith('docs/')) {
      const docId = path.slice(5).replace(/\.html$/, '');
      out.set(path, joinBlocks(merge3(splitBlocks(b), splitBlocks(m), splitBlocks(t), (_, x, y) => {
        // 同じ段落を両方が直したときは、どちらも残し、相手の版に印のコメントを付ける
        const id = newId(), cid = newId('c');
        const val = y.val.replace(/(\sid=")[^"]+/, `$1${id}`);
        if (y.tag === 'table') { notes.push({ docId, cid }); return [x, { id, val }]; }
        notes.push({ docId, cid });
        return [x, { id, val: val.replace(/^(<[^>]+>)(.*)(<\/\w+>)$/, `$1<span data-c="${cid}">$2</span>$3`) }];
      })));
    } else if (path.startsWith('comments/')) out.set(path, toLines(mergeComments(parseJSON(b, []), parseJSON(m, []), parseJSON(t, []))));
    else if (path === 'project.json') {
      const [B, M, T] = [b, m, t].map((s) => parseJSON(s, {}));
      const x = { ...T };
      for (const k of Object.keys(M)) if (JSON.stringify(M[k]) !== JSON.stringify(B[k])) x[k] = M[k];
      for (const k of ['docs', 'cats', 'refs', 'refDirs', 'levels']) if (B[k] || M[k] || T[k]) x[k] = byId(B[k] || [], M[k] || B[k] || [], T[k] || B[k] || []);
      out.set(path, JSON.stringify(x, null, 1) + '\n');
    } else if (path === 'library.json') out.set(path, toLines(byId(parseJSON(b, []), parseJSON(m, []), parseJSON(t, []))));
    else out.set(path, m);
  }
  for (const { docId, cid } of notes) {
    const p = `comments/${docId}.json`;
    out.set(p, toLines([...parseJSON(out.get(p), []), {
      id: cid, author: 'doc-manager', at: new Date().toISOString(), replies: [],
      text: '同じ段落の同時編集。直前の段落が自分の版、この段落が相手の版。不要な方を削除してください。',
    }]));
  }
  return { files: out, conflicts: notes.length };
}
