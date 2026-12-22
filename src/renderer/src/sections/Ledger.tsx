import { useCallback, useEffect, useState } from 'react';
import { LEDGER_EVENT_TYPES } from '../../../shared/models';
import type { LedgerEntryDTO, LedgerEventType, LedgerVerifyResult } from '../../../shared/models';
import { call, errorMessage, useAsync, useEvent } from '../api';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, StatusBadge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Tabs } from '../components/Tabs';
import { JsonView } from '../components/JsonView';
import { formatActor, formatDate, formatRelative, shortHash } from '../format';

const PAGE = 100;

function typeTone(type: LedgerEventType): 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'neutral' {
  if (type.endsWith('.failed') || type === 'permission.denied' || type === 'change.conflict') return 'danger';
  if (type.startsWith('approval')) return 'warning';
  if (type.startsWith('change') || type.startsWith('checkpoint')) return 'accent';
  if (type.endsWith('.completed') || type === 'test.result' || type === 'build.result') return 'success';
  if (type.startsWith('agent') || type.startsWith('tool') || type.startsWith('command')) return 'info';
  return 'neutral';
}

export function LedgerSection({ projectId, initialTaskId }: { projectId: string; initialTaskId?: string }) {
  const [tab, setTab] = useState<'entries' | 'tasks'>('entries');
  const [taskId, setTaskId] = useState<string | null>(initialTaskId ?? null);
  return (
    <div className="stack">
      <SectionHeader
        title="Execution ledger"
        description="A tamper-evident record of the operations, approvals, commands and changes agents make through AQLYNT in this project. Entries are append-only and hash-chained, so Verify integrity detects an entry that was edited, reordered or removed from the middle of the record. Stored locally."
      />
      <Tabs
        label="Ledger views"
        tabs={[
          { id: 'entries', label: 'Entries' },
          { id: 'tasks', label: 'Tasks' },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'entries' ? (
        <LedgerEntries projectId={projectId} taskId={taskId} onClearTask={() => setTaskId(null)} />
      ) : (
        <LedgerTasks
          projectId={projectId}
          onSelect={(id) => {
            setTaskId(id);
            setTab('entries');
          }}
        />
      )}
    </div>
  );
}

function LedgerEntries({ projectId, taskId, onClearTask }: { projectId: string; taskId: string | null; onClearTask: () => void }) {
  const [type, setType] = useState<LedgerEventType | ''>('');
  const [entries, setEntries] = useState<LedgerEntryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const [verify, setVerify] = useState<LedgerVerifyResult | null>(null);
  const { busy, run } = useRunner();

  const query = useCallback(
    (beforeSeq?: number) =>
      call('ledger.query', {
        projectId,
        limit: PAGE,
        ...(type ? { types: [type] } : {}),
        ...(taskId ? { taskId } : {}),
        ...(beforeSeq !== undefined ? { beforeSeq } : {}),
      }),
    [projectId, type, taskId],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    query().then(
      (rows) => {
        if (cancelled) return;
        setEntries([...rows].sort((a, b) => b.seq - a.seq));
        setHasMore(rows.length === PAGE);
        setLoading(false);
      },
      (err: unknown) => {
        if (cancelled) return;
        setError(errorMessage(err));
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [query]);

  useEvent('ledger.appended', ({ projectId: pid, entry }) => {
    if (pid !== projectId) return;
    if (type && entry.type !== type) return;
    if (taskId && entry.taskId !== taskId) return;
    setEntries((list) => (list.some((e) => e.seq === entry.seq) ? list : [entry, ...list]));
  });

  const loadMore = async () => {
    const last = entries[entries.length - 1];
    if (!last) return;
    await run('more', async () => {
      const rows = await query(last.seq);
      setEntries((list) => {
        const seen = new Set(list.map((e) => e.seq));
        return [...list, ...rows.filter((r) => !seen.has(r.seq))].sort((a, b) => b.seq - a.seq);
      });
      setHasMore(rows.length === PAGE);
    });
  };

  const toggle = (seq: number) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });

  return (
    <div className="stack">
      <div className="row between">
        <div className="row">
          <label className="row small">
            <span>Type</span>
            <select value={type} onChange={(e) => setType(e.target.value as LedgerEventType | '')} style={{ width: 'auto' }}>
              <option value="">All types</option>
              {LEDGER_EVENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          {taskId ? (
            <span className="row small">
              <Badge tone="accent">task {shortHash(taskId, 12)}</Badge>
              <button type="button" className="link small" onClick={onClearTask}>
                clear
              </button>
            </span>
          ) : null}
        </div>
        <Button
          icon="shieldCheck"
          onClick={() => void run('verify', async () => setVerify(await call('ledger.verify', { projectId })))}
          busy={busy === 'verify'}
        >
          Verify integrity
        </Button>
      </div>
      {verify ? (
        verify.ok ? (
          <Banner tone="success" title="Ledger verified">
            All {verify.entries.toLocaleString()} entries are intact; the hash chain is unbroken.
          </Banner>
        ) : (
          <Banner tone="danger" title="Ledger integrity check failed">
            The chain breaks at entry #{verify.brokenAtSeq ?? '?'}
            {verify.reason ? ` — ${verify.reason}` : ''}. Entries after this point cannot be trusted.
          </Banner>
        )
      ) : null}
      {error ? <ErrorBanner message={error} /> : null}
      {loading ? <Loading /> : null}
      {!loading && entries.length === 0 ? <EmptyState title="No ledger entries">Activity in this project will be recorded here.</EmptyState> : null}
      {entries.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>When</th>
                <th>Type</th>
                <th>Actor</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <LedgerRow key={e.seq} entry={e} open={expanded.has(e.seq)} onToggle={() => toggle(e.seq)} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {hasMore ? (
        <div className="row" style={{ justifyContent: 'center' }}>
          <Button onClick={() => void loadMore()} busy={busy === 'more'}>
            Load older entries
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function LedgerRow({ entry, open, onToggle }: { entry: LedgerEntryDTO; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="clickable" onClick={onToggle} tabIndex={0} onKeyDown={(ev) => ev.key === 'Enter' && onToggle()} aria-expanded={open}>
        <td className="mono small">{entry.seq}</td>
        <td className="small nowrap" title={formatDate(entry.ts)}>
          {formatRelative(entry.ts)}
        </td>
        <td>
          <Badge tone={typeTone(entry.type)} mono>
            {entry.type}
          </Badge>
        </td>
        <td className="small nowrap">{formatActor(entry.actor)}</td>
        <td className="small" style={{ width: '100%' }}>{entry.summary}</td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={5}>
            <div className="stack tight">
              <dl className="kv small">
                <dt>Entry id</dt>
                <dd className="mono">{entry.id}</dd>
                <dt>Time</dt>
                <dd>{formatDate(entry.ts)}</dd>
                {entry.taskId ? (
                  <>
                    <dt>Task</dt>
                    <dd className="mono">{entry.taskId}</dd>
                  </>
                ) : null}
                {entry.sessionId ? (
                  <>
                    <dt>Session</dt>
                    <dd className="mono">{entry.sessionId}</dd>
                  </>
                ) : null}
                <dt>Hash</dt>
                <dd className="mono">{entry.hash}</dd>
                <dt>Previous</dt>
                <dd className="mono">{entry.prevHash}</dd>
              </dl>
              <JsonView value={entry.data} />
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function LedgerTasks({ projectId, onSelect }: { projectId: string; onSelect: (taskId: string) => void }) {
  const tasks = useAsync(() => call('ledger.tasks', { projectId }), [projectId]);
  const list = [...(tasks.data ?? [])].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return (
    <div className="stack">
      {tasks.error ? <ErrorBanner message={tasks.error} onRetry={tasks.reload} /> : null}
      {tasks.loading && !tasks.data ? <Loading /> : null}
      {!tasks.loading && list.length === 0 ? <EmptyState title="No tasks yet" /> : null}
      {list.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Task</th>
                <th>Actor</th>
                <th>Started</th>
                <th>Outcome</th>
                <th>Events</th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.taskId} className="clickable" onClick={() => onSelect(t.taskId)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onSelect(t.taskId)}>
                  <td>
                    <strong>{t.title}</strong>
                  </td>
                  <td className="small">{formatActor(t.actor)}</td>
                  <td className="small nowrap">{formatRelative(t.startedAt)}</td>
                  <td>{t.outcome ? <StatusBadge status={t.outcome} /> : <Badge tone="info">in progress</Badge>}</td>
                  <td className="small">{t.eventCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
