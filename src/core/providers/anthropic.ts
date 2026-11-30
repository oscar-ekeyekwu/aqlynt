import Anthropic from '@anthropic-ai/sdk';
import type { ModelInfo } from '../../shared/models';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { catalogModels, toModelInfo } from './catalog';
import type { ChatBlock, ChatEvent, ChatMessage, ChatRequest, ChatStopReason, ChatTurnResult, ModelProvider, ProviderConfig } from './types';

type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type BetaToolUnion = Anthropic.Beta.Messages.BetaToolUnion;

/** Models that accept server-side refusal fallbacks (`fallbacks: "default"`). */
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MAX_JSON_RETRIES = 2;

function toAnthropicMessages(messages: ChatMessage[]): BetaMessageParam[] {
  return messages.map((m): BetaMessageParam => {
    if (m.role === 'assistant' && m.native?.providerKind === 'anthropic') {
      // Replay the provider's own content verbatim (keeps thinking blocks valid for preserved reasoning).
      return { role: 'assistant', content: m.native.content as BetaContentBlockParam[] };
    }
    const content: BetaContentBlockParam[] = m.content.map((b): BetaContentBlockParam => {
      switch (b.type) {
        case 'text':
          return { type: 'text', text: b.text };
        case 'tool_use':
          return { type: 'tool_use', id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> };
        case 'tool_result':
          return { type: 'tool_result', tool_use_id: b.toolUseId, content: b.content, ...(b.isError ? { is_error: true } : {}) };
      }
    });
    return { role: m.role, content };
  });
}

function mapStop(reason: string | null | undefined): ChatStopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end_turn';
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    case 'pause_turn':
      return 'pause_turn';
    default:
      return 'other';
  }
}

/**
 * Anthropic provider built on the official SDK.
 *  - Streams every turn (`beta.messages.stream` + `finalMessage()`), max_tokens 64k by default.
 *  - Client tools use eager input streaming; the executor validates every input against its schema.
 *  - Adaptive thinking with summarized display; explicit effort (default "high" for agentic coding).
 *  - Server-side refusal fallbacks (`fallbacks: "default"`) on models that support them.
 *  - Assistant turns are returned with their native blocks so they can be replayed unchanged.
 */
export class AnthropicProvider implements ModelProvider {
  readonly kind = 'anthropic' as const;
  readonly locality = 'remote' as const;
  readonly id: string;
  private readonly client: Anthropic;
  private readonly customBaseUrl: boolean;

  constructor(cfg: ProviderConfig) {
    if (!cfg.apiKey) throw new AqlyntError(ErrorCodes.InvalidInput, 'Anthropic requires an API key.');
    this.id = cfg.id;
    this.customBaseUrl = !!cfg.baseUrl && !/^https:\/\/api\.anthropic\.com\/?$/.test(cfg.baseUrl);
    this.client = new Anthropic({ apiKey: cfg.apiKey, ...(cfg.baseUrl ? { baseURL: cfg.baseUrl } : {}), maxRetries: 2 });
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const out: ModelInfo[] = [];
      for await (const m of this.client.models.list()) {
        const live = m as unknown as { max_input_tokens?: number; max_tokens?: number };
        out.push(
          toModelInfo('anthropic', this.id, 'remote', m.id, m.display_name, {
            ...(live.max_input_tokens ? { contextWindow: live.max_input_tokens } : {}),
            ...(live.max_tokens ? { maxOutputTokens: live.max_tokens } : {}),
          }),
        );
        if (out.length > 200) break;
      }
      return out.length ? out : catalogModels('anthropic', this.id, 'remote');
    } catch (err) {
      throw this.wrap(err);
    }
  }

  private wrap(err: unknown): AqlyntError {
    if (err instanceof Anthropic.AuthenticationError) return new AqlyntError(ErrorCodes.ProviderError, 'Anthropic rejected the API key (401).');
    if (err instanceof Anthropic.PermissionDeniedError) return new AqlyntError(ErrorCodes.ProviderError, `Anthropic denied access: ${err.message}`);
    if (err instanceof Anthropic.NotFoundError) return new AqlyntError(ErrorCodes.ProviderError, `Anthropic: not found (check the model id): ${err.message}`);
    if (err instanceof Anthropic.RateLimitError) return new AqlyntError(ErrorCodes.ProviderError, 'Anthropic rate limit reached; try again shortly.');
    if (err instanceof Anthropic.BadRequestError) return new AqlyntError(ErrorCodes.ProviderError, `Anthropic rejected the request: ${err.message}`);
    if (err instanceof Anthropic.APIError) return new AqlyntError(ErrorCodes.ProviderError, `Anthropic API error ${err.status ?? ''}: ${err.message}`);
    return new AqlyntError(ErrorCodes.ProviderError, (err as Error).message ?? String(err));
  }

  async turn(req: ChatRequest, onEvent: (e: ChatEvent) => void, signal: AbortSignal): Promise<ChatTurnResult> {
    const tools: BetaToolUnion[] = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
      // Eager input streaming is off behind custom gateways, which may reject the field.
      ...(this.customBaseUrl ? {} : { eager_input_streaming: true }),
    }));
    const useFallbacks = FALLBACK_MODELS.has(req.model) && !this.customBaseUrl;

    for (let attempt = 0; ; attempt++) {
      try {
        const stream = this.client.beta.messages.stream(
          {
            model: req.model,
            max_tokens: req.maxTokens ?? 64_000,
            system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
            messages: toAnthropicMessages(req.messages),
            ...(tools.length ? { tools } : {}),
            thinking: { type: 'adaptive', display: 'summarized' },
            output_config: { effort: req.effort ?? 'high' },
            ...(useFallbacks ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
          },
          { signal },
        );
        stream.on('text', (delta: string) => onEvent({ type: 'text_delta', text: delta }));
        stream.on('streamEvent', (event) => {
          if (event.type === 'content_block_delta' && event.delta.type === 'thinking_delta') {
            onEvent({ type: 'thinking_delta', text: event.delta.thinking });
          }
        });
        const message = await stream.finalMessage();

        const content: ChatBlock[] = [];
        for (const block of message.content) {
          if (block.type === 'text') content.push({ type: 'text', text: block.text });
          else if (block.type === 'tool_use') content.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input });
        }
        const usage = message.usage as unknown as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null };
        return {
          content,
          native: { providerKind: 'anthropic', content: message.content },
          stopReason: mapStop(message.stop_reason),
          usage: {
            ...(usage.input_tokens !== undefined ? { inputTokens: usage.input_tokens } : {}),
            ...(usage.output_tokens !== undefined ? { outputTokens: usage.output_tokens } : {}),
            ...(usage.cache_read_input_tokens ? { cacheReadTokens: usage.cache_read_input_tokens } : {}),
          },
          servedBy: message.model,
        };
      } catch (err) {
        if (signal.aborted) throw new AqlyntError(ErrorCodes.Timeout, 'Cancelled');
        // Typed API errors are never retried here (the SDK already retried 429/5xx).
        // Unparseable eager tool input or a dropped stream is re-issued a bounded number of times.
        if (err instanceof Anthropic.APIError || attempt >= MAX_JSON_RETRIES) throw this.wrap(err);
      }
    }
  }
}
