import { useEffect, useMemo, useState } from 'react';
import type { ChangeSetDTO, ChangeSetDetailDTO, ChangeStatus } from '../../../shared/models';
import { call, errorMessage, useAsync, useEvent } from '../api';
import { useRunner } from '../toast';
import { Button } from '../components/Button';
import { StatusBadge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { DiffFile, DiffStat, FileKind } from '../components/DiffView';
import { Segmented } from '../components/Segmented';
import { Icon } from '../components/Icon';
import { CopyButton } from '../components/CopyButton';
import { useConfirm } from '../components/Confirm';
import { formatActor, formatDate, formatRelative, pluralize } from '../format';
import { useNav } from '../workspace/nav';
import { useWorkspaceData } from '../workspace/data';
import { InspectorContent, InspectorSection } from '../workspace/Inspector';

type Filter = 'pending' | 'applied' | 'closed' | 'all';

const FILTER_MATCH: Record<Filter, (s: ChangeStatus) => boolean> = {
  pending: (s) => s === 'pending' || s === 'conflict',
  applied: (s) => s === 'applied',
  closed: (s) => s === 'rejected' || s === 'reverted',
  all: () => true,
};

const STATUS_LABEL: Record<ChangeStatus, string> = {
  pending: 'awaiting review',
  applied: 'applied',
  rejected: 'rejected',
  reverted: 'reverted',
  conflict: 'conflict',
};

function totals(c: ChangeSetDTO) {
  return {
    additions: c.files.reduce((n, f) => n + f.additions, 0),
    deletions: c.files.reduce((n, f) => n + f.deletions, 0),
  };
}

export function ChangesSection({ projectId }: { projectId: string }) {
  const list = useAsync(() => call('changes.list', { projectId }), [projectId]);
  const { reloadPendingChanges } = useWorkspaceData();
  const { navigate } = useNav();
  const [filter, setFilter] = useState<Filter>('pending');
  const [filterTouched, setFilterTouched] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ChangeSetDetailDTO | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();

  useEvent('changes.changed', (p) => {
    if (p.projectId === projectId) list.reload();
  });

  const changes = useMemo(() => [...(list.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [list.data]);
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { pending: 0, applied: 0, closed: 0, all: changes.length };
    for (const ch of changes) {
      if (FILTER_MATCH.pending(ch.status)) c.pending += 1;
      if (FILTER_MATCH.applied(ch.status)) c.applied += 1;
      if (FILTER_MATCH.closed(ch.status)) c.closed += 1;
    }
    return c;
  }, [changes]);

  // Land on "All" when nothing is pending, unless the user picked a filter.
  useEffect(() => {
    if (!filterTouched && list.data && counts.pending === 0 && changes.length > 0) setFilter('all');
  }, [filterTouched, list.data, counts.pending, changes.length]);

  const shown = changes.filter((c) => FILTER_MATCH[filter](c.status));

  useEffect(() => {
    if (selectedId && shown.some((c) => c.id === selectedId)) return;
    setSelectedId(shown[0]?.id ?? null);
  }, [shown, selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return undefined;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    call('changes.get', { projectId, changeId: selectedId }).then(
      (d) => {
        if (!cancelled) {
          setDetail(d);
          setDetailLoading(false);
        }
      },
      (err: unknown) => {
        if (!cancelled) {
          setDetailError(errorMessage(err));
          setDetailLoading(false);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectId, selectedId, list.data]);

  const act = async (action: 'apply' | 'reject' | 'revert', change: ChangeSetDTO) => {
    const files = change.files.length;
    if (action === 'revert') {
      const ok = await confirm({
        title: `Revert “${change.title}”?`,
        body: (
          <p>
            This restores {pluralize(files, 'file')} to the exact content recorded before the change was applied. Edits made to those
            files since then will be overwritten.
          </p>
        ),
        confirmLabel: `Revert ${pluralize(files, 'file')}`,
        danger: true,
      });
      if (!ok) return;
    }
    const channel = action === 'apply' ? 'changes.apply' : action === 'reject' ? 'changes.reject' : 'changes.revert';
    const done =
      action === 'apply'
        ? `Applied ${pluralize(files, 'file')}. A snapshot was taken — you can revert at any time.`
        : action === 'reject'
          ? 'Change rejected. Your files were not modified.'
          : `Reverted ${pluralize(files, 'file')} to their previous content.`;
    await run(action, () => call(channel, { projectId, changeId: change.id }), done);
    list.reload();
    reloadPendingChanges();
  };

  const jumpTo = (path: string) => {
    document.getElementById(`diff-${encodeURIComponent(path)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (list.loading && !list.data) {
    return (
      <div style={{ padding: 24 }}>
        <Loading label="Loading changes…" />
      </div>
    );
  }

  if (list.data && changes.length === 0) {
    return (
      <div style={{ flex: 1, overflow: 'auto', padding: 32, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ maxWidth: 520 }}>
          <EmptyState
            icon="diff"
            title="No changes to review"
            action={
              <Button variant="primary" icon="plus" onClick={() => navigate('sessions', { action: 'new-session' })}>
                Start a session
              </Button>
            }
          >
            When an agent wants to edit files, it proposes a change here instead of writing to your project. You read the diff,
            then apply or reject it. Applied changes are snapshotted and can be reverted.
          </EmptyState>
        </div>
      </div>
    );
  }

  return (
    <div className="split">
      <div className="split-list">
        <div className="split-toolbar" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
          <div className="row nowrap-row">
            <h2 className="grow">Changes</h2>
            <span className="subtle">{counts.pending > 0 ? `${counts.pending} to review` : 'all reviewed'}</span>
          </div>
          <Segmented
            label="Filter changes"
            value={filter}
            onChange={(f) => {
              setFilter(f);
              setFilterTouched(true);
            }}
            options={[
              { id: 'pending', label: 'To review', count: counts.pending },
              { id: 'applied', label: 'Applied', count: counts.applied },
              { id: 'closed', label: 'Closed', count: counts.closed },
              { id: 'all', label: 'All' },
            ]}
          />
        </div>
        <div className="split-scroll" aria-label="Change sets">
          {list.error ? (
            <div style={{ padding: 12 }}>
              <ErrorBanner message={list.error} onRetry={list.reload} />
            </div>
          ) : null}
          {shown.length === 0 ? (
            <div className="subtle" style={{ padding: 14 }}>
              {filter === 'pending' ? 'Nothing is waiting for review.' : 'No changes in this view.'}
            </div>
          ) : null}
          {shown.map((c) => {
            const t = totals(c);
            return (
              <button key={c.id} type="button" className="item" aria-current={c.id === selectedId ? 'true' : undefined} onClick={() => setSelectedId(c.id)}>
                <span className="item-title">
                  <span className="truncate grow">{c.title}</span>
                </span>
                <span className="item-meta">
                  <StatusBadge status={c.status} label={STATUS_LABEL[c.status]} />
                  <span className="grow" />
                  <span>{pluralize(c.files.length, 'file')}</span>
                  <DiffStat {...t} />
                </span>
                <span className="item-meta">
                  <span className="truncate">{formatActor(c.actor)}</span>
                  <span className="grow" />
                  <span className="nowrap">{formatRelative(c.createdAt)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="split-detail">
        {detailLoading && !detail ? (
          <div style={{ padding: 24 }}>
            <Loading label="Loading change…" />
          </div>
        ) : null}
        {detailError ? (
          <div style={{ padding: 16 }}>
            <ErrorBanner message={detailError} />
          </div>
        ) : null}
        {detail ? (
          <>
            <div className="session-head">
              <div className="grow" style={{ minWidth: 0 }}>
                <h2 title={detail.title}>{detail.title}</h2>
                <div className="session-sub">
                  <StatusBadge status={detail.status} label={STATUS_LABEL[detail.status]} />
                  <span>·</span>
                  <span className="truncate">{formatActor(detail.actor)}</span>
                  <span>·</span>
                  <span title={formatDate(detail.createdAt)}>{formatRelative(detail.createdAt)}</span>
                  <span>·</span>
                  <span>{pluralize(detail.files.length, 'file')}</span>
                  <DiffStat {...totals(detail)} />
                </div>
              </div>
              {detail.status === 'pending' ? (
                <>
                  <Button icon="x" onClick={() => void act('reject', detail)} busy={busy === 'reject'} disabled={busy !== null}>
                    Reject
                  </Button>
                  <Button variant="primary" icon="check" onClick={() => void act('apply', detail)} busy={busy === 'apply'} disabled={busy !== null}>
                    Apply {pluralize(detail.files.length, 'file')}
                  </Button>
                </>
              ) : null}
              {detail.status === 'conflict' ? (
                <Button icon="x" onClick={() => void act('reject', detail)} busy={busy === 'reject'}>
                  Reject
                </Button>
              ) : null}
              {detail.status === 'applied' ? (
                <Button variant="danger-subtle" icon="undo" onClick={() => void act('revert', detail)} busy={busy === 'revert'}>
                  Revert…
                </Button>
              ) : null}
            </div>
            <div className="split-scroll">
              <div className="stack" style={{ padding: '16px 20px 32px', maxWidth: 1100 }}>
                {detail.status === 'pending' ? (
                  <Banner tone="info">
                    Nothing has been written yet. <strong>Apply</strong> writes these files after taking a snapshot;{' '}
                    <strong>Reject</strong> discards the proposal.
                  </Banner>
                ) : null}
                {detail.status === 'conflict' ? (
                  <ErrorBanner
                    title="These files changed after the proposal"
                    message="Applying now could overwrite newer work, so AQLYNT blocks it. Reject this change and ask the agent to propose it again against the current files."
                  />
                ) : null}
                {detail.status === 'applied' ? (
                  <Banner tone="success">Applied. The previous content is snapshotted, so Revert restores it exactly.</Banner>
                ) : null}
                {detail.description ? (
                  <p style={{ whiteSpace: 'pre-wrap', margin: 0 }} className="muted">
                    {detail.description}
                  </p>
                ) : null}
                <div className="list">
                  {detail.files.map((f) => (
                    <button key={f.path} type="button" className="list-row compact interactive" onClick={() => jumpTo(f.path)}>
                      <FileKind kind={f.kind} />
                      <span className="mono grow truncate" title={f.path}>
                        {f.path}
                      </span>
                      <DiffStat additions={f.additions} deletions={f.deletions} />
                      <Icon name="arrowRight" size={13} className="muted" />
                    </button>
                  ))}
                </div>
                {detail.diffs.map((d) => {
                  const f = detail.files.find((x) => x.path === d.path);
                  return (
                    <DiffFile
                      key={d.path}
                      id={`diff-${encodeURIComponent(d.path)}`}
                      path={d.path}
                      kind={f?.kind ?? 'modify'}
                      diff={d.diff}
                      {...(f ? { additions: f.additions, deletions: f.deletions } : {})}
                    />
                  );
                })}
              </div>
            </div>
            <InspectorContent title="Change details">
              <InspectorSection title="Change">
                <dl className="insp-kv">
                  <dt>Status</dt>
                  <dd>
                    <StatusBadge status={detail.status} label={STATUS_LABEL[detail.status]} />
                  </dd>
                  <dt>Proposed by</dt>
                  <dd>{formatActor(detail.actor)}</dd>
                  <dt>Created</dt>
                  <dd title={formatDate(detail.createdAt)}>{formatRelative(detail.createdAt)}</dd>
                  <dt>Updated</dt>
                  <dd title={formatDate(detail.updatedAt)}>{formatRelative(detail.updatedAt)}</dd>
                  <dt>Change id</dt>
                  <dd className="row nowrap-row" style={{ gap: 2 }}>
                    <span className="mono truncate grow" style={{ fontSize: 11 }}>
                      {detail.id}
                    </span>
                    <CopyButton text={detail.id} label="Copy change id" />
                  </dd>
                  {detail.checkpointId ? (
                    <>
                      <dt>Snapshot</dt>
                      <dd className="mono" style={{ fontSize: 11 }}>
                        {detail.checkpointId}
                      </dd>
                    </>
                  ) : null}
                </dl>
              </InspectorSection>
              <InspectorSection title="Files">
                <ul className="insp-list">
                  {detail.files.map((f) => (
                    <li key={f.path}>
                      <FileKind kind={f.kind} />
                      <span className="mono truncate grow" style={{ fontSize: 11 }} title={f.path}>
                        {f.path}
                      </span>
                    </li>
                  ))}
                </ul>
              </InspectorSection>
              {detail.sessionId || detail.taskId ? (
                <InspectorSection title="Origin">
                  <div className="row">
                    {detail.sessionId ? (
                      <Button size="sm" icon="sessions" onClick={() => navigate('sessions', { sessionId: detail.sessionId })}>
                        Open session
                      </Button>
                    ) : null}
                    {detail.taskId ? (
                      <Button size="sm" icon="ledger" onClick={() => navigate('ledger', { taskId: detail.taskId })}>
                        Ledger
                      </Button>
                    ) : null}
                  </div>
                </InspectorSection>
              ) : null}
            </InspectorContent>
          </>
        ) : null}
        {!detail && !detailLoading && !detailError ? (
          <div style={{ padding: 32 }}>
            <EmptyState icon="diff" title="Select a change" plain>
              Pick a change on the left to read its diff.
            </EmptyState>
          </div>
        ) : null}
      </div>
      {dialog}
    </div>
  );
}
