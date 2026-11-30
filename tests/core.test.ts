import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { which } from '../src/core/exec/which';
import { GitService } from '../src/core/git/git';
import { runCommand } from '../src/core/exec/runner';
import type { ModelInfo, RunDTO } from '../src/shared/models';
import type { ChatTurnResult, ModelProvider, ProviderConfig } from '../src/core/providers/types';
import { createTestCore, makeProject, waitFor } from './helpers';

const npmAvailable = !!(await which('npm'));
const gitAvailable = (await new GitService().detect()).available;

describe('AqlyntCore (composition root, Electron-free)', () => {
  it('runs the onboarding → project → overview → knowledge → tools path', async () => {
    const { core } = await createTestCore();
    const h = core.handlers();
    expect((await h['onboarding.get']!({})).completedAt).toBeNull();
    await h['onboarding.update']!({ step: 'welcome', status: 'completed' });
    const root = await makeProject({ 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node -e "console.log(\'5 passed\')"' } }), 'index.js': 'module.exports = 1;\n' });
    const project = await h['projects.add']!({ path: root });
    expect(project.preset).toBe('balanced');
    expect((await h['projects.add']!({ path: root })).id).toBe(project.id); // idempotent
    expect((await h['projects.tree']!({ projectId: project.id })).map((e) => e.name)).toContain('package.json');
    const summary = await h['knowledge.refresh']!({ projectId: project.id });
    expect(summary.byStatus.verified).toBeGreaterThan(0);
    const overview = await h['projects.overview']!({ projectId: project.id });
    expect(overview.index?.manifests[0]?.kind).toBe('npm');
    const tools = await h['tools.list']!({});
    expect(tools).toHaveLength(23);
    expect(tools.every((t) => t.inputSchema && typeof t.capability === 'string')).toBe(true);
    const caps = await h['permissions.catalog']!({});
    expect(caps.find((c) => c.id === 'command.exec')!.allowedDecisions).not.toContain('allow');
    expect((await h['skills.list']!({})).skills).toHaveLength(10);
    const status = await h['mcp.status']!({});
    expect(status.bridgeRunning).toBe(true);
    expect(status.clientConfigSnippet).toBeNull(); // external access is off by default
    expect((await h['onboarding.finish']!({})).completedAt).not.toBeNull();
    await core.shutdown();
  });

  it.skipIf(!npmAvailable)('runs detected test targets only through approval and records verified results', async () => {
    const { core } = await createTestCore();
    const h = core.handlers();
    const root = await makeProject({ 'package.json': JSON.stringify({ name: 't', scripts: { test: 'node -e "console.log(\'Tests 7 passed\')"', build: 'node -e "process.exit(0)"' } }) });
    const project = await h['projects.add']!({ path: root });
    await core.toolchain.refresh(['npm']);
    const targets = await core.targets(project.id);
    expect(targets.map((t) => t.kind).sort()).toEqual(['build', 'test']);

    const ctx = { projectId: project.id, actor: { kind: 'agent' as const, agentId: 'a', sessionId: 's' }, sessionId: 's', signal: new AbortController().signal };
    const pending = core.executor.invoke('run_tests', {}, ctx);
    await waitFor(() => core.approvals.list().length === 1, 10_000, 'approval');
    const req = core.approvals.list()[0]!;
    expect(req.capability).toBe('command.test');
    expect(req.detail).toContain('npm run test');
    core.approvals.resolve(req.id, 'approve', 'session');
    const r = await pending;
    expect(r.ok).toBe(true);
    expect(r.result).toMatchObject({ passed: true, exitCode: 0, counts: { passed: 7 } });
    // Remembered for the session → no second approval.
    expect((await core.executor.invoke('run_tests', {}, ctx)).ok).toBe(true);
    expect(core.approvals.list()).toHaveLength(0);
    const testFacts = await h['knowledge.list']!({ projectId: project.id, kind: 'test-result' });
    expect(testFacts[0]).toMatchObject({ status: 'verified', provenance: { source: 'tool' } });
    // Arbitrary commands are not reachable through tools.
    expect((await core.executor.invoke('run_tests', { targetId: 'npm:test:.:run rm -rf' }, ctx)).ok).toBe(false);
    await core.shutdown();
  });

  it.skipIf(!gitAvailable)('runs parallel candidates in isolated git worktrees without touching the project', async () => {
    const turns = new Map<string, ChatTurnResult[]>();
    const factory = (cfg: ProviderConfig): ModelProvider => ({
      id: cfg.id,
      kind: cfg.kind,
      locality: 'local',
      async listModels(): Promise<ModelInfo[]> {
        return [{ id: 'm', providerId: cfg.id, displayName: 'm', contextWindow: 100_000, maxOutputTokens: 4000, supportsTools: true, supportsVision: false, locality: 'local' }];
      },
      async turn() {
        const queue = turns.get(cfg.name) ?? [];
        return queue.shift() ?? { content: [{ type: 'text', text: 'finished' }], stopReason: 'end_turn', usage: {} };
      },
    });
    const { core } = await createTestCore({ providerFactory: factory });
    const h = core.handlers();
    const root = await makeProject({ 'greet.txt': 'hello\n' });
    const git = async (...args: string[]) => runCommand({ command: 'git', args, cwd: root, timeoutMs: 30_000, maxOutputBytes: 1 << 20, env: { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    await git('init', '-q');
    await git('add', '.');
    await git('commit', '-q', '-m', 'init');
    const project = await h['projects.add']!({ path: root });
    await h['permissions.applyPreset']!({ projectId: project.id, preset: 'autonomous' });
    const p1 = await h['providers.save']!({ kind: 'ollama', name: 'P1', enabled: true, defaultModel: 'm' });
    const p2 = await h['providers.save']!({ kind: 'ollama', name: 'P2', enabled: true, defaultModel: 'm' });
    turns.set('P1', [{ content: [{ type: 'tool_use', id: 'a', name: 'propose_change', input: { title: 'Formal', edits: [{ path: 'greet.txt', kind: 'modify', content: 'good day\n' }] } }], stopReason: 'tool_use', usage: {} }]);
    turns.set('P2', [{ content: [{ type: 'tool_use', id: 'b', name: 'propose_change', input: { title: 'Casual', edits: [{ path: 'greet.txt', kind: 'modify', content: 'hey there\nfriend\n' }] } }], stopReason: 'tool_use', usage: {} }]);
    await h['agents.refresh']!({});

    const updates: RunDTO[] = [];
    core.orchestrator.events.on('changed', (r) => updates.push(r));
    const run = await h['orchestration.start']!({ projectId: project.id, task: 'Improve the greeting', mode: 'parallel', agentIds: [`native:${p1.id}`, `native:${p2.id}`] });
    await waitFor(() => updates.some((u) => u.id === run.id && u.status !== 'running'), 30_000, 'run completion');
    const final = (await h['orchestration.list']!({ projectId: project.id })).find((r) => r.id === run.id)!;
    expect(final.status).toBe('completed');
    expect(final.candidates.every((c) => c.workspace === 'worktree' && c.status === 'completed')).toBe(true);
    expect(final.candidates.map((c) => c.filesChanged)).toEqual([1, 1]);
    expect(await readFile(join(root, 'greet.txt'), 'utf8')).toBe('hello\n'); // original untouched
    const refs = (await git('for-each-ref', '--format=%(refname)', `refs/aqlynt/runs/${run.id}/`)).stdout;
    expect(refs.split('\n').filter(Boolean).length).toBe(3); // base + one per candidate

    const rated = await h['orchestration.rate']!({ runId: run.id, candidateId: final.candidates[0]!.id, rating: 5 });
    expect(rated.candidates[0]!.rating).toBe(5);
    const decision = await h['routing.recommend']!({ projectId: project.id, task: 'Improve the greeting text', mode: 'automatic' });
    expect(decision.candidates.length).toBeGreaterThanOrEqual(2);
    await core.shutdown();
  });
});
