// 原稿 → Word。見出し・文字の書式・表・コメント（返信つき）・Mendeley Cite の引用を書き出す
import { citeOrder } from './editor.js';
import { citeText, refText, DEFAULT_STYLE } from './cite.js';

const esc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" mc:Ignorable="w14 w15"';
const b64 = (s) => { const b = new TextEncoder().encode(s); let o = ''; for (let i = 0; i < b.length; i += 0x8000) o += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(o); };
const JC = { left: 'left', center: 'center', right: 'right', justify: 'both' };

function rPr(marks, extra = '') {
  const m = Object.fromEntries(marks.map((k) => [k.type.name, k.attrs]));
  // 要素の順は Word の決まりに合わせる
  const x = (m.font ? `<w:rFonts w:ascii="${esc(m.font.name)}" w:hAnsi="${esc(m.font.name)}" w:eastAsia="${esc(m.font.name)}" w:cs="${esc(m.font.name)}"/>` : '')
    + (m.b ? '<w:b/>' : '') + (m.i ? '<w:i/>' : '') + (m.s ? '<w:strike/>' : '') + (m.color ? `<w:color w:val="${m.color.v.slice(1).toUpperCase()}"/>` : '')
    + (m.size ? `<w:sz w:val="${Math.round(m.size.pt * 2)}"/><w:szCs w:val="${Math.round(m.size.pt * 2)}"/>` : '')
    + (m.u ? '<w:u w:val="single"/>' : '') + (m.sub ? '<w:vertAlign w:val="subscript"/>' : m.sup ? '<w:vertAlign w:val="superscript"/>' : '') + extra;
  return x ? `<w:rPr>${x}</w:rPr>` : '';
}
const text = (t) => t.split('\t').map((s) => (s ? `<w:t xml:space="preserve">${esc(s)}</w:t>` : '')).join('<w:tab/>');

// style: { latin, ja, size, line }、library: Map(id → CSL)、comments: 配列、mendeley: 引用スタイル
export function docxParts(doc, { style, library, comments = [], mendeley = DEFAULT_STYLE }) {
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
  const inline = (n) => {
    at++;
    const ids = n.marks.filter((m) => m.type.name === 'comment' && threads.has(m.attrs.id)).map((m) => m.attrs.id);
    let x = ids.filter((c) => first.get(c) === at).flatMap((c) => threads.get(c)).map((k) => `<w:commentRangeStart w:id="${k}"/>`).join('');
    if (n.isText) x += `<w:r>${rPr(n.marks)}${text(n.text)}</w:r>`;
    else if (n.type.name === 'br') x += '<w:r><w:br/></w:r>';
    else if (n.type.name === 'cite') {
      const refs = n.attrs.refs.split(','), shown = citeText(refs.map((r) => order.get(r) || 0));
      const items = refs.filter((r) => library.has(r)).map((r) => ({ id: r, itemData: library.get(r), isTemporary: false }));
      if (items.length) {
        const cit = { citationID: `MENDELEY_CITATION_${crypto.randomUUID()}`, properties: { noteIndex: 0 }, isEdited: false, manualOverride: { isManuallyOverridden: false, citeprocText: shown, manualOverrideText: '' }, citationItems: items };
        const tag = `MENDELEY_CITATION_v3_${b64(JSON.stringify(cit))}`;
        citations.push({ ...cit, citationTag: tag });
        x += `<w:sdt><w:sdtPr>${rPr(n.marks)}<w:tag w:val="${tag}"/><w:id w:val="${1000 + citations.length}"/></w:sdtPr><w:sdtContent><w:r>${rPr(n.marks)}<w:t>${esc(shown)}</w:t></w:r></w:sdtContent></w:sdt>`;
      } else x += `<w:r>${rPr(n.marks)}<w:t>${esc(shown)}</w:t></w:r>`;
    }
    const ends = ids.filter((c) => last.get(c) === at).flatMap((c) => threads.get(c));
    return x + ends.map((k) => `<w:commentRangeEnd w:id="${k}"/>`).join('') + ends.map((k) => `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${k}"/></w:r>`).join('');
  };
  const para = (n, styleId) => {
    const p = (styleId ? `<w:pStyle w:val="${styleId}"/>` : '') + (n.attrs.align ? `<w:jc w:val="${JC[n.attrs.align]}"/>` : '');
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
      const fill = () => { while (grid[ri][ci]) { const s = grid[ri][ci]; x += `<w:tc><w:tcPr>${s > 1 ? `<w:gridSpan w:val="${s}"/>` : ''}<w:vMerge/></w:tcPr><w:p/></w:tc>`; ci += s; } };
      row.forEach((c) => {
        fill();
        const { colspan: cs, rowspan: rs } = c.attrs;
        for (let k = 1; k < rs; k++) (grid[ri + k] ||= [])[ci] = cs;
        let body = '';
        c.forEach((p) => { body += para(p); });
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
  doc.forEach((n) => {
    if (n.type.name === 'paragraph') body += para(n);
    else if (n.type.name === 'heading') body += para(n, n.attrs.level ? `Heading${n.attrs.level}` : 'Title');
    else if (n.type.name === 'table') body += table(n);
    else if (n.type.name === 'bibliography' && !bib) {
      bib = true;
      const ps = [...order].map(([id, k]) => `<w:p><w:pPr><w:ind w:left="640" w:hanging="640"/></w:pPr><w:r><w:t xml:space="preserve">[${k}]</w:t><w:tab/><w:t xml:space="preserve">${esc(refText(library.get(id)))}</w:t></w:r></w:p>`).join('');
      if (ps) body += `<w:sdt><w:sdtPr><w:tag w:val="MENDELEY_BIBLIOGRAPHY"/><w:id w:val="999"/></w:sdtPr><w:sdtContent>${ps}</w:sdtContent></w:sdt>`;
    }
  });

  const f = `<w:rFonts w:ascii="${esc(style.latin)}" w:hAnsi="${esc(style.latin)}" w:eastAsia="${esc(style.ja)}" w:cs="${esc(style.latin)}"/>`;
  const sz = (pt) => `<w:sz w:val="${Math.round(pt * 2)}"/><w:szCs w:val="${Math.round(pt * 2)}"/>`;
  const head = [1, 2, 3].map((l) => `<w:style w:type="paragraph" w:styleId="Heading${l}"><w:name w:val="heading ${l}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${l - 1}"/></w:pPr><w:rPr>${l < 3 ? '<w:b/>' : ''}${l > 1 ? '<w:i/>' : ''}${sz(style.size + (l === 1 ? 1 : 0))}</w:rPr></w:style>`).join('');
  const files = {
    'word/document.xml': `${X}<w:document ${NS}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/styles.xml': `${X}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${f}${sz(style.size)}<w:lang w:val="en-US" w:eastAsia="ja-JP"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="${Math.round(style.line * 240)}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/>${sz(style.size + 4)}</w:rPr></w:style>${head}<w:style w:type="character" w:styleId="CommentReference"><w:name w:val="annotation reference"/><w:rPr><w:sz w:val="16"/></w:rPr></w:style></w:styles>`,
    'word/footer1.xml': `${X}<w:ftr ${NS}><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`,
  };
  const RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = [['rIdS', `${RT}/styles`, 'styles.xml'], ['rIdF', `${RT}/footer`, 'footer1.xml']];
  const types = [['/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'], ['/word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'], ['/word/footer1.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml']];
  const top = [['rId1', `${RT}/officeDocument`, 'word/document.xml']];
  if (list.length) {
    const pid = (k) => (0x10000000 + k).toString(16).toUpperCase();
    files['word/comments.xml'] = `${X}<w:comments ${NS}>${list.map((c, k) => {
      const ls = String(c.text).split('\n');
      return `<w:comment w:id="${k}" w:author="${esc(c.author)}" w:date="${esc(String(c.at).replace(/\.\d+/, ''))}" w:initials="${esc(String(c.author).slice(0, 2))}">${ls.map((l, q) => `<w:p${q === ls.length - 1 ? ` w14:paraId="${pid(k)}"` : ''}><w:r><w:t xml:space="preserve">${esc(l)}</w:t></w:r></w:p>`).join('')}</w:comment>`;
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
