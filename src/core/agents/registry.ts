import { join } from 'node:path';
import { z } from 'zod';
import type { AgentCapabilityProfile, AgentDTO, AgentLaunchSpec, AgentRuntimeKind, AgentSaveInput, NegotiatedCapabilities } from '../../shared/models';
import { which } from '../exec/which';
import type { ProviderRegistry } from '../providers/registry';
import { TypedEmitter } from '../util/emitter';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { newId, nowIso } from '../util/ids';
import { JsonStore } from '../util/json-store';
import { BUILTIN_AGENTS } from './catalog';
import { claudeCodeArgsProblem } from './claude-code-runtime';
import type { AgentDescriptor } from './types';

const ID_PREFIX: Record<AgentRuntimeKind, string> = { acp: 'acp', native: 'nat', 'claude-code': 'cc' };

const launchSchema = z.object({
  command: z.string(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()).optional(),
  credentialEnv: z.array(z.object({ envVar: z.string(), providerId: z.string() })).optional(),
});
const profileSchema = z.object({
  strengths: z.array(z.string()),
  canEditFiles: z.boolean(),
  canRunCommands: z.boolean(),
  supportsMcp: z.boolean(),
  contextWindow: z.number().optional(),
  locality: z.enum(['local', 'remote']),
  costTier: z.enum(['free', 'low', 'medium', 'high', 'unknown']),
});
const customSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  runtime: z.enum(['acp', 'native', 'claude-code']),
  enabled: z.boolean(),
  launch: launchSchema.optional(),
  native: z.object({ providerId: z.string(), model: z.string() }).optional(),
  profile: profileSchema,
});
const docSchema = z.object({
  overrides: z.record(z.string(), z.object({ enabled: z.boolean().optional(), launch: launchSchema.optional(), profile: profileSchema.partial().optional() })),
  custom: z.array(customSchema),
  negotiated: z.record(z.string(), z.any()),
});
type Doc = z.infer<typeof docSchema>;

interface Probe {
  availability: AgentDTO['status']['availability'];
  detail?: string;
  resolvedCommand?: string;
  resolvedLaunch?: AgentLaunchSpec;
  at: string;
}

const DEFAULT_NATIVE_PROFILE = (locality: 'local' | 'remote', contextWindow?: number): AgentCapabilityProfile => ({
  strengths: ['general'],
  canEditFiles: true,
  canRunCommands: true,
  supportsMcp: false,
  ...(contextWindow ? { contextWindow } : {}),
  locality,
  costTier: locality === 'local' ? 'free' : 'unknown',
});

/**
 * Unified agent registry: built-in ACP agents, user-defined ACP agents and Aqlynt-native agents
 * (one per configured provider, plus user-defined ones). Availability is probed independently so
 * a missing agent never affects the others.
 */
export class AgentRegistry {
  private readonly store: JsonStore<Doc>;
  private readonly probes = new Map<string, Probe>();
  readonly events = new TypedEmitter<{ changed: void }>();

  constructor(
    dataDir: string,
    private readonly providers: ProviderRegistry,
    private readonly activeSessions: (agentId: string) => number,
  ) {
    this.store = new JsonStore(join(dataDir, 'agents.json'), docSchema, () => ({ overrides: {}, custom: [], negotiated: {} }));
  }

  private async descriptors(): Promise<AgentDescriptor[]> {
    const doc = await this.store.get();
    const builtins = BUILTIN_AGENTS.map((b): AgentDescriptor => {
      const o = doc.overrides[b.id];
      return {
        ...b,
        enabled: o?.enabled ?? b.enabled,
        ...(o?.launch ? { launch: o.launch, fallbackLaunches: [] } : {}),
        profile: { ...b.profile, ...(o?.profile as Partial<AgentCapabilityProfile> | undefined) },
      };
    });
    const providerAgents: AgentDescriptor[] = [];
    for (const p of await this.providers.list()) {
      const model = p.defaultModel ?? p.models[0]?.id;
      if (!model) continue;
      const id = `native:${p.id}`;
      const o = doc.overrides[id];
      const m = p.models.find((x) => x.id === model);
      providerAgents.push({
        id,
        name: `AQLYNT Native · ${p.name} (${m?.displayName ?? model})`,
        description: `AQLYNT's own agent loop driving ${m?.displayName ?? model} through the ${p.name} provider. Every tool call goes through AQLYNT's permissions and audit ledger.`,
        runtime: 'native',
        source: 'builtin',
        enabled: (o?.enabled ?? true) && p.enabled,
        native: { providerId: p.id, model },
        profile: { ...DEFAULT_NATIVE_PROFILE(p.locality, m?.contextWindow), costTier: costTierFor(m?.inputCostPerMTok, p.locality), ...(o?.profile as Partial<AgentCapabilityProfile> | undefined) },
      });
    }
    const custom = doc.custom.map((c): AgentDescriptor => ({ ...c, source: 'user', profile: c.profile as AgentCapabilityProfile }));
    return [...builtins, ...providerAgents, ...custom];
  }

  async get(id: string): Promise<AgentDescriptor> {
    const d = (await this.descriptors()).find((a) => a.id === id);
    if (!d) throw new AqlyntError(ErrorCodes.NotFound, `Unknown agent: ${id}`);
    return d;
  }

  private async probeOne(d: AgentDescriptor): Promise<Probe> {
    const at = nowIso();
    if (!d.enabled) return { availability: 'disabled', at };
    if (d.runtime === 'native') {
      if (!d.native) return { availability: 'misconfigured', detail: 'No provider/model configured', at };
      try {
        const p = await this.providers.get(d.native.providerId);
        if (!p.enabled) return { availability: 'disabled', detail: 'Provider disabled', at };
        const kind = this.providers.catalog().find((k) => k.kind === p.kind);
        if (kind?.requiresApiKey && !p.hasCredential) return { availability: 'misconfigured', detail: 'Provider has no API key', at };
        return { availability: 'available', at };
      } catch {
        return { availability: 'misconfigured', detail: 'Provider not found', at };
      }
    }
    for (const launch of [d.launch, ...(d.fallbackLaunches ?? [])].filter((l): l is AgentLaunchSpec => !!l)) {
      const resolved = await which(launch.command);
      if (resolved) {
        return {
          availability: 'available',
          resolvedCommand: resolved,
          resolvedLaunch: launch,
          ...(launch !== d.launch ? { detail: `Using ${launch.command} ${launch.args.join(' ')} (downloads the adapter on first use)` } : {}),
          at,
        };
      }
    }
    return { availability: 'not-installed', detail: `\`${d.launch?.command ?? '?'}\` was not found on PATH`, at };
  }

  async refresh(agentId?: string): Promise<AgentDTO[]> {
    const ds = await this.descriptors();
    await Promise.all(ds.filter((d) => !agentId || d.id === agentId).map(async (d) => this.probes.set(d.id, await this.probeOne(d))));
    this.events.emit('changed', undefined);
    return this.list();
  }

  async list(): Promise<AgentDTO[]> {
    const ds = await this.descriptors();
    const missing = ds.filter((d) => !this.probes.has(d.id));
    if (missing.length) await Promise.all(missing.map(async (d) => this.probes.set(d.id, await this.probeOne(d))));
    const doc = await this.store.get();
    return ds.map((d) => this.toDto(d, doc));
  }

  private toDto(d: AgentDescriptor, doc: Doc): AgentDTO {
    const { fallbackLaunches: _f, ...rest } = d;
    const probe = this.probes.get(d.id);
    const negotiated = doc.negotiated[d.id] as NegotiatedCapabilities | undefined;
    return {
      ...rest,
      status: {
        availability: probe?.availability ?? 'unknown',
        ...(probe?.detail ? { detail: probe.detail } : {}),
        ...(probe?.resolvedCommand ? { resolvedCommand: probe.resolvedCommand } : {}),
        ...(negotiated ? { negotiated } : {}),
        ...(negotiated?.agentInfo?.version ? { version: negotiated.agentInfo.version } : {}),
        activeSessions: this.activeSessions(d.id),
        ...(probe ? { lastCheckedAt: probe.at } : {}),
      },
    };
  }

  /** Launch spec to use for an ACP agent (after probing which command variant is installed). */
  async resolveLaunch(id: string): Promise<{ launch: AgentLaunchSpec; command: string }> {
    const d = await this.get(id);
    const probe = this.probes.get(id) ?? (await this.probeOne(d));
    this.probes.set(id, probe);
    if (probe.availability !== 'available' || !probe.resolvedLaunch || !probe.resolvedCommand) {
      throw new AqlyntError(ErrorCodes.Unavailable, `${d.name} is not available: ${probe.detail ?? probe.availability}`);
    }
    return { launch: probe.resolvedLaunch, command: probe.resolvedCommand };
  }

  async recordNegotiated(id: string, negotiated: NegotiatedCapabilities): Promise<void> {
    await this.store.update((doc) => {
      doc.negotiated[id] = negotiated;
    });
    this.events.emit('changed', undefined);
  }

  async save(input: AgentSaveInput): Promise<AgentDTO> {
    const builtin = BUILTIN_AGENTS.find((b) => b.id === input.id) ?? (input.id?.startsWith('native:') ? { id: input.id } : undefined);
    if (input.runtime === 'acp' && !input.launch && !builtin) throw new AqlyntError(ErrorCodes.InvalidInput, 'ACP agents need a launch command.');
    if (input.runtime === 'native' && !input.native && !builtin) throw new AqlyntError(ErrorCodes.InvalidInput, 'Native agents need a provider and model.');
    if (input.runtime === 'claude-code' && input.launch) {
      const problem = claudeCodeArgsProblem(input.launch.args);
      if (problem) throw new AqlyntError(ErrorCodes.InvalidInput, problem);
    }
    const launch = input.launch ?? (input.runtime === 'claude-code' && !builtin ? { command: 'claude', args: [] } : undefined);
    let id = input.id;
    await this.store.update((doc) => {
      if (builtin && id) {
        doc.overrides[id] = {
          ...doc.overrides[id],
          enabled: input.enabled,
          ...(input.launch ? { launch: input.launch } : {}),
          ...(input.profile ? { profile: input.profile } : {}),
        };
        return;
      }
      id = id ?? newId(ID_PREFIX[input.runtime]);
      const existing = doc.custom.find((c) => c.id === id);
      const locality = input.profile?.locality ?? 'remote';
      const rec = {
        id: id!,
        name: input.name,
        description: input.description ?? '',
        runtime: input.runtime,
        enabled: input.enabled,
        ...(launch ? { launch } : {}),
        ...(input.native ? { native: input.native } : {}),
        profile: { ...DEFAULT_NATIVE_PROFILE(locality), supportsMcp: input.runtime !== 'native', ...existing?.profile, ...input.profile },
      };
      if (existing) Object.assign(existing, rec);
      else doc.custom.push(rec);
    });
    this.probes.delete(id!);
    const list = await this.refresh(id);
    return list.find((a) => a.id === id)!;
  }

  async remove(id: string): Promise<void> {
    const d = await this.get(id);
    if (d.source !== 'user') throw new AqlyntError(ErrorCodes.PermissionDenied, 'Built-in agents cannot be removed; disable them instead.');
    await this.store.update((doc) => {
      doc.custom = doc.custom.filter((c) => c.id !== id);
      delete doc.negotiated[id];
    });
    this.probes.delete(id);
    this.events.emit('changed', undefined);
  }

  async setEnabled(id: string, enabled: boolean): Promise<AgentDTO> {
    const d = await this.get(id);
    await this.store.update((doc) => {
      if (d.source === 'user') {
        const c = doc.custom.find((x) => x.id === id);
        if (c) c.enabled = enabled;
      } else {
        doc.overrides[id] = { ...doc.overrides[id], enabled };
      }
    });
    const list = await this.refresh(id);
    return list.find((a) => a.id === id)!;
  }
}

function costTierFor(inputCost: number | undefined, locality: 'local' | 'remote'): AgentCapabilityProfile['costTier'] {
  if (locality === 'local') return 'free';
  if (inputCost === undefined) return 'unknown';
  if (inputCost <= 0.5) return 'low';
  if (inputCost <= 3) return 'medium';
  return 'high';
}
