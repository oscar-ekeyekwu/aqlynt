import type { ActorDTO, AgentRuntimeKind } from '../../shared/models';

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso).getTime();
  if (Number.isNaN(d)) return iso;
  const diff = Date.now() - d;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? 'ago' : 'from now';
  if (abs < 45_000) return diff >= 0 ? 'just now' : 'in a moment';
  if (abs < 3_600_000) return `${Math.round(abs / 60_000)} min ${suffix}`;
  if (abs < 86_400_000) return `${Math.round(abs / 3_600_000)} h ${suffix}`;
  return `${Math.round(abs / 86_400_000)} d ${suffix}`;
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  if (m < 60) return `${m}m ${rem}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function formatCost(usd: number | undefined): string {
  if (usd === undefined || !Number.isFinite(usd)) return '—';
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

export function shortHash(hash: string | null | undefined, len = 8): string {
  if (!hash) return '—';
  return hash.length > len ? hash.slice(0, len) : hash;
}

export function formatActor(actor: ActorDTO | undefined): string {
  if (!actor) return '—';
  if (actor.kind === 'user') return 'You';
  if (actor.kind === 'system') return 'AQLYNT';
  const name = actor.agentName ?? actor.agentId ?? 'Agent';
  const extra = [actor.runtime, actor.model].filter(Boolean).join(' · ');
  return extra ? `${name} (${extra})` : name;
}

const RUNTIME_LABEL: Record<AgentRuntimeKind, { short: string; long: string }> = {
  acp: { short: 'ACP', long: 'External agent (ACP)' },
  native: { short: 'native', long: 'Native (AQLYNT)' },
  'claude-code': { short: 'Claude Code', long: 'Claude Code CLI (your sign-in)' },
};

export function runtimeLabel(runtime: AgentRuntimeKind, style: 'short' | 'long' = 'short'): string {
  return RUNTIME_LABEL[runtime][style];
}

export function pluralize(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function titleCase(value: string): string {
  return value
    .replace(/[-_.]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function splitLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

/** Parses KEY=VALUE lines. Returns an error message for the first malformed line. */
export function parseEnvLines(value: string): { env: Record<string, string>; error: string | null } {
  const env: Record<string, string> = {};
  for (const line of splitLines(value)) {
    const idx = line.indexOf('=');
    if (idx <= 0) return { env, error: `Invalid line "${line}" — expected KEY=VALUE` };
    env[line.slice(0, idx).trim()] = line.slice(idx + 1);
  }
  return { env, error: null };
}

export function envToLines(env: Record<string, string> | undefined): string {
  if (!env) return '';
  return Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}
