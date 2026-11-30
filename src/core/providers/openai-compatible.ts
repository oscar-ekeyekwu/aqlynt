import type { Locality, ModelInfo, ProviderKind } from '../../shared/models';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { localityFor, toModelInfo } from './catalog';
import { httpError, readSse } from './sse';
import type { ChatBlock, ChatEvent, ChatMessage, ChatRequest, ChatStopReason, ChatTurnResult, ModelProvider, ProviderConfig } from './types';

interface OaiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
}

function toOpenAi(system: string, messages: ChatMessage[]): OaiMessage[] {
  const out: OaiMessage[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const text = m.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
      const calls = m.content.filter((b): b is Extract<ChatBlock, { type: 'tool_use' }> => b.type === 'tool_use');
      out.push({
        role: 'assistant',
        content: text || null,
        ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) } : {}),
      });
    } else {
      const text = m.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('\n');
      for (const b of m.content) {
        if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.toolUseId, content: b.isError ? `ERROR: ${b.content}` : b.content });
      }
      if (text) out.push({ role: 'user', content: text });
    }
  }
  return out;
}

function mapFinish(reason: string | null | undefined): ChatStopReason {
  switch (reason) {
    case 'stop':
      return 'end_turn';
    case 'tool_calls':
    case 'function_call':
      return 'tool_use';
    case 'length':
      return 'max_tokens';
    case 'content_filter':
      return 'refusal';
    default:
      return 'end_turn';
  }
}

/**
 * Chat Completions adapter for OpenAI and OpenAI-compatible servers (Ollama, LM Studio, vLLM,
 * llama.cpp, OpenRouter, gateways). Streams via SSE and assembles tool calls from deltas.
 */
export class OpenAiCompatibleProvider implements ModelProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly locality: Locality;
  private readonly baseUrl: string;
  private readonly apiKey?: string;

  constructor(cfg: ProviderConfig) {
    this.id = cfg.id;
    this.kind = cfg.kind;
    const defaults: Partial<Record<ProviderKind, string>> = { openai: 'https://api.openai.com/v1', ollama: 'http://localhost:11434/v1' };
    let base = cfg.baseUrl ?? defaults[cfg.kind];
    if (!base) throw new AqlyntError(ErrorCodes.InvalidInput, 'A base URL is required for OpenAI-compatible providers.');
    base = base.replace(/\/+$/, '');
    if (cfg.kind === 'ollama' && !/\/v1$/.test(base)) base = `${base}/v1`;
    this.baseUrl = base;
    if (cfg.apiKey) this.apiKey = cfg.apiKey;
    this.locality = localityFor(cfg.kind, cfg.baseUrl);
    if (cfg.kind === 'openai' && !cfg.apiKey) throw new AqlyntError(ErrorCodes.InvalidInput, 'OpenAI requires an API key.');
  }

  private headers(): Record<string, string> {
    return { 'content-type': 'application/json', ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) };
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await fetch(`${this.baseUrl}/models`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new AqlyntError(ErrorCodes.ProviderError, (await httpError(res, this.kind)).message);
    const body = (await res.json()) as { data?: Array<{ id: string; context_length?: number }> };
    return (body.data ?? [])
      .filter((m) => this.kind !== 'openai' || /^(gpt|o\d|chatgpt|codex)/i.test(m.id))
      .slice(0, 300)
      .map((m) => toModelInfo(this.kind, this.id, this.locality, m.id, undefined, m.context_length ? { contextWindow: m.context_length } : undefined));
  }

  async turn(req: ChatRequest, onEvent: (e: ChatEvent) => void, signal: AbortSignal): Promise<ChatTurnResult> {
    const body: Record<string, unknown> = {
      model: req.model,
      stream: true,
      messages: toOpenAi(req.system, req.messages),
      ...(req.tools.length
        ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })) }
        : {}),
    };
    if (this.kind === 'openai') {
      body.max_completion_tokens = req.maxTokens ?? 16_000;
      body.stream_options = { include_usage: true };
    } else {
      body.max_tokens = req.maxTokens ?? 8_192;
    }
    const res = await fetch(`${this.baseUrl}/chat/completions`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal });
    if (!res.ok || !res.body) throw new AqlyntError(ErrorCodes.ProviderError, (await httpError(res, this.kind)).message);

    let text = '';
    let finish: string | null = null;
    const calls = new Map<number, { id: string; name: string; args: string }>();
    const usage: ChatTurnResult['usage'] = {};
    for await (const data of readSse(res.body, signal)) {
      if (data === '[DONE]') break;
      let chunk: {
        choices?: Array<{ delta?: { content?: string | null; reasoning_content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> }; finish_reason?: string | null }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      try {
        chunk = JSON.parse(data) as typeof chunk;
      } catch {
        continue;
      }
      if (chunk.usage) {
        if (chunk.usage.prompt_tokens !== undefined) usage.inputTokens = chunk.usage.prompt_tokens;
        if (chunk.usage.completion_tokens !== undefined) usage.outputTokens = chunk.usage.completion_tokens;
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const d = choice.delta;
      if (d?.content) {
        text += d.content;
        onEvent({ type: 'text_delta', text: d.content });
      }
      if (d?.reasoning_content) onEvent({ type: 'thinking_delta', text: d.reasoning_content });
      for (const tc of d?.tool_calls ?? []) {
        const cur = calls.get(tc.index) ?? { id: tc.id ?? `call_${tc.index}`, name: '', args: '' };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        calls.set(tc.index, cur);
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    }

    const content: ChatBlock[] = [];
    if (text) content.push({ type: 'text', text });
    const invalid: string[] = [];
    for (const c of [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)) {
      let input: unknown = {};
      try {
        input = c.args.trim() ? JSON.parse(c.args) : {};
      } catch {
        invalid.push(c.id);
        input = { INVALID_JSON: c.args };
      }
      content.push({ type: 'tool_use', id: c.id, name: c.name, input });
    }
    const stopReason = calls.size && finish !== 'length' ? 'tool_use' : mapFinish(finish);
    return { content, stopReason, usage, ...(invalid.length ? { invalidToolInputs: invalid } : {}) };
  }
}
