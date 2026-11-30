const MAX_LINES = 4000;

function classify(line: string): string {
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'meta';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return '';
}

/** Renders a unified diff as plain text lines with add/delete coloring. Never interprets content as HTML. */
export function DiffView({ diff, label }: { diff: string; label?: string }) {
  const lines = diff.split(/\r?\n/);
  const shown = lines.slice(0, MAX_LINES);
  return (
    <div className="stack tight">
      <div className="diff" role="region" aria-label={label ?? 'Diff'}>
        {shown.map((line, i) => (
          <div key={i} className={`diff-line ${classify(line)}`}>
            {line || ' '}
          </div>
        ))}
      </div>
      {lines.length > MAX_LINES ? (
        <span className="subtle">Showing first {MAX_LINES} of {lines.length} lines.</span>
      ) : null}
    </div>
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
