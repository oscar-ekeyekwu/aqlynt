import { useState } from 'react';
import type { CheckpointDTO, CheckpointDiffDTO, RestoreResultDTO } from '../../../shared/models';
import { call, errorMessage, useAsync } from '../api';
import { useRunner, useToast } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { formatActor, formatDate, pluralize } from '../format';

const STATUS_TONE = { modified: 'info', added: 'success', deleted: 'danger' } as const;

export function CheckpointsSection({ projectId }: { projectId: string }) {
  const list = useAsync(() => call('checkpoints.list', { projectId }), [projectId]);
  const [label, setLabel] = useState('');
  const [diffs, setDiffs] = useState<Record<string, CheckpointDiffDTO>>({});
  const [restoreTarget, setRestoreTarget] = useState<{ checkpoint: CheckpointDTO; diff: CheckpointDiffDTO } | null>(null);
  const [result, setResult] = useState<RestoreResultDTO | null>(null);
  const { busy, run } = useRunner();

  const create = () =>
    run(
      'create',
      async () => {
        await call('checkpoints.create', { projectId, label: label.trim() || 'Manual checkpoint' });
        setLabel('');
        list.reload();
      },
      'Checkpoint created',
    );

  const loadDiff = (cp: CheckpointDTO) =>
    run(`diff:${cp.id}`, async () => {
      const diff = await call('checkpoints.diff', { projectId, checkpointId: cp.id });
      setDiffs((d) => ({ ...d, [cp.id]: diff }));
      return diff;
    });

  const beginRestore = async (cp: CheckpointDTO) => {
    const diff = diffs[cp.id] ?? (await loadDiff(cp));
    if (diff) setRestoreTarget({ checkpoint: cp, diff });
  };

  const checkpoints = list.data ?? [];

  return (
    <div className="stack">
      <SectionHeader
        title="Checkpoints"
        description="Snapshots of the working tree. Git projects use private refs under refs/aqlynt (your branches and index are untouched); other projects use local snapshots."
      />
      <div className="card tight">
        <div className="row nowrap-row">
          <input
            type="text"
            aria-label="Checkpoint label"
            placeholder="Checkpoint label (e.g. before refactor)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void create()}
          />
          <Button variant="primary" onClick={() => void create()} busy={busy === 'create'}>
            Create checkpoint
          </Button>
        </div>
      </div>
      {result ? (
        <Banner tone={result.skipped.length > 0 ? 'warning' : 'success'} title="Restore complete">
          Restored {pluralize(result.restored.length, 'file')}, removed {pluralize(result.removed.length, 'file')}
          {result.skipped.length > 0
            ? `, skipped ${result.skipped.length}: ${result.skipped.map((s) => `${s.path} (${s.reason})`).join('; ')}`
            : ''}
          .
        </Banner>
      ) : null}
      {list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
      {list.loading && !list.data ? <Loading /> : null}
      {!list.loading && checkpoints.length === 0 ? (
        <EmptyState title="No checkpoints">Aqlynt creates checkpoints before agent turns when enabled in Settings.</EmptyState>
      ) : null}
      {checkpoints.map((cp) => {
        const diff = diffs[cp.id];
        return (
          <div key={cp.id} className="card tight">
            <div className="row between">
              <div className="stack tight" style={{ gap: 2 }}>
                <strong>{cp.label}</strong>
                <span className="subtle">
                  {formatDate(cp.createdAt)} · {formatActor(cp.actor)} · {pluralize(cp.fileCount, 'file')}
                  {cp.ref ? <span className="mono"> · {cp.ref}</span> : null}
                </span>
              </div>
              <div className="row">
                <Badge tone={cp.strategy === 'git' ? 'info' : 'accent'}>{cp.strategy}</Badge>
                {cp.partial ? <Badge tone="warning" title="Some files exceeded snapshot limits">partial</Badge> : null}
                <Button size="sm" onClick={() => void loadDiff(cp)} busy={busy === `diff:${cp.id}`}>
                  Compare with now
                </Button>
                <Button size="sm" variant="danger" onClick={() => void beginRestore(cp)}>
                  Restore…
                </Button>
              </div>
            </div>
            {diff ? (
              diff.changed.length === 0 ? (
                <p className="muted small" style={{ marginTop: 8 }}>
                  No differences from the current working tree.
                </p>
              ) : (
                <details style={{ marginTop: 8 }}>
                  <summary>{pluralize(diff.changed.length, 'file')} differ from the current working tree</summary>
                  <ul className="list-plain mono small">
                    {diff.changed.map((c) => (
                      <li key={c.path}>
                        <Badge tone={STATUS_TONE[c.status]}>{c.status}</Badge> {c.path}
                      </li>
                    ))}
                  </ul>
                </details>
              )
            ) : null}
          </div>
        );
      })}
      {restoreTarget ? (
        <RestoreDialog
          projectId={projectId}
          checkpoint={restoreTarget.checkpoint}
          diff={restoreTarget.diff}
          onClose={() => setRestoreTarget(null)}
          onDone={(r) => {
            setResult(r);
            setRestoreTarget(null);
            setDiffs({});
          }}
        />
      ) : null}
    </div>
  );
}

function RestoreDialog({
  projectId,
  checkpoint,
  diff,
  onClose,
  onDone,
}: {
  projectId: string;
  checkpoint: CheckpointDTO;
  diff: CheckpointDiffDTO;
  onClose: () => void;
  onDone: (result: RestoreResultDTO) => void;
}) {
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(diff.changed.map((c) => c.path)));
  const [busy, setBusy] = useState(false);
  const all = selected.size === diff.changed.length;

  const toggle = (path: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const restore = async () => {
    setBusy(true);
    try {
      const result = await call('checkpoints.restore', {
        projectId,
        checkpointId: checkpoint.id,
        ...(all ? {} : { paths: Array.from(selected) }),
      });
      onDone(result);
    } catch (err) {
      toast('error', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      wide
      title={`Restore “${checkpoint.label}”?`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={() => void restore()} busy={busy} disabled={selected.size === 0}>
            Restore {pluralize(selected.size, 'file')}
          </Button>
        </>
      }
    >
      <div className="stack">
        <Banner tone="warning" title="This overwrites files in your working tree">
          Files added after the checkpoint are removed; modified and deleted files are restored to their checkpoint content.
          Consider creating a checkpoint of the current state first.
        </Banner>
        {diff.changed.length === 0 ? (
          <p className="muted">Nothing differs from the current working tree.</p>
        ) : (
          <>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={all}
                onChange={(e) => setSelected(e.target.checked ? new Set(diff.changed.map((c) => c.path)) : new Set())}
              />
              <span>Select all ({diff.changed.length})</span>
            </label>
            <ul className="list-plain mono small" style={{ maxHeight: 360, overflow: 'auto' }}>
              {diff.changed.map((c) => (
                <li key={c.path}>
                  <label className="checkbox">
                    <input type="checkbox" checked={selected.has(c.path)} onChange={() => toggle(c.path)} />
                    <Badge tone={STATUS_TONE[c.status]}>{c.status === 'added' ? 'will be removed' : c.status === 'deleted' ? 'will be recreated' : 'will be restored'}</Badge>
                    <span>{c.path}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
