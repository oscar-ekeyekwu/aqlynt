function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? 'undefined';
  } catch {
    return String(value);
  }
}

export function JsonView({ value, summary, open = false }: { value: unknown; summary?: string; open?: boolean }) {
  if (summary === undefined) return <pre>{safeStringify(value)}</pre>;
  return (
    <details className="json-view" open={open}>
      <summary>{summary}</summary>
      <pre>{safeStringify(value)}</pre>
    </details>
  );
}
