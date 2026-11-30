import { join } from 'node:path';
import { z } from 'zod';
import type { AgentDTO, LedgerEntryDTO, RoutingCandidateDTO, RoutingDecisionDTO, RoutingFactorScore, RoutingMode, RoutingPreferences, SettingsDTO, TaskCategory } from '../../shared/models';
import { newId, nowIso } from '../util/ids';
import { JsonStore } from '../util/json-store';

export const DEFAULT_ROUTING_PREFERENCES: RoutingPreferences = {
  weights: { capability: 3, history: 3, cost: 1, latency: 1, context: 1 },
  localOnly: false,
  maxCostTier: 'unknown',
};

const prefsSchema = z.object({
  weights: z.object({ capability: z.number(), history: z.number(), cost: z.number(), latency: z.number(), context: z.number() }),
  localOnly: z.boolean(),
  maxCostTier: z.enum(['free', 'low', 'medium', 'high', 'unknown']),
});

const CATEGORY_KEYWORDS: Array<[TaskCategory, RegExp]> = [
  ['security', /\b(security|vulnerab|cve|xss|csrf|injection|secret|auth[nz]?|owasp|threat)\b/i],
  ['database', /\b(sql|query|queries|index(es)?|database|migration|schema|postgres|mysql|sqlite|orm|n\+1)\b/i],
  ['test', /\b(tests?|coverage|unit test|spec|e2e|test suite)\b/i],
  ['debug', /\b(bug|fix|crash|error|exception|fail(s|ing)?|broken|regression|stack ?trace|debug)\b/i],
  ['refactor', /\b(refactor|clean ?up|restructure|simplif|extract|rename|decouple)\b/i],
  ['review', /\b(review|audit|critique|feedback on|pull request|PR\b)/i],
  ['readiness', /\b(production[- ]ready|readiness|launch|go[- ]live|observability|monitoring|rollback)\b/i],
  ['architecture', /\b(architecture|design|module|dependency graph|boundar(y|ies)|layering|system design)\b/i],
  ['understand', /\b(explain|understand|overview|walk me through|how does|what does|onboard)\b/i],
  ['implement', /\b(implement|add|build|create|feature|support for|integrate|endpoint)\b/i],
];

const COST_RANK: Record<string, number> = { free: 0, low: 1, medium: 2, high: 3, unknown: 2 };

export function classifyTask(task: string): TaskCategory {
  for (const [cat, re] of CATEGORY_KEYWORDS) if (re.test(task)) return cat;
  return 'general';
}

export function estimateComplexity(task: string): { complexity: 'low' | 'medium' | 'high'; estimatedContextTokens: number } {
  const words = task.split(/\s+/).filter(Boolean).length;
  const fileRefs = (task.match(/[\w./-]+\.\w{1,5}\b/g) ?? []).length;
  // Each breadth signal counts: "migrate the entire codebase across all packages" is broad even if short.
  const broadHits = (task.match(/\b(entire|whole|all|across|every|codebase|architecture|migrate|rewrite|system-wide|end[- ]to[- ]end|monorepo|every package)\b/gi) ?? []).length;
  let score = 0;
  if (words > 80) score++;
  if (words > 250) score++;
  if (fileRefs > 3) score++;
  score += Math.min(3, broadHits);
  const complexity = score >= 3 ? 'high' : score >= 1 ? 'medium' : 'low';
  const estimatedContextTokens = complexity === 'high' ? 200_000 : complexity === 'medium' ? 60_000 : 20_000;
  return { complexity, estimatedContextTokens };
}

export interface AgentHistoryStats {
  runs: number;
  successes: number;
  medianDurationMs?: number;
  byCategory: Partial<Record<TaskCategory, { runs: number; successes: number }>>;
  ratings: number[];
}

/** Aggregate per-agent outcomes from ledger task/evaluation records. */
export function historyFromLedger(entries: LedgerEntryDTO[]): Map<string, AgentHistoryStats> {
  const stats = new Map<string, AgentHistoryStats>();
  const durations = new Map<string, number[]>();
  const categoryOfTask = new Map<string, TaskCategory>();
  for (const e of entries) {
    if (e.type === 'task.started' && e.taskId) categoryOfTask.set(e.taskId, classifyTask(String(e.data.title ?? e.summary)));
    const agentId = (e.data.agentId as string | undefined) ?? e.actor.agentId;
    if (!agentId) continue;
    const s = stats.get(agentId) ?? { runs: 0, successes: 0, byCategory: {}, ratings: [] };
    if (e.type === 'task.completed') {
      const ok = e.data.outcome === 'succeeded';
      s.runs++;
      if (ok) s.successes++;
      const cat = e.taskId ? categoryOfTask.get(e.taskId) : undefined;
      if (cat) {
        const c = s.byCategory[cat] ?? { runs: 0, successes: 0 };
        c.runs++;
        if (ok) c.successes++;
        s.byCategory[cat] = c;
      }
      if (typeof e.data.durationMs === 'number') durations.set(agentId, [...(durations.get(agentId) ?? []), e.data.durationMs]);
    }
    if (e.type === 'evaluation.recorded' && typeof e.data.rating === 'number') s.ratings.push(e.data.rating);
    stats.set(agentId, s);
  }
  for (const [id, ds] of durations) {
    const sorted = [...ds].sort((a, b) => a - b);
    const s = stats.get(id);
    if (s && sorted.length) s.medianDurationMs = sorted[Math.floor(sorted.length / 2)]!;
  }
  return stats;
}

export interface RouteInput {
  task: string;
  mode: RoutingMode;
  manualAgentId?: string;
  agents: AgentDTO[];
  history: Map<string, AgentHistoryStats>;
  preferences: RoutingPreferences;
  privacyMode: SettingsDTO['privacy']['mode'];
  /** Capabilities the task needs (e.g. 'edit' for implementation tasks). */
  requires?: Array<'edit' | 'commands'>;
}

/**
 * Explainable routing. Hard filters first (availability, privacy, required capabilities,
 * context capacity, cost ceiling), then weighted scoring. No provider or agent is privileged:
 * declared strengths are user-editable priors that measured history progressively outweighs.
 */
export function route(input: RouteInput): RoutingDecisionDTO {
  const category = classifyTask(input.task);
  const { complexity, estimatedContextTokens } = estimateComplexity(input.task);
  const requires = input.requires ?? (['implement', 'refactor', 'debug', 'test'].includes(category) ? ['edit'] : []);
  const w = input.preferences.weights;
  const localOnly = input.preferences.localOnly || input.privacyMode === 'local-only';

  const durations = [...input.history.values()].map((h) => h.medianDurationMs).filter((d): d is number => d !== undefined);
  const maxDuration = durations.length ? Math.max(...durations) : 0;

  const candidates: RoutingCandidateDTO[] = input.agents.map((a) => {
    const excluded: string[] = [];
    if (!a.enabled) excluded.push('disabled');
    if (a.status.availability !== 'available') excluded.push(`not available (${a.status.availability})`);
    if (localOnly && a.profile.locality !== 'local') excluded.push('remote agent excluded by local-only privacy');
    if (requires.includes('edit') && !a.profile.canEditFiles) excluded.push('cannot edit files');
    if (requires.includes('commands') && !a.profile.canRunCommands) excluded.push('cannot run commands');
    if (a.profile.contextWindow && a.profile.contextWindow < estimatedContextTokens * 0.5) excluded.push(`context window too small (${a.profile.contextWindow} tokens)`);
    if (input.preferences.maxCostTier !== 'unknown' && COST_RANK[a.profile.costTier]! > COST_RANK[input.preferences.maxCostTier]!) excluded.push(`cost tier ${a.profile.costTier} above limit`);

    const h = input.history.get(a.id);
    const factors: RoutingFactorScore[] = [];
    // Capability: declared strengths as a prior.
    const strong = a.profile.strengths.includes(category);
    const general = a.profile.strengths.includes('general');
    factors.push({ factor: 'capability', weight: w.capability, score: strong ? 1 : general ? 0.6 : 0.4, note: strong ? `declares strength in ${category}` : general ? 'general-purpose' : `no declared strength in ${category}` });
    // History: Bayesian-smoothed success rate (Beta(1,1) prior), category-specific when available, plus ratings.
    const cat = h?.byCategory[category];
    const runs = cat?.runs ?? h?.runs ?? 0;
    const succ = cat?.successes ?? h?.successes ?? 0;
    let hist = (succ + 1) / (runs + 2);
    if (h?.ratings.length) hist = 0.7 * hist + 0.3 * (h.ratings.reduce((x, y) => x + y, 0) / h.ratings.length / 5);
    factors.push({ factor: 'history', weight: w.history * Math.min(1, runs / 5 + 0.2), score: hist, note: runs ? `${succ}/${runs} successful${cat ? ` on ${category} tasks` : ''}` : 'no history yet (neutral prior)' });
    // Cost.
    const costScore = 1 - COST_RANK[a.profile.costTier]! / 3;
    factors.push({ factor: 'cost', weight: w.cost, score: costScore, note: `cost tier ${a.profile.costTier}` });
    // Latency from measured median turn duration.
    const lat = h?.medianDurationMs !== undefined && maxDuration > 0 ? 1 - h.medianDurationMs / (maxDuration * 1.25) : 0.5;
    factors.push({ factor: 'latency', weight: w.latency, score: Math.max(0, Math.min(1, lat)), note: h?.medianDurationMs !== undefined ? `median turn ${Math.round(h.medianDurationMs / 1000)}s` : 'unknown' });
    // Context headroom.
    const ctx = a.profile.contextWindow ? Math.min(1, a.profile.contextWindow / (estimatedContextTokens * 2)) : 0.5;
    factors.push({ factor: 'context', weight: w.context, score: ctx, note: a.profile.contextWindow ? `${Math.round(a.profile.contextWindow / 1000)}k context` : 'context size unknown' });
    // Informational factors (not weighted): tools & privacy.
    factors.push({ factor: 'tools', weight: 0, score: a.runtime === 'native' || a.profile.supportsMcp ? 1 : 0.5, note: a.runtime === 'native' ? 'uses Aqlynt tools directly' : a.profile.supportsMcp ? 'receives Aqlynt tools via MCP' : 'no MCP support' });
    factors.push({ factor: 'privacy', weight: 0, score: a.profile.locality === 'local' ? 1 : 0.5, note: a.profile.locality === 'local' ? 'runs locally' : 'sends data to a remote service' });

    const weighted = factors.filter((f) => f.weight > 0);
    const totalWeight = weighted.reduce((x, f) => x + f.weight, 0) || 1;
    const total = weighted.reduce((x, f) => x + f.weight * f.score, 0) / totalWeight;
    return {
      agentId: a.id,
      agentName: a.name,
      runtime: a.runtime,
      eligible: excluded.length === 0,
      ...(excluded.length ? { excludedBecause: excluded } : {}),
      total: Math.round(total * 1000) / 1000,
      factors,
    };
  });
  candidates.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.total - a.total);
  const eligible = candidates.filter((c) => c.eligible);

  let primary: string | null = eligible[0]?.agentId ?? null;
  let reviewer: string | null | undefined;
  let explanation: string;
  if (input.mode === 'manual') {
    const chosen = candidates.find((c) => c.agentId === input.manualAgentId);
    primary = chosen?.agentId ?? null;
    explanation = chosen
      ? chosen.eligible
        ? `Manual selection: ${chosen.agentName}.`
        : `Manual selection: ${chosen.agentName} — warning: ${chosen.excludedBecause?.join('; ')}.`
      : 'Manual mode: no agent selected.';
  } else if (input.mode === 'collaborative') {
    const first = eligible[0];
    const primaryVendor = input.agents.find((a) => a.id === first?.agentId)?.vendor;
    const second = eligible.find((c) => c.agentId !== first?.agentId && input.agents.find((a) => a.id === c.agentId)?.vendor !== primaryVendor) ?? eligible[1];
    reviewer = second?.agentId ?? null;
    explanation = first
      ? `Collaborative: ${first.agentName} implements${second ? `, ${second.agentName} reviews (independent ${second.agentId === eligible[1]?.agentId ? 'second-best' : 'different-vendor'} candidate)` : ' (no second eligible agent for review)'}.`
      : 'No eligible agents.';
  } else {
    explanation = eligible[0]
      ? `Task classified as "${category}" (${complexity} complexity). ${eligible[0].agentName} scored highest (${eligible[0].total.toFixed(2)})${eligible[1] ? `; runner-up ${eligible[1].agentName} (${eligible[1].total.toFixed(2)})` : ''}.`
      : 'No eligible agents: configure a provider or install an ACP agent.';
  }

  return {
    id: newId('rte'),
    mode: input.mode,
    task: input.task.slice(0, 2000),
    category,
    complexity,
    estimatedContextTokens,
    primary,
    ...(reviewer !== undefined ? { reviewer } : {}),
    candidates,
    explanation,
    createdAt: nowIso(),
  };
}

export class RoutingPreferencesStore {
  private readonly store: JsonStore<RoutingPreferences>;
  constructor(dataDir: string) {
    this.store = new JsonStore(join(dataDir, 'routing.json'), prefsSchema as z.ZodType<RoutingPreferences>, () => structuredClone(DEFAULT_ROUTING_PREFERENCES));
  }
  get(): Promise<RoutingPreferences> {
    return this.store.get();
  }
  set(p: RoutingPreferences): Promise<RoutingPreferences> {
    return this.store.set(p);
  }
}
