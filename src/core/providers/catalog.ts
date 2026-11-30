import type { Locality, ModelInfo, ProviderKind, ProviderKindInfo, TaskCategory } from '../../shared/models';

export const PROVIDER_KINDS: ProviderKindInfo[] = [
  { kind: 'anthropic', label: 'Anthropic (Claude)', requiresApiKey: true, defaultBaseUrl: 'https://api.anthropic.com', locality: 'remote', notes: 'Official Anthropic SDK. Streaming, tool use, adaptive thinking and server-side refusal fallbacks.' },
  { kind: 'openai', label: 'OpenAI', requiresApiKey: true, defaultBaseUrl: 'https://api.openai.com/v1', locality: 'remote', notes: 'Chat Completions API with function calling.' },
  { kind: 'gemini', label: 'Google Gemini', requiresApiKey: true, defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta', locality: 'remote', notes: 'Generative Language API with function calling.' },
  { kind: 'ollama', label: 'Ollama (local)', requiresApiKey: false, defaultBaseUrl: 'http://localhost:11434', locality: 'local', notes: 'Runs models on this machine. Nothing leaves your computer.' },
  { kind: 'openai-compatible', label: 'OpenAI-compatible endpoint', requiresApiKey: false, locality: 'remote', notes: 'LM Studio, vLLM, llama.cpp server, OpenRouter, Azure-style gateways. Local if the URL points to this machine.' },
];

interface KnownModel {
  id: string;
  displayName: string;
  contextWindow: number;
  maxOutputTokens: number;
  inputCostPerMTok?: number;
  outputCostPerMTok?: number;
  supportsVision: boolean;
  strengths?: TaskCategory[];
}

/**
 * Pricing and limits for well-known models (USD per million tokens). Used for cost-aware routing;
 * models not listed here are still usable, they simply carry no cost estimate.
 * Strength tags are neutral starting points that the router outweighs with measured history.
 */
const KNOWN: Partial<Record<ProviderKind, KnownModel[]>> = {
  anthropic: [
    { id: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', contextWindow: 1_000_000, maxOutputTokens: 128_000, inputCostPerMTok: 4, outputCostPerMTok: 20, supportsVision: true },
    { id: 'claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5', contextWindow: 1_000_000, maxOutputTokens: 128_000, inputCostPerMTok: 2, outputCostPerMTok: 10, supportsVision: true },
    { id: 'claude-haiku-5-5', displayName: 'Claude Haiku 5.5', contextWindow: 1_000_000, maxOutputTokens: 128_000, inputCostPerMTok: 0.1, outputCostPerMTok: 0.5, supportsVision: true },
    { id: 'claude-fable-5-2', displayName: 'Claude Fable 5.2', contextWindow: 1_000_000, maxOutputTokens: 128_000, inputCostPerMTok: 8, outputCostPerMTok: 40, supportsVision: true },
  ],
};

export const DEFAULT_MODEL: Partial<Record<ProviderKind, string>> = {
  anthropic: 'claude-opus-5-5',
};

export function knownModel(kind: ProviderKind, id: string): KnownModel | undefined {
  return KNOWN[kind]?.find((m) => m.id === id);
}

export function catalogModels(kind: ProviderKind, providerId: string, locality: Locality): ModelInfo[] {
  return (KNOWN[kind] ?? []).map((m) => toModelInfo(kind, providerId, locality, m.id, m.displayName));
}

export function toModelInfo(kind: ProviderKind, providerId: string, locality: Locality, id: string, displayName?: string, live?: { contextWindow?: number; maxOutputTokens?: number }): ModelInfo {
  const k = knownModel(kind, id);
  return {
    id,
    providerId,
    displayName: displayName ?? k?.displayName ?? id,
    contextWindow: live?.contextWindow ?? k?.contextWindow ?? (locality === 'local' ? 8_192 : 128_000),
    maxOutputTokens: live?.maxOutputTokens ?? k?.maxOutputTokens ?? 8_192,
    supportsTools: true,
    supportsVision: k?.supportsVision ?? false,
    ...(k?.inputCostPerMTok !== undefined ? { inputCostPerMTok: k.inputCostPerMTok } : {}),
    ...(k?.outputCostPerMTok !== undefined ? { outputCostPerMTok: k.outputCostPerMTok } : {}),
    locality,
    ...(k?.strengths ? { strengths: k.strengths } : {}),
  };
}

export function isLocalUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}

export function localityFor(kind: ProviderKind, baseUrl?: string): Locality {
  if (kind === 'ollama') return isLocalUrl(baseUrl ?? 'http://localhost:11434') ? 'local' : 'remote';
  if (kind === 'openai-compatible') return isLocalUrl(baseUrl) ? 'local' : 'remote';
  return 'remote';
}
