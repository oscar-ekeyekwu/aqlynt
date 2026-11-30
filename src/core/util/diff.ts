/**
 * Line-based Myers diff producing unified-diff text. Dependency-free; adequate for source files.
 * Falls back to a whole-file replacement hunk for very large inputs to bound CPU time.
 */

type Op = { kind: 'eq' | 'del' | 'add'; line: string };

function myers(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  if (max === 0) return [];
  if (n * m > 25_000_000) {
    return [...a.map((line) => ({ kind: 'del' as const, line })), ...b.map((line) => ({ kind: 'add' as const, line }))];
  }
  const offset = max;
  let v: Int32Array = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) x = v[offset + k + 1]!;
      else x = v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        trace.push(v.slice());
        break outer;
      }
    }
  }
  // Backtrack
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 2; d >= 0 && (x > 0 || y > 0); d--) {
    v = trace[d]!;
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) prevK = k + 1;
    else prevK = k - 1;
    const prevX = v[offset + prevK]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ kind: 'eq', line: a[x - 1]! });
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) ops.push({ kind: 'add', line: b[y - 1]! });
      else ops.push({ kind: 'del', line: a[x - 1]! });
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    ops.push({ kind: 'eq', line: a[x - 1]! });
    x--;
    y--;
  }
  return ops.reverse();
}

function splitLines(text: string | null): string[] {
  if (text === null || text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((l) => l.replace(/\r$/, ''));
}

export interface DiffStats {
  additions: number;
  deletions: number;
}

export function unifiedDiff(path: string, before: string | null, after: string | null, context = 3): { diff: string; stats: DiffStats } {
  const a = splitLines(before);
  const b = splitLines(after);
  const ops = myers(a, b);
  const stats: DiffStats = { additions: 0, deletions: 0 };
  for (const op of ops) {
    if (op.kind === 'add') stats.additions++;
    else if (op.kind === 'del') stats.deletions++;
  }
  const header = [`--- ${before === null ? '/dev/null' : `a/${path}`}`, `+++ ${after === null ? '/dev/null' : `b/${path}`}`];
  if (stats.additions === 0 && stats.deletions === 0) return { diff: '', stats };

  const out: string[] = [...header];
  let i = 0;
  let aLine = 1;
  let bLine = 1;
  while (i < ops.length) {
    // find next change
    let j = i;
    while (j < ops.length && ops[j]!.kind === 'eq') j++;
    if (j >= ops.length) break;
    const start = Math.max(i, j - context);
    // advance line counters to start
    for (let t = i; t < start; t++) {
      aLine++;
      bLine++;
    }
    let end = j;
    // extend hunk while changes are within 2*context of each other
    for (;;) {
      while (end < ops.length && ops[end]!.kind !== 'eq') end++;
      let eqRun = 0;
      let probe = end;
      while (probe < ops.length && ops[probe]!.kind === 'eq' && eqRun <= context * 2) {
        probe++;
        eqRun++;
      }
      if (probe < ops.length && ops[probe]!.kind !== 'eq' && eqRun <= context * 2) {
        end = probe;
        continue;
      }
      end = Math.min(ops.length, end + context);
      break;
    }
    const hunk = ops.slice(start, end);
    const aCount = hunk.filter((o) => o.kind !== 'add').length;
    const bCount = hunk.filter((o) => o.kind !== 'del').length;
    out.push(`@@ -${aCount === 0 ? aLine - 1 : aLine},${aCount} +${bCount === 0 ? bLine - 1 : bLine},${bCount} @@`);
    for (const op of hunk) {
      out.push(`${op.kind === 'eq' ? ' ' : op.kind === 'add' ? '+' : '-'}${op.line}`);
      if (op.kind !== 'add') aLine++;
      if (op.kind !== 'del') bLine++;
    }
    i = end;
  }
  return { diff: `${out.join('\n')}\n`, stats };
}
