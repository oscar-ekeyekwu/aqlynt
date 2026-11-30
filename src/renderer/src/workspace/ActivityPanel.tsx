import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { LedgerEntryDTO, LedgerEventType } from '../../../shared/models';
import { call, errorMessage, useEvent } from '../api';
import { Icon } from '../components/Icon';
import { Tooltip } from '../components/Tooltip';
import { Segmented } from '../components/Segmented';
import { formatActor, formatDate } from '../format';
import { useNav } from './nav';

type Filter = 'all' | 'commands' | 'tools' | 'approvals' | 'changes' | 'checks';

const FILTERS: Array<{ id: Filter; label: string; match: (t: LedgerEventType) => boolean }> = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'commands', label: 'Commands', match: (t) => t === 'command.executed' },
  { id: 'tools', label: 'Tools', match: (t) => t.startsWith('tool.') || t === 'agent.tool_call' || t.startsWith('file.') },
  { id: 'approvals', label: 'Approvals', match: (t) => t.startsWith('approval.') || t === 'permission.denied' },
  { id: 'changes', label: 'Changes', match: (t) => t.startsWith('change.') || t.startsWith('checkpoint.') },
  { id: 'checks', label: 'Tests & builds', match: (t) => t === 'test.result' || t === 'build.result' },
];

const MAX = 400;

export function logTone(type: LedgerEventType): string {
  if (type.endsWith('.failed') || type === 'permission.denied' || type === 'change.conflict') return 't-danger';
  if (type.startsWith('approval')) return 't-warning';
  if (type.startsWith('change') || type.startsWith('checkpoint')) return 't-accent';
  if (type.endsWith('.completed') || type === 'test.result' || type === 'build.result') return 't-success';
  if (type.startsWith('agent') || type.startsWith('tool') || type.startsWith('command')) return 't-info';
  return '';
}

function time(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

/**
 * The execution panel: a live tail of this project's ledger — commands, tool calls, approvals,
 * changes, test and build results — as they are recorded. Nothing here is simulated.
 */
export function ActivityPanel({
  projectId,
  height,
  onResize,
  onClose,
}: {
  projectId: string | null;
  height: number;
  onResize: (h: number) => void;
  onClose: () => void;
}) {
  const { navigate } = useNav();
  const [entries, setEntries] = useState<LedgerEntryDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [dragging, setDragging] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (!projectId) {
      setEntries([]);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    call('ledger.query', { projectId, limit: 150 }).then(
      (rows) => {
        if (cancelled) return;
        setEntries([...rows].sort((a, b) => a.seq - b.seq));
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
  }, [projectId]);

  useEvent('ledger.appended', ({ projectId: pid, entry }) => {
    if (pid !== projectId) return;
    setEntries((list) => (list.some((e) => e.seq === entry.seq) ? list : [...list, entry].slice(-MAX)));
  });

  const match = FILTERS.find((f) => f.id === filter)?.match ?? (() => true);
  const shown = entries.filter((e) => match(e.type));

  useEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    setDragging(true);
    const move = (ev: globalThis.PointerEvent) => {
      const max = Math.round(window.innerHeight * 0.65);
      onResize(Math.max(120, Math.min(max, startH + (startY - ev.clientY))));
    };
    const up = () => {
      setDragging(false);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const onResizerKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp') onResize(Math.min(Math.round(window.innerHeight * 0.65), height + 24));
    else if (e.key === 'ArrowDown') onResize(Math.max(120, height - 24));
  };

  return (
    <section className="activity" style={{ height }} aria-label="Activity">
      <div
        className={`resizer${dragging ? ' dragging' : ''}`}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize activity panel"
        aria-valuenow={height}
        tabIndex={0}
        onPointerDown={startDrag}
        onKeyDown={onResizerKey}
      />
      <header className="activity-header">
        <span className="activity-title">
          <Icon name="activity" size={14} />
          Activity
        </span>
        <span className="subtle">Live record of agent operations in this project</span>
        <span className="grow" />
        <Segmented label="Filter activity" options={FILTERS.map((f) => ({ id: f.id, label: f.label }))} value={filter} onChange={setFilter} />
        <Tooltip label="Open the full ledger" side="top">
          <button type="button" className="btn ghost sm icon-only" aria-label="Open ledger" onClick={() => navigate('ledger')} disabled={!projectId}>
            <Icon name="external" size={13} />
          </button>
        </Tooltip>
        <Tooltip label="Hide activity" shortcut="mod+j" side="top">
          <button type="button" className="btn ghost sm icon-only" aria-label="Hide activity panel" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </Tooltip>
      </header>
      <div
        className="activity-log"
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        onScroll={() => {
          const el = logRef.current;
          if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {!projectId ? <div className="log-empty">Select a project to see its activity.</div> : null}
        {error ? <div className="log-empty ink-danger">{error}</div> : null}
        {projectId && !loading && !error && shown.length === 0 ? (
          <div className="log-empty">
            {entries.length === 0
              ? 'No activity yet. When an agent reads files, runs commands or proposes changes, each step appears here as it happens.'
              : 'Nothing matches this filter.'}
          </div>
        ) : null}
        {shown.map((e) => (
          <button
            key={e.seq}
            type="button"
            className="log-line"
            title={`${formatDate(e.ts)} · #${e.seq}`}
            onClick={() => navigate('ledger', e.taskId ? { taskId: e.taskId } : {})}
          >
            <span className="log-time">{time(e.ts)}</span>
            <span className={`log-type ${logTone(e.type)}`}>{e.type}</span>
            <span className="log-summary">{e.summary}</span>
            <span className="log-actor">{formatActor(e.actor)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
