export function Spinner({ label = 'Loading', large = false }: { label?: string; large?: boolean }) {
  return <span className={large ? 'spinner lg' : 'spinner'} role="status" aria-label={label} />;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="row muted" role="status" aria-live="polite">
      <Spinner label={label} />
      <span>{label}</span>
    </div>
  );
}
