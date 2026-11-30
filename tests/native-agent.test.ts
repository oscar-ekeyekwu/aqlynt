import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModelInfo, SessionEventDTO } from '../src/shared/models';
import type { ChatRequest, ChatTurnResult, ModelProvider, ProviderConfig } from '../src/core/providers/types';
import { createTestCore, makeProject, waitFor } from './helpers';

/** Scripted provider: returns pre-defined turns and records every request it receives. */
function scriptedFactory(script: ChatTurnResult[], requests: ChatRequest[]) {
  return (cfg: ProviderConfig): ModelProvider => ({
    id: cfg.id,
    kind: cfg.kind,
    locality: 'local',
    async listModels(): Promise<ModelInfo[]> {
      return [{ id: 'scripted-1', providerId: cfg.id, displayName: 'Scripted', contextWindow: 200_000, maxOutputTokens: 8000, supportsTools: true, supportsVision: false, locality: 'local' }];
    },
    async turn(req, onEvent) {
      requests.push(structuredClone(req));
      const next = script.shift();
      if (!next) return { content: [{ type: 'text', text: 'done' }], stopReason: 'end_turn', usage: {} };
      for (const b of next.content) if (b.type === 'text') onEvent({ type: 'text_delta', text: b.text });
      return next;
    },
  });
}

describe('Aqlynt-native agent runtime', () => {
  it('runs a provider-agnostic tool loop where every call goes through the executor', async () => {
    const requests: ChatRequest[] = [];
    const script: ChatTurnResult[] = [
      { content: [{ type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'c1', name: 'read_file', input: { path: 'src/math.ts' } }], stopReason: 'tool_use', usage: { inputTokens: 100, outputTokens: 20 } },
      {
        content: [{ type: 'tool_use', id: 'c2', name: 'propose_change', input: { title: 'Fix add', edits: [{ path: 'src/math.ts', kind: 'modify', replacements: [{ search: 'a - b', replace: 'a + b' }] }] } }, { type: 'tool_use', id: 'c3', name: 'read_file', input: { path: '../escape.txt' } }],
        stopReason: 'tool_use',
        usage: {},
      },
      { content: [{ type: 'tool_use', id: 'c4', name: 'record_finding', input: { kind: 'issue', title: 'add() was wrong', statement: 'add subtracted', evidence: ['src/math.ts line 1'] } }], stopReason: 'tool_use', usage: {} },
      { content: [{ type: 'text', text: 'Fixed add().' }], stopReason: 'end_turn', usage: {} },
    ];
    const { core } = await createTestCore({ providerFactory: scriptedFactory(script, requests) });
    const h = core.handlers();
    const root = await makeProject({ 'src/math.ts': 'export const add = (a: number, b: number) => a - b;\n' });
    const project = await h['projects.add']!({ path: root });
    await h['permissions.applyPreset']!({ projectId: project.id, preset: 'autonomous' });
    const provider = await h['providers.save']!({ kind: 'ollama', name: 'Scripted', enabled: true, defaultModel: 'scripted-1' });
    const agents = await h['agents.refresh']!({});
    const native = agents.find((a) => a.id === `native:${provider.id}`)!;
    expect(native.status.availability).toBe('available');
    expect(native.runtime).toBe('native');

    const events: SessionEventDTO[] = [];
    core.sessions.events.on('event', (e) => events.push(e.event));
    const session = await h['sessions.start']!({ projectId: project.id, agentId: native.id });
    expect(session.remote).toBe(false);
    await h['sessions.prompt']!({ sessionId: session.id, text: 'Fix the add function', skillId: 'bug-investigation' });
    await waitFor(() => events.some((e) => e.type === 'turn_end'), 20_000, 'turn end');

    expect(await readFile(join(root, 'src/math.ts'), 'utf8')).toContain('a + b');
    // The skill playbook was rendered into the prompt.
    const firstUser = requests[0]!.messages[0]!.content[0]!;
    expect(firstUser.type === 'text' && firstUser.text).toContain('# Skill:');
    // Tool results (including the denied path escape) were fed back in one user message.
    const third = requests[2]!.messages[requests[2]!.messages.length - 1]!;
    expect(third.role).toBe('user');
    expect(third.content.filter((b) => b.type === 'tool_result')).toHaveLength(2);
    const escapeResult = third.content.find((b) => b.type === 'tool_result' && b.toolUseId === 'c3');
    expect(escapeResult && escapeResult.type === 'tool_result' && escapeResult.isError).toBe(true);
    // Tools are advertised with JSON Schemas and deterministic order.
    expect(requests[0]!.tools.map((t) => t.name)).toEqual([...requests[0]!.tools.map((t) => t.name)].sort());

    const facts = await h['knowledge.list']!({ projectId: project.id, status: 'hypothesis' });
    expect(facts.some((f) => f.title === 'add() was wrong' && f.provenance.source === 'agent')).toBe(true);
    const types = (await h['ledger.query']!({ projectId: project.id, limit: 500 })).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['provider.request', 'tool.invoked', 'tool.failed', 'change.applied', 'knowledge.updated', 'task.completed', 'skill.completed']));

    // A second turn after the first continues the same conversation.
    script.push({ content: [{ type: 'text', text: 'Second answer.' }], stopReason: 'end_turn', usage: {} });
    events.length = 0;
    await h['sessions.prompt']!({ sessionId: session.id, text: 'Anything else?' });
    await waitFor(() => events.some((e) => e.type === 'turn_end'), 20_000, 'second turn');
    expect(requests[requests.length - 1]!.messages.length).toBeGreaterThan(5);
    await core.shutdown();
  });

  it('never runs tools from a turn truncated at max_tokens', async () => {
    const requests: ChatRequest[] = [];
    const script: ChatTurnResult[] = [
      { content: [{ type: 'tool_use', id: 'x1', name: 'propose_change', input: { title: 'partial', edits: [{ path: 'a.txt', kind: 'modify', content: 'trunc' }] } }], stopReason: 'max_tokens', usage: {} },
      { content: [{ type: 'text', text: 'ok' }], stopReason: 'end_turn', usage: {} },
    ];
    const { core } = await createTestCore({ providerFactory: scriptedFactory(script, requests) });
    const h = core.handlers();
    const root = await makeProject({ 'a.txt': 'original' });
    const project = await h['projects.add']!({ path: root });
    await h['permissions.applyPreset']!({ projectId: project.id, preset: 'autonomous' });
    const provider = await h['providers.save']!({ kind: 'ollama', name: 'S', enabled: true, defaultModel: 'scripted-1' });
    await h['agents.refresh']!({});
    const events: SessionEventDTO[] = [];
    core.sessions.events.on('event', (e) => events.push(e.event));
    const session = await h['sessions.start']!({ projectId: project.id, agentId: `native:${provider.id}` });
    await h['sessions.prompt']!({ sessionId: session.id, text: 'go' });
    await waitFor(() => events.some((e) => e.type === 'turn_end'), 20_000);
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('original');
    await core.shutdown();
  });
});
