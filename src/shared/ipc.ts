/**
 * Typed IPC contract between renderer and main.
 *
 * - The renderer can only call channels listed in `ipcInputSchemas`.
 * - Every payload is validated in main with the schema below before any handler runs.
 * - Outputs are typed via `IpcOutputs`; errors come back as `{ ok: false, error }`, never as thrown objects.
 *
 * The preload layer forwards calls without interpreting them, so this file is the single source of truth.
 */
import { z } from 'zod';
import { CAPABILITY_IDS } from './capabilities';
import type { CapabilityInfo } from './capabilities';
import type {
  AgentDTO,
  AppInfo,
  ApprovalRequestDTO,
  ChangeSetDTO,
  ChangeSetDetailDTO,
  CheckpointDTO,
  CheckpointDiffDTO,
  ExternalMcpServerDTO,
  FileContentDTO,
  FileEntryDTO,
  IntegrationDTO,
  KnowledgeFactDTO,
  KnowledgeSummaryDTO,
  LedgerEntryDTO,
  LedgerVerifyResult,
  McpStatusDTO,
  ModelInfo,
  OnboardingState,
  PermissionPolicyDTO,
  ProjectIndexSummary,
  ProjectOverviewDTO,
  ProjectSummary,
  ProviderDTO,
  ProviderKindInfo,
  RestoreResultDTO,
  RoutingDecisionDTO,
  RoutingPreferences,
  RunDTO,
  SessionDTO,
  SessionEventDTO,
  SettingsDTO,
  SkillDTO,
  SkillDetailDTO,
  SkillLoadError,
  TaskSummaryDTO,
  ToastDTO,
  ToolDescriptorDTO,
  UpdateStatusDTO,
} from './models';
import { ONBOARDING_STEPS, LEDGER_EVENT_TYPES } from './models';

const id = z.string().min(1).max(200);
const projectId = id;
const relPath = z.string().max(4096);
const capability = z.enum(CAPABILITY_IDS);
const decision = z.enum(['allow', 'ask', 'deny']);
const preset = z.enum(['strict', 'balanced', 'autonomous']);
const empty = z.object({}).strict();
const providerKind = z.enum(['anthropic', 'openai', 'openai-compatible', 'ollama', 'gemini']);
const taskCategory = z.enum([
  'understand',
  'architecture',
  'implement',
  'debug',
  'refactor',
  'review',
  'security',
  'database',
  'test',
  'readiness',
  'general',
]);
const launchSpec = z
  .object({
    command: z.string().min(1).max(1024),
    args: z.array(z.string().max(4096)).max(64),
    env: z.record(z.string().max(256), z.string().max(8192)).optional(),
    credentialEnv: z.array(z.object({ envVar: z.string().max(128), providerId: id })).max(16).optional(),
  })
  .strict();
const routingPreferences = z
  .object({
    weights: z.object({
      capability: z.number().min(0).max(10),
      history: z.number().min(0).max(10),
      cost: z.number().min(0).max(10),
      latency: z.number().min(0).max(10),
      context: z.number().min(0).max(10),
    }),
    localOnly: z.boolean(),
    maxCostTier: z.enum(['free', 'low', 'medium', 'high', 'unknown']),
  })
  .strict();

export const ipcInputSchemas = {
  // app
  'app.info': empty,
  'app.openExternal': z.object({ url: z.string().url().max(2048) }).strict(),
  'app.revealPath': z.object({ target: z.enum(['dataDir', 'logs', 'skills', 'project']), projectId: id.optional() }).strict(),

  // onboarding
  'onboarding.get': empty,
  'onboarding.update': z.object({ step: z.enum(ONBOARDING_STEPS), status: z.enum(['completed', 'skipped', 'pending']) }).strict(),
  'onboarding.finish': empty,
  'onboarding.reset': empty,

  // settings
  'settings.get': empty,
  'settings.update': z.object({ patch: z.record(z.string(), z.unknown()) }).strict(),

  // dialogs
  'dialog.selectDirectory': z.object({ title: z.string().max(200).optional() }).strict(),

  // projects
  'projects.list': empty,
  'projects.add': z.object({ path: z.string().min(1).max(4096), trusted: z.boolean().optional() }).strict(),
  'projects.remove': z.object({ projectId, purgeData: z.boolean().optional() }).strict(),
  'projects.setTrust': z.object({ projectId, trusted: z.boolean() }).strict(),
  'projects.tree': z.object({ projectId, dir: relPath.optional() }).strict(),
  'projects.readFile': z.object({ projectId, path: relPath }).strict(),
  'projects.index': z.object({ projectId }).strict(),
  'projects.overview': z.object({ projectId }).strict(),

  // permissions & approvals
  'permissions.catalog': empty,
  'permissions.get': z.object({ projectId }).strict(),
  'permissions.set': z.object({ projectId, capability, decision }).strict(),
  'permissions.applyPreset': z.object({ projectId, preset }).strict(),
  'approvals.list': empty,
  'approvals.resolve': z
    .object({ id, decision: z.enum(['approve', 'reject']), remember: z.enum(['once', 'session', 'project']).optional() })
    .strict(),

  // providers
  'providers.catalog': empty,
  'providers.list': empty,
  'providers.save': z
    .object({
      id: id.optional(),
      kind: providerKind,
      name: z.string().min(1).max(100),
      baseUrl: z.string().url().max(2048).optional(),
      apiKey: z.string().max(4096).optional(),
      enabled: z.boolean(),
      defaultModel: z.string().max(200).optional(),
    })
    .strict(),
  'providers.remove': z.object({ id }).strict(),
  'providers.test': z.object({ id }).strict(),
  'providers.models': z.object({ id }).strict(),

  // agents
  'agents.list': empty,
  'agents.refresh': z.object({ agentId: id.optional() }).strict(),
  'agents.save': z
    .object({
      id: id.optional(),
      name: z.string().min(1).max(100),
      description: z.string().max(1000).optional(),
      runtime: z.enum(['acp', 'native', 'claude-code']),
      launch: launchSpec.optional(),
      native: z.object({ providerId: id, model: z.string().min(1).max(200) }).strict().optional(),
      profile: z
        .object({
          strengths: z.array(taskCategory).optional(),
          canEditFiles: z.boolean().optional(),
          canRunCommands: z.boolean().optional(),
          supportsMcp: z.boolean().optional(),
          contextWindow: z.number().int().positive().optional(),
          locality: z.enum(['local', 'remote']).optional(),
          costTier: z.enum(['free', 'low', 'medium', 'high', 'unknown']).optional(),
        })
        .strict()
        .optional(),
      enabled: z.boolean(),
    })
    .strict(),
  'agents.remove': z.object({ agentId: id }).strict(),
  'agents.setEnabled': z.object({ agentId: id, enabled: z.boolean() }).strict(),

  // sessions
  'sessions.list': z.object({ projectId: id.optional() }).strict(),
  'sessions.start': z.object({ projectId, agentId: id, title: z.string().max(200).optional() }).strict(),
  'sessions.prompt': z.object({ sessionId: id, text: z.string().min(1).max(200_000), skillId: id.optional() }).strict(),
  'sessions.cancel': z.object({ sessionId: id }).strict(),
  'sessions.close': z.object({ sessionId: id }).strict(),
  'sessions.transcript': z.object({ sessionId: id }).strict(),
  'sessions.setMode': z.object({ sessionId: id, modeId: id }).strict(),

  // MCP
  'mcp.status': empty,
  'mcp.setExternalAccess': z.object({ enabled: z.boolean() }).strict(),
  'mcp.servers.list': empty,
  'mcp.servers.save': z
    .object({
      id: id.optional(),
      name: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
      transport: z.enum(['stdio', 'http']),
      command: z.string().max(1024).optional(),
      args: z.array(z.string().max(4096)).max(64).optional(),
      url: z.string().url().max(2048).optional(),
      env: z.record(z.string().max(256), z.string().max(8192)).optional(),
      enabled: z.boolean(),
      shareWithAgents: z.boolean(),
    })
    .strict(),
  'mcp.servers.remove': z.object({ id }).strict(),

  // tools & toolchain
  'tools.list': z.object({ projectId: id.optional() }).strict(),
  'toolchain.list': z.object({ projectId: id.optional() }).strict(),
  'toolchain.refresh': z.object({ projectId: id.optional() }).strict(),
  'toolchain.configure': z
    .object({ id, enabled: z.boolean().optional(), path: z.string().max(4096).nullable().optional() })
    .strict(),
  'toolchain.install': z.object({ id }).strict(),

  // skills
  'skills.list': empty,
  'skills.get': z.object({ id }).strict(),
  'skills.reload': empty,
  'skills.import': z.object({ path: z.string().min(1).max(4096), source: z.enum(['user', 'community']) }).strict(),
  'skills.remove': z.object({ id }).strict(),

  // knowledge
  'knowledge.list': z
    .object({
      projectId,
      kind: z.string().max(40).optional(),
      status: z.enum(['verified', 'hypothesis', 'stale', 'rejected']).optional(),
    })
    .strict(),
  'knowledge.summary': z.object({ projectId }).strict(),
  'knowledge.refresh': z.object({ projectId }).strict(),
  'knowledge.setStatus': z
    .object({ projectId, factId: id, status: z.enum(['verified', 'hypothesis', 'rejected']) })
    .strict(),
  'knowledge.add': z
    .object({
      projectId,
      kind: z.enum(['architecture', 'module', 'entrypoint', 'dependency', 'convention', 'decision', 'issue', 'finding']),
      title: z.string().min(1).max(300),
      statement: z.string().min(1).max(20_000),
      tags: z.array(z.string().max(50)).max(20).optional(),
      sourceFiles: z.array(relPath).max(50).optional(),
    })
    .strict(),

  // ledger
  'ledger.query': z
    .object({
      projectId,
      limit: z.number().int().min(1).max(1000).optional(),
      beforeSeq: z.number().int().optional(),
      types: z.array(z.enum(LEDGER_EVENT_TYPES)).optional(),
      taskId: id.optional(),
      sessionId: id.optional(),
    })
    .strict(),
  'ledger.verify': z.object({ projectId }).strict(),
  'ledger.tasks': z.object({ projectId }).strict(),

  // changes & checkpoints
  'changes.list': z.object({ projectId, status: z.enum(['pending', 'applied', 'rejected', 'reverted', 'conflict']).optional() }).strict(),
  'changes.get': z.object({ projectId, changeId: id }).strict(),
  'changes.apply': z.object({ projectId, changeId: id }).strict(),
  'changes.reject': z.object({ projectId, changeId: id }).strict(),
  'changes.revert': z.object({ projectId, changeId: id }).strict(),
  'checkpoints.list': z.object({ projectId }).strict(),
  'checkpoints.create': z.object({ projectId, label: z.string().min(1).max(200) }).strict(),
  'checkpoints.diff': z.object({ projectId, checkpointId: id }).strict(),
  'checkpoints.restore': z.object({ projectId, checkpointId: id, paths: z.array(relPath).max(10_000).optional() }).strict(),

  // routing & orchestration
  'routing.recommend': z
    .object({ projectId, task: z.string().min(1).max(50_000), mode: z.enum(['automatic', 'manual', 'collaborative']), manualAgentId: id.optional() })
    .strict(),
  'routing.getPreferences': empty,
  'routing.setPreferences': z.object({ preferences: routingPreferences }).strict(),
  'orchestration.start': z
    .object({
      projectId,
      task: z.string().min(1).max(50_000),
      mode: z.enum(['parallel', 'collaborative']),
      agentIds: z.array(id).min(1).max(6),
    })
    .strict(),
  'orchestration.list': z.object({ projectId }).strict(),
  'orchestration.cancel': z.object({ runId: id }).strict(),
  'orchestration.rate': z.object({ runId: id, candidateId: id, rating: z.number().int().min(1).max(5) }).strict(),

  // updates
  'updates.status': empty,
  'updates.check': empty,
  'updates.download': empty,
  'updates.install': empty,
  'updates.setChannel': z.object({ channel: z.enum(['stable', 'beta']) }).strict(),
} as const;

export type IpcChannel = keyof typeof ipcInputSchemas;
export type IpcInput<C extends IpcChannel> = z.input<(typeof ipcInputSchemas)[C]>;

export interface IpcOutputs {
  'app.info': AppInfo;
  'app.openExternal': void;
  'app.revealPath': void;
  'onboarding.get': OnboardingState;
  'onboarding.update': OnboardingState;
  'onboarding.finish': OnboardingState;
  'onboarding.reset': OnboardingState;
  'settings.get': SettingsDTO;
  'settings.update': SettingsDTO;
  'dialog.selectDirectory': string | null;
  'projects.list': ProjectSummary[];
  'projects.add': ProjectSummary;
  'projects.remove': void;
  'projects.setTrust': ProjectSummary;
  'projects.tree': FileEntryDTO[];
  'projects.readFile': FileContentDTO;
  'projects.index': ProjectIndexSummary;
  'projects.overview': ProjectOverviewDTO;
  'permissions.catalog': CapabilityInfo[];
  'permissions.get': PermissionPolicyDTO;
  'permissions.set': PermissionPolicyDTO;
  'permissions.applyPreset': PermissionPolicyDTO;
  'approvals.list': ApprovalRequestDTO[];
  'approvals.resolve': void;
  'providers.catalog': ProviderKindInfo[];
  'providers.list': ProviderDTO[];
  'providers.save': ProviderDTO;
  'providers.remove': void;
  'providers.test': { ok: boolean; message: string; models?: ModelInfo[] };
  'providers.models': ModelInfo[];
  'agents.list': AgentDTO[];
  'agents.refresh': AgentDTO[];
  'agents.save': AgentDTO;
  'agents.remove': void;
  'agents.setEnabled': AgentDTO;
  'sessions.list': SessionDTO[];
  'sessions.start': SessionDTO;
  'sessions.prompt': { accepted: boolean };
  'sessions.cancel': void;
  'sessions.close': void;
  'sessions.transcript': SessionEventDTO[];
  'sessions.setMode': void;
  'mcp.status': McpStatusDTO;
  'mcp.setExternalAccess': McpStatusDTO;
  'mcp.servers.list': ExternalMcpServerDTO[];
  'mcp.servers.save': ExternalMcpServerDTO;
  'mcp.servers.remove': void;
  'tools.list': ToolDescriptorDTO[];
  'toolchain.list': IntegrationDTO[];
  'toolchain.refresh': IntegrationDTO[];
  'toolchain.configure': IntegrationDTO;
  'toolchain.install': { started: boolean; message: string };
  'skills.list': { skills: SkillDTO[]; errors: SkillLoadError[] };
  'skills.get': SkillDetailDTO;
  'skills.reload': { skills: SkillDTO[]; errors: SkillLoadError[] };
  'skills.import': SkillDTO;
  'skills.remove': void;
  'knowledge.list': KnowledgeFactDTO[];
  'knowledge.summary': KnowledgeSummaryDTO;
  'knowledge.refresh': KnowledgeSummaryDTO;
  'knowledge.setStatus': KnowledgeFactDTO;
  'knowledge.add': KnowledgeFactDTO;
  'ledger.query': LedgerEntryDTO[];
  'ledger.verify': LedgerVerifyResult;
  'ledger.tasks': TaskSummaryDTO[];
  'changes.list': ChangeSetDTO[];
  'changes.get': ChangeSetDetailDTO;
  'changes.apply': ChangeSetDTO;
  'changes.reject': ChangeSetDTO;
  'changes.revert': ChangeSetDTO;
  'checkpoints.list': CheckpointDTO[];
  'checkpoints.create': CheckpointDTO;
  'checkpoints.diff': CheckpointDiffDTO;
  'checkpoints.restore': RestoreResultDTO;
  'routing.recommend': RoutingDecisionDTO;
  'routing.getPreferences': RoutingPreferences;
  'routing.setPreferences': RoutingPreferences;
  'orchestration.start': RunDTO;
  'orchestration.list': RunDTO[];
  'orchestration.cancel': void;
  'orchestration.rate': RunDTO;
  'updates.status': UpdateStatusDTO;
  'updates.check': UpdateStatusDTO;
  'updates.download': UpdateStatusDTO;
  'updates.install': void;
  'updates.setChannel': UpdateStatusDTO;
}

export type IpcOutput<C extends IpcChannel> = C extends keyof IpcOutputs ? IpcOutputs[C] : never;

export interface IpcError {
  code: string;
  message: string;
}

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: IpcError };

export interface IpcEvents {
  'approvals.changed': ApprovalRequestDTO[];
  'session.event': { sessionId: string; event: SessionEventDTO };
  'sessions.changed': SessionDTO[];
  'agents.changed': AgentDTO[];
  'changes.changed': { projectId: string };
  'ledger.appended': { projectId: string; entry: LedgerEntryDTO };
  'updates.status': UpdateStatusDTO;
  'orchestration.changed': RunDTO;
  'knowledge.changed': { projectId: string };
  toast: ToastDTO;
}

export type IpcEventName = keyof IpcEvents;

export { IPC_EVENT_NAMES, IPC_INVOKE_CHANNEL, IPC_EVENT_CHANNEL } from './ipc-constants';

/** The API exposed on `window.aqlynt` by the preload script. */
export interface AqlyntBridgeApi {
  invoke<C extends IpcChannel>(channel: C, input: IpcInput<C>): Promise<IpcResult<IpcOutput<C>>>;
  on<E extends IpcEventName>(event: E, listener: (payload: IpcEvents[E]) => void): () => void;
}
