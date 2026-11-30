import type { z } from 'zod';
import type { CapabilityId } from '../../shared/capabilities';
import type { ActorDTO, CommandTargetDTO, ProjectSummary, SettingsDTO } from '../../shared/models';
import type { GitService } from '../git/git';
import type { KnowledgeService } from '../intelligence/knowledge';
import type { ChangeService } from '../ledger/changes';
import type { LedgerService } from '../ledger/ledger';
import type { Guard } from '../permissions/guard';
import type { ProjectIndexStore } from '../projects/indexer';
import type { ProjectWorkspace } from '../projects/workspace';
import type { SkillRegistry } from '../skills/skills';
import type { ToolchainRegistry } from '../toolchain/registry';
import type { DiagnosticsStore } from './diagnostics';

export type ToolCategory = 'project' | 'files' | 'git' | 'navigation' | 'tests' | 'build' | 'changes' | 'metadata' | 'history' | 'knowledge' | 'skills';

export interface ToolContext {
  projectId: string;
  actor: ActorDTO;
  sessionId?: string;
  taskId?: string;
  signal: AbortSignal;
  /** Parallel/evaluation runs: changes are recorded as proposals and never applied. */
  proposalOnly?: boolean;
  /** Isolated workspace (e.g. a git worktree) that replaces the project root for this context. */
  workspaceOverride?: ProjectWorkspace;
}

export interface ToolServices {
  workspace(ctx: ToolContext): Promise<ProjectWorkspace>;
  index(projectId: string): Promise<ProjectIndexStore>;
  project(projectId: string): Promise<ProjectSummary>;
  targets(projectId: string): Promise<CommandTargetDTO[]>;
  settings(): Promise<SettingsDTO>;
  git: GitService;
  toolchain: ToolchainRegistry;
  changes: ChangeService;
  guard: Guard;
  ledger: LedgerService;
  knowledge: KnowledgeService;
  skills: SkillRegistry;
  diagnostics: DiagnosticsStore;
}

export interface ApprovalDescription {
  title: string;
  detail: string;
  diff?: string;
  /** Narrow key for "remember for this session" (e.g. one specific test target). */
  grantKey?: string;
}

/** Records side information the executor writes into the audit ledger. */
export interface ToolAudit {
  files: Set<string>;
  notes: Record<string, unknown>;
}

export interface EngineeringTool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  category: ToolCategory;
  capability: CapabilityId;
  readOnly: boolean;
  /** Toolchain integration ids that must be available (e.g. ['git']). */
  requires: string[];
  input: S;
  /** Input-dependent capability (e.g. reading a sensitive file escalates to project.read.sensitive). */
  capabilityFor?(input: z.infer<S>, ctx: ToolContext, services: ToolServices): Promise<CapabilityId>;
  describe?(input: z.infer<S>, ctx: ToolContext, services: ToolServices): Promise<ApprovalDescription> | ApprovalDescription;
  /** The tool performs its own fine-grained authorization through the Guard. */
  selfAuthorizing?: boolean;
  run(input: z.infer<S>, ctx: ToolContext, services: ToolServices, audit: ToolAudit): Promise<unknown>;
}

export function defineTool<S extends z.ZodObject>(tool: EngineeringTool<S>): EngineeringTool<S> {
  return tool;
}
