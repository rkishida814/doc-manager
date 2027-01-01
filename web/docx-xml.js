// Word の XML を読むための小さな関数。読み込み（docx-import.js）と閲覧（docx-view.js）で共用
export const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const kids = (e, n) => [...(e?.children || [])].filter((c) => c.namespaceURI === W && (!n || c.localName === n));
export const kid = (e, n) => kids(e, n)[0];
export const all = (e, n) => [...e.getElementsByTagNameNS(W, n)];
export const val = (e, k = 'val') => e?.getAttributeNS(W, k) ?? null;
export const on = (e) => Boolean(e) && !['0', 'false', 'none'].includes(val(e));
