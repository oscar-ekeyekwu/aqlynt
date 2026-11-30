import { describe, expect, it } from 'vitest';
import { CAPABILITY_IDS, POLICY_PRESETS, clampDecision } from '../src/shared/capabilities';
import type { PrivacyMode } from '../src/shared/models';
import { LedgerService } from '../src/core/ledger/ledger';
import { ApprovalBroker } from '../src/core/permissions/approvals';
import { Guard } from '../src/core/permissions/guard';
import { PermissionService } from '../src/core/permissions/policy';
import { tempDir, waitFor } from './helpers';

async function setup(privacy: PrivacyMode = 'ask', timeoutMs = 5_000) {
  const dir = await tempDir();
  let mode = privacy;
  const permissions = new PermissionService(() => dir, async () => 'balanced', async () => mode);
  const approvals = new ApprovalBroker();
  const ledger = new LedgerService(() => dir);
  const guard = new Guard(permissions, approvals, ledger, async () => timeoutMs);
  return { permissions, approvals, ledger, guard, setPrivacy: (m: PrivacyMode) => (mode = m) };
}

const actor = { kind: 'agent' as const, agentId: 'a1', sessionId: 's1' };

describe('capability policy', () => {
  it('critical capabilities can never be allowed automatically', () => {
    expect(clampDecision('command.exec', 'allow')).toBe('ask');
    expect(clampDecision('integration.install', 'allow')).toBe('ask');
    expect(clampDecision('project.read.sensitive', 'allow')).toBe('ask');
    for (const preset of Object.values(POLICY_PRESETS)) {
      for (const cap of CAPABILITY_IDS) expect(clampDecision(cap, preset[cap])).toBe(preset[cap]);
    }
  });

  it('applies presets and custom rules', async () => {
    const { permissions } = await setup();
    expect((await permissions.getPolicy('p')).rules['project.write']).toBe('ask');
    await permissions.applyPreset('p', 'autonomous');
    expect((await permissions.getPolicy('p')).rules['project.write']).toBe('allow');
    const custom = await permissions.setRule('p', 'command.exec', 'allow');
    expect(custom.preset).toBe('custom');
    expect(custom.rules['command.exec']).toBe('ask');
  });

  it('privacy mode governs network.provider', async () => {
    const { permissions, setPrivacy } = await setup('local-only');
    expect((await permissions.decide({ projectId: 'p', capability: 'network.provider' })).decision).toBe('deny');
    expect((await permissions.decide({ projectId: 'p', capability: 'network.provider', destinationLocal: true })).decision).toBe('allow');
    setPrivacy('allow-configured');
    expect((await permissions.decide({ projectId: 'p', capability: 'network.provider' })).decision).toBe('allow');
    setPrivacy('ask');
    expect((await permissions.decide({ projectId: 'p', capability: 'network.provider' })).decision).toBe('ask');
  });
});

describe('guard + approvals', () => {
  it('allows by policy without prompting, denies with an audit record', async () => {
    const { guard, ledger, permissions } = await setup();
    await expect(guard.authorize({ projectId: 'p', capability: 'project.read', actor, title: 'read', detail: '' })).resolves.toMatchObject({ via: 'policy' });
    await permissions.setRule('p', 'git.write', 'deny');
    await expect(guard.authorize({ projectId: 'p', capability: 'git.write', actor, title: 'ckpt', detail: '' })).rejects.toMatchObject({ code: 'permission_denied' });
    expect((await ledger.forProject('p').query()).some((e) => e.type === 'permission.denied')).toBe(true);
  });

  it('blocks until the user approves and remembers session grants', async () => {
    const { guard, approvals, ledger } = await setup();
    const pending = guard.authorize({ projectId: 'p', capability: 'command.test', actor, sessionId: 's1', grantKey: 'command.test:npm', title: 'Run tests', detail: 'npm test' });
    await waitFor(() => approvals.list().length === 1);
    const req = approvals.list()[0]!;
    expect(req.rememberOptions).toEqual(['once', 'session', 'project']);
    approvals.resolve(req.id, 'approve', 'session');
    await expect(pending).resolves.toMatchObject({ via: 'user' });
    // Remembered for this session + key: no second prompt.
    await expect(guard.authorize({ projectId: 'p', capability: 'command.test', actor, sessionId: 's1', grantKey: 'command.test:npm', title: 'Run tests', detail: '' })).resolves.toMatchObject({ via: 'grant' });
    const types = (await ledger.forProject('p').query()).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['approval.requested', 'approval.resolved']));
  });

  it('critical approvals cannot be remembered per project; rejection and expiry fail closed', async () => {
    const { guard, approvals } = await setup('ask', 300);
    const p1 = guard.authorize({ projectId: 'p', capability: 'command.exec', actor, sessionId: 's1', title: 'rm -rf', detail: 'rm -rf /' });
    await waitFor(() => approvals.list().length === 1);
    expect(approvals.list()[0]!.rememberOptions).not.toContain('project');
    approvals.resolve(approvals.list()[0]!.id, 'reject');
    await expect(p1).rejects.toMatchObject({ code: 'approval_rejected' });
    await expect(guard.authorize({ projectId: 'p', capability: 'command.exec', actor, title: 'x', detail: '' })).rejects.toMatchObject({ code: 'approval_expired' });
  });

  it('cancellation resolves pending approvals as rejected', async () => {
    const { guard, approvals } = await setup();
    const ac = new AbortController();
    const p = guard.authorize({ projectId: 'p', capability: 'project.write', actor, title: 'w', detail: '', signal: ac.signal });
    await waitFor(() => approvals.list().length === 1);
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: 'approval_rejected' });
    expect(approvals.list()).toHaveLength(0);
  });
});
