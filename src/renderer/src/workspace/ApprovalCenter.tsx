import { useEffect, useRef, useState } from 'react';
import { CAPABILITIES } from '../../../shared/capabilities';
import type { ApprovalRequestDTO } from '../../../shared/models';
import { call, errorMessage } from '../api';
import { useApp } from '../state';
import { useToast } from '../toast';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { Badge, RiskBadge } from '../components/Badge';
import { DiffView } from '../components/DiffView';
import { formatActor } from '../format';

type Remember = 'once' | 'session' | 'project';

const REMEMBER_LABEL: Record<Remember, string> = {
  once: 'Only this time',
  session: 'For the rest of this session',
  project: 'Always for this project',
};

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function formatRemaining(ms: number): string {
  if (ms <= 0) return 'expired';
  const s = Math.ceil(ms / 1000);
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

function ApprovalCard({ request, focusReject }: { request: ApprovalRequestDTO; focusReject: boolean }) {
  const toast = useToast();
  const { refreshApprovals, projects } = useApp();
  const rejectRef = useRef<HTMLButtonElement>(null);
  const now = useNow(1000);
  const [remember, setRemember] = useState<Remember>(request.rememberOptions[0] ?? 'once');
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const capability = CAPABILITIES[request.capability];
  const critical = request.risk === 'critical';
  const remaining = new Date(request.expiresAt).getTime() - now;
  const project = projects.find((p) => p.id === request.projectId);

  // Reject is the default focus. Deferred so it runs after the Modal's own initial-focus effect
  // (parent effects run after child effects).
  useEffect(() => {
    if (!focusReject) return undefined;
    const id = window.setTimeout(() => rejectRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [focusReject]);

  const resolve = async (decision: 'approve' | 'reject') => {
    setBusy(decision);
    try {
      await call('approvals.resolve', {
        id: request.id,
        decision,
        ...(remember !== 'once' ? { remember } : {}),
      });
      refreshApprovals();
    } catch (err) {
      toast('error', errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <article className={`approval-card ${request.risk}`} aria-labelledby={`approval-${request.id}-title`}>
      {critical ? (
        <div className="approval-critical-banner" role="alert">
          Critical: approving this may run code or change your machine outside the project. Review every detail below.
        </div>
      ) : null}
      <div className="row between">
        <h3 id={`approval-${request.id}-title`} style={{ margin: 0 }}>
          {request.title}
        </h3>
        <RiskBadge risk={request.risk} />
      </div>
      <dl className="kv">
        <dt>Permission</dt>
        <dd>
          <strong>{capability.label}</strong> <span className="subtle">({request.capability})</span>
        </dd>
        <dt>Requested by</dt>
        <dd>{formatActor(request.actor)}</dd>
        {project ? (
          <>
            <dt>Project</dt>
            <dd>
              {project.name} <span className="subtle mono">{project.rootPath}</span>
            </dd>
          </>
        ) : null}
        <dt>Expires</dt>
        <dd>
          {remaining > 0 ? (
            <span>in {formatRemaining(remaining)} — no answer is treated as a rejection</span>
          ) : (
            <Badge tone="danger">expired — treated as rejected</Badge>
          )}
        </dd>
      </dl>
      <div className="stack tight">
        <span className="field-label">Details</span>
        <pre>{request.detail}</pre>
      </div>
      {request.diff ? (
        <div className="stack tight">
          <span className="field-label">Proposed changes</span>
          <DiffView diff={request.diff} label={`Diff for ${request.title}`} />
        </div>
      ) : null}
      <div className="approval-actions">
        {request.rememberOptions.length > 1 ? (
          <label className="row small">
            <span>Apply decision:</span>
            <select value={remember} onChange={(e) => setRemember(e.target.value as Remember)} style={{ width: 'auto' }}>
              {request.rememberOptions.map((o) => (
                <option key={o} value={o}>
                  {REMEMBER_LABEL[o]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {critical ? (
          <label className="checkbox small">
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
            <span>I have reviewed the exact details above</span>
          </label>
        ) : null}
        <span className="grow" />
        <Button ref={rejectRef} onClick={() => void resolve('reject')} busy={busy === 'reject'} disabled={busy !== null}>
          Reject
        </Button>
        <Button
          variant={critical ? 'danger' : 'primary'}
          onClick={() => void resolve('approve')}
          busy={busy === 'approve'}
          disabled={busy !== null || remaining <= 0 || (critical && !reviewed)}
        >
          Approve
        </Button>
      </div>
    </article>
  );
}

/**
 * Safety-critical approval queue. While any request is pending this dialog cannot be dismissed:
 * the user must approve or reject each request (or let it expire, which is a rejection).
 */
export function ApprovalCenter({ viewOpen, onCloseView }: { viewOpen: boolean; onCloseView: () => void }) {
  const { approvals } = useApp();
  const pending = approvals.length;
  const open = pending > 0 || viewOpen;

  return (
    <Modal
      open={open}
      wide
      title={pending > 0 ? `${pending} pending approval${pending === 1 ? '' : 's'}` : 'Approvals'}
      onClose={pending === 0 ? onCloseView : undefined}
    >
      {pending === 0 ? (
        <p className="muted">No pending approvals. Agent operations that need your decision will appear here.</p>
      ) : (
        <div className="stack">
          <div className="banner warning">
            <div className="banner-body">
              <strong>An agent is waiting for your decision.</strong>
              <div className="small">
                Nothing below happens until you approve it. Rejecting is always safe. Approved file changes are
                snapshotted and can be reverted from Changes.
              </div>
            </div>
          </div>
          {approvals.map((req, i) => (
            <ApprovalCard key={req.id} request={req} focusReject={i === 0} />
          ))}
        </div>
      )}
    </Modal>
  );
}
