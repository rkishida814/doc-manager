// 保存の記録に書く、変更の内容。アプリと bin/doc.js の両方が使う
import { splitBlocks, plainOf, parseJSON, levelOfBlock } from './blocks.js';

const bare = (val) => val.replace(/<span data-[cl]="[^"]*">|<\/span>/g, ''); // コメントと紐付けの印は、本文の変更に数えない
const words = (val) => plainOf(val) + (val.match(/data-refs="[^"]*"/g) || []).join();
const sectionOf = (blocks, i) => { for (let k = i; k >= 0; k--) if (levelOfBlock(blocks[k]) !== null && plainOf(blocks[k].val)) return blocks[k]; return null; };

// old・now は、パスからファイルの内容を返す関数（無ければ空）。docs は { id, title } の一覧
export function describe(old, now, docs) {
  const n = { add: 0, reply: 0, done: 0, undone: 0, del: 0, text: 0, format: 0 }, places = new Map(), fresh = [];
  for (const d of docs) {
    const com = `comments/${d.id}.json`, path = `docs/${d.id}.html`;
    const a = new Map(parseJSON(old(com), []).map((c) => [c.id, c])), b = parseJSON(now(com), []), left = new Set(b.map((c) => c.id));
    for (const c of b) {
      const was = a.get(c.id), had = new Set((was?.replies || []).map((r) => r.id));
      if (!was) n.add++; else if (!was.resolved !== !c.resolved) n[c.resolved ? 'done' : 'undone']++;
      n.reply += (c.replies || []).filter((r) => !had.has(r.id)).length;
    }
    n.del += [...a.keys()].filter((id) => !left.has(id)).length;
    if (!old(path)) { if (now(path)) fresh.push(d.title); continue; }
    const from = splitBlocks(old(path)), to = splitBlocks(now(path) || ''), was = new Map(from.map((x) => [x.id, x.val])), is = new Set(to.map((x) => x.id));
    const hit = (blocks, i) => { n.text++; const s = sectionOf(blocks, i); if (s) places.set(s.id, plainOf(s.val)); };
    to.forEach((x, i) => {
      const w = was.get(x.id);
      if (w === undefined && x.tag === 'hr') n.format++;
      else if (w === undefined ? plainOf(x.val) : words(w) !== words(x.val)) hit(to, i); else if (w !== undefined && bare(w) !== bare(x.val)) n.format++;
    });
    from.forEach((x, i) => { if (!is.has(x.id)) { if (x.tag === 'hr') n.format++; else if (plainOf(x.val)) hit(from, i); } });
  }
  const [first] = places.values(), name = first && ([...first].length > 40 ? `${[...first].slice(0, 40).join('')}…` : first);
  const where = name ? `（${name}${places.size > 1 ? ` ほか ${places.size - 1} 節` : ''}）` : '';
  const other = !Object.values(n).some(Boolean) && !fresh.length;
  return [
    ...fresh.map((t) => `文書「${t}」を追加`), n.text && `本文 ${n.text} 段落${where}`, n.format && `書式 ${n.format} 段落`,
    n.add && `コメント ${n.add} 件`, n.reply && `返信 ${n.reply} 件`, n.done && `解決済み ${n.done} 件`, n.undone && `未解決に戻したコメント ${n.undone} 件`, n.del && `コメント削除 ${n.del} 件`,
    old('library.json') !== now('library.json') && '文献リスト', other && old('project.json') !== now('project.json') && '文書の設定',
  ].filter(Boolean).join('、') || 'ポイントの記録';
}
