/**
 * Capability catalog — the single vocabulary used by the permission policy,
 * the approval broker, the tool registry, ACP permission mapping and the audit ledger.
 *
 * Every engineering tool and every agent-initiated operation maps to exactly one capability.
 * Adding a new tool means choosing (or adding) a capability here — never bypassing it.
 */

export const CAPABILITY_IDS = [
  'project.read',
  'project.read.sensitive',
  'project.write',
  'git.read',
  'git.write',
  'command.test',
  'command.build',
  'command.analyze',
  'command.exec',
  'network.provider',
  'knowledge.write',
  'agent.session',
  'integration.install',
] as const;

export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export type PolicyDecision = 'allow' | 'ask' | 'deny';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface CapabilityInfo {
  id: CapabilityId;
  label: string;
  description: string;
  risk: RiskLevel;
  /** Decisions a user may choose for this capability. Critical capabilities can never be set to `allow`. */
  allowedDecisions: PolicyDecision[];
}

export const CAPABILITIES: Record<CapabilityId, CapabilityInfo> = {
  'project.read': {
    id: 'project.read',
    label: 'Read project files',
    description: 'List, search and read files inside the project root (sensitive files excluded).',
    risk: 'low',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'project.read.sensitive': {
    id: 'project.read.sensitive',
    label: 'Read sensitive files',
    description: 'Read files that commonly hold secrets (.env, keys, credentials, certificates).',
    risk: 'high',
    allowedDecisions: ['ask', 'deny'],
  },
  'project.write': {
    id: 'project.write',
    label: 'Modify project files',
    description: 'Apply file changes. Every applied change is snapshotted and can be reverted.',
    risk: 'medium',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'git.read': {
    id: 'git.read',
    label: 'Inspect Git',
    description: 'Read Git status, diffs and history.',
    risk: 'low',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'git.write': {
    id: 'git.write',
    label: 'Git checkpoints and restore',
    description: 'Create Aqlynt checkpoint refs and restore working-tree files from checkpoints.',
    risk: 'medium',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'command.test': {
    id: 'command.test',
    label: 'Run tests',
    description: 'Run detected test targets (e.g. npm test, pytest, cargo test).',
    risk: 'medium',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'command.build': {
    id: 'command.build',
    label: 'Run builds',
    description: 'Run detected build targets and collect diagnostics.',
    risk: 'medium',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'command.analyze': {
    id: 'command.analyze',
    label: 'Run static analysis',
    description: 'Run detected linters, type checkers and analyzers.',
    risk: 'low',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'command.exec': {
    id: 'command.exec',
    label: 'Run arbitrary commands',
    description: 'Run a command requested by an agent. Always shown in full before it runs.',
    risk: 'critical',
    allowedDecisions: ['ask', 'deny'],
  },
  'network.provider': {
    id: 'network.provider',
    label: 'Send project content to AI providers',
    description: 'Transmit prompts and project content to a remote model provider or external agent.',
    risk: 'high',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'knowledge.write': {
    id: 'knowledge.write',
    label: 'Record project knowledge',
    description: 'Store findings in Aqlynt project memory (agents may only record hypotheses).',
    risk: 'low',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'agent.session': {
    id: 'agent.session',
    label: 'Start agent sessions',
    description: 'Launch an external agent process or Aqlynt-native agent against this project.',
    risk: 'medium',
    allowedDecisions: ['allow', 'ask', 'deny'],
  },
  'integration.install': {
    id: 'integration.install',
    label: 'Install integrations',
    description: 'Install or update optional third-party tooling on this machine.',
    risk: 'critical',
    allowedDecisions: ['ask', 'deny'],
  },
};

export type PolicyPreset = 'strict' | 'balanced' | 'autonomous';

export const POLICY_PRESETS: Record<PolicyPreset, Record<CapabilityId, PolicyDecision>> = {
  strict: {
    'project.read': 'ask',
    'project.read.sensitive': 'deny',
    'project.write': 'ask',
    'git.read': 'ask',
    'git.write': 'ask',
    'command.test': 'ask',
    'command.build': 'ask',
    'command.analyze': 'ask',
    'command.exec': 'deny',
    'network.provider': 'ask',
    'knowledge.write': 'ask',
    'agent.session': 'ask',
    'integration.install': 'ask',
  },
  balanced: {
    'project.read': 'allow',
    'project.read.sensitive': 'ask',
    'project.write': 'ask',
    'git.read': 'allow',
    'git.write': 'ask',
    'command.test': 'ask',
    'command.build': 'ask',
    'command.analyze': 'allow',
    'command.exec': 'ask',
    'network.provider': 'ask',
    'knowledge.write': 'allow',
    'agent.session': 'allow',
    'integration.install': 'ask',
  },
  autonomous: {
    'project.read': 'allow',
    'project.read.sensitive': 'ask',
    'project.write': 'allow',
    'git.read': 'allow',
    'git.write': 'allow',
    'command.test': 'allow',
    'command.build': 'allow',
    'command.analyze': 'allow',
    'command.exec': 'ask',
    'network.provider': 'allow',
    'knowledge.write': 'allow',
    'agent.session': 'allow',
    'integration.install': 'ask',
  },
};

/** Clamp a requested decision to what the capability permits (e.g. `command.exec` can never be `allow`). */
export function clampDecision(capability: CapabilityId, decision: PolicyDecision): PolicyDecision {
  const allowed = CAPABILITIES[capability].allowedDecisions;
  if (allowed.includes(decision)) return decision;
  return allowed.includes('ask') ? 'ask' : 'deny';
}
