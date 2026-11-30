import type { ReactNode } from 'react';
import type { RiskLevel } from '../../../shared/capabilities';
import { Icon } from './Icon';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'outline';
export type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

export function Badge({
  tone = 'neutral',
  children,
  title,
  mono = false,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  title?: string;
  mono?: boolean;
}) {
  const cls = ['badge', tone === 'neutral' ? '' : tone, mono ? 'mono' : ''].filter(Boolean).join(' ');
  return (
    <span className={cls} title={title}>
      {children}
    </span>
  );
}

/** A coloured dot with a label. `pulse` is only for states that are genuinely in progress. */
export function Status({
  tone = 'neutral',
  label,
  pulse = false,
  hollow = false,
  title,
}: {
  tone?: StatusTone;
  label: ReactNode;
  pulse?: boolean;
  hollow?: boolean;
  title?: string;
}) {
  return (
    <span className={`status tone-${tone}`} title={title}>
      <span className={`dot tone-${tone}${pulse ? ' pulse' : ''}${hollow ? ' hollow' : ''}`} aria-hidden="true" />
      {label}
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

export function statusTone(status: string): { tone: StatusTone; pulse: boolean; hollow: boolean } {
  switch (status) {
    case 'available':
    case 'applied':
    case 'completed':
    case 'verified':
    case 'ready':
    case 'downloaded':
    case 'succeeded':
    case 'enabled':
    case 'running-ok':
      return { tone: 'success', pulse: false, hollow: false };
    case 'busy':
    case 'running':
    case 'in_progress':
    case 'downloading':
    case 'checking':
      return { tone: 'accent', pulse: true, hollow: false };
    case 'starting':
      return { tone: 'info', pulse: true, hollow: false };
    case 'pending':
    case 'hypothesis':
      return { tone: 'warning', pulse: false, hollow: true };
    case 'missing':
    case 'not-installed':
    case 'misconfigured':
    case 'conflict':
    case 'stale':
    case 'partial':
    case 'available-update':
      return { tone: 'warning', pulse: false, hollow: false };
    case 'error':
    case 'failed':
    case 'rejected':
      return { tone: 'danger', pulse: false, hollow: false };
    case 'planned':
    case 'reverted':
    case 'disabled':
    case 'closed':
    case 'cancelled':
    case 'idle':
      return { tone: 'neutral', pulse: false, hollow: true };
    default:
      return { tone: 'neutral', pulse: false, hollow: false };
  }
}

/** Maps common status strings to a dot + label. */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const t = statusTone(status);
  return <Status tone={t.tone} pulse={t.pulse} hollow={t.hollow} label={label ?? status.replace(/[_-]/g, ' ')} />;
}

export function LocalityBadge({ locality }: { locality: 'local' | 'remote' }) {
  return locality === 'local' ? (
    <Badge tone="outline" title="Runs on this machine; nothing leaves it">
      <Icon name="lock" size={11} strokeWidth={2} />
      local
    </Badge>
  ) : (
    <Badge tone="warning" title="Content is sent to a remote service">
      <Icon name="globe" size={11} strokeWidth={2} />
      remote
    </Badge>
  );
}
