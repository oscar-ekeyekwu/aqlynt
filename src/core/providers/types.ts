import type { Locality, ModelInfo, ProviderKind } from '../../shared/models';

export interface ChatTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type ChatBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: ChatBlock[];
  /**
   * Provider-native content of an assistant turn (e.g. Anthropic blocks including thinking blocks),
   * replayed verbatim to the same provider so reasoning state is preserved.
   */
  native?: { providerKind: ProviderKind; content: unknown };
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ChatRequest {
  model: string;
  system: string;
  messages: ChatMessage[];
  tools: ChatTool[];
  maxTokens?: number;
  effort?: Effort;
}

export type ChatEvent = { type: 'text_delta'; text: string } | { type: 'thinking_delta'; text: string };

export type ChatStopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'pause_turn' | 'other';

export interface ChatTurnResult {
  content: ChatBlock[];
  native?: ChatMessage['native'];
  stopReason: ChatStopReason;
  usage: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number };
  /** tool_use ids whose inputs could not be parsed as JSON. */
  invalidToolInputs?: string[];
  /** Model that actually served the turn (may differ when a server-side fallback ran). */
  servedBy?: string;
}

/**
 * Foundation model provider. Deliberately separate from agent runtimes: a provider knows how to
 * run one model turn; the Aqlynt-native agent runtime owns the loop, tools and approvals.
 */
export interface ModelProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly locality: Locality;
  listModels(): Promise<ModelInfo[]>;
  turn(req: ChatRequest, onEvent: (e: ChatEvent) => void, signal: AbortSignal): Promise<ChatTurnResult>;
}

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  apiKey?: string;
}
