import { describe, expect, it } from 'vitest';
import type { AgentDTO, LedgerEntryDTO } from '../src/shared/models';
import { DEFAULT_ROUTING_PREFERENCES, classifyTask, estimateComplexity, historyFromLedger, route } from '../src/core/routing/router';

function agent(id: string, over: Partial<AgentDTO['profile']> = {}, extra: Partial<AgentDTO> = {}): AgentDTO {
  return {
    id,
    name: id,
    description: '',
    runtime: 'acp',
    source: 'builtin',
    enabled: true,
    profile: { strengths: ['general'], canEditFiles: true, canRunCommands: true, supportsMcp: true, locality: 'remote', costTier: 'medium', ...over },
    status: { availability: 'available', activeSessions: 0 },
    ...extra,
  };
}

let seq = 0;
function entry(type: LedgerEntryDTO['type'], data: Record<string, unknown>, taskId: string, agentId: string): LedgerEntryDTO {
  return { seq: ++seq, id: `e${seq}`, ts: new Date(2026, 0, 1, 0, 0, seq).toISOString(), type, projectId: 'p', taskId, actor: { kind: 'agent', agentId }, summary: String(data.title ?? type), data, prevHash: '', hash: '' };
}

describe('routing', () => {
  it('classifies tasks and estimates complexity', () => {
    expect(classifyTask('Find the SQL N+1 query in the orders endpoint')).toBe('database');
    expect(classifyTask('Fix the crash when saving')).toBe('debug');
    expect(classifyTask('Review this pull request')).toBe('review');
    expect(classifyTask('Is this service production-ready?')).toBe('readiness');
    expect(estimateComplexity('Rename x').complexity).toBe('low');
    expect(estimateComplexity('Migrate the entire codebase across all packages to the new architecture').complexity).toBe('high');
  });

  it('applies hard filters before scoring (privacy, availability, capabilities, cost)', () => {
    const agents = [
      agent('remote-strong', { strengths: ['debug'] }),
      agent('local', { locality: 'local', costTier: 'free' }),
      agent('offline', {}, { status: { availability: 'not-installed', activeSessions: 0 } }),
      agent('readonly', { canEditFiles: false }),
      agent('pricey', { costTier: 'high', strengths: ['debug'] }),
    ];
    const d = route({ task: 'Fix the failing login bug', mode: 'automatic', agents, history: new Map(), preferences: DEFAULT_ROUTING_PREFERENCES, privacyMode: 'local-only' });
    expect(d.primary).toBe('local');
    expect(d.candidates.find((c) => c.agentId === 'remote-strong')!.excludedBecause).toContain('remote agent excluded by local-only privacy');
    expect(d.candidates.find((c) => c.agentId === 'offline')!.eligible).toBe(false);
    expect(d.candidates.find((c) => c.agentId === 'readonly')!.excludedBecause).toContain('cannot edit files');

    const capped = route({ task: 'Fix the failing login bug', mode: 'automatic', agents, history: new Map(), preferences: { ...DEFAULT_ROUTING_PREFERENCES, maxCostTier: 'medium' }, privacyMode: 'ask' });
    expect(capped.candidates.find((c) => c.agentId === 'pricey')!.eligible).toBe(false);
    expect(capped.primary).toBe('remote-strong');
  });

  it('lets measured history outweigh declared strengths (no built-in favourite)', () => {
    const agents = [agent('declared', { strengths: ['debug'] }), agent('proven')];
    const entries: LedgerEntryDTO[] = [];
    for (let i = 0; i < 8; i++) {
      entries.push(entry('task.started', { title: 'Fix bug in parser' }, `p${i}`, 'proven'), entry('task.completed', { outcome: 'succeeded', agentId: 'proven', durationMs: 1000 }, `p${i}`, 'proven'));
      entries.push(entry('task.started', { title: 'Fix bug in lexer' }, `d${i}`, 'declared'), entry('task.completed', { outcome: 'failed', agentId: 'declared', durationMs: 9000 }, `d${i}`, 'declared'));
    }
    const history = historyFromLedger(entries);
    expect(history.get('proven')).toMatchObject({ runs: 8, successes: 8 });
    const d = route({ task: 'Fix the bug in the tokenizer', mode: 'automatic', agents, history, preferences: DEFAULT_ROUTING_PREFERENCES, privacyMode: 'ask' });
    expect(d.primary).toBe('proven');
    expect(d.candidates[0]!.factors.find((f) => f.factor === 'history')!.note).toContain('8/8');
  });

  it('supports manual and collaborative modes', () => {
    const agents = [agent('a', { strengths: ['implement'] }, { vendor: 'X' }), agent('b', {}, { vendor: 'X' }), agent('c', {}, { vendor: 'Y' })];
    const manual = route({ task: 'Add an endpoint', mode: 'manual', manualAgentId: 'b', agents, history: new Map(), preferences: DEFAULT_ROUTING_PREFERENCES, privacyMode: 'ask' });
    expect(manual.primary).toBe('b');
    const collab = route({ task: 'Add an endpoint', mode: 'collaborative', agents, history: new Map(), preferences: DEFAULT_ROUTING_PREFERENCES, privacyMode: 'ask' });
    expect(collab.primary).toBe('a');
    expect(collab.reviewer).toBe('c'); // independent vendor preferred for review
  });
});
