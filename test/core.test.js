import test from 'node:test';
import assert from 'node:assert/strict';
import { diffTokens, tokenize, unitsOf } from '../src/core/text.js';
import { merge3, splitBlocks, alignIds, writtenUnits } from '../src/core/blocks.js';
import { mergeFiles } from '../src/core/merge.js';
import { dayKey, totalPoints, addDays } from '../src/core/points.js';

const rebuild = (a, b) => {
  const A = tokenize(a), B = tokenize(b);
  let x = '', y = '';
  for (const [t, i, j] of diffTokens(A, B)) {
    if (t !== '-') y += B.slice(i, j).join('');
    if (t === '-') x += A.slice(i, j).join(''); else if (t === '=') x += B.slice(i, j).join('');
  }
  assert.equal(x, a); assert.equal(y, b);
};
test('差分から両方の文を復元できる', () => {
  rebuild('The cat sat on the mat', 'The dog sat on a big mat');
  rebuild('', 'abc'); rebuild('abc', ''); rebuild('同じ文', '同じ文');
  rebuild('試料を焼成した。', '試料を 900 °C で焼成した後、冷却した。');
  const W = 'a b c d あ い'.split(' ');
  for (let n = 0; n < 500; n++) { const r = () => Array.from({ length: Math.random() * 14 | 0 }, () => W[Math.random() * 6 | 0]).join(Math.random() < .5 ? ' ' : ''); rebuild(r(), r()); }
});
test('量の数え方', () => { assert.equal(unitsOf('Hello world'), 4); assert.equal(unitsOf('試料を焼成'), 5); });
const L = (o) => Object.entries(o).map(([id, v]) => `<p id="${id}">${v}</p>`).join('\n') + '\n';
test('同時編集の統合', () => {
  const run = (b, m, t) => mergeFiles(new Map([['docs/a.html', L(b)]]), new Map([['docs/a.html', L(m)]]), new Map([['docs/a.html', L(t)]]));
  assert.equal(run({ a: 1, b: 2, c: 3 }, { a: 'M', b: 2, x: 9, c: 3 }, { a: 1, c: 'T', y: 8 }).files.get('docs/a.html'), L({ a: 'M', x: 9, c: 'T', y: 8 }));
  const c = run({ a: 1 }, { a: 'M' }, { a: 'T' });
  assert.equal(c.conflicts, 1);
  assert.match(c.files.get('docs/a.html'), /M<\/p>\n<p id="b\w+"><span data-c="c\w+">T<\/span>/);
  assert.match(c.files.get('comments/a.json'), /相手の版/);
  // 相手が並べ替え、自分が本文を直した
  assert.equal(run({ a: 1, b: 2 }, { a: 'M', b: 2 }, { b: 2, a: 1 }).files.get('docs/a.html'), L({ b: 2, a: 'M' }));
});
test('id の割り当て', () => {
  const o = splitBlocks(L({ a: 'one two three', b: 'four five six', c: 'seven' }));
  const n = splitBlocks(L({ x: 'one two three', y: 'new words here', z: 'four five changed', w: 'seven' }));
  assert.deepEqual(alignIds(o, n).map((b) => b.id), ['a', 'y', 'b', 'c']);
});
test('ポイント', () => {
  assert.equal(dayKey(new Date(2026, 0, 2, 4, 59)), '2026-01-01');
  assert.equal(dayKey(new Date(2026, 0, 2, 5, 0)), '2026-01-02');
  assert.equal(totalPoints({ d: { login: 1, written: 45, comments: 3 } }), 100 + 20 + 30);
  assert.deepEqual(addDays(addDays({}, { d: { login: 1, ai: 2 } }), { d: { login: 1, ai: 2 } }, -1), {});
  assert.equal(writtenUnits(L({ a: 'x y' }), L({ a: 'x z y', b: 'あいう' })), 5);
});
