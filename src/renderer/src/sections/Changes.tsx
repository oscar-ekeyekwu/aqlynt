import { useEffect, useState } from 'react';
import type { ChangeSetDetailDTO, ChangeStatus } from '../../../shared/models';
import { call, useAsync, useEvent } from '../api';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, StatusBadge } from '../components/Badge';
import { ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { DiffView } from '../components/DiffView';
import { useConfirm } from '../components/Confirm';
import { formatActor, formatRelative, pluralize } from '../format';

const STATUSES: ChangeStatus[] = ['pending', 'applied', 'rejected', 'reverted', 'conflict'];

export function ChangesSection({ projectId }: { projectId: string }) {
  const [status, setStatus] = useState<ChangeStatus | ''>('');
  const list = useAsync(() => call('changes.list', status ? { projectId, status } : { projectId }), [projectId, status]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ChangeSetDetailDTO | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();

  useEvent('changes.changed', (p) => {
    if (p.projectId === projectId) list.reload();
  });

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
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
          setDetailError(err instanceof Error ? err.message : String(err));
          setDetailLoading(false);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectId, selectedId, list.data]);

  const act = async (action: 'apply' | 'reject' | 'revert', changeId: string, files: number) => {
    if (action === 'revert') {
      const ok = await confirm({
        title: 'Revert change?',
        body: <p>This restores {pluralize(files, 'file')} to the content recorded before the change was applied.</p>,
        confirmLabel: 'Revert',
        danger: true,
      });
      if (!ok) return;
    }
    const channel = action === 'apply' ? 'changes.apply' : action === 'reject' ? 'changes.reject' : 'changes.revert';
    await run(action, () => call(channel, { projectId, changeId }), `Change ${action === 'apply' ? 'applied' : action === 'reject' ? 'rejected' : 'reverted'}`);
    list.reload();
  };

  const changes = list.data ?? [];

  return (
    <div className="stack">
      <SectionHeader
        title="Changes"
        description="File changes proposed by agents. Nothing is written to your project until a change is applied, and every applied change can be reverted."
        actions={
          <label className="row small">
            <span>Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as ChangeStatus | '')} style={{ width: 'auto' }}>
              <option value="">All</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        }
      />
      {list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
      {list.loading && !list.data ? <Loading /> : null}
      {!list.loading && changes.length === 0 ? (
        <EmptyState title="No changes">Proposed changes from agents will appear here for review.</EmptyState>
      ) : null}
      {changes.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Change</th>
                <th>Status</th>
                <th>Author</th>
                <th>Files</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {changes.map((c) => (
                <tr
                  key={c.id}
                  className={`clickable ${selectedId === c.id ? 'selected' : ''}`}
                  onClick={() => setSelectedId(c.id === selectedId ? null : c.id)}
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && setSelectedId(c.id === selectedId ? null : c.id)}
                >
                  <td>
                    <strong>{c.title}</strong>
                  </td>
                  <td>
                    <StatusBadge status={c.status} />
                  </td>
                  <td className="small">{formatActor(c.actor)}</td>
                  <td className="small">
                    {c.files.length}{' '}
                    <span style={{ color: 'var(--diff-add-fg)' }}>+{c.files.reduce((n, f) => n + f.additions, 0)}</span>{' '}
                    <span style={{ color: 'var(--diff-del-fg)' }}>−{c.files.reduce((n, f) => n + f.deletions, 0)}</span>
                  </td>
                  <td className="small nowrap">{formatRelative(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {selectedId ? (
        <div className="card">
          {detailLoading ? <Loading label="Loading change…" /> : null}
          {detailError ? <ErrorBanner message={detailError} /> : null}
          {detail && !detailLoading ? (
            <div className="stack">
              <div className="card-header">
                <div>
                  <h3>{detail.title}</h3>
                  <span className="subtle">
                    {formatActor(detail.actor)} · {formatRelative(detail.createdAt)}
                    {detail.checkpointId ? ` · checkpoint ${detail.checkpointId}` : ''}
                  </span>
                </div>
                <div className="row">
                  <StatusBadge status={detail.status} />
                  {detail.status === 'pending' ? (
                    <>
                      <Button onClick={() => void act('reject', detail.id, detail.files.length)} busy={busy === 'reject'}>
                        Reject
                      </Button>
                      <Button variant="primary" onClick={() => void act('apply', detail.id, detail.files.length)} busy={busy === 'apply'}>
                        Apply
                      </Button>
                    </>
                  ) : null}
                  {detail.status === 'conflict' ? (
                    <Button onClick={() => void act('reject', detail.id, detail.files.length)} busy={busy === 'reject'}>
                      Reject
                    </Button>
                  ) : null}
                  {detail.status === 'applied' ? (
                    <Button variant="danger" onClick={() => void act('revert', detail.id, detail.files.length)} busy={busy === 'revert'}>
                      Revert
                    </Button>
                  ) : null}
                </div>
              </div>
              {detail.status === 'conflict' ? (
                <ErrorBanner
                  title="Conflict"
                  message="The files changed on disk after this change was proposed. It cannot be applied safely; reject it and ask the agent to re-propose."
                />
              ) : null}
              {detail.description ? <p style={{ whiteSpace: 'pre-wrap' }}>{detail.description}</p> : null}
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Path</th>
                      <th>Kind</th>
                      <th>+/−</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.files.map((f) => (
                      <tr key={f.path}>
                        <td className="mono small">{f.path}</td>
                        <td>
                          <Badge tone={f.kind === 'create' ? 'success' : f.kind === 'delete' ? 'danger' : 'info'}>{f.kind}</Badge>
                        </td>
                        <td className="small">
                          +{f.additions} −{f.deletions}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {detail.diffs.map((d) => (
                <div key={d.path} className="stack tight">
                  <span className="mono small">{d.path}</span>
                  <DiffView diff={d.diff} label={`Diff of ${d.path}`} />
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {dialog}
    </div>
  );
}
