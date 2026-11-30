import type { ReactNode } from 'react';
import type { RiskLevel } from '../../../shared/capabilities';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'outline';

export function Badge({ tone = 'neutral', children, title }: { tone?: BadgeTone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge ${tone === 'neutral' ? '' : tone}`} title={title}>
      {children}
    </span>
  );
}

const RISK_TONE: Record<RiskLevel, BadgeTone> = {
  low: 'success',
  medium: 'info',
  high: 'warning',
  critical: 'danger',
};

export function RiskBadge({ risk }: { risk: RiskLevel }) {
  return <Badge tone={RISK_TONE[risk]}>{risk} risk</Badge>;
}

/** Maps common status strings to badge tones. */
export function StatusBadge({ status }: { status: string }) {
  const tone: BadgeTone = (() => {
    switch (status) {
      case 'available':
      case 'applied':
      case 'completed':
      case 'verified':
      case 'ready':
      case 'downloaded':
      case 'succeeded':
        return 'success';
      case 'pending':
      case 'hypothesis':
      case 'busy':
      case 'running':
      case 'in_progress':
      case 'starting':
      case 'checking':
      case 'downloading':
        return 'info';
      case 'missing':
      case 'not-installed':
      case 'misconfigured':
      case 'conflict':
      case 'stale':
      case 'partial':
      case 'available-update':
        return 'warning';
      case 'error':
      case 'failed':
      case 'rejected':
        return 'danger';
      case 'planned':
      case 'reverted':
      case 'disabled':
      case 'closed':
      case 'cancelled':
        return 'outline';
      default:
        return 'neutral';
    }
  })();
  return <Badge tone={tone}>{status.replace(/_/g, ' ')}</Badge>;
}

export function LocalityBadge({ locality }: { locality: 'local' | 'remote' }) {
  return locality === 'local' ? (
    <Badge tone="success" title="Runs on this machine">
      local
    </Badge>
  ) : (
    <Badge tone="warning" title="Content is sent to a remote service">
      remote
    </Badge>
  );
}
