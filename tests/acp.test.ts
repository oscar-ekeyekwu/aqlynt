import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionEventDTO } from '../src/shared/models';
import { REPO_ROOT, createTestCore, makeProject, waitFor } from './helpers';

const FAKE_AGENT = join(REPO_ROOT, 'tests', 'fixtures', 'fake-acp-agent.mjs');

describe('ACP agent integration (real agent process)', () => {
  it('negotiates, streams updates, and mediates fs / permission / terminal / MCP through Aqlynt', async () => {
    const { core } = await createTestCore();
    const h = core.handlers();
    const root = await makeProject({ 'README.md': '# Demo project\n', 'package.json': JSON.stringify({ name: 'demo-acp' }) });
    const project = await h['projects.add']!({ path: root });
    await h['permissions.applyPreset']!({ projectId: project.id, preset: 'balanced' });

    const agent = await h['agents.save']!({
      name: 'Fake ACP agent',
      runtime: 'acp',
      launch: { command: process.execPath, args: [FAKE_AGENT] },
      profile: { locality: 'local', strengths: ['implement'] },
      enabled: true,
    });
    expect(agent.status.availability).toBe('available');

    // Auto-approve everything the agent asks for, but record what was asked.
    const asked: string[] = [];
    core.approvals.events.on('changed', (list) => {
      for (const a of list) {
        if (!asked.includes(a.id)) {
          asked.push(a.id);
          setTimeout(() => core.approvals.resolve(a.id, 'approve'), 5);
        }
      }
    });
    const capabilities: string[] = [];
    core.approvals.events.on('changed', (list) => list.forEach((a) => capabilities.push(a.capability)));

    const events: SessionEventDTO[] = [];
    core.sessions.events.on('event', (e) => events.push(e.event));

    const session = await h['sessions.start']!({ projectId: project.id, agentId: agent.id });
    expect(session.state).toBe('ready');
    expect(session.modes?.available.map((m) => m.id)).toEqual(['default', 'plan']);
    const negotiated = (await h['agents.list']!({})).find((a) => a.id === agent.id)!.status.negotiated;
    expect(negotiated?.agentInfo?.name).toBe('fake-agent');

    await h['sessions.prompt']!({ sessionId: session.id, text: 'Summarise the README into NOTES.md' });
    await waitFor(() => events.some((e) => e.type === 'turn_end'), 30_000, 'turn end');

    const turnEnd = events.find((e) => e.type === 'turn_end');
    expect(turnEnd && turnEnd.type === 'turn_end' && turnEnd.stopReason).toBe('end_turn');
    expect(await readFile(join(root, 'NOTES.md'), 'utf8')).toContain('README had 15 chars');

    const agentText = events.filter((e): e is Extract<SessionEventDTO, { type: 'message' }> => e.type === 'message' && e.role === 'agent').map((e) => e.text).join(' ');
    expect(agentText).toContain(`Project is ${project.name}`); // fetched by the agent via Aqlynt's MCP server
    expect(agentText).toContain('terminal-ok');
    expect(events.some((e) => e.type === 'message' && e.role === 'user')).toBe(true);
    expect(events.some((e) => e.type === 'plan')).toBe(true);
    expect(events.some((e) => e.type === 'tool_call' && e.status === 'completed')).toBe(true);

    // Permission (edit), the fs write (project.write) and the terminal (command.exec) all required approval.
    expect(capabilities).toEqual(expect.arrayContaining(['project.write', 'command.exec']));

    const changes = await h['changes.list']!({ projectId: project.id });
    expect(changes.some((c) => c.status === 'applied' && c.files.some((f) => f.path === 'NOTES.md'))).toBe(true);
    expect((await h['checkpoints.list']!({ projectId: project.id })).length).toBeGreaterThanOrEqual(1);

    const types = new Set((await h['ledger.query']!({ projectId: project.id, limit: 500 })).map((e) => e.type));
    for (const t of ['agent.session.started', 'task.started', 'agent.prompt', 'file.read', 'agent.tool_call', 'change.applied', 'command.executed', 'tool.completed', 'checkpoint.created', 'task.completed']) {
      expect(types, t).toContain(t);
    }
    expect((await h['ledger.verify']!({ projectId: project.id })).ok).toBe(true);

    await h['sessions.setMode']!({ sessionId: session.id, modeId: 'plan' });
    await h['sessions.close']!({ sessionId: session.id });
    const transcript = await h['sessions.transcript']!({ sessionId: session.id });
    expect(transcript.length).toBeGreaterThan(3);
    await core.shutdown();
  });

  it('reports a clear error when the agent command is missing', async () => {
    const { core } = await createTestCore();
    const h = core.handlers();
    const root = await makeProject({ 'a.txt': 'a' });
    const project = await h['projects.add']!({ path: root });
    const agent = await h['agents.save']!({ name: 'Missing', runtime: 'acp', launch: { command: 'definitely-not-installed-agent-xyz', args: [] }, profile: { locality: 'local' }, enabled: true });
    expect(agent.status.availability).toBe('not-installed');
    await expect(h['sessions.start']!({ projectId: project.id, agentId: agent.id })).rejects.toMatchObject({ code: 'unavailable' });
    await core.shutdown();
  });
});
