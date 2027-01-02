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
const { moved } = await import('../web/ruler.js');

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
  assert.doesNotMatch(Object.values(files).join(''), /<w:(keepNext|keepLines|pageBreakBefore|suppressLineNumbers)\b/); // Word で、段落の左に黒い四角が出る設定
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  if (process.env.OUT) writeFileSync(process.env.OUT, buf);
  const L = new Map(), r = await fromDocx(buf, L);
  assert.equal(norm(r.text).replace(/\n<p><\/p>/, ''), norm(T));
  assert.equal(L.size, 2);
  assert.equal(r.comments[0].text, 'なぜ？\n二行目'); assert.equal(r.comments[0].resolved, true); assert.equal(r.comments[0].replies[0].text, '回答');
  assert.deepEqual(r.notes, []); assert.equal(r.style.size, 12);
});
test('自動の段落番号を文字にし、見出しスタイルの無い文書でも見出しを判定する', async () => {
  const p = (t, { b, num, ppr = '' } = {}) => `<w:p><w:pPr>${num ? `<w:numPr><w:ilvl w:val="${num[1]}"/><w:numId w:val="${num[0]}"/></w:numPr>` : ''}${ppr}</w:pPr><w:r>${b ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t>${t}</w:t></w:r></w:p>`;
  const lvl = (i, f, t) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${f}"/><w:lvlText w:val="${t}"/><w:pPr><w:ind w:left="440" w:hanging="440"/></w:pPr></w:lvl>`;
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', long = 'Plain body text that continues for a while and ends with a period.';
  const zip = new JSZip();
  zip.file('word/numbering.xml', `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0">${lvl(0, 'decimal', '2.%1.')}</w:abstractNum><w:abstractNum w:abstractNumId="1">${lvl(0, 'bullet', 'x')}</w:abstractNum><w:abstractNum w:abstractNumId="2">${lvl(0, 'decimal', '%1)')}${lvl(1, 'lowerRoman', '%1-%2')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num></w:numbering>`);
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${p('A bold title', { b: 1 })}${p('Abstract', { b: 1 })}${p(long)}${p('2. Methods', { b: 1 })}${p('Making', { num: [1, 0], ppr: '<w:ind w:leftChars="0"/>' })}${p(long)}${p('Testing', { num: [1, 0] })}${p('point', { num: [2, 0] })}${p('one', { num: [3, 0] })}${p('sub', { num: [3, 1] })}${p('sub', { num: [3, 1] })}${p('two', { num: [3, 0] })}${p('sub', { num: [3, 1] })}${p('Figure 1. Overview', { b: 1 })}${p('5 mol of it')}</w:body></w:document>`);
  const r = await fromDocx(await zip.generateAsync({ type: 'nodebuffer' }), new Map());
  assert.deepEqual(r.text.trim().split('\n').map((x) => `${x.match(/^<(\w+)/)[1]} ${x.replace(/<[^>]+>/g, '')}`), ['h1 A bold title', 'h2 Abstract', `p ${long}`, 'h2 2. Methods', 'h3 2.1. Making', `p ${long}`, 'h3 2.2. Testing', 'p • point', 'p 1) one', 'p 1-i sub', 'p 1-ii sub', 'p 2) two', 'p 2-i sub', 'p Figure 1. Overview', 'p 5 mol of it']);
  assert.equal(r.guessed, 5); assert.deepEqual(r.notes, []);
  assert.doesNotMatch(r.text, /first:-[\d.]+[^>]*>2\.1/);
});
test('Word の数式の、上付き・下付き・括弧・分数を残す', async () => {
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
  const r = (t, sty) => `<m:r>${sty ? `<m:rPr><m:sty m:val="${sty}"/></m:rPr>` : ''}<m:t>${t}</m:t></m:r>`, x = (n, ...k) => `<m:${n}>${k.join('')}</m:${n}>`;
  const read = async (math) => {
    const zip = new JSZip();
    zip.file('word/document.xml', `<w:document ${NS}><w:body><w:p><w:r><w:t xml:space="preserve">by </w:t></w:r><m:oMath>${math}</m:oMath><w:r><w:t>, where</w:t></w:r></w:p></w:body></w:document>`);
    const { text } = await fromDocx(await zip.generateAsync({ type: 'nodebuffer' }), new Map());
    const flat = (s) => s.replace(/<\/?i>/g, '').replace(/<\/(su[bp])><\1>/g, ''); // 画面の形では、斜体が上付き・下付きの外側になる
    assert.equal(flat(docText(parseDoc(text))), flat(text));
    return text.trim().replace(/^<p[^>]*>by |, where<\/p>$/g, '');
  };
  const b = (s) => x('sSubSup', x('e', r('β')), x('sub', r(s, 'p')), x('sup', r('2')));
  assert.equal(await read(x('sSup', x('e', x('d', x('dPr', '<m:ctrlPr/>'), x('e', b('obs'), r('-'), b('inst')))), x('sup', r('1/2')))),
    '(<i>β</i><sub>obs</sub><sup>2</sup>−<i>β</i><sub>inst</sub><sup>2</sup>)<sup>1/2</sup>');
  const f = x('f', x('num', r('K'), r('λ')), x('den', r('β'), x('func', x('fName', r('cos', 'p')), x('e', r('θ')))));
  assert.equal(await read(r('D=') + f), '<i>D</i>=<i>Kλ</i>/(<i>β</i>cos <i>θ</i>)');
  assert.equal(await read(r('k') + x('f', x('num', r('1')), x('den', r('2')))), '<i>k</i>(1/2)');
  assert.equal(await read(x('rad', x('radPr', '<m:degHide m:val="1"/>'), x('deg'), x('e', r('a+b')))), '√(<i>a</i>+<i>b</i>)');
  assert.equal(await read(x('d', '<m:dPr><m:begChr m:val="["/><m:endChr m:val=""/></m:dPr>', x('e', r('x&lt;1')))), '[<i>x</i>&lt;1');
  assert.equal(await read(x('sSup', x('e', r('e', 'p')), x('sup', r('-'), x('sSup', x('e', r('x')), x('sup', r('2')))))), 'e<sup>−<i>x</i>^2</sup>');
  assert.equal(await read(x('acc', '<m:accPr><m:chr m:val="\u0305"/></m:accPr>', x('e', r('x')))), '<i>x\u0305</i>');
});
test('文献リストのインデントが、Word との往復で残る', async () => {
  const trip = async (fmt) => {
    const files = docxParts(parseDoc(`<p id="a">x<cite data-refs="r1"></cite></p>\n<div id="b" data-bib="1"${fmt}></div>\n`), { library: lib() }), zip = new JSZip();
    for (const [p, x] of Object.entries(files)) zip.file(p, x);
    return (await fromDocx(await zip.generateAsync({ type: 'nodebuffer' }), new Map())).text.trim().split('\n').pop().replace(/ id="[^"]*"/, '');
  };
  const ind = (fmt) => docxParts(parseDoc(`<p id="a">x<cite data-refs="r1"></cite></p>\n<div id="b" data-bib="1"${fmt}></div>\n`), { library: lib() })['word/document.xml'].match(/<w:ind [^>]*w:hanging=[^>]*>/)[0];
  const num = (x, k) => +x.match(new RegExp(`w:${k}="(-?\\d+)"`))[1], a = ind(''), b = ind(' data-fmt="left:5;first:-4"');
  assert.equal(num(a, 'left'), num(a, 'hanging')); assert.equal(num(a, 'leftChars'), 0); // 番号は左端。Word は、leftChars にぶら下げの分を加えて表示する
  assert.deepEqual([num(b, 'leftChars'), num(b, 'hangingChars')], [100, 400]);
  assert.equal(await trip(''), '<div data-bib="1"></div>');
  assert.equal(await trip(' data-fmt="left:5;first:-4"'), '<div data-bib="1" data-fmt="left:5;first:-4"></div>');
});
test('ルーラーのつまみと、インデントの値', () => {
  const p = { left: 3, first: -3 };
  assert.deepEqual(moved('hang', 4, p), { left: 4, first: -4 });
  assert.deepEqual(moved('first', 1, p), { first: -2 });
  assert.deepEqual(moved('first', -5, p), { first: -3 });
  assert.deepEqual(moved('left', 5, p), { left: 5 });
  assert.deepEqual(moved('left', 0, p), { left: 3 });
  assert.deepEqual(moved('right', 2, p), { right: 2 });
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
test('斜体だけの変更も差分に出る', () => {
  const p = (s) => parseDoc(`<p id="x">${s}</p>`);
  const { set, changes } = computeDiff(p("Student's <i>t</i>-test"), p("Student's t-test"));
  assert.deepEqual(set.find().map((d) => d.type.attrs?.class), ['ins fmt']); assert.equal(changes.length, 1);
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
test('Word を閲覧用のページに分ける（改ページ・ヘッダー・表・図・ぶら下げ）', async () => {
  const { docxPages } = await import('../web/docx-view.js');
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const pic = (id) => `<w:r><w:drawing><wp:inline><wp:extent cx="1270000" cy="635000"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  const zip = new JSZip();
  zip.file('word/_rels/document.xml.rels', '<Relationships><Relationship Id="h" Target="header1.xml"/><Relationship Id="p" Target="media/a.png"/><Relationship Id="e" Target="media/b.emf"/></Relationships>');
  zip.file('word/header1.xml', `<w:hdr ${ns}><w:p><w:r><w:t>頁 </w:t></w:r><w:fldSimple w:instr=" PAGE "><w:r><w:t>9</w:t></w:r></w:fldSimple></w:p></w:hdr>`);
  zip.file('word/media/a.png', 'x'); zip.file('word/media/b.emf', 'x');
  zip.file('word/document.xml', `<w:document ${ns}><w:body><w:p><w:pPr><w:ind w:leftChars="150" w:left="2520" w:hangingChars="1050" w:hanging="2205"/></w:pPr><w:r><w:t>前半&lt;script&gt;</w:t></w:r><w:r><w:lastRenderedPageBreak/><w:rPr><w:b/></w:rPr><w:t>後半</w:t></w:r></w:p>
    <w:tbl><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>セル</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p>${pic('p')}${pic('e')}</w:p>
    <w:sectPr><w:headerReference w:type="default" r:id="h"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`);
  const d = await docxPages(zip, async (p) => (p.endsWith('.png') ? 'blob:a' : null)), [a, b] = d.html;
  assert.equal(d.html.length, 2);
  assert.match(a, /頁 [^]*?1<[^]*前半&lt;script&gt;/); assert.match(b, /頁 [^]*?2<[^]*後半[^]*colspan="2"[^]*セル[^]*<img src="blob:a"/);
  assert.match(a, /126pt;text-indent:-110\.25pt/);
  assert.match(b, /表示できない形式の画像/); assert.equal(d.notes.length, 1);
});

test('改ページと行番号が、Word との往復で残る', async () => {
  const src = '<p id="a">title page</p>\n<hr id="k" data-page="1">\n<p id="b">abstract</p>\n';
  assert.equal(docText(parseDoc(src)), src);
  const go = async (style) => {
    const files = docxParts(parseDoc(src), { style, library: lib() }), zip = new JSZip();
    for (const [p, x] of Object.entries(files)) zip.file(p, x);
    return [files['word/document.xml'], await fromDocx(await zip.generateAsync({ type: 'nodebuffer' }), new Map())];
  };
  const [x, r] = await go({ lineNo: 'page' });
  assert.match(x, /<w:br w:type="page"\/>/); assert.match(x, /<w:pgMar [^>]*\/><w:lnNumType w:countBy="1" w:restart="newPage"\/>/); assert.doesNotMatch(x, /pageBreakBefore/);
  assert.equal(norm(r.text), '<p>title page</p>\n<hr data-page="1">\n<p>abstract</p>\n'); assert.equal(r.style.lineNo, 'page');
  const [y, q] = await go({ lineNo: 'all' }); assert.match(y, /restart="continuous"/); assert.equal(q.style.lineNo, 'all');
  const [z, n] = await go({}); assert.doesNotMatch(z, /lnNumType/); assert.equal(n.style.lineNo, undefined);
});
test('Word の改ページの、いろいろな書き方を読む', async () => {
  const P = (x, ppr = '') => `<w:p>${ppr && `<w:pPr>${ppr}</w:pPr>`}${x}</w:p>`, R = (x, b) => `<w:r>${b ? '<w:rPr><w:b/></w:rPr>' : ''}${x}</w:r>`, T2 = (s) => `<w:t>${s}</w:t>`, BR = '<w:br w:type="page"/>';
  const read = async (body, sect = '') => {
    const zip = new JSZip();
    zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr>${sect}</w:sectPr></w:body></w:document>`);
    const r = await fromDocx(await zip.generateAsync({ type: 'nodebuffer' }), new Map());
    return [norm(r.text).replace(/ data-fmt="[^"]*"/g, '').replace(/<hr data-page="1">/g, '---').trim().split('\n').join('|'), r];
  };
  assert.equal((await read(P(R(T2('a'))) + P(R(BR)) + P(R(T2('b')))))[0], '<p>a</p>|---|<p>b</p>'); // 改ページだけの段落
  assert.equal((await read(P(R(T2('a')) + R(BR)) + P(R(T2('b')))))[0], '<p>a</p>|---|<p>b</p>'); // 段落の最後
  assert.equal((await read(P(R(T2('a') + BR + T2('b'), 1)) + P(R(T2('long plain text')))))[0], '<p><b>a</b></p>|---|<p><b>b</b></p>|<p>long plain text</p>'); // 段落の途中
  assert.equal((await read(P(R(T2('a'))) + P(R(T2('b')), '<w:pageBreakBefore/>')))[0], '<p>a</p>|---|<p>b</p>');
  assert.equal((await read(P(R(T2('a'))) + P('', '<w:sectPr/>') + P(R(T2('b')))))[0], '<p>a</p>|---|<p>b</p>'); // 次のページから始まるセクション
  assert.equal((await read(P(R(T2('a')), '<w:sectPr/>') + P(R(T2('b'))), '<w:type w:val="continuous"/>'))[0], '<p>a</p>|<p>b</p>'); // 続けて始まるセクション
  const [, r] = await read(P(R(T2('a'))), '<w:lnNumType w:countBy="5"/>');
  assert.equal(r.style.lineNo, 'page'); assert.match(r.notes.join(), /行番号の間隔/);
});
test('行番号の振り直し', async () => {
  const { numberLines } = await import('../web/lineno.js'), no = (rows, h, m) => numberLines(rows, h, m).map((x) => x.no).join(' ');
  assert.equal(no([{ top: 0, lh: 10, n: 5 }, { top: 50, lh: 10, n: 4 }], 70, 'page'), '1 2 3 4 5 6 7 1 2');
  assert.equal(no([{ top: 0, lh: 10, n: 5 }, { top: 50, lh: 10, n: 3 }], 70, 'page'), '1 2 3 4 5 1 2 3'); // 1 行だけを前後のページに残さない
  assert.equal(no([{ top: 0, lh: 10, n: 2 }, { top: 20, lh: 10, n: 1, cut: true }, { top: 30, lh: 10, n: 2 }], 70, 'page'), '1 2 3 1 2');
  assert.equal(no([{ top: 0, lh: 10, n: 2 }, { top: 20, lh: 30, n: 1, mute: true }, { top: 50, lh: 10, n: 2 }], 70, 'all'), '1 2 3 4');
  assert.equal(no([{ top: 0, lh: 20, n: 9, tail: 10 }], 70, 'page'), '1 2 3 4 1 2 3 1 2'); // 最後の行は、行間の余分がはみ出してもよい
  assert.equal(no([{ top: 0, lh: 10, n: 1 }, { top: 10, lh: 200, n: 1, mute: true }, { top: 210, lh: 10, n: 1 }], 70, 'page'), '1 1');
});

test('改ページの挿入と削除', async () => {
  const { Editor, insertBreak } = await import('../web/editor.js'), { TextSelection } = await import('../web/vendor/pm.js');
  const box = document.body.appendChild(document.createElement('div')), ed = new Editor(box, '<p id="a">abcd</p>\n<p id="b">next</p>\n', { library: lib, format: () => ({ style: {}, levels: [] }), editable: () => true });
  const { view } = ed, at = (p) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, p))), put = () => insertBreak(view.state, view.dispatch), look = () => norm(docText(ed.doc)).replace(/<hr data-page="1">/g, '---').trim().split('\n').join('|');
  const key = (k) => view.someProp('handleKeyDown', (f) => f(view, new dom.window.KeyboardEvent('keydown', { key: k })));
  at(3); put(); assert.equal(look(), '<p>ab</p>|---|<p>cd</p>|<p>next</p>'); assert.equal(new Set(docText(ed.doc).match(/id="[^"]+"/g)).size, 4);
  assert.equal(view.state.selection.$from.parent.textContent, 'cd'); key('Backspace'); assert.equal(look(), '<p>ab</p>|<p>cd</p>|<p>next</p>');
  at(1); put(); assert.equal(look(), '---|<p>ab</p>|<p>cd</p>|<p>next</p>'); key('Backspace');
  at(ed.doc.content.size - 1); put(); assert.equal(look(), '<p>ab</p>|<p>cd</p>|<p>next</p>|---|<p></p>');
  at(ed.doc.content.size - 4); key('Delete'); assert.equal(look(), '<p>ab</p>|<p>cd</p>|<p>next</p>|<p></p>');
  ed.destroy(); box.remove();
});
