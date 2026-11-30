import type { ReactNode } from 'react';
import { CopyButton } from './CopyButton';

const MAX_LINES = 4000;

type RowKind = 'add' | 'del' | 'hunk' | 'meta' | 'ctx';

interface Row {
  kind: RowKind;
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Parses a unified diff into rows with old/new line numbers taken from the hunk headers. */
export function parseUnifiedDiff(diff: string): Row[] {
  const rows: Row[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('@@')) {
      const m = HUNK.exec(line);
      if (m) {
        oldNo = Number(m[1]);
        newNo = Number(m[2]);
      }
      rows.push({ kind: 'hunk', oldNo: null, newNo: null, text: line });
    } else if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) {
      rows.push({ kind: 'meta', oldNo: null, newNo: null, text: line });
    } else if (line.startsWith('+')) {
      rows.push({ kind: 'add', oldNo: null, newNo: newNo++, text: line.slice(1) });
    } else if (line.startsWith('-')) {
      rows.push({ kind: 'del', oldNo: oldNo++, newNo: null, text: line.slice(1) });
    } else if (line.startsWith('\\')) {
      rows.push({ kind: 'meta', oldNo: null, newNo: null, text: line });
    } else {
      rows.push({ kind: 'ctx', oldNo: oldNo++, newNo: newNo++, text: line.startsWith(' ') ? line.slice(1) : line });
    }
  }
  while (rows.length && rows[rows.length - 1]?.kind === 'ctx' && rows[rows.length - 1]?.text === '') rows.pop();
  return rows;
}

const SIGN: Record<RowKind, string> = { add: '+', del: '−', hunk: '', meta: '', ctx: '' };

/**
 * Renders a unified diff with old/new line-number gutters. Content is rendered as text only,
 * never interpreted as HTML. File-level `---`/`+++` headers are hidden when a caller shows its own.
 */
export function DiffView({ diff, label, hideFileHeaders = false }: { diff: string; label?: string; hideFileHeaders?: boolean }) {
  const all = parseUnifiedDiff(diff).filter((r) => !(hideFileHeaders && r.kind === 'meta' && !r.text.startsWith('\\')));
  const shown = all.slice(0, MAX_LINES);
  if (!all.some((r) => r.kind === 'add' || r.kind === 'del')) {
    return <div className="subtle" style={{ padding: '10px 12px' }}>No line changes — the new content is identical to the old.</div>;
  }
  return (
    <>
      <div className="diff" role="region" aria-label={label ?? 'Diff'} tabIndex={0}>
        <table className="diff-table">
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} className={`diff-row ${r.kind}`}>
                {r.kind === 'hunk' ? (
                  <>
                    <td className="diff-ln" />
                    <td className="diff-ln" />
                    <td className="diff-code" colSpan={2}>
                      {r.text}
                    </td>
                  </>
                ) : (
                  <>
                    <td className="diff-ln">{r.oldNo ?? ''}</td>
                    <td className="diff-ln">{r.newNo ?? ''}</td>
                    <td className="diff-sign" aria-hidden="true">
                      {SIGN[r.kind]}
                    </td>
                    <td className="diff-code">
                      {r.kind === 'add' ? <span className="sr-only">added: </span> : r.kind === 'del' ? <span className="sr-only">removed: </span> : null}
                      {r.text || ' '}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {all.length > MAX_LINES ? (
        <span className="subtle" style={{ padding: '6px 12px', display: 'block' }}>
          Showing the first {MAX_LINES.toLocaleString()} of {all.length.toLocaleString()} lines.
        </span>
      ) : null}
    </>
  );
}

export function diffStats(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) additions += 1;
    else if (line.startsWith('-')) deletions += 1;
  }
  return { additions, deletions };
}

export function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="diff-stat" aria-label={`${additions} additions, ${deletions} deletions`}>
      <span className="add-fg">+{additions}</span>
      <span className="del-fg">−{deletions}</span>
    </span>
  );
}

const KIND_LETTER: Record<string, string> = { create: 'A', added: 'A', modify: 'M', modified: 'M', delete: 'D', deleted: 'D' };
const KIND_LABEL: Record<string, string> = {
  create: 'Added',
  added: 'Added',
  modify: 'Modified',
  modified: 'Modified',
  delete: 'Deleted',
  deleted: 'Deleted',
};

export function FileKind({ kind }: { kind: string }) {
  return (
    <span className={`file-kind ${kind}`} title={KIND_LABEL[kind] ?? kind} aria-label={KIND_LABEL[kind] ?? kind} role="img">
      {KIND_LETTER[kind] ?? '?'}
    </span>
  );
}

/** One file's diff with a header (kind, path, stats, copy) — the unit of review. */
export function DiffFile({
  path,
  kind,
  diff,
  additions,
  deletions,
  id,
  actions,
}: {
  path: string;
  kind: string;
  diff: string;
  additions?: number;
  deletions?: number;
  id?: string;
  actions?: ReactNode;
}) {
  const stats = additions !== undefined && deletions !== undefined ? { additions, deletions } : diffStats(diff);
  return (
    <section className="diff-file" id={id} aria-label={`${KIND_LABEL[kind] ?? kind}: ${path}`}>
      <div className="diff-file-head">
        <FileKind kind={kind} />
        <span className="path path-tail" title={path}>
          <bdi>{path}</bdi>
        </span>
        <DiffStat {...stats} />
        {actions}
        <CopyButton text={diff} label="Copy diff" />
      </div>
      <DiffView diff={diff} label={`Diff of ${path}`} hideFileHeaders />
    </section>
  );
}
