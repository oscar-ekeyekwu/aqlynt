import type { CapabilityId, CapabilityInfo, PolicyDecision, PolicyPreset } from '../../../shared/capabilities';
import { call, useAsync } from '../api';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, RiskBadge } from '../components/Badge';
import { ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { useApp } from '../state';

const PRESET_HELP: Record<PolicyPreset, string> = {
  strict: 'Ask before almost everything, including reading files. Arbitrary commands are blocked.',
  balanced: 'Reading is allowed; writing, running tests/builds, commands and sending content to providers require approval.',
  autonomous: 'Agents may edit files and run detected tests/builds without asking. Arbitrary commands and installs still require approval.',
};

const DECISION_LABEL: Record<PolicyDecision, string> = { allow: 'Allow', ask: 'Ask', deny: 'Deny' };

export function PermissionsSection({ projectId }: { projectId: string }) {
  return (
    <div className="stack">
      <SectionHeader
        title="Permissions"
        description="What agents may do in this project without asking. Critical capabilities can never be set to Allow. Every decision — automatic or yours — is recorded in the ledger."
      />
      <PermissionsEditor projectId={projectId} />
    </div>
  );
}

/** Per-project capability policy editor. Used by the Permissions section and onboarding. */
export function PermissionsEditor({ projectId }: { projectId: string }) {
  const catalog = useAsync(() => call('permissions.catalog', {}), []);
  const policy = useAsync(() => call('permissions.get', { projectId }), [projectId]);
  const { reloadProjects } = useApp();
  const { busy, run } = useRunner();

  const applyPreset = (preset: PolicyPreset) =>
    run(`preset:${preset}`, async () => {
      policy.setData(await call('permissions.applyPreset', { projectId, preset }));
      await reloadProjects();
    }, `Applied ${preset} preset`);

  const setDecision = (capability: CapabilityId, decision: PolicyDecision) =>
    run(`set:${capability}`, async () => {
      policy.setData(await call('permissions.set', { projectId, capability, decision }));
    });

  const caps: CapabilityInfo[] = catalog.data ?? [];
  const p = policy.data;

  return (
    <div className="stack">
      {catalog.error ? <ErrorBanner message={catalog.error} onRetry={catalog.reload} /> : null}
      {policy.error ? <ErrorBanner message={policy.error} onRetry={policy.reload} /> : null}
      {(catalog.loading || policy.loading) && !p ? <Loading /> : null}
      <div className="grid-3">
        {(Object.keys(PRESET_HELP) as PolicyPreset[]).map((preset) => (
          <div key={preset} className={`radio-card ${p?.preset === preset ? 'selected' : ''}`} style={{ flexDirection: 'column' }}>
            <div className="row between" style={{ width: '100%' }}>
              <strong style={{ textTransform: 'capitalize' }}>{preset}</strong>
              {p?.preset === preset ? <Badge tone="accent">current</Badge> : null}
            </div>
            <span className="small muted">{PRESET_HELP[preset]}</span>
            <Button size="sm" onClick={() => void applyPreset(preset)} busy={busy === `preset:${preset}`} disabled={p?.preset === preset}>
              Apply {preset}
            </Button>
          </div>
        ))}
      </div>
      {p?.preset === 'custom' ? <Badge tone="warning">custom policy</Badge> : null}
      {p && caps.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Capability</th>
                <th>Risk</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {caps.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.label}</strong> <span className="subtle mono">{c.id}</span>
                    <div className="small muted">{c.description}</div>
                  </td>
                  <td>
                    <RiskBadge risk={c.risk} />
                  </td>
                  <td>
                    <select
                      aria-label={`Decision for ${c.label}`}
                      value={p.rules[c.id]}
                      onChange={(e) => void setDecision(c.id, e.target.value as PolicyDecision)}
                      disabled={busy === `set:${c.id}`}
                      style={{ width: 'auto' }}
                    >
                      {c.allowedDecisions.map((d) => (
                        <option key={d} value={d}>
                          {DECISION_LABEL[d]}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
