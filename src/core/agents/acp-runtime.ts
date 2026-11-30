import { Readable, Writable } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import * as acp from '@agentclientprotocol/sdk';
import type { CapabilityId } from '../../shared/capabilities';
import type { ActorDTO, NegotiatedCapabilities, SessionEventDTO, SettingsDTO, ToolCallKind, ToolCallStatus } from '../../shared/models';
import { buildEnv, killTree, ManagedProcess, spawnControlled } from '../exec/runner';
import type { ChangeService } from '../ledger/changes';
import type { LedgerService } from '../ledger/ledger';
import type { Guard } from '../permissions/guard';
import { AqlyntError, ErrorCodes, isAqlyntError, toErrorMessage } from '../util/errors';
import { ensureDir, writeFileAtomic } from '../util/fs';
import { newId, nowIso } from '../util/ids';
import type { Logger } from '../util/logger';
import { unifiedDiff } from '../util/diff';
import type { AgentSession, SessionBinding, SessionEventSink, TurnResult } from './types';
import { dirname } from 'node:path';

export const AQLYNT_CLIENT_INFO = { name: 'aqlynt', title: 'Aqlynt' };

export interface AcpHost {
  binding: SessionBinding;
  actor: ActorDTO;
  guard: Guard;
  changes: ChangeService;
  ledger: LedgerService;
  settings(): Promise<SettingsDTO>;
  logger: Logger;
  emit: SessionEventSink;
  version: string;
}

export type AcpTransport =
  | { kind: 'process'; command: string; args: string[]; env: Record<string, string> }
  | { kind: 'in-process'; agent: acp.AgentApp };

const KIND_TO_CAPABILITY: Record<string, CapabilityId> = {
  read: 'project.read',
  search: 'project.read',
  edit: 'project.write',
  delete: 'project.write',
  move: 'project.write',
  execute: 'command.exec',
  fetch: 'network.provider',
  think: 'agent.session',
  switch_mode: 'agent.session',
  other: 'agent.session',
};

function contentText(block: acp.ContentBlock | undefined): string {
  if (!block) return '';
  switch (block.type) {
    case 'text':
      return block.text;
    case 'resource_link':
      return `[${block.name}](${block.uri})`;
    case 'resource':
      return 'text' in block.resource ? block.resource.text : `[binary resource ${block.resource.uri}]`;
    case 'image':
      return '[image]';
    case 'audio':
      return '[audio]';
    default:
      return '';
  }
}

function describeToolContent(content: acp.ToolCallContent[] | null | undefined): string | undefined {
  if (!content?.length) return undefined;
  const parts: string[] = [];
  for (const c of content.slice(0, 10)) {
    if (c.type === 'content') parts.push(contentText(c.content).slice(0, 4000));
    else if (c.type === 'diff') parts.push(unifiedDiff(c.path, c.oldText ?? null, c.newText).diff.slice(0, 20_000));
    else if (c.type === 'terminal') parts.push(`[terminal ${c.terminalId}]`);
  }
  return parts.join('\n').trim() || undefined;
}

/**
 * Aqlynt as an ACP *client*. Spawns (or connects to) an ACP agent, negotiates capabilities,
 * gives it Aqlynt's MCP server, and serves its fs/terminal/permission requests — every one of
 * which goes through the Guard (policy + approval) and the ledger.
 */
export class AcpAgentSession implements AgentSession {
  readonly runtime = 'acp' as const;
  modes?: { current: string; available: Array<{ id: string; name: string; description?: string }> };
  negotiated: NegotiatedCapabilities = {};

  private connection: acp.ClientConnection | null = null;
  private child: ChildProcess | null = null;
  private acpSessionId = '';
  private stderrTail = '';
  private turnAbort: AbortController | null = null;
  private currentMessage: { id: string; role: 'agent' | 'thought' | 'user'; text: string; acpId?: string } | null = null;
  private readonly toolCalls = new Map<string, { title: string; kind: ToolCallKind; status: ToolCallStatus; locations?: Array<{ path: string; line?: number }>; detail?: string }>();
  private readonly terminals = new Map<string, ManagedProcess>();
  private closed = false;

  private constructor(private readonly host: AcpHost) {}

  static async start(host: AcpHost, transport: AcpTransport, mcpServers: acp.McpServer[]): Promise<AcpAgentSession> {
    const s = new AcpAgentSession(host);
    try {
      await s.connect(transport, mcpServers);
    } catch (err) {
      await s.dispose();
      const tail = s.stderrTail.trim().split('\n').slice(-5).join('\n');
      throw new AqlyntError(ErrorCodes.AgentError, `${toErrorMessage(err)}${tail ? `\nAgent stderr:\n${tail}` : ''}`);
    }
    return s;
  }

  private emit(event: SessionEventDTO): void {
    this.host.emit(event);
  }

  private async connect(transport: AcpTransport, mcpServers: acp.McpServer[]): Promise<void> {
    const app = acp
      .client({ name: 'aqlynt' })
      .onRequest(acp.methods.client.session.requestPermission, (ctx) => this.onPermission(ctx.params))
      .onRequest(acp.methods.client.fs.readTextFile, (ctx) => this.onReadTextFile(ctx.params))
      .onRequest(acp.methods.client.fs.writeTextFile, (ctx) => this.onWriteTextFile(ctx.params))
      .onRequest(acp.methods.client.terminal.create, (ctx) => this.onTerminalCreate(ctx.params))
      .onRequest(acp.methods.client.terminal.output, (ctx) => this.onTerminalOutput(ctx.params))
      .onRequest(acp.methods.client.terminal.waitForExit, (ctx) => this.onTerminalWait(ctx.params))
      .onRequest(acp.methods.client.terminal.kill, (ctx) => this.onTerminalKill(ctx.params))
      .onRequest(acp.methods.client.terminal.release, (ctx) => this.onTerminalRelease(ctx.params))
      .onNotification(acp.methods.client.session.update, (ctx) => this.onUpdate(ctx.params));

    if (transport.kind === 'process') {
      const child = spawnControlled(transport.command, transport.args, {
        cwd: this.host.binding.workspace.root,
        env: buildEnv('inherit', transport.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      });
      this.child = child;
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (d: string) => {
        this.stderrTail = (this.stderrTail + d).slice(-8000);
      });
      const spawnError = new Promise<never>((_, reject) => {
        child.once('error', (err) => reject(new Error(`Failed to start agent: ${err.message}`)));
        child.once('exit', (code) => {
          if (!this.closed) {
            this.emit({ type: 'status', id: newId('evt'), state: 'error', detail: `Agent process exited (code ${code ?? 'n/a'})`, ts: nowIso() });
          }
          reject(new Error(`Agent process exited during startup (code ${code ?? 'n/a'})`));
        });
      });
      spawnError.catch(() => undefined);
      const stream = acp.ndJsonStream(Writable.toWeb(child.stdin!) as WritableStream<Uint8Array>, Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>);
      this.connection = app.connect(stream);
      await Promise.race([this.handshake(mcpServers), spawnError]);
    } else {
      this.connection = app.connect(transport.agent);
      await this.handshake(mcpServers);
    }
  }

  private async handshake(mcpServers: acp.McpServer[]): Promise<void> {
    const agent = this.connection!.agent;
    const init = await agent.request(acp.methods.agent.initialize, {
      protocolVersion: acp.PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
      clientInfo: { ...AQLYNT_CLIENT_INFO, version: this.host.version },
    });
    if (init.protocolVersion !== acp.PROTOCOL_VERSION) {
      throw new Error(`Agent speaks ACP protocol version ${init.protocolVersion}; Aqlynt supports ${acp.PROTOCOL_VERSION}.`);
    }
    const caps = init.agentCapabilities;
    this.negotiated = {
      protocolVersion: init.protocolVersion,
      ...(caps?.loadSession !== undefined ? { loadSession: !!caps.loadSession } : {}),
      image: !!caps?.promptCapabilities?.image,
      audio: !!caps?.promptCapabilities?.audio,
      embeddedContext: !!caps?.promptCapabilities?.embeddedContext,
      mcpHttp: !!caps?.mcpCapabilities?.http,
      mcpSse: !!caps?.mcpCapabilities?.sse,
      authMethods: (init.authMethods ?? []).map((m) => ({ id: m.id, name: m.name, ...(m.description ? { description: m.description } : {}) })),
      ...(init.agentInfo ? { agentInfo: { name: init.agentInfo.name, ...(init.agentInfo.version ? { version: init.agentInfo.version } : {}), ...(init.agentInfo.title ? { title: init.agentInfo.title } : {}) } } : {}),
    };
    const servers = mcpServers.filter((s) => !('type' in s) || (s.type === 'http' ? this.negotiated.mcpHttp : this.negotiated.mcpSse));
    let session: acp.NewSessionResponse;
    try {
      session = await agent.request(acp.methods.agent.session.new, { cwd: this.host.binding.workspace.root, mcpServers: servers });
    } catch (err) {
      const auth = this.negotiated.authMethods?.length ? ` The agent supports these sign-in methods: ${this.negotiated.authMethods.map((m) => m.name).join(', ')}. Sign in using the agent's own CLI, then retry.` : '';
      throw new Error(`The agent refused to start a session: ${toErrorMessage(err)}.${auth}`);
    }
    this.acpSessionId = session.sessionId;
    if (session.modes) {
      this.modes = {
        current: session.modes.currentModeId,
        available: session.modes.availableModes.map((m) => ({ id: m.id, name: m.name, ...(m.description ? { description: m.description } : {}) })),
      };
    }
  }

  async prompt(text: string, signal: AbortSignal): Promise<TurnResult> {
    if (!this.connection) throw new AqlyntError(ErrorCodes.AgentError, 'Session is not connected');
    this.turnAbort = new AbortController();
    const onAbort = (): void => void this.cancel();
    signal.addEventListener('abort', onAbort, { once: true });
    this.currentMessage = null;
    try {
      const res = await this.connection.agent.request(acp.methods.agent.session.prompt, {
        sessionId: this.acpSessionId,
        prompt: [{ type: 'text', text }],
      });
      return { stopReason: res.stopReason };
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.turnAbort = null;
      this.currentMessage = null;
    }
  }

  async cancel(): Promise<void> {
    this.turnAbort?.abort();
    if (this.connection && this.acpSessionId) {
      await this.connection.agent.notify(acp.methods.agent.session.cancel, { sessionId: this.acpSessionId }).catch(() => undefined);
    }
  }

  async setMode(modeId: string): Promise<void> {
    if (!this.connection) return;
    await this.connection.agent.request(acp.methods.agent.session.setMode, { sessionId: this.acpSessionId, modeId });
    if (this.modes) this.modes.current = modeId;
  }

  async dispose(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.turnAbort?.abort();
    for (const t of this.terminals.values()) await t.kill().catch(() => undefined);
    this.terminals.clear();
    this.connection?.close();
    this.connection = null;
    if (this.child) await killTree(this.child);
  }

  // ───────────── session/update → Aqlynt events ─────────────

  private onUpdate(n: acp.SessionNotification): void {
    if (n.sessionId !== this.acpSessionId && this.acpSessionId) return;
    const u = n.update;
    const ts = nowIso();
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk':
      case 'user_message_chunk': {
        const role = u.sessionUpdate === 'agent_message_chunk' ? 'agent' : u.sessionUpdate === 'agent_thought_chunk' ? 'thought' : 'user';
        const chunk = contentText(u.content);
        const acpId = (u as { messageId?: string | null }).messageId ?? undefined;
        if (!this.currentMessage || this.currentMessage.role !== role || (acpId && this.currentMessage.acpId && acpId !== this.currentMessage.acpId)) {
          this.currentMessage = { id: newId('msg'), role, text: '', ...(acpId ? { acpId } : {}) };
        }
        this.currentMessage.text += chunk;
        this.emit({ type: 'message', id: this.currentMessage.id, role, text: this.currentMessage.text, ts });
        break;
      }
      case 'tool_call':
      case 'tool_call_update': {
        this.currentMessage = null;
        const prev = this.toolCalls.get(u.toolCallId);
        const detail = describeToolContent(u.content) ?? (u.rawInput !== undefined && u.rawInput !== null ? JSON.stringify(u.rawInput, null, 2).slice(0, 4000) : undefined) ?? prev?.detail;
        const locations = u.locations ? u.locations.map((l) => ({ path: l.path, ...(l.line !== undefined && l.line !== null ? { line: l.line } : {}) })) : prev?.locations;
        const next = {
          title: u.title ?? prev?.title ?? 'Tool call',
          kind: ((u.kind ?? prev?.kind ?? 'other') as ToolCallKind),
          status: ((u.status ?? prev?.status ?? 'pending') as ToolCallStatus),
          ...(locations ? { locations } : {}),
          ...(detail ? { detail } : {}),
        };
        this.toolCalls.set(u.toolCallId, next);
        this.emit({ type: 'tool_call', id: `tc_${u.toolCallId}`, toolCallId: u.toolCallId, ...next, ts });
        if (u.sessionUpdate === 'tool_call' || next.status === 'completed' || next.status === 'failed') {
          void this.host.ledger.append(this.host.binding.projectId, {
            type: 'agent.tool_call',
            actor: this.host.actor,
            sessionId: this.host.binding.sessionId,
            ...(this.host.binding.taskId ? { taskId: this.host.binding.taskId } : {}),
            summary: `${next.title} [${next.status}]`,
            data: { toolCallId: u.toolCallId, kind: next.kind, status: next.status, locations: next.locations?.slice(0, 20) },
          });
        }
        break;
      }
      case 'plan':
        this.currentMessage = null;
        this.emit({ type: 'plan', id: newId('evt'), entries: u.entries.map((e) => ({ content: e.content, priority: e.priority, status: e.status })), ts });
        break;
      case 'available_commands_update':
        this.emit({ type: 'commands', id: newId('evt'), commands: u.availableCommands.map((c) => ({ name: c.name, description: c.description })), ts });
        break;
      case 'current_mode_update':
        if (this.modes) this.modes.current = u.currentModeId;
        this.emit({ type: 'mode', id: newId('evt'), currentModeId: u.currentModeId, ts });
        break;
      case 'usage_update': {
        const usage = u as unknown as { used?: number; size?: number; cost?: { amount?: number } | null };
        this.emit({
          type: 'usage',
          id: newId('evt'),
          ...(usage.used !== undefined ? { used: usage.used } : {}),
          ...(usage.size !== undefined ? { size: usage.size } : {}),
          ...(usage.cost?.amount !== undefined ? { costUsd: usage.cost.amount } : {}),
          ts,
        });
        break;
      }
      default:
        break;
    }
  }

  // ───────────── client-side request handlers ─────────────

  private signal(): AbortSignal {
    return this.turnAbort?.signal ?? new AbortController().signal;
  }

  private base(): { projectId: string; actor: ActorDTO; sessionId: string; taskId?: string } {
    return {
      projectId: this.host.binding.projectId,
      actor: this.host.actor,
      sessionId: this.host.binding.sessionId,
      ...(this.host.binding.taskId ? { taskId: this.host.binding.taskId } : {}),
    };
  }

  private async onPermission(p: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
    const tc = p.toolCall;
    const known = this.toolCalls.get(tc.toolCallId);
    const kind = (tc.kind ?? known?.kind ?? 'other') as string;
    const capability = KIND_TO_CAPABILITY[kind] ?? 'agent.session';
    const title = tc.title ?? known?.title ?? 'Agent action';
    const detail =
      describeToolContent(tc.content) ??
      (tc.rawInput !== undefined && tc.rawInput !== null ? JSON.stringify(tc.rawInput, null, 2).slice(0, 8000) : undefined) ??
      known?.detail ??
      title;
    const allow = p.options.find((o) => o.kind === 'allow_once') ?? p.options.find((o) => o.kind === 'allow_always');
    const reject = p.options.find((o) => o.kind === 'reject_once') ?? p.options.find((o) => o.kind === 'reject_always');
    try {
      await this.host.guard.authorize({
        ...this.base(),
        capability,
        title: `${this.host.binding.agentName}: ${title}`,
        detail: `${detail}\n\n(The agent performs this action itself. Aqlynt checkpoints the project before each turn so it can be undone.)`,
        grantKey: `acp:${kind}:${title}`,
        signal: this.signal(),
      });
      if (!allow) return { outcome: { outcome: 'cancelled' } };
      return { outcome: { outcome: 'selected', optionId: allow.optionId } };
    } catch (err) {
      if (isAqlyntError(err) && err.code === ErrorCodes.ApprovalRejected && reject) {
        return { outcome: { outcome: 'selected', optionId: reject.optionId } };
      }
      if (reject && !(this.turnAbort?.signal.aborted ?? false)) return { outcome: { outcome: 'selected', optionId: reject.optionId } };
      return { outcome: { outcome: 'cancelled' } };
    }
  }

  private async onReadTextFile(p: acp.ReadTextFileRequest): Promise<acp.ReadTextFileResponse> {
    const ws = this.host.binding.workspace;
    try {
      const { rel } = await ws.resolve(p.path);
      const capability: CapabilityId = ws.isSensitive(rel) ? 'project.read.sensitive' : 'project.read';
      await this.host.guard.authorize({ ...this.base(), capability, title: `Read ${rel}`, detail: `${this.host.binding.agentName} wants to read ${rel}.`, grantKey: `read:${rel}`, signal: this.signal() });
      const f = await ws.readText(rel, { maxBytes: 4 * 1024 * 1024 });
      if (f.binary) throw new AqlyntError(ErrorCodes.InvalidInput, `${rel} is a binary file`);
      let content = f.content;
      if (p.line || p.limit) {
        const lines = content.split('\n');
        const start = Math.max(0, (p.line ?? 1) - 1);
        content = lines.slice(start, p.limit ? start + p.limit : undefined).join('\n');
      }
      await this.host.ledger.append(this.host.binding.projectId, { ...this.base(), type: 'file.read', summary: `Read ${rel}`, data: { path: rel, via: 'acp', line: p.line, limit: p.limit } });
      return { content };
    } catch (err) {
      throw this.toRequestError(err);
    }
  }

  private async onWriteTextFile(p: acp.WriteTextFileRequest): Promise<acp.WriteTextFileResponse> {
    const ws = this.host.binding.workspace;
    try {
      const { abs, rel, exists } = await ws.resolve(p.path);
      if (this.host.binding.isolated) {
        // Isolated worktree: write directly (the user reviews the worktree diff afterwards).
        await ensureDir(dirname(abs));
        await writeFileAtomic(abs, p.content);
        await this.host.ledger.append(this.host.binding.projectId, { ...this.base(), type: 'tool.completed', summary: `Wrote ${rel} (isolated worktree)`, data: { path: rel, via: 'acp', isolated: true } });
        return {};
      }
      const proposal = await this.host.changes.propose({
        ...this.base(),
        title: `${this.host.binding.agentName}: ${exists ? 'update' : 'create'} ${rel}`,
        description: 'File write requested by the agent over ACP.',
        edits: [{ path: rel, kind: exists ? 'modify' : 'create', content: p.content }],
      });
      if (this.host.binding.proposalOnly) {
        throw new AqlyntError(ErrorCodes.PermissionDenied, `Write recorded as pending proposal ${proposal.id}; it will be applied only if the user approves it.`);
      }
      try {
        await this.host.guard.authorize({
          ...this.base(),
          capability: 'project.write',
          title: `${this.host.binding.agentName}: write ${rel}`,
          detail: `${exists ? 'Modify' : 'Create'} ${rel}`,
          diff: proposal.diffs.map((d) => d.diff).join('\n'),
          signal: this.signal(),
        });
      } catch (err) {
        await this.host.changes.reject(this.host.binding.projectId, proposal.id, this.host.actor, toErrorMessage(err)).catch(() => undefined);
        throw err;
      }
      await this.host.changes.apply(this.host.binding.projectId, proposal.id, this.host.actor);
      return {};
    } catch (err) {
      throw this.toRequestError(err);
    }
  }

  private async onTerminalCreate(p: acp.CreateTerminalRequest): Promise<acp.CreateTerminalResponse> {
    const ws = this.host.binding.workspace;
    try {
      const cwd = p.cwd ? (await ws.resolve(p.cwd)).abs : ws.root;
      const commandLine = [p.command, ...(p.args ?? [])].join(' ');
      const settings = await this.host.settings();
      await this.host.guard.authorize({
        ...this.base(),
        capability: 'command.exec',
        title: `${this.host.binding.agentName} wants to run a command`,
        detail: `Command: ${commandLine}\nWorking directory: ${cwd}\n${p.env?.length ? `Environment: ${p.env.map((e) => e.name).join(', ')}\n` : ''}Runs without a shell, with credentials scrubbed from the environment and a ${settings.execution.commandTimeoutSec}s limit.`,
        grantKey: `exec:${commandLine}`,
        signal: this.signal(),
      });
      const env = Object.fromEntries((p.env ?? []).map((e) => [e.name, e.value]));
      const limit = Math.min(p.outputByteLimit ?? Number.MAX_SAFE_INTEGER, settings.execution.maxOutputKb * 1024);
      const proc = new ManagedProcess({ command: p.command, args: p.args ?? [], cwd, env, envMode: 'scrubbed', maxOutputBytes: limit, timeoutMs: settings.execution.commandTimeoutSec * 1000 });
      const terminalId = newId('term');
      this.terminals.set(terminalId, proc);
      void proc.waitForExit().then((exit) =>
        this.host.ledger.append(this.host.binding.projectId, {
          ...this.base(),
          type: 'command.executed',
          summary: `${commandLine} → exit ${exit.exitCode ?? exit.signal ?? 'n/a'}`,
          data: { command: p.command, args: p.args ?? [], cwd, exitCode: exit.exitCode, signal: exit.signal, durationMs: Date.now() - proc.startedAt, via: 'acp-terminal' },
        }),
      );
      return { terminalId };
    } catch (err) {
      throw this.toRequestError(err);
    }
  }

  private term(id: string): ManagedProcess {
    const t = this.terminals.get(id);
    if (!t) throw acp.RequestError.invalidParams(undefined, `Unknown terminal ${id}`);
    return t;
  }

  private async onTerminalOutput(p: acp.TerminalOutputRequest): Promise<acp.TerminalOutputResponse> {
    const o = this.term(p.terminalId).output();
    return { output: o.output, truncated: o.truncated, ...(o.exitStatus ? { exitStatus: { exitCode: o.exitStatus.exitCode, signal: o.exitStatus.signal } } : {}) };
  }

  private async onTerminalWait(p: acp.WaitForTerminalExitRequest): Promise<acp.WaitForTerminalExitResponse> {
    const exit = await this.term(p.terminalId).waitForExit();
    return { exitCode: exit.exitCode, signal: exit.signal };
  }

  private async onTerminalKill(p: acp.KillTerminalRequest): Promise<acp.KillTerminalResponse> {
    await this.term(p.terminalId).kill();
    return {};
  }

  private async onTerminalRelease(p: acp.ReleaseTerminalRequest): Promise<acp.ReleaseTerminalResponse> {
    const t = this.terminals.get(p.terminalId);
    if (t) {
      await t.kill();
      this.terminals.delete(p.terminalId);
    }
    return {};
  }

  private toRequestError(err: unknown): acp.RequestError {
    if (err instanceof acp.RequestError) return err;
    const code = isAqlyntError(err) ? err.code : ErrorCodes.Internal;
    // -32000 range: application errors. Message is shown to the agent so it can adapt.
    return new acp.RequestError(-32000, toErrorMessage(err), { aqlyntCode: code });
  }
}
