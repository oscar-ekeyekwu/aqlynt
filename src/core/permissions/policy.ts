import { join } from 'node:path';
import { z } from 'zod';
import type { CapabilityId, PolicyDecision, PolicyPreset } from '../../shared/capabilities';
import { CAPABILITY_IDS, POLICY_PRESETS, clampDecision } from '../../shared/capabilities';
import type { PermissionPolicyDTO, PrivacyMode } from '../../shared/models';
import { JsonStore } from '../util/json-store';

const policyFile = z.object({
  preset: z.union([z.enum(['strict', 'balanced', 'autonomous']), z.literal('custom')]),
  rules: z.record(z.string(), z.enum(['allow', 'ask', 'deny'])),
});
type PolicyFile = z.infer<typeof policyFile>;

export interface DecisionContext {
  projectId: string;
  capability: CapabilityId;
  sessionId?: string;
  /** Narrower key for remembered grants, e.g. `command.exec:npm test`. */
  grantKey?: string;
  /** For `network.provider`: whether the destination is local (e.g. Ollama on localhost). */
  destinationLocal?: boolean;
}

/**
 * Per-project permission policy plus remembered grants.
 * Resolution order: hard capability limits → privacy mode (network) → session grants → project rules.
 */
export class PermissionService {
  private readonly stores = new Map<string, JsonStore<PolicyFile>>();
  private readonly sessionGrants = new Map<string, Set<string>>();

  constructor(
    private readonly projectDir: (projectId: string) => string,
    private readonly presetFor: (projectId: string) => Promise<PolicyPreset>,
    private readonly privacyMode: () => Promise<PrivacyMode>,
  ) {}

  private store(projectId: string): JsonStore<PolicyFile> {
    let s = this.stores.get(projectId);
    if (!s) {
      s = new JsonStore(join(this.projectDir(projectId), 'permissions.json'), policyFile, () => ({ preset: 'balanced', rules: {} }));
      this.stores.set(projectId, s);
    }
    return s;
  }

  async getPolicy(projectId: string): Promise<PermissionPolicyDTO> {
    const doc = await this.store(projectId).get();
    const basePreset: PolicyPreset = doc.preset === 'custom' ? await this.presetFor(projectId) : doc.preset;
    const base = POLICY_PRESETS[basePreset];
    const rules = {} as Record<CapabilityId, PolicyDecision>;
    for (const cap of CAPABILITY_IDS) {
      const stored = doc.rules[cap] as PolicyDecision | undefined;
      rules[cap] = clampDecision(cap, stored ?? base[cap]);
    }
    return { projectId, preset: doc.preset, rules };
  }

  async applyPreset(projectId: string, preset: PolicyPreset): Promise<PermissionPolicyDTO> {
    await this.store(projectId).set({ preset, rules: { ...POLICY_PRESETS[preset] } });
    return this.getPolicy(projectId);
  }

  async setRule(projectId: string, capability: CapabilityId, decision: PolicyDecision): Promise<PermissionPolicyDTO> {
    const current = await this.getPolicy(projectId);
    await this.store(projectId).set({ preset: 'custom', rules: { ...current.rules, [capability]: clampDecision(capability, decision) } });
    return this.getPolicy(projectId);
  }

  grantForSession(sessionId: string, key: string): void {
    let set = this.sessionGrants.get(sessionId);
    if (!set) {
      set = new Set();
      this.sessionGrants.set(sessionId, set);
    }
    set.add(key);
  }

  clearSession(sessionId: string): void {
    this.sessionGrants.delete(sessionId);
  }

  async decide(ctx: DecisionContext): Promise<{ decision: PolicyDecision; reason: string }> {
    if (ctx.capability === 'network.provider') {
      if (ctx.destinationLocal) return { decision: 'allow', reason: 'local destination' };
      const mode = await this.privacyMode();
      if (mode === 'local-only') return { decision: 'deny', reason: 'privacy mode is local-only' };
    }
    const key = ctx.grantKey ?? ctx.capability;
    if (ctx.sessionId && this.sessionGrants.get(ctx.sessionId)?.has(key)) {
      return { decision: 'allow', reason: 'remembered for this session' };
    }
    const policy = await this.getPolicy(ctx.projectId);
    let decision = policy.rules[ctx.capability];
    if (ctx.capability === 'network.provider' && decision === 'ask' && (await this.privacyMode()) === 'allow-configured') {
      decision = 'allow';
    }
    return { decision, reason: `project policy (${policy.preset})` };
  }
}
