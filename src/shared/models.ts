/**
 * Data-transfer objects shared between the main process (core) and the renderer.
 * Pure types only: no runtime imports, no Node or Electron types.
 */
import type { CapabilityId, PolicyDecision, PolicyPreset, RiskLevel } from './capabilities';

// ───────────────────────────── App / onboarding / settings ─────────────────────────────

export type InstallKind =
  | 'development'
  | 'nsis'
  | 'msi'
  | 'portable'
  | 'dmg'
  | 'appimage'
  | 'deb'
  | 'rpm'
  | 'unknown';

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  arch: string;
  packaged: boolean;
  installKind: InstallKind;
  dataDir: string;
  versions: { electron: string; node: string; chrome: string };
  credentialStorage: { available: boolean; backend: string };
}

export const ONBOARDING_STEPS = [
  'welcome',
  'project',
  'providers',
  'agents',
  'mcp',
  'permissions',
  'security',
  'workspace',
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
export type OnboardingStepStatus = 'pending' | 'completed' | 'skipped';

export interface OnboardingState {
  steps: Record<OnboardingStep, OnboardingStepStatus>;
  completedAt: string | null;
}

export type PrivacyMode = 'local-only' | 'ask' | 'allow-configured';
export type UpdateChannel = 'stable' | 'beta';
export type Theme = 'system' | 'light' | 'dark';

export interface SettingsDTO {
  theme: Theme;
  privacy: {
    mode: PrivacyMode;
    /** Replace the user's home directory with `~` in tool output sent to agents. */
    redactHomePath: boolean;
  };
  execution: {
    defaultPreset: PolicyPreset;
    commandTimeoutSec: number;
    maxOutputKb: number;
    checkpointBeforeAgentTurns: boolean;
    approvalTimeoutSec: number;
  };
  updates: {
    channel: UpdateChannel;
    checkOnStartup: boolean;
    autoDownload: boolean;
  };
  mcp: {
    externalAccessEnabled: boolean;
  };
  telemetry: {
    /** Aqlynt sends no telemetry. This flag exists only to make that explicit in the UI. */
    enabled: false;
  };
}

// ───────────────────────────── Projects ─────────────────────────────

export interface ProjectSummary {
  id: string;
  name: string;
  rootPath: string;
  addedAt: string;
  lastOpenedAt: string | null;
  trusted: boolean;
  isGitRepo: boolean;
  preset: PolicyPreset;
}

export interface FileEntryDTO {
  name: string;
  path: string; // project-relative, forward slashes
  kind: 'file' | 'directory';
  size?: number;
  ignored?: boolean;
  sensitive?: boolean;
}

export interface FileContentDTO {
  path: string;
  content: string;
  size: number;
  truncated: boolean;
  binary: boolean;
  sensitive: boolean;
}

export interface LanguageStat {
  language: string;
  files: number;
  bytes: number;
}

export interface ManifestInfo {
  path: string;
  kind: string; // npm, cargo, go, python, maven, gradle, dotnet, cmake, make, …
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: string[];
  devDependencies?: string[];
}

export interface ProjectIndexSummary {
  projectId: string;
  indexedAt: string;
  fileCount: number;
  totalBytes: number;
  skippedFiles: number;
  languages: LanguageStat[];
  manifests: ManifestInfo[];
  entryPoints: string[];
  truncated: boolean;
}

export interface ProjectOverviewDTO {
  project: ProjectSummary;
  index: ProjectIndexSummary | null;
  git: GitStatusDTO | null;
  knowledge: KnowledgeSummaryDTO | null;
}

// ───────────────────────────── Git ─────────────────────────────

export interface GitFileStatus {
  path: string;
  index: string;
  workingTree: string;
}

export interface GitStatusDTO {
  available: boolean;
  isRepo: boolean;
  branch: string | null;
  head: string | null;
  ahead: number;
  behind: number;
  files: GitFileStatus[];
  clean: boolean;
}

// ───────────────────────────── Permissions / approvals ─────────────────────────────

export interface PermissionPolicyDTO {
  projectId: string;
  preset: PolicyPreset | 'custom';
  rules: Record<CapabilityId, PolicyDecision>;
}

export interface ActorDTO {
  kind: 'user' | 'agent' | 'system';
  agentId?: string;
  agentName?: string;
  runtime?: AgentRuntimeKind | 'mcp-external';
  providerId?: string;
  model?: string;
  sessionId?: string;
}

export interface ApprovalRequestDTO {
  id: string;
  projectId: string;
  capability: CapabilityId;
  risk: RiskLevel;
  actor: ActorDTO;
  title: string;
  /** Human-readable detail: the exact command, the diff summary, the data being sent, etc. */
  detail: string;
  /** Optional unified diff for file changes. */
  diff?: string;
  createdAt: string;
  expiresAt: string;
  taskId?: string;
  /** Scopes the user may remember this decision for. */
  rememberOptions: Array<'once' | 'session' | 'project'>;
}

export type ApprovalDecision = 'approve' | 'reject';

// ───────────────────────────── Ledger / changes / checkpoints ─────────────────────────────

export const LEDGER_EVENT_TYPES = [
  'task.started',
  'task.completed',
  'routing.decision',
  'agent.session.started',
  'agent.session.ended',
  'agent.prompt',
  'agent.turn.completed',
  'agent.tool_call',
  'file.read',
  'file.list',
  'file.search',
  'tool.invoked',
  'tool.completed',
  'tool.failed',
  'command.executed',
  'approval.requested',
  'approval.resolved',
  'permission.denied',
  'change.proposed',
  'change.applied',
  'change.rejected',
  'change.reverted',
  'change.conflict',
  'checkpoint.created',
  'checkpoint.restored',
  'test.result',
  'build.result',
  'knowledge.updated',
  'skill.started',
  'skill.completed',
  'provider.request',
  'orchestration.started',
  'orchestration.completed',
  'evaluation.recorded',
  'integration.installed',
  'system.note',
] as const;
export type LedgerEventType = (typeof LEDGER_EVENT_TYPES)[number];

export interface LedgerEntryDTO {
  seq: number;
  id: string;
  ts: string;
  type: LedgerEventType;
  projectId: string;
  taskId?: string;
  sessionId?: string;
  actor: ActorDTO;
  summary: string;
  data: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export interface LedgerVerifyResult {
  ok: boolean;
  entries: number;
  brokenAtSeq?: number;
  reason?: string;
}

export interface TaskSummaryDTO {
  taskId: string;
  title: string;
  startedAt: string;
  completedAt?: string;
  outcome?: 'succeeded' | 'failed' | 'cancelled' | 'partial';
  actor: ActorDTO;
  eventCount: number;
}

export type ChangeStatus = 'pending' | 'applied' | 'rejected' | 'reverted' | 'conflict';

export interface FileChangeDTO {
  path: string;
  kind: 'create' | 'modify' | 'delete';
  beforeHash: string | null;
  afterHash: string | null;
  additions: number;
  deletions: number;
}

export interface ChangeSetDTO {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: ChangeStatus;
  actor: ActorDTO;
  taskId?: string;
  sessionId?: string;
  createdAt: string;
  updatedAt: string;
  files: FileChangeDTO[];
  checkpointId?: string;
}

export interface ChangeSetDetailDTO extends ChangeSetDTO {
  diffs: Array<{ path: string; diff: string }>;
}

export interface CheckpointDTO {
  id: string;
  projectId: string;
  label: string;
  createdAt: string;
  strategy: 'git' | 'snapshot';
  ref?: string;
  fileCount: number;
  partial: boolean;
  actor: ActorDTO;
}

export interface CheckpointDiffDTO {
  checkpointId: string;
  changed: Array<{ path: string; status: 'modified' | 'added' | 'deleted' }>;
}

export interface RestoreResultDTO {
  checkpointId: string;
  restored: string[];
  removed: string[];
  skipped: Array<{ path: string; reason: string }>;
}

// ───────────────────────────── Providers / models ─────────────────────────────

export type ProviderKind = 'anthropic' | 'openai' | 'openai-compatible' | 'ollama' | 'gemini';
export type Locality = 'local' | 'remote';

export interface ProviderKindInfo {
  kind: ProviderKind;
  label: string;
  requiresApiKey: boolean;
  defaultBaseUrl?: string;
  locality: Locality;
  notes: string;
}

export interface ModelInfo {
  id: string;
  providerId: string;
  displayName: string;
  contextWindow: number;
  maxOutputTokens: number;
  supportsTools: boolean;
  supportsVision: boolean;
  /** USD per million tokens, when known. */
  inputCostPerMTok?: number;
  outputCostPerMTok?: number;
  locality: Locality;
  /** Neutral, editable strength tags used by routing (no provider is assumed universally superior). */
  strengths?: TaskCategory[];
}

export interface ProviderDTO {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  enabled: boolean;
  hasCredential: boolean;
  locality: Locality;
  defaultModel?: string;
  models: ModelInfo[];
  lastTest?: { ok: boolean; message: string; at: string };
}

export interface ProviderSaveInput {
  id?: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  apiKey?: string;
  enabled: boolean;
  defaultModel?: string;
}

// ───────────────────────────── Agents / sessions ─────────────────────────────

/**
 * acp: an external agent speaking the Agent Client Protocol.
 * native: AQLYNT's own agent loop over a model provider.
 * claude-code: the user's installed, unmodified Claude Code CLI under their own sign-in, with its
 * built-in tools switched off so it works only through AQLYNT's tools.
 */
export type AgentRuntimeKind = 'acp' | 'native' | 'claude-code';
export type AgentAvailability = 'available' | 'not-installed' | 'misconfigured' | 'disabled' | 'unknown';

export type TaskCategory =
  | 'understand'
  | 'architecture'
  | 'implement'
  | 'debug'
  | 'refactor'
  | 'review'
  | 'security'
  | 'database'
  | 'test'
  | 'readiness'
  | 'general';

export interface AgentCapabilityProfile {
  /** Declared, user-editable strengths. Routing combines these with measured history. */
  strengths: TaskCategory[];
  canEditFiles: boolean;
  canRunCommands: boolean;
  supportsMcp: boolean;
  contextWindow?: number;
  locality: Locality;
  costTier: 'free' | 'low' | 'medium' | 'high' | 'unknown';
}

export interface NegotiatedCapabilities {
  protocolVersion?: number;
  loadSession?: boolean;
  image?: boolean;
  audio?: boolean;
  embeddedContext?: boolean;
  mcpHttp?: boolean;
  mcpSse?: boolean;
  authMethods?: Array<{ id: string; name: string; description?: string }>;
  agentInfo?: { name: string; version?: string; title?: string };
}

export interface AgentLaunchSpec {
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** Provider credentials to inject as environment variables (resolved in main, never in renderer). */
  credentialEnv?: Array<{ envVar: string; providerId: string }>;
}

export interface InstallRecipe {
  /** Human-readable instructions, always shown. */
  instructions: string;
  /** Optional automated install command (requires explicit approval). */
  command?: { command: string; args: string[] };
  homepage?: string;
  license?: string;
}

export interface AgentDTO {
  id: string;
  name: string;
  description: string;
  runtime: AgentRuntimeKind;
  vendor?: string;
  homepage?: string;
  source: 'builtin' | 'user';
  enabled: boolean;
  launch?: AgentLaunchSpec;
  native?: { providerId: string; model: string };
  install?: InstallRecipe;
  profile: AgentCapabilityProfile;
  status: {
    availability: AgentAvailability;
    detail?: string;
    version?: string;
    resolvedCommand?: string;
    negotiated?: NegotiatedCapabilities;
    activeSessions: number;
    lastCheckedAt?: string;
  };
}

export interface AgentSaveInput {
  id?: string;
  name: string;
  description?: string;
  runtime: AgentRuntimeKind;
  launch?: AgentLaunchSpec;
  native?: { providerId: string; model: string };
  profile?: Partial<AgentCapabilityProfile>;
  enabled: boolean;
}

export type SessionState = 'starting' | 'ready' | 'busy' | 'error' | 'closed';

export interface SessionDTO {
  id: string;
  projectId: string;
  agentId: string;
  agentName: string;
  runtime: AgentRuntimeKind;
  title: string;
  state: SessionState;
  createdAt: string;
  updatedAt: string;
  taskId?: string;
  modes?: { current: string; available: Array<{ id: string; name: string; description?: string }> };
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number; contextUsed?: number; contextSize?: number };
  error?: string;
  remote: boolean;
}

export type ToolCallKind =
  | 'read'
  | 'edit'
  | 'delete'
  | 'move'
  | 'search'
  | 'execute'
  | 'think'
  | 'fetch'
  | 'switch_mode'
  | 'other';
export type ToolCallStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

export interface PlanEntryDTO {
  content: string;
  priority: 'high' | 'medium' | 'low';
  status: 'pending' | 'in_progress' | 'completed';
}

export type SessionEventDTO =
  | { type: 'message'; id: string; role: 'user' | 'agent' | 'thought'; text: string; ts: string }
  | {
      type: 'tool_call';
      id: string;
      toolCallId: string;
      title: string;
      kind: ToolCallKind;
      status: ToolCallStatus;
      locations?: Array<{ path: string; line?: number }>;
      detail?: string;
      ts: string;
    }
  | { type: 'plan'; id: string; entries: PlanEntryDTO[]; ts: string }
  | { type: 'commands'; id: string; commands: Array<{ name: string; description: string }>; ts: string }
  | { type: 'mode'; id: string; currentModeId: string; ts: string }
  | { type: 'usage'; id: string; used?: number; size?: number; costUsd?: number; ts: string }
  | { type: 'status'; id: string; state: SessionState; detail?: string; ts: string }
  | { type: 'turn_end'; id: string; stopReason: string; ts: string }
  | { type: 'notice'; id: string; level: 'info' | 'warning' | 'error'; text: string; ts: string };

// ───────────────────────────── MCP / tools / toolchain ─────────────────────────────

export interface ToolDescriptorDTO {
  name: string;
  title: string;
  description: string;
  category: string;
  capability: CapabilityId;
  readOnly: boolean;
  requires: string[];
  available: boolean;
  unavailableReason?: string;
  inputSchema: Record<string, unknown>;
}

export interface McpStatusDTO {
  bridgeRunning: boolean;
  endpoint: string | null;
  activeConnections: number;
  tools: ToolDescriptorDTO[];
  externalAccessEnabled: boolean;
  /** JSON snippet to paste into an external MCP client config (only when external access is enabled). */
  clientConfigSnippet: string | null;
}

export interface ExternalMcpServerDTO {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  enabled: boolean;
  /** Whether this server is offered to ACP agent sessions. */
  shareWithAgents: boolean;
}

export type IntegrationCategory =
  | 'vcs'
  | 'lsp'
  | 'terminal'
  | 'test-runner'
  | 'build-system'
  | 'static-analysis'
  | 'debugger'
  | 'profiler'
  | 'runtime'
  | 'agent-cli'
  | 'container'
  | 'browser-automation'
  | 'database'
  | 'security-scanner'
  | 'binary-analysis';

export interface IntegrationDTO {
  id: string;
  name: string;
  category: IntegrationCategory;
  description: string;
  status: 'available' | 'missing' | 'disabled' | 'error' | 'planned';
  version?: string;
  path?: string;
  enabled: boolean;
  configuredPath?: string;
  capabilities: string[];
  languages?: string[];
  install?: InstallRecipe;
  /** Project-specific targets this integration contributes (test commands, build commands…). */
  targets?: CommandTargetDTO[];
  detail?: string;
}

export interface CommandTargetDTO {
  id: string;
  integrationId: string;
  label: string;
  kind: 'test' | 'build' | 'analyze';
  command: string;
  args: string[];
  cwd: string; // project-relative
}

// ───────────────────────────── Skills ─────────────────────────────

export interface SkillDTO {
  id: string;
  name: string;
  description: string;
  version: string;
  source: 'builtin' | 'user' | 'community';
  category: TaskCategory;
  tools: string[];
  missingTools: string[];
  overridden?: boolean;
  path: string;
}

export interface SkillDetailDTO extends SkillDTO {
  objective: string;
  requiredContext: string[];
  steps: string[];
  outputs: string[];
  verification: string[];
  body: string;
  author?: string;
  license?: string;
}

export interface SkillLoadError {
  path: string;
  message: string;
}

// ───────────────────────────── Knowledge ─────────────────────────────

export type KnowledgeKind =
  | 'architecture'
  | 'module'
  | 'entrypoint'
  | 'dependency'
  | 'convention'
  | 'decision'
  | 'issue'
  | 'finding'
  | 'test-result'
  | 'build-result'
  | 'task';

export type KnowledgeStatus = 'verified' | 'hypothesis' | 'stale' | 'rejected';

export interface KnowledgeFactDTO {
  id: string;
  projectId: string;
  kind: KnowledgeKind;
  title: string;
  statement: string;
  status: KnowledgeStatus;
  provenance: {
    source: 'analyzer' | 'agent' | 'user' | 'tool';
    analyzer?: string;
    actor?: ActorDTO;
    evidence: string[];
  };
  sourceFiles: Array<{ path: string; hash: string | null }>;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  verifiedAt?: string;
  staleReason?: string;
}

export interface KnowledgeSummaryDTO {
  projectId: string;
  total: number;
  byStatus: Record<KnowledgeStatus, number>;
  byKind: Partial<Record<KnowledgeKind, number>>;
  lastRefreshedAt: string | null;
}

// ───────────────────────────── Routing / orchestration ─────────────────────────────

export type RoutingMode = 'automatic' | 'manual' | 'collaborative';

export interface RoutingPreferences {
  weights: {
    capability: number;
    history: number;
    cost: number;
    latency: number;
    context: number;
  };
  /** When true, remote candidates are excluded regardless of global privacy mode. */
  localOnly: boolean;
  maxCostTier: 'free' | 'low' | 'medium' | 'high' | 'unknown';
}

export interface RoutingFactorScore {
  factor: 'capability' | 'history' | 'cost' | 'latency' | 'context' | 'tools' | 'privacy';
  score: number; // 0..1
  weight: number;
  note: string;
}

export interface RoutingCandidateDTO {
  agentId: string;
  agentName: string;
  runtime: AgentRuntimeKind;
  eligible: boolean;
  excludedBecause?: string[];
  total: number;
  factors: RoutingFactorScore[];
}

export interface RoutingDecisionDTO {
  id: string;
  mode: RoutingMode;
  task: string;
  category: TaskCategory;
  complexity: 'low' | 'medium' | 'high';
  estimatedContextTokens: number;
  primary: string | null;
  reviewer?: string | null;
  candidates: RoutingCandidateDTO[];
  explanation: string;
  createdAt: string;
}

export type RunStatus = 'running' | 'completed' | 'failed' | 'cancelled';

export interface RunCandidateDTO {
  id: string;
  agentId: string;
  agentName: string;
  role: 'solo' | 'implementer' | 'reviewer';
  sessionId?: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  stopReason?: string;
  changeSetIds: string[];
  filesChanged: number;
  linesChanged: number;
  costUsd?: number;
  testsPassed?: boolean | null;
  rating?: number;
  summary?: string;
  workspace: 'project' | 'worktree' | 'proposal-only';
}

export interface RunDTO {
  id: string;
  projectId: string;
  task: string;
  mode: 'parallel' | 'collaborative';
  status: RunStatus;
  createdAt: string;
  routingDecisionId?: string;
  candidates: RunCandidateDTO[];
}

// ───────────────────────────── Updates ─────────────────────────────

export type UpdateStrategy = 'auto' | 'notify-only' | 'disabled';

export interface UpdateStatusDTO {
  channel: UpdateChannel;
  strategy: UpdateStrategy;
  strategyReason: string;
  currentVersion: string;
  state: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  availableVersion?: string;
  releaseNotes?: string;
  releaseDate?: string;
  progress?: { percent: number; bytesPerSecond: number; transferred: number; total: number };
  error?: string;
  lastCheckedAt?: string;
  downloadUrl?: string;
}

export interface ToastDTO {
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
}
