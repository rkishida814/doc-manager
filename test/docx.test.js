import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { writeFileSync } from 'node:fs';
const dom = new JSDOM('<body></body>', { pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, DOMParser: dom.window.DOMParser, Node: dom.window.Node, MutationObserver: dom.window.MutationObserver, getComputedStyle: dom.window.getComputedStyle });
dom.window.JSZip = JSZip;
const { parseDoc, docText } = await import('../web/schema.js');
const { EditorState } = await import('../web/vendor/pm.js');
const { computeDiff } = await import('../web/diff.js');
const { docxParts } = await import('../web/docx-export.js');
const { fromDocx } = await import('../web/docx-import.js');

const T = `<h1 id="t">Title &amp; more</h1>
<h2 id="s1">1. Introduction</h2>
<p id="a">The <b>CO</b><sub>3</sub>Ap <span data-c="c1">scaffold</span> was made<cite data-refs="r1,r2"></cite>. 試料を<span data-color="#c00000">焼成</span>した。</p>
<table id="tb"><tbody><tr><td colspan="2"><p>A</p></td></tr><tr><td rowspan="2"><p>B</p></td><td><p>C</p></td></tr><tr><td><p>D</p></td></tr></tbody></table>
<p id="e" data-align="center">end</p>
<div id="bb" data-bib="1"></div>
`;
const lib = () => new Map([['r1', { id: 'r1', type: 'article-journal', title: 'One', DOI: '10.1/a', author: [{ family: 'Smith', given: 'John A' }] }], ['r2', { id: 'r2', type: 'article-journal', title: 'Two <x>' }]]);
const norm = (s) => s.replace(/ id="[^"]*"/g, '').replace(/data-c="[^"]*"/g, 'data-c').replace(/ data-bib="1"/, '');

test('1 行 = 1 ブロックの形を、読み書きしても変えない', () => {
  assert.equal(norm(docText(parseDoc(T))), norm(T));
  assert.equal(docText(parseDoc(docText(parseDoc(T)))), docText(parseDoc(T)));
  assert.equal(parseDoc('').childCount, 1);
});
test('Word に書き出して読み戻す', async () => {
  const comments = [{ id: 'c1', author: 'ryo', at: '2026-12-31T00:00:00.000Z', text: 'なぜ？\n二行目', replies: [{ id: 'q', author: 'AI', at: '2026-12-31T01:00:00Z', text: '回答' }], resolved: true }];
  const files = docxParts(parseDoc(T), { style: { latin: 'Times New Roman', ja: 'MS Mincho', size: 12, line: 1.5 }, library: lib(), comments });
  const zip = new JSZip();
  for (const [p, x] of Object.entries(files)) { const d = new DOMParser().parseFromString(x, 'application/xml'); assert.equal(d.getElementsByTagName('parsererror').length, 0, p); zip.file(p, x); }
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  if (process.env.OUT) writeFileSync(process.env.OUT, buf);
  const L = new Map(), r = await fromDocx(buf, L);
  assert.equal(norm(r.text).replace(/\n<p><\/p>/, ''), norm(T));
  assert.equal(L.size, 2);
  assert.equal(r.comments[0].text, 'なぜ？\n二行目'); assert.equal(r.comments[0].resolved, true); assert.equal(r.comments[0].replies[0].text, '回答');
  assert.deepEqual(r.notes, []); assert.equal(r.style.size, 12);
});
test('段落設定とレイアウトレベルが、Word との往復で残る', async () => {
  const src = `<h2 id="h" data-scope="line:1.5">A</h2>
<p id="a">${'long body text '.repeat(9)}</p>
<h5 id="x" data-lv="v9" data-align="center">B</h5>
<p id="b" data-align="right" data-fmt="left:2;first:-2;before:1">short</p>
<table id="t"><tbody><tr><td><p data-fmt="line:2">cell</p></td></tr></tbody></table>
`;
  const levels = [{ id: 'l1', name: '章', style: { b: 1, size: 13 } }, { id: 'v9', name: '節 & 項', style: { b: 0, i: 1, before: 1 } }];
  const files = docxParts(parseDoc(src), { style: { size: 11, first: 1, after: 0 }, levels, library: lib() }), zip = new JSZip();
  for (const [p, x] of Object.entries(files)) zip.file(p, x);
  const buf = await zip.generateAsync({ type: 'nodebuffer' }), r = await fromDocx(buf, new Map());
  assert.deepEqual(r.levels.slice(1).map((l) => l.name), ['章', '節 & 項']);
  assert.deepEqual([r.style.size, r.style.first, r.style.after, r.style.line, r.style.align], [11, 1, 0, 1.5, 'justify']);
  assert.match(r.text, /data-align="right" data-fmt="left:2;first:-2;before:1">short/);
  assert.match(r.text, /<td><p data-fmt="line:2">cell/);
  assert.equal(r.levels[1].style.size, 13); assert.equal(r.levels[2].style.i, 1);
  const again = await fromDocx(buf, new Map(), levels);
  assert.match(again.text, /<h5 id="[^"]+" data-align="center" data-lv="v9">B/);
});
test('差分の印の位置', () => {
  const base = parseDoc(T), next = parseDoc(T.replace('was made', 'was not made').replace(' 試料を', ' ').replace('<p>C</p>', '<p>CC</p>').replace(/<p id="e".*\n/, '<p id="n">new</p>\n'));
  const { set, changes } = computeDiff(next, base);
  const ds = set.find();
  const ins = ds.filter((d) => d.to > d.from && d.type.attrs?.class === 'ins').map((d) => next.textBetween(d.from, d.to));
  assert.deepEqual(ins, ['not ', 'CC']);
  const dels = ds.filter((d) => d.from === d.to).map((d) => d.type.spec.key);
  assert.equal(dels.length, 3); assert.ok(changes.length >= 4);
  assert.deepEqual(computeDiff(base, parseDoc(T)).changes, []);
});
test('長い原稿でも、1 段落の変更なら差分は一瞬', () => {
  const big = Array.from({ length: 2000 }, (_, i) => `<p id="p${i}">${`word${i} lorem ipsum dolor sit amet `.repeat(20)}</p>`).join('\n');
  const a = parseDoc(big), b = parseDoc(big.replaceAll('dolor', 'DOLOR'));
  let t = performance.now(); const first = computeDiff(b, a); const all = performance.now() - t;
  const step = EditorState.create({ doc: b }).tr.insertText('新しい語 ', 10);
  const moved = { of: first.of, set: first.set.map(step.mapping, step.doc) };
  t = performance.now(); const quick = computeDiff(step.doc, a, moved); const one = performance.now() - t;
  const full = computeDiff(step.doc, a), key = (d) => `${d.from}-${d.to}`;
  assert.deepEqual(quick.set.find().map(key).sort(), full.set.find().map(key).sort());
  assert.deepEqual(quick.changes, full.changes);
  console.log(`2000 段落・約 24 万語・4 万か所の変更：初回 ${all.toFixed(0)} ms、1 段落の変更後 ${one.toFixed(0)} ms`);
});
