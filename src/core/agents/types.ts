import type { AgentDTO, AgentRuntimeKind, SessionEventDTO } from '../../shared/models';
import type { ProjectWorkspace } from '../projects/workspace';

/** Static description of an agent (everything in AgentDTO except live status). */
export type AgentDescriptor = Omit<AgentDTO, 'status'> & {
  /** Alternative launch specs tried when the primary command is not installed (e.g. via npx). */
  fallbackLaunches?: NonNullable<AgentDTO['launch']>[];
};

export interface SessionBinding {
  sessionId: string;
  projectId: string;
  agentId: string;
  agentName: string;
  taskId?: string;
  workspace: ProjectWorkspace;
  /** True when the session runs in an isolated worktree (writes go there directly). */
  isolated: boolean;
  /** Proposal-only: file writes become pending change proposals. */
  proposalOnly: boolean;
}

export interface TurnResult {
  stopReason: string;
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number };
}

/**
 * A live conversation with an agent, independent of how the agent is executed
 * (external ACP process, Claude Code CLI, or Aqlynt-native loop over a model provider).
 */
export interface AgentSession {
  readonly runtime: AgentRuntimeKind;
  readonly modes?: { current: string; available: Array<{ id: string; name: string; description?: string }> };
  prompt(text: string, signal: AbortSignal): Promise<TurnResult>;
  cancel(): Promise<void>;
  setMode?(modeId: string): Promise<void>;
  dispose(): Promise<void>;
}

export type SessionEventSink = (event: SessionEventDTO) => void;
