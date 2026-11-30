import { join } from 'node:path';
import type { z } from 'zod';
import { CAPABILITIES } from '../shared/capabilities';
import type { IpcChannel, IpcEventName, IpcEvents, IpcOutput, ipcInputSchemas } from '../shared/ipc';
import type { ExternalMcpServerDTO, McpStatusDTO, ProjectIndexSummary, ToastDTO } from '../shared/models';
import { TypedEmitter } from './util/emitter';
import { AgentRegistry } from './agents/registry';
import { SessionManager } from './agents/sessions';
import { GitService } from './git/git';
import { runAnalyzers } from './intelligence/analyzers';
import { KnowledgeService } from './intelligence/knowledge';
import { GLOBAL_PROJECT_ID, IntegrationManager } from './integrations/manager';
import { ChangeService } from './ledger/changes';
import { CheckpointService } from './ledger/checkpoints';
import { LedgerService, USER_ACTOR } from './ledger/ledger';
import { McpBridgeHost, defaultBridgeEndpoint } from './mcp/bridge-host';
import { ExternalMcpServerStore } from './mcp/external-servers';
import { createMcpServer } from './mcp/server';
import { Orchestrator } from './orchestration/orchestrator';
import { ApprovalBroker } from './permissions/approvals';
import { Guard } from './permissions/guard';
import { PermissionService } from './permissions/policy';
import { createAppPaths, type AppPaths } from './platform/paths';
import { ProjectIndexStore } from './projects/indexer';
import { ProjectRegistry } from './projects/registry';
import { ProviderRegistry, type ProviderFactory } from './providers/registry';
import { RoutingPreferencesStore, historyFromLedger, route } from './routing/router';
import { SecretStore, type SecretBackend } from './secrets/secret-store';
import { SettingsService } from './settings/settings';
import { SkillRegistry } from './skills/skills';
import { ToolchainRegistry } from './toolchain/registry';
import { createToolCatalog } from './tools/catalog';
import { DiagnosticsStore } from './tools/diagnostics';
import { ToolExecutor } from './tools/executor';
import type { ToolServices } from './tools/types';
import { AqlyntError, ErrorCodes, toErrorMessage } from './util/errors';
import { ensureDir } from './util/fs';
import { newToken } from './util/ids';
import type { Logger } from './util/logger';

export interface CoreOptions {
  dataDir: string;
  builtinSkillsDir: string;
  version: string;
  secretBackend: SecretBackend;
  logger: Logger;
  /** How agents launch the stdio MCP relay (resources/mcp-bridge.cjs via the app binary). */
  bridgeCommand: () => { command: string; args: string[] };
  bridgeEndpoint?: string;
  providerFactory?: ProviderFactory;
}

export type CoreHandlers = { [C in IpcChannel]?: (input: z.output<(typeof ipcInputSchemas)[C]>) => Promise<IpcOutput<C>> };

const EXTERNAL_TOKEN_KEY = 'mcp:externalToken';

/**
 * Composition root. Everything here is Electron-free so the whole engine can be exercised by tests
 * (and, later, by a headless CLI host). The Electron main process adds windows, dialogs and updates.
 */
export class AqlyntCore {
  readonly paths: AppPaths;
  readonly logger: Logger;
  readonly settings: SettingsService;
  readonly secrets: SecretStore;
  readonly git: GitService;
  readonly projects: ProjectRegistry;
  readonly ledger: LedgerService;
  readonly approvals = new ApprovalBroker();
  readonly permissions: PermissionService;
  readonly guard: Guard;
  readonly changes: ChangeService;
  readonly checkpoints: CheckpointService;
  readonly toolchain: ToolchainRegistry;
  readonly knowledge: KnowledgeService;
  readonly skills: SkillRegistry;
  readonly diagnostics = new DiagnosticsStore();
  /** User-facing notifications that are not tied to a specific request. */
  readonly notices = new TypedEmitter<{ toast: ToastDTO }>();
  readonly executor: ToolExecutor;
  readonly providers: ProviderRegistry;
  readonly agents: AgentRegistry;
  readonly sessions: SessionManager;
  readonly bridge: McpBridgeHost;
  readonly externalMcp: ExternalMcpServerStore;
  readonly integrations: IntegrationManager;
  readonly routingPrefs: RoutingPreferencesStore;
  readonly orchestrator: Orchestrator;
  private readonly indexStores = new Map<string, ProjectIndexStore>();

  constructor(private readonly opts: CoreOptions) {
    this.paths = createAppPaths(opts.dataDir, opts.builtinSkillsDir);
    this.logger = opts.logger;
    this.settings = new SettingsService(opts.dataDir);
    this.secrets = new SecretStore(opts.dataDir, opts.secretBackend);
    this.toolchain = new ToolchainRegistry(opts.dataDir);
    this.git = new GitService();
    this.projects = new ProjectRegistry(opts.dataDir, (root) => this.git.isRepo(root));
    const projectDir = (id: string): string => this.projects.projectDataDir(id);
    this.ledger = new LedgerService(projectDir);
    this.permissions = new PermissionService(
      projectDir,
      async (id) => (id === GLOBAL_PROJECT_ID ? (await this.settings.get()).execution.defaultPreset : (await this.projects.get(id).catch(() => null))?.preset ?? 'balanced'),
      async () => (await this.settings.get()).privacy.mode,
    );
    this.guard = new Guard(this.permissions, this.approvals, this.ledger, async () => (await this.settings.get()).execution.approvalTimeoutSec * 1000);
    const workspace = (id: string) => this.projects.workspace(id);
    this.changes = new ChangeService(projectDir, workspace, this.ledger);
    this.checkpoints = new CheckpointService(projectDir, workspace, this.git, this.ledger);
    this.knowledge = new KnowledgeService(projectDir);
    this.skills = new SkillRegistry(
      { builtin: opts.builtinSkillsDir, community: this.paths.communitySkillsDir, user: this.paths.userSkillsDir },
      () => this.executor.names(),
    );

    const services: ToolServices = {
      workspace: async (ctx) => ctx.workspaceOverride ?? this.projects.workspace(ctx.projectId),
      index: (id) => this.indexStore(id),
      project: (id) => this.projects.get(id),
      targets: (id) => this.targets(id),
      settings: () => this.settings.get(),
      git: this.git,
      toolchain: this.toolchain,
      changes: this.changes,
      guard: this.guard,
      ledger: this.ledger,
      knowledge: this.knowledge,
      skills: this.skills,
      diagnostics: this.diagnostics,
    };
    this.executor = new ToolExecutor(services);
    this.executor.register(...createToolCatalog());

    this.providers = new ProviderRegistry(opts.dataDir, this.secrets, opts.providerFactory);
    this.agents = new AgentRegistry(opts.dataDir, this.providers, (id) => this.sessions.activeCount(id));
    this.externalMcp = new ExternalMcpServerStore(opts.dataDir);
    this.bridge = new McpBridgeHost(
      opts.bridgeEndpoint ?? defaultBridgeEndpoint(opts.dataDir),
      (binding) =>
        createMcpServer(
          this.executor,
          () => ({
            projectId: binding.projectId,
            actor: binding.actor,
            ...(binding.sessionId ? { sessionId: binding.sessionId } : {}),
            ...(binding.sessionId && this.sessions.dto(binding.sessionId)?.taskId ? { taskId: this.sessions.dto(binding.sessionId)!.taskId! } : {}),
            ...(binding.proposalOnly ? { proposalOnly: true } : {}),
            ...(binding.workspaceOverride ? { workspaceOverride: binding.workspaceOverride } : {}),
          }),
          opts.version,
        ),
      async (id) => (await this.projects.list()).some((p) => p.id === id),
      this.logger.child('mcp'),
      join(opts.dataDir, 'mcp-bridge.json'),
    );
    this.sessions = new SessionManager({
      agents: this.agents,
      providers: this.providers,
      projects: this.projects,
      executor: this.executor,
      guard: this.guard,
      approvals: this.approvals,
      permissions: this.permissions,
      changes: this.changes,
      ledger: this.ledger,
      checkpoints: this.checkpoints,
      skills: this.skills,
      bridge: this.bridge,
      bridgeCommand: opts.bridgeCommand,
      externalMcpServers: () => this.externalMcp.list(),
      settings: () => this.settings.get(),
      logger: this.logger.child('sessions'),
      version: opts.version,
    });
    this.integrations = new IntegrationManager(this.toolchain, this.guard, this.ledger, () => this.settings.get(), this.logger.child('integrations'), (t) =>
      this.notices.emit('toast', t),
    );
    this.routingPrefs = new RoutingPreferencesStore(opts.dataDir);
    this.orchestrator = new Orchestrator({
      sessions: this.sessions,
      projects: this.projects,
      git: this.git,
      changes: this.changes,
      ledger: this.ledger,
      guard: this.guard,
      worktreesDir: this.paths.worktreesDir,
      logger: this.logger.child('orchestration'),
    });
    this.providers.events.on('changed', () => void this.agents.refresh().catch(() => undefined));
  }

  async init(): Promise<void> {
    await ensureDir(this.opts.dataDir);
    await ensureDir(this.paths.userSkillsDir);
    await ensureDir(this.paths.communitySkillsDir);
    try {
      await this.bridge.start();
      const settings = await this.settings.get();
      if (settings.mcp.externalAccessEnabled) {
        const token = await this.secrets.get(EXTERNAL_TOKEN_KEY).catch(() => undefined);
        if (token) this.bridge.setExternalToken(token);
      }
    } catch (err) {
      this.logger.error('MCP bridge failed to start; agents will run without Aqlynt tools', { error: toErrorMessage(err) });
    }
    await this.skills.reload();
    // Discovery runs in the background; every integration degrades independently.
    void this.toolchain.refresh().catch((err) => this.logger.warn('toolchain detection failed', { error: toErrorMessage(err) }));
    void this.agents.refresh().catch((err) => this.logger.warn('agent detection failed', { error: toErrorMessage(err) }));
  }

  async shutdown(): Promise<void> {
    await this.sessions.closeAll();
    await this.bridge.stop();
  }

  indexStore(projectId: string): Promise<ProjectIndexStore> {
    const cached = this.indexStores.get(projectId);
    if (cached) return Promise.resolve(cached);
    return this.projects.workspace(projectId).then((ws) => {
      const s = new ProjectIndexStore(projectId, ws, this.projects.projectDataDir(projectId));
      this.indexStores.set(projectId, s);
      return s;
    });
  }

  async targets(projectId: string) {
    const idx = await (await this.indexStore(projectId)).ensure();
    return this.toolchain.targets(idx.summary, new Set(idx.files.map((f) => f.path)));
  }

  async refreshKnowledge(projectId: string) {
    const ws = await this.projects.workspace(projectId);
    const idx = await (await this.indexStore(projectId)).rebuild();
    const store = this.knowledge.forProject(projectId);
    await store.applyAnalyzerFacts(ws, await runAnalyzers(ws, idx));
    const stale = await store.checkStaleness(ws);
    const summary = await store.summary();
    await this.ledger.append(projectId, { type: 'knowledge.updated', actor: { kind: 'system' }, summary: 'Project knowledge refreshed', data: { total: summary.total, byStatus: summary.byStatus, newlyStale: stale } });
    return summary;
  }

  async mcpStatus(): Promise<McpStatusDTO> {
    const settings = await this.settings.get();
    let snippet: string | null = null;
    if (settings.mcp.externalAccessEnabled) {
      const token = await this.secrets.get(EXTERNAL_TOKEN_KEY).catch(() => undefined);
      const projects = await this.projects.list();
      const recent = [...projects].sort((a, b) => (b.lastOpenedAt ?? '').localeCompare(a.lastOpenedAt ?? ''))[0];
      const cmd = this.opts.bridgeCommand();
      if (token) {
        snippet = JSON.stringify(
          {
            mcpServers: {
              aqlynt: {
                command: cmd.command,
                args: cmd.args,
                env: { ELECTRON_RUN_AS_NODE: '1', AQLYNT_TOKEN: token, AQLYNT_PROJECT: recent?.id ?? '<project-id>' },
              },
            },
          },
          null,
          2,
        );
      }
    }
    return {
      bridgeRunning: this.bridge.running,
      endpoint: this.bridge.running ? this.bridge.endpoint : null,
      activeConnections: this.bridge.activeConnections,
      tools: await this.executor.describeAll(),
      externalAccessEnabled: settings.mcp.externalAccessEnabled,
      clientConfigSnippet: snippet,
    };
  }

  /** Subscribe to every core event that the UI should receive. */
  onEvent(listener: <E extends IpcEventName>(event: E, payload: IpcEvents[E]) => void): () => void {
    const offs = [
      this.approvals.events.on('changed', (p) => listener('approvals.changed', p)),
      this.sessions.events.on('event', (p) => listener('session.event', p)),
      this.sessions.events.on('changed', (p) => listener('sessions.changed', p)),
      this.agents.events.on('changed', () => void this.agents.list().then((a) => listener('agents.changed', a)).catch(() => undefined)),
      this.changes.events.on('changed', (p) => listener('changes.changed', { projectId: p.projectId })),
      this.ledger.events.on('appended', (p) => listener('ledger.appended', p)),
      this.orchestrator.events.on('changed', (p) => listener('orchestration.changed', p)),
      this.knowledge.events.on('changed', (p) => listener('knowledge.changed', p)),
      this.notices.on('toast', (t) => listener('toast', t)),
    ];
    return () => offs.forEach((off) => off());
  }

  private async projectIndexSummary(projectId?: string): Promise<{ summary: ProjectIndexSummary | null; files?: Set<string> }> {
    if (!projectId) return { summary: null };
    const idx = await (await this.indexStore(projectId)).ensure();
    return { summary: idx.summary, files: new Set(idx.files.map((f) => f.path)) };
  }

  handlers(): CoreHandlers {
    const user = USER_ACTOR;
    return {
      'onboarding.get': () => this.settings.getOnboarding(),
      'onboarding.update': (i) => this.settings.updateOnboarding(i.step, i.status),
      'onboarding.finish': () => this.settings.finishOnboarding(),
      'onboarding.reset': () => this.settings.resetOnboarding(),
      'settings.get': () => this.settings.get(),
      'settings.update': (i) => this.settings.update(i.patch),

      'projects.list': () => this.projects.list(),
      'projects.add': async (i) => {
        const settings = await this.settings.get();
        const before = new Set((await this.projects.list()).map((p) => p.id));
        const p = await this.projects.add(i.path, { ...(i.trusted !== undefined ? { trusted: i.trusted } : {}), preset: settings.execution.defaultPreset });
        if (!before.has(p.id)) {
          await this.permissions.applyPreset(p.id, p.preset);
          await this.ledger.append(p.id, { type: 'system.note', actor: user, summary: `Project added: ${p.name}`, data: { rootPath: p.rootPath } });
          void this.refreshKnowledge(p.id).catch((err) => this.logger.warn('initial indexing failed', { error: toErrorMessage(err) }));
        }
        return p;
      },
      'projects.remove': async (i) => {
        for (const s of await this.sessions.list(i.projectId)) if (s.state !== 'closed') await this.sessions.close(s.id);
        this.indexStores.delete(i.projectId);
        await this.projects.remove(i.projectId, !!i.purgeData);
      },
      'projects.setTrust': (i) => this.projects.update(i.projectId, { trusted: i.trusted }),
      'projects.tree': async (i) => (await this.projects.workspace(i.projectId)).listDir(i.dir ?? ''),
      'projects.readFile': async (i) => (await this.projects.workspace(i.projectId)).readText(i.path),
      'projects.index': async (i) => {
        const idx = await (await this.indexStore(i.projectId)).rebuild();
        void this.refreshKnowledge(i.projectId).catch(() => undefined);
        return idx.summary;
      },
      'projects.overview': async (i) => {
        const project = await this.projects.touch(i.projectId);
        const ws = await this.projects.workspace(i.projectId);
        const idx = await (await this.indexStore(i.projectId)).get();
        return {
          project,
          index: idx?.summary ?? null,
          git: await this.git.status(ws.root).catch(() => null),
          knowledge: await this.knowledge.forProject(i.projectId).summary(),
        };
      },

      'permissions.catalog': async () => Object.values(CAPABILITIES),
      'permissions.get': (i) => this.permissions.getPolicy(i.projectId),
      'permissions.set': (i) => this.permissions.setRule(i.projectId, i.capability, i.decision),
      'permissions.applyPreset': async (i) => {
        await this.projects.update(i.projectId, { preset: i.preset });
        return this.permissions.applyPreset(i.projectId, i.preset);
      },
      'approvals.list': async () => this.approvals.list(),
      'approvals.resolve': async (i) => {
        if (!this.approvals.resolve(i.id, i.decision, i.remember ?? 'once')) throw new AqlyntError(ErrorCodes.NotFound, 'This approval request is no longer pending.');
      },

      'providers.catalog': async () => this.providers.catalog(),
      'providers.list': () => this.providers.list(),
      'providers.save': (i) => this.providers.save(i),
      'providers.remove': (i) => this.providers.remove(i.id),
      'providers.test': (i) => this.providers.test(i.id),
      'providers.models': (i) => this.providers.models(i.id),

      'agents.list': () => this.agents.list(),
      'agents.refresh': (i) => this.agents.refresh(i.agentId),
      'agents.save': (i) => this.agents.save(i),
      'agents.remove': (i) => this.agents.remove(i.agentId),
      'agents.setEnabled': (i) => this.agents.setEnabled(i.agentId, i.enabled),

      'sessions.list': (i) => this.sessions.list(i.projectId),
      'sessions.start': (i) => this.sessions.start({ projectId: i.projectId, agentId: i.agentId, ...(i.title ? { title: i.title } : {}) }),
      'sessions.prompt': (i) => this.sessions.prompt(i.sessionId, i.text, i.skillId),
      'sessions.cancel': (i) => this.sessions.cancel(i.sessionId),
      'sessions.close': (i) => this.sessions.close(i.sessionId),
      'sessions.transcript': (i) => this.sessions.transcript(i.sessionId),
      'sessions.setMode': (i) => this.sessions.setMode(i.sessionId, i.modeId),

      'mcp.status': () => this.mcpStatus(),
      'mcp.setExternalAccess': async (i) => {
        if (i.enabled) {
          let token = await this.secrets.get(EXTERNAL_TOKEN_KEY).catch(() => undefined);
          if (!token) {
            token = newToken();
            await this.secrets.set(EXTERNAL_TOKEN_KEY, token);
          }
          this.bridge.setExternalToken(token);
        } else {
          this.bridge.setExternalToken(null);
          await this.secrets.delete(EXTERNAL_TOKEN_KEY);
        }
        await this.settings.update({ mcp: { externalAccessEnabled: i.enabled } });
        await this.ledger.append(GLOBAL_PROJECT_ID, { type: 'system.note', actor: user, summary: `External MCP access ${i.enabled ? 'enabled' : 'disabled'}`, data: {} });
        return this.mcpStatus();
      },
      'mcp.servers.list': () => this.externalMcp.list(),
      'mcp.servers.save': (i) => this.externalMcp.save(i as Omit<ExternalMcpServerDTO, 'id'> & { id?: string }),
      'mcp.servers.remove': (i) => this.externalMcp.remove(i.id),

      'tools.list': () => this.executor.describeAll(),
      'toolchain.list': async (i) => {
        const { summary, files } = await this.projectIndexSummary(i.projectId);
        return this.toolchain.list(summary, files);
      },
      'toolchain.refresh': async (i) => {
        await this.toolchain.refresh();
        this.git.resetDetection();
        const { summary, files } = await this.projectIndexSummary(i.projectId);
        return this.toolchain.list(summary, files);
      },
      'toolchain.configure': async (i) => {
        await this.toolchain.configure(i.id, { ...(i.enabled !== undefined ? { enabled: i.enabled } : {}), ...(i.path !== undefined ? { path: i.path } : {}) });
        if (i.id === 'git') this.git.resetDetection();
        return (await this.toolchain.list()).find((x) => x.id === i.id)!;
      },
      'toolchain.install': (i) => this.integrations.install(i.id),

      'skills.list': () => this.skills.list(),
      'skills.get': (i) => this.skills.get(i.id),
      'skills.reload': () => this.skills.reload(),
      'skills.import': (i) => this.skills.import(i.path, i.source),
      'skills.remove': (i) => this.skills.remove(i.id),

      'knowledge.list': (i) => this.knowledge.forProject(i.projectId).list({ ...(i.kind ? { kind: i.kind } : {}), ...(i.status ? { status: i.status } : {}) }),
      'knowledge.summary': (i) => this.knowledge.forProject(i.projectId).summary(),
      'knowledge.refresh': (i) => this.refreshKnowledge(i.projectId),
      'knowledge.setStatus': async (i) => {
        const fact = await this.knowledge.forProject(i.projectId).setStatus(i.factId, i.status);
        await this.ledger.append(i.projectId, { type: 'knowledge.updated', actor: user, summary: `Marked ${i.status}: ${fact.title}`, data: { factId: fact.id, status: i.status } });
        return fact;
      },
      'knowledge.add': async (i) => {
        const fact = await this.knowledge.forProject(i.projectId).addUserFact(await this.projects.workspace(i.projectId), {
          kind: i.kind,
          title: i.title,
          statement: i.statement,
          ...(i.tags ? { tags: i.tags } : {}),
          ...(i.sourceFiles ? { sourceFiles: i.sourceFiles } : {}),
        });
        await this.ledger.append(i.projectId, { type: 'knowledge.updated', actor: user, summary: `Added fact: ${fact.title}`, data: { factId: fact.id } });
        return fact;
      },

      'ledger.query': (i) =>
        this.ledger.forProject(i.projectId).query({
          ...(i.limit ? { limit: i.limit } : {}),
          ...(i.beforeSeq !== undefined ? { beforeSeq: i.beforeSeq } : {}),
          ...(i.types ? { types: i.types } : {}),
          ...(i.taskId ? { taskId: i.taskId } : {}),
          ...(i.sessionId ? { sessionId: i.sessionId } : {}),
        }),
      'ledger.verify': (i) => this.ledger.forProject(i.projectId).verify(),
      'ledger.tasks': (i) => this.ledger.forProject(i.projectId).tasks(),

      'changes.list': (i) => this.changes.list(i.projectId, i.status),
      'changes.get': (i) => this.changes.get(i.projectId, i.changeId),
      'changes.apply': (i) => this.changes.apply(i.projectId, i.changeId, user),
      'changes.reject': (i) => this.changes.reject(i.projectId, i.changeId, user),
      'changes.revert': (i) => this.changes.revert(i.projectId, i.changeId, user),
      'checkpoints.list': (i) => this.checkpoints.list(i.projectId),
      'checkpoints.create': (i) => this.checkpoints.create(i.projectId, i.label, user),
      'checkpoints.diff': (i) => this.checkpoints.diff(i.projectId, i.checkpointId),
      'checkpoints.restore': (i) => this.checkpoints.restore(i.projectId, i.checkpointId, user, i.paths),

      'routing.recommend': async (i) => {
        const [agents, entries, preferences, settings] = await Promise.all([
          this.agents.list(),
          this.ledger.forProject(i.projectId).all(),
          this.routingPrefs.get(),
          this.settings.get(),
        ]);
        const decision = route({
          task: i.task,
          mode: i.mode,
          ...(i.manualAgentId ? { manualAgentId: i.manualAgentId } : {}),
          agents,
          history: historyFromLedger(entries),
          preferences,
          privacyMode: settings.privacy.mode,
        });
        await this.ledger.append(i.projectId, {
          type: 'routing.decision',
          actor: user,
          summary: decision.explanation.slice(0, 200),
          data: { decisionId: decision.id, mode: decision.mode, category: decision.category, complexity: decision.complexity, primary: decision.primary, reviewer: decision.reviewer, scores: decision.candidates.map((c) => ({ agentId: c.agentId, total: c.total, eligible: c.eligible })) },
        });
        return decision;
      },
      'routing.getPreferences': () => this.routingPrefs.get(),
      'routing.setPreferences': (i) => this.routingPrefs.set(i.preferences),

      'orchestration.start': (i) => this.orchestrator.start(i),
      'orchestration.list': (i) => this.orchestrator.list(i.projectId),
      'orchestration.cancel': (i) => this.orchestrator.cancel(i.runId),
      'orchestration.rate': (i) => this.orchestrator.rate(undefined, i.runId, i.candidateId, i.rating),
    };
  }
}
