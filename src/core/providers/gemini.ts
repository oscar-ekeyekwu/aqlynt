import type { ModelInfo } from '../../shared/models';
import { newId } from '../util/ids';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { toModelInfo } from './catalog';
import { httpError, readSse } from './sse';
import type { ChatBlock, ChatEvent, ChatMessage, ChatRequest, ChatStopReason, ChatTurnResult, ModelProvider, ProviderConfig } from './types';

interface GeminiPart {
  text?: string;
  thought?: boolean;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
}

/** Gemini accepts an OpenAPI-style schema subset; strip JSON-Schema keywords it rejects. */
function sanitizeSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(sanitizeSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k === '$schema' || k === 'additionalProperties' || k === '$ref' || k === '$defs' || k === 'const') continue;
    out[k] = sanitizeSchema(v);
  }
  return out;
}

function toGemini(messages: ChatMessage[]): Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> {
  const names = new Map<string, string>();
  return messages.map((m) => {
    const parts: GeminiPart[] = [];
    for (const b of m.content) {
      if (b.type === 'text' && b.text) parts.push({ text: b.text });
      if (b.type === 'tool_use') {
        names.set(b.id, b.name);
        parts.push({ functionCall: { name: b.name, args: (b.input ?? {}) as Record<string, unknown> } });
      }
      if (b.type === 'tool_result') {
        let response: Record<string, unknown>;
        try {
          const parsed = JSON.parse(b.content) as unknown;
          response = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { result: parsed };
        } catch {
          response = { result: b.content };
        }
        if (b.isError) response = { error: response };
        parts.push({ functionResponse: { name: names.get(b.toolUseId) ?? 'tool', response } });
      }
    }
    return { role: m.role === 'assistant' ? 'model' : 'user', parts: parts.length ? parts : [{ text: '' }] };
  });
}

function mapFinish(reason: string | undefined, hasCalls: boolean): ChatStopReason {
  if (hasCalls) return 'tool_use';
  switch (reason) {
    case 'MAX_TOKENS':
      return 'max_tokens';
    case 'SAFETY':
    case 'PROHIBITED_CONTENT':
    case 'BLOCKLIST':
      return 'refusal';
    default:
      return 'end_turn';
  }
}

/** Google Gemini (Generative Language API, REST + SSE streaming, function calling). */
export class GeminiProvider implements ModelProvider {
  readonly kind = 'gemini' as const;
  readonly locality = 'remote' as const;
  readonly id: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(cfg: ProviderConfig) {
    if (!cfg.apiKey) throw new AqlyntError(ErrorCodes.InvalidInput, 'Gemini requires an API key.');
    this.id = cfg.id;
    this.apiKey = cfg.apiKey;
    this.baseUrl = (cfg.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  }

  private headers(): Record<string, string> {
    return { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey };
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await fetch(`${this.baseUrl}/models?pageSize=200`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new AqlyntError(ErrorCodes.ProviderError, (await httpError(res, 'gemini')).message);
    const body = (await res.json()) as { models?: Array<{ name: string; displayName?: string; inputTokenLimit?: number; outputTokenLimit?: number; supportedGenerationMethods?: string[] }> };
    return (body.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) =>
        toModelInfo('gemini', this.id, 'remote', m.name.replace(/^models\//, ''), m.displayName, {
          ...(m.inputTokenLimit ? { contextWindow: m.inputTokenLimit } : {}),
          ...(m.outputTokenLimit ? { maxOutputTokens: m.outputTokenLimit } : {}),
        }),
      );
  }

  async turn(req: ChatRequest, onEvent: (e: ChatEvent) => void, signal: AbortSignal): Promise<ChatTurnResult> {
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: toGemini(req.messages),
      ...(req.tools.length
        ? { tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: sanitizeSchema(t.inputSchema) })) }] }
        : {}),
      generationConfig: { maxOutputTokens: req.maxTokens ?? 8_192 },
    };
    const url = `${this.baseUrl}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`;
    const res = await fetch(url, { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal });
    if (!res.ok || !res.body) throw new AqlyntError(ErrorCodes.ProviderError, (await httpError(res, 'gemini')).message);

    let text = '';
    let finish: string | undefined;
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const usage: ChatTurnResult['usage'] = {};
    for await (const data of readSse(res.body, signal)) {
      let chunk: {
        candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        promptFeedback?: { blockReason?: string };
      };
      try {
        chunk = JSON.parse(data) as typeof chunk;
      } catch {
        continue;
      }
      if (chunk.promptFeedback?.blockReason) finish = 'SAFETY';
      if (chunk.usageMetadata) {
        if (chunk.usageMetadata.promptTokenCount !== undefined) usage.inputTokens = chunk.usageMetadata.promptTokenCount;
        if (chunk.usageMetadata.candidatesTokenCount !== undefined) usage.outputTokens = chunk.usageMetadata.candidatesTokenCount;
      }
      const cand = chunk.candidates?.[0];
      for (const part of cand?.content?.parts ?? []) {
        if (part.text) {
          if (part.thought) onEvent({ type: 'thinking_delta', text: part.text });
          else {
            text += part.text;
            onEvent({ type: 'text_delta', text: part.text });
          }
        }
        if (part.functionCall) calls.push({ name: part.functionCall.name, args: part.functionCall.args ?? {} });
      }
      if (cand?.finishReason) finish = cand.finishReason;
    }
    const content: ChatBlock[] = [];
    if (text) content.push({ type: 'text', text });
    for (const c of calls) content.push({ type: 'tool_use', id: newId('call'), name: c.name, input: c.args });
    return { content, stopReason: mapFinish(finish, calls.length > 0), usage };
  }
}
