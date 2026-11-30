export interface Diagnostic {
  path: string;
  line?: number;
  column?: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
  code?: string;
  source: string;
}

const PATTERNS: Array<{ re: RegExp; map: (m: RegExpExecArray) => Omit<Diagnostic, 'source'> }> = [
  // TypeScript: src/a.ts(10,5): error TS2322: message
  {
    re: /^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)$/,
    map: (m) => ({ path: m[1]!, line: +m[2]!, column: +m[3]!, severity: m[4] as 'error' | 'warning', code: m[5]!, message: m[6]! }),
  },
  // gcc/clang/go/ruff/eslint-unix: path:line:col: error: message  |  path:line:col: CODE message
  {
    re: /^([^\s:][^:]*?):(\d+):(\d+):\s+(?:(error|warning|note|info)(?:\[([^\]]+)\])?:?\s+)?(.+)$/,
    map: (m) => ({
      path: m[1]!,
      line: +m[2]!,
      column: +m[3]!,
      severity: m[4] === 'warning' ? 'warning' : m[4] === 'note' || m[4] === 'info' ? 'info' : 'error',
      ...(m[5] ? { code: m[5] } : {}),
      message: m[6]!,
    }),
  },
  // mypy: path:line: error: message
  {
    re: /^([^\s:][^:]*?\.py):(\d+):\s+(error|warning|note):\s+(.+)$/,
    map: (m) => ({ path: m[1]!, line: +m[2]!, severity: m[3] === 'warning' ? 'warning' : m[3] === 'note' ? 'info' : 'error', message: m[4]! }),
  },
];

/** Best-effort extraction of file diagnostics from compiler / linter / test output. */
export function parseDiagnostics(output: string, source: string, root?: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const lines = output.split(/\r?\n/);
  let stylishFile: string | null = null;
  for (let i = 0; i < lines.length && out.length < 1000; i++) {
    const line = lines[i]!.replace(/\x1b\[[0-9;]*m/g, '');
    // rustc: error[E0308]: msg \n  --> src/main.rs:3:5
    const rust = /^(error|warning)(?:\[(\w+)\])?:\s+(.+)$/.exec(line);
    if (rust) {
      const loc = /^\s*-->\s+(.+?):(\d+):(\d+)/.exec(lines[i + 1] ?? '');
      if (loc) {
        out.push({ path: loc[1]!, line: +loc[2]!, column: +loc[3]!, severity: rust[1] as 'error' | 'warning', ...(rust[2] ? { code: rust[2] } : {}), message: rust[3]!, source });
        i++;
        continue;
      }
    }
    // eslint "stylish": a file path line followed by "  12:5  error  message  rule"
    if (/^(\/|[A-Za-z]:\\|\.{0,2}[\w@-])[^\s]*\.\w+$/.test(line.trim()) && !line.startsWith(' ')) {
      stylishFile = line.trim();
      continue;
    }
    const stylish = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.+?)(?:\s{2,}(\S+))?$/.exec(line);
    if (stylish && stylishFile) {
      out.push({ path: stylishFile, line: +stylish[1]!, column: +stylish[2]!, severity: stylish[3] as 'error' | 'warning', message: stylish[4]!, ...(stylish[5] ? { code: stylish[5] } : {}), source });
      continue;
    }
    for (const p of PATTERNS) {
      const m = p.re.exec(line);
      if (m) {
        const d = p.map(m);
        if (/^https?$/.test(d.path) || d.path.length > 400) break;
        out.push({ ...d, source });
        break;
      }
    }
  }
  if (root) {
    const prefix = root.replace(/\\/g, '/').replace(/\/?$/, '/');
    for (const d of out) {
      const p = d.path.replace(/\\/g, '/');
      d.path = p.toLowerCase().startsWith(prefix.toLowerCase()) ? p.slice(prefix.length) : p;
    }
  }
  return out;
}

/** Latest diagnostics per project and source (in memory; also summarized into the ledger). */
export class DiagnosticsStore {
  private readonly byProject = new Map<string, Map<string, { at: string; items: Diagnostic[] }>>();

  set(projectId: string, source: string, items: Diagnostic[]): void {
    let m = this.byProject.get(projectId);
    if (!m) {
      m = new Map();
      this.byProject.set(projectId, m);
    }
    m.set(source, { at: new Date().toISOString(), items });
  }

  get(projectId: string): Array<{ source: string; at: string; items: Diagnostic[] }> {
    return [...(this.byProject.get(projectId)?.entries() ?? [])].map(([source, v]) => ({ source, ...v }));
  }
}

/** Heuristic test summary extraction across common runners. */
export function summarizeTestOutput(output: string): { passed?: number; failed?: number; skipped?: number } {
  const clean = output.replace(/\x1b\[[0-9;]*m/g, '');
  const num = (re: RegExp): number | undefined => {
    const all = [...clean.matchAll(re)];
    const last = all[all.length - 1];
    return last ? Number(last[1]) : undefined;
  };
  const passed = num(/(\d+)\s+(?:passed|passing)\b/gi) ?? num(/\bok\s+.*\((\d+) tests?\)/gi) ?? num(/Passed:\s+(\d+)/g);
  const failed = num(/(\d+)\s+(?:failed|failing)\b/gi) ?? num(/Failed:\s+(\d+)/g);
  const skipped = num(/(\d+)\s+(?:skipped|pending|ignored)\b/gi);
  return { ...(passed !== undefined ? { passed } : {}), ...(failed !== undefined ? { failed } : {}), ...(skipped !== undefined ? { skipped } : {}) };
}
