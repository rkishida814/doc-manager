// 原稿 → Word。見出し・文字の書式・表・コメント（返信つき）・Mendeley Cite の引用を書き出す
import { citeOrder } from './editor.js';
import { DEFAULT_LEVELS, nameOf } from '../src/core/blocks.js';
import { CELL, styleOf, eachFormat, levelStyle, diffFmt, ownOf } from './format.js';
import { citeText, refText, DEFAULT_STYLE } from './cite.js';

const esc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" mc:Ignorable="w14 w15"';
const b64 = (s) => { const b = new TextEncoder().encode(s); let o = ''; for (let i = 0; i < b.length; i += 0x8000) o += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(o); };
const JC = { left: 'left', center: 'center', right: 'right', justify: 'both' };

const fonts = (latin, ja) => `<w:rFonts w:ascii="${esc(latin)}" w:hAnsi="${esc(latin)}" w:eastAsia="${esc(ja)}" w:cs="${esc(latin)}"/>`;
// 段落の設定。d は書く必要のある項目、e は効いている値、size は字下げの 1 文字の大きさ
function layout(d, e, size) {
  const has = (...ks) => ks.some((k) => d[k] !== undefined), pos = (k, v, chars = v) => `w:${k}="${Math.round(v * size * 20)}" w:${k}Chars="${Math.round(chars * 100)}"`; // Word の leftChars は、ぶら下げの分を含まない（left は含む）
  return (has('before', 'after', 'line') ? `<w:spacing w:before="${Math.round(e.before * 240)}" w:after="${Math.round(e.after * 240)}" w:line="${Math.round(e.line * 240)}" w:lineRule="auto"/>` : '')
    + (has('left', 'right', 'first') ? `<w:ind ${pos('left', e.left, e.left + Math.min(0, e.first))} ${pos('right', e.right)} ${e.first < 0 ? pos('hanging', -e.first) : pos('firstLine', e.first)}/>` : '')
    + (has('align') ? `<w:jc w:val="${JC[e.align]}"/>` : '');
}
// o は、段落・範囲の設定から来る文字の書式（文字ごとの書式が優先）
function rPr(marks, extra = '', o = {}) {
  const m = Object.fromEntries(marks.map((k) => [k.type.name, k.attrs]));
  if (o.size && !m.size) m.size = { pt: o.size };
  // 要素の順は Word の決まりに合わせる
  const x = (m.font ? `<w:rFonts w:ascii="${esc(m.font.name)}" w:hAnsi="${esc(m.font.name)}" w:eastAsia="${esc(m.font.name)}" w:cs="${esc(m.font.name)}"/>` : o.latin ? fonts(o.latin, o.ja) : '')
    + (m.b || o.b ? '<w:b/>' : o.b === 0 ? '<w:b w:val="0"/>' : '') + (m.i || o.i ? '<w:i/>' : o.i === 0 ? '<w:i w:val="0"/>' : '') + (m.s ? '<w:strike/>' : '') + (m.color ? `<w:color w:val="${m.color.v.slice(1).toUpperCase()}"/>` : '')
    + (m.size ? `<w:sz w:val="${Math.round(m.size.pt * 2)}"/><w:szCs w:val="${Math.round(m.size.pt * 2)}"/>` : '')
    + (m.u ? '<w:u w:val="single"/>' : '') + (m.sub ? '<w:vertAlign w:val="subscript"/>' : m.sup ? '<w:vertAlign w:val="superscript"/>' : '') + extra;
  return x ? `<w:rPr>${x}</w:rPr>` : '';
}
const text = (t) => t.split('\t').map((s) => (s ? `<w:t xml:space="preserve">${esc(s)}</w:t>` : '')).join('<w:tab/>');

// style: 文書全体の書式、levels: レイアウトレベル、library: Map(id → CSL)、comments: 配列、mendeley: 引用スタイル
export function docxParts(doc, { style: given, levels = DEFAULT_LEVELS, library, comments = [], mendeley = DEFAULT_STYLE }) {
  const style = styleOf(given), PLAIN = layout(CELL, CELL, style.size); // 表・フッター・コメントの段落
  const names = levels.filter((l) => l.id !== 't'), styleId = (lv) => (lv === 't' ? 'Title' : `Heading${Math.min(9, (names.findIndex((l) => l.id === lv) + 1) || names.length || 1)}`);
  const order = citeOrder(doc), citations = [];

  // コメントが付いている最初と最後の文字を先に調べる
  const first = new Map(), last = new Map(), live = new Map(comments.map((c) => [c.id, c]));
  let i = 0;
  doc.descendants((n) => { if (!n.isInline) return; i++; for (const m of n.marks) if (m.type.name === 'comment' && live.has(m.attrs.id)) { if (!first.has(m.attrs.id)) first.set(m.attrs.id, i); last.set(m.attrs.id, i); } });
  const threads = new Map(); // コメントの id → Word での番号（本体と返信）
  const list = [];
  for (const id of first.keys()) {
    const c = live.get(id), nums = [];
    [c, ...(c.replies || [])].forEach((x, k) => { nums.push(list.length); list.push({ ...x, parent: k ? nums[0] : null, done: c.resolved }); });
    threads.set(id, nums);
  }

  let at = 0;
  let run = {}; // いまの段落で、文字ごとに書く必要のある書式
  const inline = (n) => {
    at++;
    const ids = n.marks.filter((m) => m.type.name === 'comment' && threads.has(m.attrs.id)).map((m) => m.attrs.id);
    let x = ids.filter((c) => first.get(c) === at).flatMap((c) => threads.get(c)).map((k) => `<w:commentRangeStart w:id="${k}"/>`).join('');
    if (n.isText) x += `<w:r>${rPr(n.marks, '', run)}${text(n.text)}</w:r>`;
    else if (n.type.name === 'br') x += '<w:r><w:br/></w:r>';
    else if (n.type.name === 'cite') {
      const refs = n.attrs.refs.split(','), shown = citeText(refs.map((r) => order.get(r) || 0));
      const items = refs.filter((r) => library.has(r)).map((r) => ({ id: r, itemData: library.get(r), isTemporary: false }));
      if (items.length) {
        const cit = { citationID: `MENDELEY_CITATION_${crypto.randomUUID()}`, properties: { noteIndex: 0 }, isEdited: false, manualOverride: { isManuallyOverridden: false, citeprocText: shown, manualOverrideText: '' }, citationItems: items };
        const tag = `MENDELEY_CITATION_v3_${b64(JSON.stringify(cit))}`;
        citations.push({ ...cit, citationTag: tag });
        x += `<w:sdt><w:sdtPr>${rPr(n.marks, '', run)}<w:tag w:val="${tag}"/><w:id w:val="${1000 + citations.length}"/></w:sdtPr><w:sdtContent><w:r>${rPr(n.marks, '', run)}<w:t>${esc(shown)}</w:t></w:r></w:sdtContent></w:sdt>`;
      } else x += `<w:r>${rPr(n.marks, '', run)}<w:t>${esc(shown)}</w:t></w:r>`;
    }
    const ends = ids.filter((c) => last.get(c) === at).flatMap((c) => threads.get(c));
    return x + ends.map((k) => `<w:commentRangeEnd w:id="${k}"/>`).join('') + ends.map((k) => `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${k}"/></w:r>`).join('');
  };
  // ref は Word のスタイルが持つ書式、e は効いている書式
  const para = (n, e, ref, id = '', direct = '') => {
    const d = diffFmt(e, ref);
    if (d.latin || d.ja) Object.assign(d, { latin: e.latin, ja: e.ja });
    run = d;
    const p = (id ? `<w:pStyle w:val="${id}"/>` : '') + (direct || layout(d, e, style.size));
    let x = '';
    n.forEach((c) => { x += inline(c); });
    return `<w:p>${p ? `<w:pPr>${p}</w:pPr>` : ''}${x}</w:p>`;
  };
  const table = (t) => {
    const grid = []; // 縦に結合したセルが、下の行のどこを占めるか
    let cols = 0, rows = '';
    t.forEach((row, _, ri) => {
      grid[ri] ||= [];
      let ci = 0, x = '';
      const fill = () => { while (grid[ri][ci]) { const s = grid[ri][ci]; x += `<w:tc><w:tcPr>${s > 1 ? `<w:gridSpan w:val="${s}"/>` : ''}<w:vMerge/></w:tcPr><w:p><w:pPr>${PLAIN}</w:pPr></w:p></w:tc>`; ci += s; } };
      row.forEach((c) => {
        fill();
        const { colspan: cs, rowspan: rs } = c.attrs;
        for (let k = 1; k < rs; k++) (grid[ri + k] ||= [])[ci] = cs;
        let body = '';
        c.forEach((p) => { const e = { ...style, ...CELL, ...ownOf(p) }; body += para(p, e, style, '', layout(CELL, e, style.size)); });
        x += `<w:tc><w:tcPr>${cs > 1 ? `<w:gridSpan w:val="${cs}"/>` : ''}${rs > 1 ? '<w:vMerge w:val="restart"/>' : ''}</w:tcPr>${body}</w:tc>`;
        ci += cs;
      });
      fill();
      cols = Math.max(cols, ci);
      rows += `<w:tr>${x}</w:tr>`;
    });
    const bd = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${bd}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${Math.floor(9026 / cols)}"/>`.repeat(cols)}</w:tblGrid>${rows}</w:tbl><w:p/>`;
  };
  let body = '', bib = false;
  eachFormat(doc, levels, (n, _, own) => {
    const e = { ...style, ...own };
    if (n.type.name === 'paragraph') body += para(n, e, style);
    else if (n.type.name === 'heading') body += para(n, e, { ...style, ...levelStyle(levels, n.attrs.lv) }, styleId(n.attrs.lv));
    else if (n.type.name === 'table') body += table(n);
    else if (n.type.name === 'pagebreak') body += `<w:p><w:pPr>${PLAIN}</w:pPr><w:r><w:br w:type="page"/></w:r></w:p>`; // 段落の設定（pageBreakBefore）にすると、Word で段落の左に黒い四角が出る
    else if (n.type.name === 'bibliography' && !bib) {
      bib = true;
      const ind = layout({ ...diffFmt(e, style), left: e.left, right: e.right, first: e.first, align: e.align }, e, style.size), ps = [...order].map(([id, k]) => `<w:p><w:pPr>${ind}</w:pPr><w:r><w:t xml:space="preserve">[${k}]</w:t><w:tab/><w:t xml:space="preserve">${esc(refText(library.get(id)))}</w:t></w:r></w:p>`).join('');
      if (ps) body += `<w:sdt><w:sdtPr><w:tag w:val="MENDELEY_BIBLIOGRAPHY"/><w:id w:val="999"/></w:sdtPr><w:sdtContent>${ps}</w:sdtContent></w:sdt>`;
    }
  });

  const sz = (pt) => `<w:sz w:val="${Math.round(pt * 2)}"/><w:szCs w:val="${Math.round(pt * 2)}"/>`;
  // レイアウトレベルを Word の組み込みの見出しにする。付けた名前は別名（aliases）に入れる
  const headStyle = (id, name, l, k) => {
    const e = { ...style, ...levelStyle(levels, l.id) };
    return `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:aliases w:val="${esc(l.name.replace(/,/g, ' '))}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${layout(e, e, style.size)}${k ? `<w:outlineLvl w:val="${k - 1}"/>` : ''}</w:pPr>${rPr([], '', { ...e, latin: undefined }) || ''}</w:style>`;
  };
  const head = levels.filter((l) => l.id === 't').map((l) => headStyle('Title', 'Title', l, 0)).join('') + names.slice(0, 9).map((l, i2) => headStyle(`Heading${i2 + 1}`, `heading ${i2 + 1}`, l, i2 + 1)).join('');
  const files = {
    'word/document.xml': `${X}<w:document ${NS}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>${style.lineNo ? `<w:lnNumType w:countBy="1" w:restart="${style.lineNo === 'page' ? 'newPage' : 'continuous'}"/>` : ''}</w:sectPr></w:body></w:document>`,
    'word/styles.xml': `${X}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${fonts(style.latin, style.ja)}${sz(style.size)}<w:lang w:val="en-US" w:eastAsia="ja-JP"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr>${layout(style, style, style.size)}</w:pPr></w:style>${head}<w:style w:type="character" w:styleId="CommentReference"><w:name w:val="annotation reference"/><w:rPr><w:sz w:val="16"/></w:rPr></w:style></w:styles>`,
    'word/footer1.xml': `${X}<w:ftr ${NS}><w:p><w:pPr>${layout(CELL, { ...CELL, align: 'center' }, style.size)}</w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`,
  };
  const RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = [['rIdS', `${RT}/styles`, 'styles.xml'], ['rIdF', `${RT}/footer`, 'footer1.xml']];
  const types = [['/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'], ['/word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'], ['/word/footer1.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml']];
  const top = [['rId1', `${RT}/officeDocument`, 'word/document.xml']];
  if (list.length) {
    const pid = (k) => (0x10000000 + k).toString(16).toUpperCase();
    files['word/comments.xml'] = `${X}<w:comments ${NS}>${list.map((c, k) => {
      const ls = String(c.text).split('\n');
      return `<w:comment w:id="${k}" w:author="${esc(nameOf(c))}" w:date="${esc(String(c.at).replace(/\.\d+/, ''))}" w:initials="${esc(String(c.author).slice(0, 2))}">${ls.map((l, q) => `<w:p${q === ls.length - 1 ? ` w14:paraId="${pid(k)}"` : ''}><w:pPr>${PLAIN}</w:pPr><w:r><w:t xml:space="preserve">${esc(l)}</w:t></w:r></w:p>`).join('')}</w:comment>`;
    }).join('')}</w:comments>`;
    files['word/commentsExtended.xml'] = `${X}<w15:commentsEx ${NS}>${list.map((c, k) => `<w15:commentEx w15:paraId="${pid(k)}"${c.parent !== null ? ` w15:paraIdParent="${pid(c.parent)}"` : ''} w15:done="${c.done ? 1 : 0}"/>`).join('')}</w15:commentsEx>`;
    rels.push(['rIdC', `${RT}/comments`, 'comments.xml'], ['rIdE', 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended', 'commentsExtended.xml']);
    types.push(['/word/comments.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml'], ['/word/commentsExtended.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml']);
  }
  if (citations.length) {
    const prop = (k, v) => `<we:property name="${k}" value="${esc(v)}"/>`;
    files['word/webextensions/webextension1.xml'] = `${X}<we:webextension xmlns:we="http://schemas.microsoft.com/office/webextensions/webextension/2010/11" id="{${crypto.randomUUID().toUpperCase()}}"><we:reference id="WA104382081" version="1.55.1.0" store="Omex" storeType="OMEX"/><we:alternateReferences><we:reference id="WA104382081" version="1.55.1.0" store="WA104382081" storeType="OMEX"/></we:alternateReferences><we:properties>${prop('MENDELEY_BIBLIOGRAPHY_IS_DIRTY', 'true')}${prop('MENDELEY_BIBLIOGRAPHY_LAST_MODIFIED', Date.now())}${prop('MENDELEY_CITATIONS', JSON.stringify(citations))}${prop('MENDELEY_CITATIONS_LOCALE_CODE', '"en-US"')}${prop('MENDELEY_CITATIONS_STYLE', JSON.stringify(mendeley))}</we:properties><we:bindings/><we:snapshot xmlns:r="${RT}"/></we:webextension>`;
    files['word/webextensions/taskpanes.xml'] = `${X}<wetp:taskpanes xmlns:wetp="http://schemas.microsoft.com/office/webextensions/taskpanes/2010/11"><wetp:taskpane dockstate="right" visibility="0" width="350" row="3"><wetp:webextensionref xmlns:r="${RT}" r:id="rId1"/></wetp:taskpane></wetp:taskpanes>`;
    files['word/webextensions/_rels/taskpanes.xml.rels'] = relXML([['rId1', 'http://schemas.microsoft.com/office/2011/relationships/webextension', 'webextension1.xml']]);
    top.push(['rId2', 'http://schemas.microsoft.com/office/2011/relationships/webextensiontaskpanes', 'word/webextensions/taskpanes.xml']);
    types.push(['/word/webextensions/taskpanes.xml', 'application/vnd.ms-office.webextensiontaskpanes+xml'], ['/word/webextensions/webextension1.xml', 'application/vnd.ms-office.webextension+xml']);
  }
  files['word/_rels/document.xml.rels'] = relXML(rels);
  files['_rels/.rels'] = relXML(top);
  files['[Content_Types].xml'] = `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join('')}</Types>`;
  return files;
}
const relXML = (l) => `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${l.map(([id, t, to]) => `<Relationship Id="${id}" Type="${t}" Target="${to}"/>`).join('')}</Relationships>`;

export async function toDocx(doc, opts) {
  const zip = new window.JSZip(), files = docxParts(doc, opts);
  zip.file('[Content_Types].xml', files['[Content_Types].xml']); // Word は先頭にあることを想定している
  for (const [p, x] of Object.entries(files)) zip.file(p, x, { createFolders: false });
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
