import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRIDGE_SCRIPT, createTestCore, makeProject, waitFor } from './helpers';

/** Minimal line-delimited JSON-RPC client over a child process's stdio (what an MCP client does). */
class StdioRpc {
  private buf = '';
  private nextId = 1;
  private readonly pending = new Map<number, (msg: { result?: unknown; error?: { message: string } }) => void>();
  stderr = '';
  constructor(readonly child: ChildProcess) {
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (d: string) => {
      this.buf += d;
      let nl: number;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { message: string } };
        if (msg.id !== undefined) this.pending.get(msg.id)?.(msg);
      }
    });
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (d: string) => (this.stderr += d));
  }
  request<T>(method: string, params: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout ${method}; stderr: ${this.stderr}`)), 15_000);
      this.pending.set(id, (msg) => {
        clearTimeout(t);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result as T);
      });
      this.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
  notify(method: string, params?: unknown): void {
    this.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) })}\n`);
  }
}

function launchBridge(endpoint: string, token: string, extraEnv: Record<string, string> = {}): ChildProcess {
  return spawn(process.execPath, [BRIDGE_SCRIPT], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', AQLYNT_BRIDGE: endpoint, AQLYNT_TOKEN: token, ...extraEnv },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

describe('MCP server over the stdio bridge', () => {
  it('serves the engineering tools to an authenticated client and audits every call', async () => {
    const { core } = await createTestCore();
    const root = await makeProject({ 'package.json': JSON.stringify({ name: 'demo', scripts: { test: 'node -e 0' } }), 'src/index.ts': 'export function hello() { return 1; }\n', '.env': 'SECRET=1' });
    const project = await core.handlers()['projects.add']!({ path: root });
    const token = core.bridge.issueToken({ projectId: project.id, actor: { kind: 'agent', agentId: 'ext-test', agentName: 'Test client' }, label: 'test' });

    const child = launchBridge(core.bridge.endpoint, token);
    const rpc = new StdioRpc(child);
    try {
      const init = await rpc.request<{ serverInfo: { name: string }; capabilities: { tools?: unknown } }>('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'vitest', version: '1.0.0' },
      });
      expect(init.serverInfo.name).toBe('aqlynt');
      expect(init.capabilities.tools).toBeDefined();
      rpc.notify('notifications/initialized');

      const list = await rpc.request<{ tools: Array<{ name: string; inputSchema: { type: string }; annotations?: { readOnlyHint?: boolean } }> }>('tools/list', {});
      const names = list.tools.map((t) => t.name).sort();
      expect(names).toContain('propose_change');
      expect(names).toContain('read_file');
      expect(names).not.toContain('run_command');
      expect(names).toHaveLength(23);
      for (const t of list.tools) expect(t.inputSchema.type).toBe('object');
      expect(list.tools.find((t) => t.name === 'read_file')!.annotations?.readOnlyHint).toBe(true);

      const read = await rpc.request<{ content: Array<{ text: string }>; isError?: boolean }>('tools/call', { name: 'read_file', arguments: { path: 'src/index.ts' } });
      expect(read.isError).toBeFalsy();
      expect(JSON.parse(read.content[0]!.text).content).toContain('export function hello');

      const escape = await rpc.request<{ content: Array<{ text: string }>; isError?: boolean }>('tools/call', { name: 'read_file', arguments: { path: '../../etc/passwd' } });
      expect(escape.isError).toBe(true);
      expect(escape.content[0]!.text).toContain('path_outside_project');

      // Sensitive file escalates to an approval; reject it.
      const sensitive = rpc.request<{ content: Array<{ text: string }>; isError?: boolean }>('tools/call', { name: 'read_file', arguments: { path: '.env' } });
      await waitFor(() => core.approvals.list().length === 1, 10_000, 'approval');
      expect(core.approvals.list()[0]!.capability).toBe('project.read.sensitive');
      core.approvals.resolve(core.approvals.list()[0]!.id, 'reject');
      const sensitiveResult = await sensitive;
      expect(sensitiveResult.isError).toBe(true);
      expect(sensitiveResult.content[0]!.text).not.toContain('SECRET=1');

      const entries = await core.ledger.forProject(project.id).query({ limit: 100 });
      const toolEvents = entries.filter((e) => e.type.startsWith('tool.'));
      expect(toolEvents.some((e) => e.type === 'tool.completed' && e.data.tool === 'read_file')).toBe(true);
      expect(toolEvents.some((e) => e.type === 'tool.failed' && e.data.code === 'path_outside_project')).toBe(true);
      expect(entries.every((e) => e.actor.agentId === 'ext-test' || e.actor.kind !== 'agent')).toBe(true);
    } finally {
      child.kill();
      await core.shutdown();
    }
  });

  it('rejects connections with an invalid or revoked token', async () => {
    const { core } = await createTestCore();
    const root = await makeProject({ 'a.txt': 'a' });
    const project = await core.handlers()['projects.add']!({ path: root });
    try {
      const bad = launchBridge(core.bridge.endpoint, 'not-a-real-token');
      let stderr = '';
      bad.stderr!.on('data', (d) => (stderr += String(d)));
      const code = await new Promise<number | null>((r) => bad.on('exit', r));
      expect(code).toBe(1);
      expect(stderr).toContain('invalid or expired token');

      const token = core.bridge.issueToken({ projectId: project.id, actor: { kind: 'agent', agentId: 'x' }, label: 'x' });
      core.bridge.revokeToken(token);
      const revoked = launchBridge(core.bridge.endpoint, token);
      expect(await new Promise<number | null>((r) => revoked.on('exit', r))).toBe(1);

      // External access must be explicitly enabled and bound to a known project.
      const status = await core.handlers()['mcp.setExternalAccess']!({ enabled: true });
      expect(status.clientConfigSnippet).toContain('AQLYNT_TOKEN');
      const ext = JSON.parse(status.clientConfigSnippet!).mcpServers.aqlynt.env.AQLYNT_TOKEN as string;
      const noProject = launchBridge(core.bridge.endpoint, ext);
      expect(await new Promise<number | null>((r) => noProject.on('exit', r))).toBe(1);
      const ok = launchBridge(core.bridge.endpoint, ext, { AQLYNT_PROJECT: project.id });
      const rpc = new StdioRpc(ok);
      const init = await rpc.request<{ serverInfo: { name: string } }>('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
      expect(init.serverInfo.name).toBe('aqlynt');
      ok.kill();
      await core.handlers()['mcp.setExternalAccess']!({ enabled: false });
      const disabled = launchBridge(core.bridge.endpoint, ext, { AQLYNT_PROJECT: project.id });
      expect(await new Promise<number | null>((r) => disabled.on('exit', r))).toBe(1);
    } finally {
      await core.shutdown();
    }
  });

  it('writes a discovery file while running', async () => {
    const { core, dataDir } = await createTestCore();
    const info = JSON.parse(await readFile(join(dataDir, 'mcp-bridge.json'), 'utf8')) as { endpoint: string };
    expect(info.endpoint).toBe(core.bridge.endpoint);
    await core.shutdown();
    await expect(readFile(join(dataDir, 'mcp-bridge.json'))).rejects.toThrow();
  });
});
