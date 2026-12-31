// 文字の数え方と、語単位の差分。ブラウザと Node の両方で使う
export const JA = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f]/;
const TOKEN = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f]|[\p{L}\p{N}]+|\s+|[^]/gu;

export const tokenize = (s) => s.match(TOKEN) || [];

// 文章の量。日本語 1 文字を 1、英語など 1 語を 2 と数える（読む時間がほぼ同じになる比）
export function unitsOf(text) {
  let n = 0;
  for (const t of tokenize(text)) {
    if (JA.test(t)) n += 1;
    else if (/[\p{L}\p{N}]/u.test(t)) n += 2;
  }
  return n;
}

// a, b は文字列の配列。戻り値は [種類, 開始, 終わり] の並び（'=' と '+' は b の、'-' は a の添字）
export function diffTokens(a, b) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const A = a.slice(s, a.length - e), B = b.slice(s, b.length - e);
  const raw = [];
  if (s) raw.push(['=', 0, s, 0]);
  for (const [k, i, j, ai] of myers(A, B)) raw.push([k, i + s, j + s, (ai ?? 0) + s]);
  if (e) raw.push(['=', b.length - e, b.length, a.length - e]);
  return tidy(raw, b);
}

function myers(A, B) {
  const N = A.length, M = B.length;
  if (!N && !M) return [];
  if (!N) return [['+', 0, M]];
  if (!M) return [['-', 0, N]];
  const MAX = Math.min(N + M, 800); // 違いが多すぎるときは、全体を書き換えたものとして示す
  const off = MAX + 1;
  let V = new Int32Array(2 * MAX + 3);
  const trace = [];
  let found = -1;
  outer: for (let d = 0; d <= MAX; d++) {
    trace.push(V.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && V[off + k - 1] < V[off + k + 1]) ? V[off + k + 1] : V[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && A[x] === B[y]) { x++; y++; }
      V[off + k] = x;
      if (x >= N && y >= M) { found = d; break outer; }
    }
  }
  if (found < 0) return [['-', 0, N], ['+', 0, M]];
  const steps = []; // 後ろから 1 つずつ
  let x = N, y = M;
  for (let d = found; d >= 0; d--) {
    V = trace[d];
    const k = x - y;
    const pk = k === -d || (k !== d && V[off + k - 1] < V[off + k + 1]) ? k + 1 : k - 1;
    const px = d ? V[off + pk] : 0, py = d ? px - pk : 0;
    while (x > px && y > py) { x--; y--; steps.push(['=', y, x]); }
    if (d) { if (x === px) steps.push(['+', --y]); else steps.push(['-', --x]); }
  }
  const out = [];
  for (const [t, i, ai] of steps.reverse()) {
    const last = out[out.length - 1];
    if (last && last[0] === t) last[2] = i + 1;
    else out.push([t, i, i + 1, ai]);
  }
  return out;
}

// 変更と変更の間に空白だけが残ると読みにくいので、まとめて 1 つの変更にする
function tidy(raw, b) {
  const out = [];
  let del = null, ins = null;
  const flush = () => { if (del) out.push(['-', ...del]); if (ins) out.push(['+', ...ins]); del = ins = null; };
  raw.forEach(([t, i, j, ai], n) => {
    if (t === '-') del = del ? [del[0], j] : [i, j];
    else if (t === '+') ins = ins ? [ins[0], j] : [i, j];
    else if (del && ins && n < raw.length - 1 && j - i === 1 && /^\s+$/.test(b[i])) { del = [del[0], ai + 1]; ins = [ins[0], j]; }
    else { flush(); out.push(['=', i, j]); }
  });
  flush();
  return out;
}

export function insertedUnits(oldText, newText) {
  const b = tokenize(newText);
  let n = 0;
  for (const [t, i, j] of diffTokens(tokenize(oldText), b)) if (t === '+') n += unitsOf(b.slice(i, j).join(''));
  return n;
}
