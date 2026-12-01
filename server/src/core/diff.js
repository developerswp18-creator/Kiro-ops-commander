/** Minimal LCS line diff that renders GitHub-style unified diffs. */

function diffOps(a, b) {
  const n = a.length;
  const m = b.length;
  // Very large inputs: fall back to a whole-file replace instead of an O(n*m) table
  if (n * m > 400_000) return [...a.map((s) => ['-', s]), ...b.map((s) => ['+', s])];
  const w = m + 1;
  const dp = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push([' ', a[i]]);
      i++;
      j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) ops.push(['-', a[i++]]);
    else ops.push(['+', b[j++]]);
  }
  while (i < n) ops.push(['-', a[i++]]);
  while (j < m) ops.push(['+', b[j++]]);
  return ops;
}

/**
 * @returns {{patch:string, additions:number, deletions:number, hunks:number}}
 */
export function unifiedDiff(path, before, after, context = 3) {
  const a = String(before ?? '').split('\n').slice(0, 600);
  const b = String(after ?? '').split('\n').slice(0, 600);
  const ops = diffOps(a, b);
  const additions = ops.filter((o) => o[0] === '+').length;
  const deletions = ops.filter((o) => o[0] === '-').length;

  const header = [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`];
  if (!additions && !deletions) return { patch: header.join('\n'), additions, deletions, hunks: 0 };

  // positions of changes
  const changed = [];
  ops.forEach((o, idx) => o[0] !== ' ' && changed.push(idx));
  const ranges = [];
  for (const idx of changed) {
    const start = Math.max(0, idx - context);
    const end = Math.min(ops.length - 1, idx + context);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }

  // line numbers at each op index
  const aLine = [];
  const bLine = [];
  let ai = 1;
  let bi = 1;
  for (const [t] of ops) {
    aLine.push(ai);
    bLine.push(bi);
    if (t !== '+') ai++;
    if (t !== '-') bi++;
  }

  const out = [...header];
  for (const [s, e] of ranges) {
    const slice = ops.slice(s, e + 1);
    const aLen = slice.filter((o) => o[0] !== '+').length;
    const bLen = slice.filter((o) => o[0] !== '-').length;
    out.push(`@@ -${aLen ? aLine[s] : aLine[s] - 1},${aLen} +${bLen ? bLine[s] : bLine[s] - 1},${bLen} @@`);
    for (const [t, line] of slice) out.push(`${t}${line}`);
  }
  return { patch: out.join('\n'), additions, deletions, hunks: ranges.length };
}
