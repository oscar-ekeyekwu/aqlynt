import { join } from 'node:path';
import { z } from 'zod';
import type { ModelInfo, ProviderDTO, ProviderKind, ProviderSaveInput } from '../../shared/models';
import type { SecretStore } from '../secrets/secret-store';
import { TypedEmitter } from '../util/emitter';
import { AqlyntError, ErrorCodes, toErrorMessage } from '../util/errors';
import { newId, nowIso } from '../util/ids';
import { JsonStore } from '../util/json-store';
import { AnthropicProvider } from './anthropic';
import { DEFAULT_MODEL, PROVIDER_KINDS, catalogModels, localityFor } from './catalog';
import { GeminiProvider } from './gemini';
import { OpenAiCompatibleProvider } from './openai-compatible';
import type { ModelProvider, ProviderConfig } from './types';

const modelSchema = z.object({
  id: z.string(),
  providerId: z.string(),
  displayName: z.string(),
  contextWindow: z.number(),
  maxOutputTokens: z.number(),
  supportsTools: z.boolean(),
  supportsVision: z.boolean(),
  inputCostPerMTok: z.number().optional(),
  outputCostPerMTok: z.number().optional(),
  locality: z.enum(['local', 'remote']),
  strengths: z.array(z.string()).optional(),
});

const recordSchema = z.object({
  id: z.string(),
  kind: z.enum(['anthropic', 'openai', 'openai-compatible', 'ollama', 'gemini']),
  name: z.string(),
  baseUrl: z.string().optional(),
  enabled: z.boolean(),
  defaultModel: z.string().optional(),
  models: z.array(modelSchema),
  lastTest: z.object({ ok: z.boolean(), message: z.string(), at: z.string() }).optional(),
});
type ProviderRecord = z.infer<typeof recordSchema>;

export type ProviderFactory = (cfg: ProviderConfig) => ModelProvider;

export const defaultProviderFactory: ProviderFactory = (cfg) => {
  switch (cfg.kind) {
    case 'anthropic':
      return new AnthropicProvider(cfg);
    case 'gemini':
      return new GeminiProvider(cfg);
    case 'openai':
    case 'openai-compatible':
    case 'ollama':
      return new OpenAiCompatibleProvider(cfg);
  }
};

/**
 * Configured model providers. Non-secret configuration lives in providers.json; API keys live
 * only in the OS-encrypted secret store and are resolved in the main process on demand.
 */
export class ProviderRegistry {
  private readonly store: JsonStore<{ providers: ProviderRecord[] }>;
  readonly events = new TypedEmitter<{ changed: void }>();

  constructor(
    dataDir: string,
    private readonly secrets: SecretStore,
    private readonly factory: ProviderFactory = defaultProviderFactory,
  ) {
    this.store = new JsonStore(join(dataDir, 'providers.json'), z.object({ providers: z.array(recordSchema) }), () => ({ providers: [] }));
  }

  static secretKey(id: string): string {
    return `provider:${id}:apiKey`;
  }

  private async toDto(r: ProviderRecord): Promise<ProviderDTO> {
    return {
      id: r.id,
      kind: r.kind,
      name: r.name,
      ...(r.baseUrl ? { baseUrl: r.baseUrl } : {}),
      enabled: r.enabled,
      hasCredential: await this.secrets.has(ProviderRegistry.secretKey(r.id)),
      locality: localityFor(r.kind, r.baseUrl),
      ...(r.defaultModel ? { defaultModel: r.defaultModel } : {}),
      models: r.models as ModelInfo[],
      ...(r.lastTest ? { lastTest: r.lastTest } : {}),
    };
  }

  catalog() {
    return PROVIDER_KINDS;
  }

  async list(): Promise<ProviderDTO[]> {
    return Promise.all((await this.store.get()).providers.map((r) => this.toDto(r)));
  }

  async get(id: string): Promise<ProviderDTO> {
    const r = (await this.store.get()).providers.find((p) => p.id === id);
    if (!r) throw new AqlyntError(ErrorCodes.NotFound, `Unknown provider: ${id}`);
    return this.toDto(r);
  }

  async save(input: ProviderSaveInput): Promise<ProviderDTO> {
    const id = input.id ?? newId('prov');
    const kindInfo = PROVIDER_KINDS.find((k) => k.kind === input.kind)!;
    if (input.apiKey !== undefined && input.apiKey !== '') await this.secrets.set(ProviderRegistry.secretKey(id), input.apiKey.trim());
    const doc = await this.store.update((d) => {
      const existing = d.providers.find((p) => p.id === id);
      const locality = localityFor(input.kind, input.baseUrl);
      const rec: ProviderRecord = {
        id,
        kind: input.kind,
        name: input.name,
        ...(input.baseUrl ? { baseUrl: input.baseUrl } : kindInfo.defaultBaseUrl && input.kind === 'ollama' ? { baseUrl: kindInfo.defaultBaseUrl } : {}),
        enabled: input.enabled,
        ...((input.defaultModel ?? DEFAULT_MODEL[input.kind]) ? { defaultModel: input.defaultModel ?? DEFAULT_MODEL[input.kind]! } : {}),
        models: existing?.models.length ? existing.models : catalogModels(input.kind, id, locality),
        ...(existing?.lastTest ? { lastTest: existing.lastTest } : {}),
      };
      if (existing) Object.assign(existing, rec);
      else d.providers.push(rec);
    });
    this.events.emit('changed', undefined);
    return this.toDto(doc.providers.find((p) => p.id === id)!);
  }

  async remove(id: string): Promise<void> {
    await this.store.update((d) => {
      d.providers = d.providers.filter((p) => p.id !== id);
    });
    await this.secrets.delete(ProviderRegistry.secretKey(id));
    this.events.emit('changed', undefined);
  }

  /** Instantiate a provider client (main process only — resolves the API key from the secret store). */
  async instance(id: string): Promise<ModelProvider> {
    const r = (await this.store.get()).providers.find((p) => p.id === id);
    if (!r) throw new AqlyntError(ErrorCodes.NotFound, `Unknown provider: ${id}`);
    if (!r.enabled) throw new AqlyntError(ErrorCodes.Unavailable, `Provider ${r.name} is disabled.`);
    const apiKey = await this.secrets.get(ProviderRegistry.secretKey(id));
    return this.factory({ id: r.id, kind: r.kind as ProviderKind, name: r.name, ...(r.baseUrl ? { baseUrl: r.baseUrl } : {}), ...(apiKey ? { apiKey } : {}) });
  }

  async credential(id: string): Promise<string | undefined> {
    return this.secrets.get(ProviderRegistry.secretKey(id));
  }

  async test(id: string): Promise<{ ok: boolean; message: string; models?: ModelInfo[] }> {
    let result: { ok: boolean; message: string; models?: ModelInfo[] };
    try {
      const p = await this.instance(id);
      const models = await p.listModels();
      result = { ok: true, message: `Connected. ${models.length} models available.`, models };
      await this.store.update((d) => {
        const r = d.providers.find((x) => x.id === id);
        if (r && models.length) r.models = models;
      });
    } catch (err) {
      result = { ok: false, message: toErrorMessage(err) };
    }
    await this.store.update((d) => {
      const r = d.providers.find((x) => x.id === id);
      if (r) r.lastTest = { ok: result.ok, message: result.message.slice(0, 500), at: nowIso() };
    });
    this.events.emit('changed', undefined);
    return result;
  }

  async models(id: string): Promise<ModelInfo[]> {
    return (await this.get(id)).models;
  }
}
