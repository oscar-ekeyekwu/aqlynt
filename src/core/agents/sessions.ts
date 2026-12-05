import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import type * as acp from '@agentclientprotocol/sdk';
import type { ActorDTO, AgentLaunchSpec, AgentRuntimeKind, ExternalMcpServerDTO, SessionDTO, SessionEventDTO, SettingsDTO } from '../../shared/models';
import type { ChangeService } from '../ledger/changes';
import type { CheckpointService } from '../ledger/checkpoints';
import type { LedgerService } from '../ledger/ledger';
import type { McpBridgeHost } from '../mcp/bridge-host';
import type { ApprovalBroker } from '../permissions/approvals';
import type { Guard } from '../permissions/guard';
import type { PermissionService } from '../permissions/policy';
import type { ProjectRegistry } from '../projects/registry';
import type { ProjectWorkspace } from '../projects/workspace';
import type { ProviderRegistry } from '../providers/registry';
import type { SkillRegistry } from '../skills/skills';
import type { ToolExecutor } from '../tools/executor';
import { TypedEmitter } from '../util/emitter';
import { AqlyntError, ErrorCodes, toErrorMessage } from '../util/errors';
import { ensureDir, readJsonFile, writeJsonFile } from '../util/fs';
import { newId, nowIso } from '../util/ids';
import type { Logger } from '../util/logger';
import { AcpAgentSession } from './acp-runtime';
import { ClaudeCodeSession } from './claude-code-runtime';
import { TOOL_CATEGORY_KIND } from './instructions';
import { NativeAgentSession } from './native-runtime';
import type { AgentRegistry } from './registry';
import type { AgentSession, SessionBinding, TurnResult } from './types';

export interface SessionManagerDeps {
  agents: AgentRegistry;
  providers: ProviderRegistry;
  projects: ProjectRegistry;
  executor: ToolExecutor;
  guard: Guard;
  approvals: ApprovalBroker;
  permissions: PermissionService;
  changes: ChangeService;
  ledger: LedgerService;
  checkpoints: CheckpointService;
  skills: SkillRegistry;
  bridge: McpBridgeHost;
  bridgeCommand: () => { command: string; args: string[] };
  externalMcpServers: () => Promise<ExternalMcpServerDTO[]>;
  settings: () => Promise<SettingsDTO>;
  logger: Logger;
  version: string;
}

export interface StartOptions {
  projectId: string;
  agentId: string;
  title?: string;
  /** Run against an isolated workspace (git worktree). */
  isolatedWorkspace?: ProjectWorkspace;
  /** Record writes as proposals only (never applied). */
  proposalOnly?: boolean;
  /** Skip interactive disclosure (already authorized by the caller, e.g. an orchestration run). */
  preAuthorized?: boolean;
}

interface LiveSession {
  dto: SessionDTO;
  binding: SessionBinding;
  actor: ActorDTO;
  session: AgentSession | null;
  token?: string;
  abort: AbortController | null;
  events: Map<string, SessionEventDTO>;
  running: Promise<TurnResult> | null;
}

interface PersistedSession {
  dto: SessionDTO;
  events: SessionEventDTO[];
}

export class SessionManager {
  private readonly live = new Map<string, LiveSession>();
  readonly events = new TypedEmitter<{ event: { sessionId: string; event: SessionEventDTO }; changed: SessionDTO[] }>();

  constructor(private readonly deps: SessionManagerDeps) {}

  activeCount(agentId: string): number {
    return [...this.live.values()].filter((s) => s.dto.agentId === agentId && s.dto.state !== 'closed').length;
  }

  private dir(projectId: string): string {
    return join(this.deps.projects.projectDataDir(projectId), 'sessions');
  }

  private emitChanged(): void {
    this.events.emit('changed', [...this.live.values()].map((s) => s.dto));
  }

  private push(s: LiveSession, event: SessionEventDTO): void {
    s.events.set(event.id, event);
    this.events.emit('event', { sessionId: s.dto.id, event });
    if (event.type === 'mode' && s.dto.modes) s.dto.modes.current = event.currentModeId;
    if (event.type === 'usage') s.dto.usage = { ...s.dto.usage, ...(event.used !== undefined ? { contextUsed: event.used } : {}), ...(event.size !== undefined ? { contextSize: event.size } : {}), ...(event.costUsd !== undefined ? { costUsd: event.costUsd } : {}) };
  }

  private setState(s: LiveSession, state: SessionDTO['state'], detail?: string): void {
    s.dto.state = state;
    s.dto.updatedAt = nowIso();
    if (state === 'error' && detail) s.dto.error = detail;
    this.push(s, { type: 'status', id: newId('evt'), state, ...(detail ? { detail } : {}), ts: nowIso() });
    this.emitChanged();
  }

  private async persist(s: LiveSession): Promise<void> {
    try {
      await ensureDir(this.dir(s.dto.projectId));
      const doc: PersistedSession = { dto: s.dto, events: [...s.events.values()] };
      await writeJsonFile(join(this.dir(s.dto.projectId), `${s.dto.id}.json`), doc);
    } catch (err) {
      this.deps.logger.warn('Failed to persist session transcript', { error: toErrorMessage(err) });
    }
  }

  async list(projectId?: string): Promise<SessionDTO[]> {
    const out = new Map<string, SessionDTO>();
    for (const s of this.live.values()) if (!projectId || s.dto.projectId === projectId) out.set(s.dto.id, s.dto);
    if (projectId) {
      try {
        const names = (await fsp.readdir(this.dir(projectId))).filter((n) => n.endsWith('.json'));
        for (const n of names.slice(-100)) {
          const doc = await readJsonFile<PersistedSession>(join(this.dir(projectId), n)).catch(() => undefined);
          if (doc && !out.has(doc.dto.id)) out.set(doc.dto.id, { ...doc.dto, state: 'closed' });
        }
      } catch {
        // no sessions yet
      }
    }
    return [...out.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  private get(sessionId: string): LiveSession {
    const s = this.live.get(sessionId);
    if (!s) throw new AqlyntError(ErrorCodes.NotFound, `Session ${sessionId} is not active`);
    return s;
  }

  async start(opts: StartOptions): Promise<SessionDTO> {
    const agent = await this.deps.agents.get(opts.agentId);
    if (!agent.enabled) throw new AqlyntError(ErrorCodes.Unavailable, `${agent.name} is disabled.`);
    const project = await this.deps.projects.get(opts.projectId);
    const workspace = opts.isolatedWorkspace ?? (await this.deps.projects.workspace(opts.projectId));
    const sessionId = newId('ses');
    const provider = agent.runtime === 'native' && agent.native ? await this.deps.providers.get(agent.native.providerId) : null;
    const remote = agent.runtime === 'native' ? provider?.locality !== 'local' : agent.profile.locality !== 'local';
    const actor: ActorDTO = {
      kind: 'agent',
      agentId: agent.id,
      agentName: agent.name,
      runtime: agent.runtime,
      sessionId,
      ...(agent.native ? { providerId: agent.native.providerId, model: agent.native.model } : {}),
    };

    if (!opts.preAuthorized) {
      const launchLine = `\`${[agent.launch?.command ?? '', ...(agent.launch?.args ?? [])].join(' ').trim()}\``;
      const startDetail: Record<AgentRuntimeKind, string> = {
        acp: `Launches the external agent process ${launchLine} in ${project.rootPath}.`,
        native: `Runs AQLYNT's native agent loop with ${agent.native?.model}.`,
        'claude-code': `Runs your installed Claude Code CLI (${launchLine}) in ${project.rootPath} under its own sign-in. Its built-in shell and file tools are switched off; it works only through AQLYNT's tools.`,
      };
      const handling: Record<AgentRuntimeKind, string> = {
        acp: 'The agent runs as your user and may also use its own tools; AQLYNT records what flows through the protocol and checkpoints the project before every turn.',
        native: 'Every tool call is mediated by AQLYNT.',
        'claude-code': 'Every tool call is mediated by AQLYNT. Claude Code also reads your own Claude settings and the project\'s CLAUDE.md files, and keeps its usual conversation history on this computer.',
      };
      await this.deps.guard.authorize({
        projectId: project.id,
        capability: 'agent.session',
        actor,
        sessionId,
        title: `Start ${agent.name} on ${project.name}`,
        detail: startDetail[agent.runtime],
      });
      await this.deps.guard.authorize({
        projectId: project.id,
        capability: 'network.provider',
        actor,
        sessionId,
        destinationLocal: !remote,
        grantKey: `provider:${agent.id}`,
        title: `Share project content with ${agent.name}`,
        detail: `Prompts, and any project content the agent reads, will be sent to ${agent.vendor ?? provider?.name ?? agent.name}${remote ? ' over the internet' : ''}. ${handling[agent.runtime]}`,
      });
    }

    const binding: SessionBinding = {
      sessionId,
      projectId: project.id,
      agentId: agent.id,
      agentName: agent.name,
      workspace,
      isolated: !!opts.isolatedWorkspace,
      proposalOnly: !!opts.proposalOnly,
    };
    const dto: SessionDTO = {
      id: sessionId,
      projectId: project.id,
      agentId: agent.id,
      agentName: agent.name,
      runtime: agent.runtime,
      title: opts.title ?? `${agent.name} · ${new Date().toLocaleString()}`,
      state: 'starting',
      createdAt: nowIso(),
      updatedAt: nowIso(),
      remote,
    };
    const live: LiveSession = { dto, binding, actor, session: null, abort: null, events: new Map(), running: null };
    this.live.set(sessionId, live);
    this.emitChanged();
    const emit = (e: SessionEventDTO): void => this.push(live, e);

    // A per-session MCP bridge token for agents that reach AQLYNT's tools over MCP.
    const issueBridgeToken = (): string | undefined => {
      if (!this.deps.bridge.running) {
        emit({ type: 'notice', id: newId('evt'), level: 'warning', text: 'The AQLYNT MCP bridge is not running; the agent will not have AQLYNT tools.', ts: nowIso() });
        return undefined;
      }
      live.token = this.deps.bridge.issueToken({
        projectId: project.id,
        actor,
        sessionId,
        label: agent.name,
        ...(opts.proposalOnly ? { proposalOnly: true } : {}),
        ...(opts.isolatedWorkspace ? { workspaceOverride: opts.isolatedWorkspace } : {}),
      });
      return live.token;
    };
    const launchEnv = async (launch: AgentLaunchSpec): Promise<Record<string, string>> => {
      const env: Record<string, string> = { ...launch.env };
      for (const c of launch.credentialEnv ?? []) {
        const v = await this.deps.providers.credential(c.providerId);
        if (v) env[c.envVar] = v;
      }
      return env;
    };
    let billing: string | undefined;

    try {
      if (agent.runtime === 'acp') {
        const mcpServers: acp.McpServer[] = [];
        const token = issueBridgeToken();
        if (token) {
          const cmd = this.deps.bridgeCommand();
          mcpServers.push({
            name: 'aqlynt',
            command: cmd.command,
            args: cmd.args,
            env: [
              { name: 'ELECTRON_RUN_AS_NODE', value: '1' },
              { name: 'AQLYNT_BRIDGE', value: this.deps.bridge.endpoint },
              { name: 'AQLYNT_TOKEN', value: token },
            ],
          });
        }
        for (const s of (await this.deps.externalMcpServers()).filter((x) => x.enabled && x.shareWithAgents)) {
          if (s.transport === 'stdio' && s.command) {
            mcpServers.push({ name: s.name, command: s.command, args: s.args ?? [], env: Object.entries(s.env ?? {}).map(([name, value]) => ({ name, value })) });
          } else if (s.transport === 'http' && s.url) {
            mcpServers.push({ type: 'http', name: s.name, url: s.url, headers: [] });
          }
        }
        const { launch, command } = await this.deps.agents.resolveLaunch(agent.id);
        const env = await launchEnv(launch);
        const session = await AcpAgentSession.start(
          {
            binding,
            actor,
            guard: this.deps.guard,
            changes: this.deps.changes,
            ledger: this.deps.ledger,
            settings: this.deps.settings,
            logger: this.deps.logger.child('acp'),
            emit,
            version: this.deps.version,
          },
          { kind: 'process', command, args: launch.args, env },
          mcpServers,
        );
        live.session = session;
        if (session.modes) dto.modes = session.modes;
        await this.deps.agents.recordNegotiated(agent.id, session.negotiated);
      } else if (agent.runtime === 'claude-code') {
        const { launch, command } = await this.deps.agents.resolveLaunch(agent.id);
        const env = await launchEnv(launch);
        const token = issueBridgeToken();
        const shared = (await this.deps.externalMcpServers()).filter((x) => x.enabled && x.shareWithAgents);
        if (shared.length) {
          emit({ type: 'notice', id: newId('evt'), level: 'info', text: `External MCP servers (${shared.map((s) => s.name).join(', ')}) are not passed to Claude Code; it uses AQLYNT's tools only.`, ts: nowIso() });
        }
        const session = await ClaudeCodeSession.start(
          {
            binding,
            actor,
            ledger: this.deps.ledger,
            logger: this.deps.logger.child('claude-code'),
            emit,
            projectName: project.name,
            describeTool: (name) => {
              const tool = this.deps.executor.get(name);
              return tool ? { title: tool.title, kind: TOOL_CATEGORY_KIND[tool.category] } : undefined;
            },
          },
          {
            command,
            args: launch.args,
            env,
            ...(token ? { bridge: { ...this.deps.bridgeCommand(), endpoint: this.deps.bridge.endpoint, token } } : {}),
          },
        );
        live.session = session;
        billing = session.billing.kind;
      } else {
        if (!agent.native) throw new AqlyntError(ErrorCodes.InvalidInput, 'Native agent has no provider configured');
        const provider = await this.deps.providers.instance(agent.native.providerId);
        live.session = new NativeAgentSession({
          binding,
          actor,
          provider,
          model: agent.native.model,
          executor: this.deps.executor,
          ledger: this.deps.ledger,
          emit,
          projectName: project.name,
          effort: 'high',
        });
      }
      await this.deps.ledger.append(project.id, {
        type: 'agent.session.started',
        actor,
        sessionId,
        summary: `Session started: ${agent.name}`,
        data: { agentId: agent.id, runtime: agent.runtime, remote, isolated: binding.isolated, proposalOnly: binding.proposalOnly, model: agent.native?.model, ...(billing ? { billing } : {}) },
      });
      this.setState(live, 'ready');
      return dto;
    } catch (err) {
      if (live.token) this.deps.bridge.revokeToken(live.token);
      this.setState(live, 'error', toErrorMessage(err));
      this.live.delete(sessionId);
      await this.persist(live);
      this.emitChanged();
      throw err;
    }
  }

  /** Start a prompt turn in the background; progress arrives as session events. */
  async prompt(sessionId: string, text: string, skillId?: string): Promise<{ accepted: boolean }> {
    const s = this.get(sessionId);
    if (s.running) throw new AqlyntError(ErrorCodes.Conflict, 'The agent is still working on the previous message. Cancel it or wait.');
    const run = this.runTurn(s, text, skillId);
    run.catch(() => undefined);
    return { accepted: true };
  }

  /** Run a prompt turn and wait for it (used by orchestration). */
  async promptAndWait(sessionId: string, text: string, skillId?: string): Promise<TurnResult> {
    return this.runTurn(this.get(sessionId), text, skillId);
  }

  private runTurn(s: LiveSession, text: string, skillId?: string): Promise<TurnResult> {
    if (!s.session) throw new AqlyntError(ErrorCodes.AgentError, 'Session is not ready');
    const session = s.session;
    const exec = async (): Promise<TurnResult> => {
      const taskId = newId('task');
      s.binding.taskId = taskId;
      s.dto.taskId = taskId;
      const title = text.replace(/\s+/g, ' ').slice(0, 120);
      this.push(s, { type: 'message', id: newId('msg'), role: 'user', text, ts: nowIso() });
      const base = { actor: s.actor, sessionId: s.dto.id, taskId };
      await this.deps.ledger.append(s.dto.projectId, { ...base, type: 'task.started', summary: title, data: { title, agentId: s.dto.agentId, skillId } });
      await this.deps.ledger.append(s.dto.projectId, { ...base, type: 'agent.prompt', summary: `Prompt to ${s.dto.agentName}`, data: { text: text.slice(0, 8000), skillId } });

      let promptText = text;
      if (skillId) {
        promptText = await this.deps.skills.renderPrompt(skillId, text);
        await this.deps.ledger.append(s.dto.projectId, { ...base, type: 'skill.started', summary: `Skill: ${skillId}`, data: { skillId } });
      }

      const settings = await this.deps.settings();
      if (settings.execution.checkpointBeforeAgentTurns && !s.binding.isolated) {
        try {
          await this.deps.checkpoints.create(s.dto.projectId, `Before: ${title}`, { kind: 'system' }, { taskId, sessionId: s.dto.id });
        } catch (err) {
          this.push(s, { type: 'notice', id: newId('evt'), level: 'warning', text: `Could not create a safety checkpoint before this turn: ${toErrorMessage(err)}`, ts: nowIso() });
        }
      }

      s.abort = new AbortController();
      this.setState(s, 'busy');
      const started = Date.now();
      try {
        const result = await session.prompt(promptText, s.abort.signal);
        const outcome = result.stopReason === 'end_turn' ? 'succeeded' : result.stopReason === 'cancelled' ? 'cancelled' : 'partial';
        if (result.usage) {
          s.dto.usage = {
            ...s.dto.usage,
            inputTokens: (s.dto.usage?.inputTokens ?? 0) + (result.usage.inputTokens ?? 0),
            outputTokens: (s.dto.usage?.outputTokens ?? 0) + (result.usage.outputTokens ?? 0),
          };
        }
        await this.deps.ledger.append(s.dto.projectId, { ...base, type: 'agent.turn.completed', summary: `${s.dto.agentName}: ${result.stopReason}`, data: { stopReason: result.stopReason, durationMs: Date.now() - started, usage: result.usage } });
        if (skillId) await this.deps.ledger.append(s.dto.projectId, { ...base, type: 'skill.completed', summary: `Skill finished: ${skillId}`, data: { skillId, stopReason: result.stopReason } });
        await this.deps.ledger.append(s.dto.projectId, { ...base, type: 'task.completed', summary: `${outcome}: ${title}`, data: { outcome, stopReason: result.stopReason, durationMs: Date.now() - started, agentId: s.dto.agentId } });
        // turn_end is emitted only after the audit trail for the turn is persisted.
        this.push(s, { type: 'turn_end', id: newId('evt'), stopReason: result.stopReason, ts: nowIso() });
        this.setState(s, 'ready');
        return result;
      } catch (err) {
        const message = toErrorMessage(err);
        this.push(s, { type: 'notice', id: newId('evt'), level: 'error', text: message, ts: nowIso() });
        await this.deps.ledger.append(s.dto.projectId, { ...base, type: 'task.completed', summary: `failed: ${title}`, data: { outcome: 'failed', error: message, durationMs: Date.now() - started, agentId: s.dto.agentId } });
        this.push(s, { type: 'turn_end', id: newId('evt'), stopReason: 'error', ts: nowIso() });
        this.setState(s, 'ready');
        throw err;
      } finally {
        s.abort = null;
        s.running = null;
        await this.persist(s);
      }
    };
    s.running = exec();
    return s.running;
  }

  async cancel(sessionId: string): Promise<void> {
    const s = this.get(sessionId);
    s.abort?.abort();
    this.deps.approvals.cancelWhere((a) => a.actor.sessionId === sessionId);
    await s.session?.cancel();
  }

  async setMode(sessionId: string, modeId: string): Promise<void> {
    const s = this.get(sessionId);
    if (!s.session?.setMode) throw new AqlyntError(ErrorCodes.Unavailable, 'This agent does not support modes');
    await s.session.setMode(modeId);
    if (s.dto.modes) s.dto.modes.current = modeId;
    this.emitChanged();
  }

  async close(sessionId: string): Promise<void> {
    const s = this.live.get(sessionId);
    if (!s) return;
    s.abort?.abort();
    this.deps.approvals.cancelWhere((a) => a.actor.sessionId === sessionId);
    if (s.token) this.deps.bridge.revokeToken(s.token);
    this.deps.permissions.clearSession(sessionId);
    await s.session?.dispose().catch(() => undefined);
    this.setState(s, 'closed');
    await this.deps.ledger.append(s.dto.projectId, { type: 'agent.session.ended', actor: s.actor, sessionId, summary: `Session ended: ${s.dto.agentName}`, data: { usage: s.dto.usage } });
    await this.persist(s);
    this.live.delete(sessionId);
    this.emitChanged();
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.close(id).catch(() => undefined)));
  }

  async transcript(sessionId: string): Promise<SessionEventDTO[]> {
    const s = this.live.get(sessionId);
    if (s) return [...s.events.values()];
    for (const p of await this.deps.projects.list()) {
      const doc = await readJsonFile<PersistedSession>(join(this.dir(p.id), `${sessionId}.json`)).catch(() => undefined);
      if (doc) return doc.events;
    }
    throw new AqlyntError(ErrorCodes.NotFound, `Unknown session: ${sessionId}`);
  }

  dto(sessionId: string): SessionDTO | undefined {
    return this.live.get(sessionId)?.dto;
  }
}
