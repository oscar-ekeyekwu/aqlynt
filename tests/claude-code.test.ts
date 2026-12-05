import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AqlyntCore } from '../src/core/app-core';
import { checkClaudeCodeSignIn, claudeCodeArgsProblem } from '../src/core/agents/claude-code-runtime';
import type { AgentDTO, SessionEventDTO } from '../src/shared/models';
import { REPO_ROOT, createTestCore, makeProject, tempDir, waitFor } from './helpers';

const FAKE_CLAUDE = join(REPO_ROOT, 'tests', 'fixtures', 'fake-claude-code.mjs');

/** A `claude` launcher for the fake CLI; on Windows a .cmd shim, which is how npm installs Claude Code. */
async function claudeLauncher(dir: string): Promise<string> {
  if (process.platform === 'win32') {
    const p = join(dir, 'claude.cmd');
    await writeFile(p, `@echo off\r\n"${process.execPath}" "${FAKE_CLAUDE}" %*\r\n`);
    return p;
  }
  const p = join(dir, 'claude');
  await writeFile(p, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_CLAUDE}" "$@"\n`, { mode: 0o755 });
  return p;
}

interface Invocation {
  command: 'auth status' | 'print';
  argv: string[];
  env: { hasApiKey: boolean; hasToken: boolean; nonblocking: string | null };
  prompt?: string;
}

async function invocations(logPath: string): Promise<Invocation[]> {
  const text = await readFile(logPath, 'utf8').catch(() => '');
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Invocation);
}

interface Harness {
  core: AqlyntCore;
  projectId: string;
  root: string;
  agent: AgentDTO;
  logPath: string;
  events: SessionEventDTO[];
  approvals: string[];
}

async function setup(opts: { auth?: 'subscription' | 'signed-out'; decision?: 'approve' | 'reject' } = {}): Promise<Harness> {
  const { core } = await createTestCore();
  const h = core.handlers();
  const root = await makeProject({ 'README.md': '# Demo project\n', 'package.json': JSON.stringify({ name: 'demo-claude' }) });
  const project = await h['projects.add']!({ path: root });
  await h['permissions.applyPreset']!({ projectId: project.id, preset: 'balanced' });
  const bin = await tempDir('aqlynt-claude-bin-');
  const logPath = join(bin, 'invocations.jsonl');
  const agent = await h['agents.save']!({
    name: 'Claude Code (test)',
    runtime: 'claude-code',
    launch: { command: await claudeLauncher(bin), args: ['--model', 'sonnet'], env: { FAKE_CLAUDE_LOG: logPath, FAKE_CLAUDE_AUTH: opts.auth ?? 'subscription' } },
    profile: { locality: 'remote' },
    enabled: true,
  });

  const approvals: string[] = [];
  core.approvals.events.on('changed', (list) => {
    for (const a of list) {
      if (approvals.includes(a.id)) continue;
      approvals.push(a.id);
      // Session consent is always granted; everything else follows the test's decision.
      const decision = a.capability === 'agent.session' || a.capability === 'network.provider' ? 'approve' : (opts.decision ?? 'approve');
      setTimeout(() => core.approvals.resolve(a.id, decision), 5);
    }
  });
  const events: SessionEventDTO[] = [];
  core.sessions.events.on('event', (e) => events.push(e.event));
  return { core, projectId: project.id, root, agent, logPath, events, approvals };
}

const turnEnds = (events: SessionEventDTO[]) => events.filter((e): e is Extract<SessionEventDTO, { type: 'turn_end' }> => e.type === 'turn_end');
const notices = (events: SessionEventDTO[]) => events.filter((e): e is Extract<SessionEventDTO, { type: 'notice' }> => e.type === 'notice');

describe('Claude Code runtime', () => {
  let savedKey: string | undefined;
  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    // A key in AQLYNT's own environment must not reach Claude Code and silently switch billing.
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-must-not-leak';
  });
  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
  });

  it("runs turns under the CLI's own sign-in, with only AQLYNT's tools", async () => {
    const { core, projectId, agent, logPath, events } = await setup();
    const h = core.handlers();
    expect(agent.runtime).toBe('claude-code');
    expect(agent.status.availability).toBe('available');

    const session = await h['sessions.start']!({ projectId, agentId: agent.id });
    expect(session.state).toBe('ready');
    expect(session.runtime).toBe('claude-code');
    expect(notices(events).some((n) => n.level === 'info' && n.text.includes('Claude Max subscription') && n.text.includes('no API credits'))).toBe(true);

    await h['sessions.prompt']!({ sessionId: session.id, text: 'What does the README say?' });
    await waitFor(() => turnEnds(events).length === 1, 30_000, 'first turn');
    expect(turnEnds(events)[0]!.stopReason).toBe('end_turn');

    const messages = events.filter((e): e is Extract<SessionEventDTO, { type: 'message' }> => e.type === 'message' && e.role === 'agent');
    // The streamed block and its complete version share one message id, so it is shown once.
    expect(new Set(messages.filter((m) => m.text.startsWith('Reading')).map((m) => m.id)).size).toBe(1);
    expect(messages.some((m) => m.text === 'README says: # Demo project')).toBe(true); // read through AQLYNT's MCP server
    const read = events.filter((e): e is Extract<SessionEventDTO, { type: 'tool_call' }> => e.type === 'tool_call' && e.toolCallId === 'toolu_read');
    expect(read.at(-1)).toMatchObject({ status: 'completed', kind: 'read', locations: [{ path: 'README.md' }] });

    await h['sessions.prompt']!({ sessionId: session.id, text: 'And again?' });
    await waitFor(() => turnEnds(events).length === 2, 30_000, 'second turn');

    const runs = (await invocations(logPath)).filter((i) => i.command === 'print');
    expect(runs).toHaveLength(2);
    const [first, second] = runs as [Invocation, Invocation];
    const value = (argv: string[], flag: string) => argv[argv.indexOf(flag) + 1];
    // User options pass through; AQLYNT fixes everything that affects tools and permissions.
    expect(value(first.argv, '--model')).toBe('sonnet');
    expect(first.argv).toContain('--tools');
    expect(value(first.argv, '--tools')).toBe('');
    expect(value(first.argv, '--permission-mode')).toBe('dontAsk');
    expect(value(first.argv, '--allowedTools')).toBe('mcp__aqlynt');
    expect(value(first.argv, '--setting-sources')).toBe('user');
    expect(first.argv).toContain('--strict-mcp-config');
    expect(first.argv).not.toContain('--dangerously-skip-permissions');
    // One conversation: the second turn resumes the first.
    const conversation = value(first.argv, '--session-id');
    expect(conversation).toMatch(/^[0-9a-f-]{36}$/);
    expect(value(second.argv, '--resume')).toBe(conversation);
    // The prompt travels on stdin, never on the command line.
    expect(first.prompt).toBe('What does the README say?');
    expect(first.argv.join(' ')).not.toContain('README say');
    expect(first.env).toEqual({ hasApiKey: false, hasToken: true, nonblocking: '0' });

    const dto = core.sessions.dto(session.id)!;
    expect(dto.usage?.costUsd).toBeUndefined(); // API-equivalent price is not a charge on a subscription
    expect(dto.usage?.contextSize).toBe(200_000);
    expect(dto.usage?.outputTokens).toBe(40);

    const ledger = await h['ledger.query']!({ projectId, limit: 500 });
    const types = new Set(ledger.map((e) => e.type));
    for (const t of ['agent.session.started', 'task.started', 'agent.tool_call', 'tool.invoked', 'tool.completed', 'task.completed']) expect(types, t).toContain(t);
    expect(ledger.find((e) => e.type === 'agent.session.started')?.data).toMatchObject({ runtime: 'claude-code', billing: 'subscription' });
    // The account details `claude auth status` prints never leave the runtime.
    const everything = JSON.stringify([ledger, events]);
    expect(everything).not.toContain('person@example.com');
    expect(everything).not.toContain('org-0001');
    expect((await h['ledger.verify']!({ projectId })).ok).toBe(true);

    await h['sessions.close']!({ sessionId: session.id });
    await core.shutdown();
  });

  it('changes files only through approved proposals', async () => {
    const approved = await setup({ decision: 'approve' });
    let h = approved.core.handlers();
    let session = await h['sessions.start']!({ projectId: approved.projectId, agentId: approved.agent.id });
    await h['sessions.prompt']!({ sessionId: session.id, text: 'propose a notes file' });
    await waitFor(() => turnEnds(approved.events).length === 1, 30_000, 'approved turn');
    expect(await readFile(join(approved.root, 'NOTES.md'), 'utf8')).toBe('notes from claude\n');
    expect((await h['changes.list']!({ projectId: approved.projectId })).some((c) => c.status === 'applied')).toBe(true);
    await approved.core.shutdown();

    const rejected = await setup({ decision: 'reject' });
    h = rejected.core.handlers();
    session = await h['sessions.start']!({ projectId: rejected.projectId, agentId: rejected.agent.id });
    await h['sessions.prompt']!({ sessionId: session.id, text: 'propose a notes file' });
    await waitFor(() => turnEnds(rejected.events).length === 1, 30_000, 'rejected turn');
    await expect(readFile(join(rejected.root, 'NOTES.md'), 'utf8')).rejects.toThrow();
    // A rejected proposal is a normal tool result (status "rejected"), which Claude is told about.
    const call = rejected.events.filter((e): e is Extract<SessionEventDTO, { type: 'tool_call' }> => e.type === 'tool_call' && e.toolCallId === 'toolu_propose');
    expect(call.at(-1)).toMatchObject({ status: 'completed', kind: 'edit' });
    expect(call.at(-1)?.detail).toContain('rejected');
    expect((await h['changes.list']!({ projectId: rejected.projectId })).map((c) => c.status)).toEqual(['rejected']);
    expect(rejected.events.some((e) => e.type === 'message' && e.text === 'The change was not applied.')).toBe(true);
    await rejected.core.shutdown();
  });

  it('refuses to start when Claude Code is not signed in', async () => {
    const { core, projectId, agent } = await setup({ auth: 'signed-out' });
    await expect(core.handlers()['sessions.start']!({ projectId, agentId: agent.id })).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('not signed in') });
    await core.shutdown();
  });

  it('cancels a running turn by stopping the CLI process', async () => {
    const { core, projectId, agent, logPath, events } = await setup();
    const h = core.handlers();
    const session = await h['sessions.start']!({ projectId, agentId: agent.id });
    await h['sessions.prompt']!({ sessionId: session.id, text: 'hang forever' });
    await waitFor(async () => (await invocations(logPath)).some((i) => i.command === 'print'), 15_000, 'turn started');
    await h['sessions.cancel']!({ sessionId: session.id });
    await waitFor(() => turnEnds(events).length === 1, 15_000, 'cancelled turn');
    expect(turnEnds(events)[0]!.stopReason).toBe('cancelled');
    await core.shutdown();
  });

  it('reports a reached plan limit', async () => {
    const { core, projectId, agent, events } = await setup();
    const h = core.handlers();
    const session = await h['sessions.start']!({ projectId, agentId: agent.id });
    await h['sessions.prompt']!({ sessionId: session.id, text: 'limit' });
    await waitFor(() => turnEnds(events).length === 1, 30_000, 'limited turn');
    expect(turnEnds(events)[0]!.stopReason).toBe('error');
    expect(notices(events).some((n) => n.level === 'error' && n.text.includes('5-hour limit has been reached'))).toBe(true);
    expect(notices(events).some((n) => n.text.includes("You've hit your limit"))).toBe(true);
    await core.shutdown();
  });

  it('accepts only model and effort options', async () => {
    expect(claudeCodeArgsProblem([])).toBeNull();
    expect(claudeCodeArgsProblem(['--model', 'opus', '--effort=high', '--fallback-model', 'claude-sonnet-4-6[1m]'])).toBeNull();
    expect(claudeCodeArgsProblem(['--dangerously-skip-permissions'])).toMatch(/not allowed/);
    expect(claudeCodeArgsProblem(['--tools', 'default'])).toMatch(/not allowed/);
    expect(claudeCodeArgsProblem(['--permission-mode=bypassPermissions'])).toMatch(/not allowed/);
    expect(claudeCodeArgsProblem(['do something'])).toMatch(/not allowed/);
    expect(claudeCodeArgsProblem(['--model'])).toMatch(/needs a plain value/);
    expect(claudeCodeArgsProblem(['--model', '--tools'])).toMatch(/needs a plain value/);
    expect(claudeCodeArgsProblem(['--model', 'opus; rm -rf /'])).toMatch(/needs a plain value/);

    const { core } = await createTestCore();
    await expect(
      core.handlers()['agents.save']!({ name: 'Unsafe', runtime: 'claude-code', launch: { command: 'claude', args: ['--dangerously-skip-permissions'] }, enabled: true }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    const plain = await core.handlers()['agents.save']!({ name: 'Claude Code · Opus', runtime: 'claude-code', enabled: true });
    expect(plain.launch).toEqual({ command: 'claude', args: [] });
    expect(plain.profile.supportsMcp).toBe(true);
    await core.shutdown();
  });

  it('treats an injected API key as API billing without asking the CLI', async () => {
    expect(await checkClaudeCodeSignIn('definitely-not-installed-claude-xyz', { ANTHROPIC_API_KEY: 'sk-ant-test' }, REPO_ROOT)).toEqual({ kind: 'api-key' });
    const unknown = await checkClaudeCodeSignIn('definitely-not-installed-claude-xyz', {}, REPO_ROOT);
    expect(unknown.kind).toBe('unknown');
  });
});
