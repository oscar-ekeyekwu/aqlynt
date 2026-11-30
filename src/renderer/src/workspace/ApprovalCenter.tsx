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
import { CodeBlock } from '../components/Markdown';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { formatActor } from '../format';

type Remember = 'once' | 'session' | 'project';

const REMEMBER_LABEL: Record<Remember, string> = {
  once: 'Only this time',
  session: 'For the rest of this session',
  project: 'Always for this project',
};

const RISK_ICON: Record<ApprovalRequestDTO['risk'], IconName> = {
  low: 'shieldCheck',
  medium: 'shield',
  high: 'alertTriangle',
  critical: 'alertCircle',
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
          <Icon name="alertTriangle" size={15} strokeWidth={2} />
          Critical: approving this may run code or change your machine outside the project. Review every detail below.
        </div>
      ) : null}
      <div className="approval-head">
        <span className={`list-row-lead ink-${request.risk === 'low' ? 'success' : request.risk === 'medium' ? 'info' : request.risk === 'high' ? 'warning' : 'danger'}`}>
          <Icon name={RISK_ICON[request.risk]} size={16} />
        </span>
        <div className="grow" style={{ minWidth: 0 }}>
          <h3 id={`approval-${request.id}-title`}>{request.title}</h3>
          <div className="list-row-meta">
            <span>
              <strong style={{ color: 'var(--fg)', fontWeight: 500 }}>{capability.label}</strong> <span className="mono">{request.capability}</span>
            </span>
            <span>requested by {formatActor(request.actor)}</span>
            {project ? <span>in {project.name}</span> : null}
          </div>
        </div>
        <div className="stack tight" style={{ alignItems: 'flex-end' }}>
          <RiskBadge risk={request.risk} />
          {remaining > 0 ? (
            <span className="subtle row tight nowrap" title="If you do not answer, the request is rejected">
              <Icon name="clock" size={12} />
              {formatRemaining(remaining)}
            </span>
          ) : (
            <Badge tone="danger">expired — rejected</Badge>
          )}
        </div>
      </div>
      <div className="approval-body">
        <p className="small muted" style={{ margin: 0 }}>
          {capability.description}
        </p>
        <CodeBlock code={request.detail} lang="exact request" wrap />
        {request.diff ? (
          <div className="stack tight">
            <span className="eyebrow">Proposed changes</span>
            <DiffView diff={request.diff} label={`Diff for ${request.title}`} />
          </div>
        ) : null}
      </div>
      <div className="approval-actions">
        {request.rememberOptions.length > 1 ? (
          <label className="row tight small">
            <span className="muted">Apply decision</span>
            <select className="compact" value={remember} onChange={(e) => setRemember(e.target.value as Remember)}>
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
        <Button ref={rejectRef} icon="x" onClick={() => void resolve('reject')} busy={busy === 'reject'} disabled={busy !== null}>
          Reject
        </Button>
        <Button
          variant={critical ? 'danger' : 'primary'}
          icon="check"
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
      title={pending > 0 ? `${pending} decision${pending === 1 ? '' : 's'} needed` : 'Approvals'}
      onClose={pending === 0 ? onCloseView : undefined}
    >
      {pending === 0 ? (
        <EmptyState plain icon="inbox" title="Nothing is waiting for you">
          When an agent wants to do something your permissions say to ask about — run a command, write files, send content to a
          remote provider — the request appears here with the exact details.
        </EmptyState>
      ) : (
        <div className="stack">
          <div className="approval-intro">
            <div>
              <Icon name="lock" size={14} />
              <span>
                <strong style={{ color: 'var(--fg)' }}>Nothing happens until you approve.</strong> The agent is paused on this step.
              </span>
            </div>
            <div>
              <Icon name="x" size={14} />
              <span>
                <strong style={{ color: 'var(--fg)' }}>Rejecting is always safe.</strong> The agent is told and can try another way.
              </span>
            </div>
            <div>
              <Icon name="undo" size={14} />
              <span>
                <strong style={{ color: 'var(--fg)' }}>File changes are reversible.</strong> Applied changes are snapshotted.
              </span>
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
