// ポイントの決まり。記録するのは「その日に何をどれだけしたか」だけで、点数はここの表から計算する
// （表を変えると、過去の分も新しい表で計算し直される）
export const RULES = {
  login: 100, // その日に初めてプロジェクトを開いた
  written: { per: 20, pt: 10, name: '執筆' }, // 量の単位は text.js の unitsOf（日本語 20 文字 = 英語 10 語 ≒ 1 行）
  read: { per: 500, pt: 10, name: '原稿確認' },
  refs: { per: 1, pt: 5, name: '参考資料' },
  comments: { steps: [[1, 10], [3, 20], [5, 30], [10, 50]], name: 'コメント' }, // その日の合計が N 件に届くたびに加える
  ai: { steps: [[1, 10], [3, 20], [5, 30], [10, 50]], name: 'AI' },
};
export const RESET_HOUR = 5; // 日付が変わる時刻（使っている人の現地時間）

export function dayKey(d = new Date()) {
  const t = new Date(d.getTime() - RESET_HOUR * 3600e3);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}
export function dayPoints(d) {
  const out = { login: d.login ? RULES.login : 0 };
  for (const [k, r] of Object.entries(RULES)) {
    if (k === 'login') continue;
    const n = d[k] || 0;
    out[k] = r.per ? Math.floor(n / r.per) * r.pt : r.steps.reduce((s, [need, pt]) => s + (n >= need ? pt : 0), 0);
  }
  return out;
}
export const totalPoints = (days) => Object.values(days || {}).reduce((s, d) => s + Object.values(dayPoints(d)).reduce((a, b) => a + b, 0), 0);

// 保存前の記録を、保存済みの記録に足す
export function addDays(days, more, sign = 1) {
  const out = structuredClone(days || {});
  for (const [day, d] of Object.entries(more || {})) {
    const o = (out[day] ||= {});
    for (const [k, n] of Object.entries(d)) {
      if (k === 'login') { if (sign > 0) o.login = 1; else delete o.login; } else o[k] = Math.max(0, Math.round(((o[k] || 0) + sign * n) * 100) / 100);
      if (!o[k]) delete o[k];
    }
    if (!Object.keys(o).length) delete out[day];
  }
  return out;
}
