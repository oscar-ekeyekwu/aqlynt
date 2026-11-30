import { useEffect, useState } from 'react';
import type { RoutingDecisionDTO, RoutingMode, RoutingPreferences } from '../../../shared/models';
import { call, useAsync } from '../api';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { Field, Checkbox } from '../components/Field';
import { formatDate } from '../format';
import { useNav } from '../workspace/nav';

const WEIGHT_LABELS: Record<keyof RoutingPreferences['weights'], string> = {
  capability: 'Capability match',
  history: 'Measured history',
  cost: 'Cost',
  latency: 'Latency',
  context: 'Context capacity',
};

export function RoutingSection({ projectId }: { projectId: string }) {
  const [task, setTask] = useState('');
  const [mode, setMode] = useState<RoutingMode>('automatic');
  const [manualAgentId, setManualAgentId] = useState('');
  const [decision, setDecision] = useState<RoutingDecisionDTO | null>(null);
  const agents = useAsync(() => call('agents.list', {}), []);
  const { busy, run } = useRunner();
  const { navigate } = useNav();

  const recommend = () =>
    run('recommend', async () => {
      setDecision(
        await call('routing.recommend', {
          projectId,
          task: task.trim(),
          mode,
          ...(mode === 'manual' && manualAgentId ? { manualAgentId } : {}),
        }),
      );
    });

  const sorted = decision ? [...decision.candidates].sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.total - a.total) : [];
  const nameOf = (id: string | null | undefined) => decision?.candidates.find((c) => c.agentId === id)?.agentName ?? id ?? '—';

  return (
    <div className="stack">
      <SectionHeader
        title="Routing"
        description="Recommends an agent for a task from actual capabilities, measured history, cost, latency, context capacity, tool availability and privacy requirements."
      />
      <Banner tone="info">
        Routing never assumes one provider or agent is universally better. Declared strengths are neutral starting points;
        measured outcomes in this project gradually take over. You always make the final choice.
      </Banner>
      <div className="card stack">
        <Field label="Task">
          <textarea value={task} onChange={(e) => setTask(e.target.value)} rows={4} placeholder="Describe the task you want done…" />
        </Field>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Field label="Mode">
            <select value={mode} onChange={(e) => setMode(e.target.value as RoutingMode)}>
              <option value="automatic">Automatic — pick the best eligible agent</option>
              <option value="manual">Manual — score my choice</option>
              <option value="collaborative">Collaborative — implementer + reviewer</option>
            </select>
          </Field>
          {mode === 'manual' ? (
            <Field label="Agent">
              <select value={manualAgentId} onChange={(e) => setManualAgentId(e.target.value)}>
                <option value="">Choose…</option>
                {(agents.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Button variant="primary" onClick={() => void recommend()} busy={busy === 'recommend'} disabled={!task.trim() || (mode === 'manual' && !manualAgentId)}>
            Recommend
          </Button>
        </div>
      </div>

      {decision ? (
        <div className="card stack">
          <div className="card-header">
            <h3>Decision</h3>
            <span className="subtle">{formatDate(decision.createdAt)}</span>
          </div>
          <div className="row">
            <Badge tone="accent">{decision.category}</Badge>
            <Badge tone={decision.complexity === 'high' ? 'warning' : decision.complexity === 'medium' ? 'info' : 'success'}>
              {decision.complexity} complexity
            </Badge>
            <Badge tone="outline">~{decision.estimatedContextTokens.toLocaleString()} context tokens</Badge>
          </div>
          <dl className="kv">
            <dt>Primary</dt>
            <dd>
              <strong>{decision.primary ? nameOf(decision.primary) : 'No eligible agent'}</strong>
            </dd>
            {decision.reviewer !== undefined ? (
              <>
                <dt>Reviewer</dt>
                <dd>{decision.reviewer ? nameOf(decision.reviewer) : 'No eligible reviewer'}</dd>
              </>
            ) : null}
          </dl>
          <p className="small">{decision.explanation}</p>
          {decision.primary ? (
            <div className="row">
              <Button onClick={() => navigate('sessions')}>Go to sessions</Button>
              <Button onClick={() => navigate('orchestration')}>Run with orchestration</Button>
            </div>
          ) : null}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Score</th>
                  <th>Factors</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((c) => (
                  <tr key={c.agentId} style={{ opacity: c.eligible ? 1 : 0.65 }}>
                    <td>
                      <div className="stack tight" style={{ gap: 2 }}>
                        <strong>{c.agentName}</strong>
                        <div className="row">
                          <Badge tone="outline">{c.runtime === 'acp' ? 'ACP' : 'native'}</Badge>
                          {c.agentId === decision.primary ? <Badge tone="success">primary</Badge> : null}
                          {c.agentId === decision.reviewer ? <Badge tone="info">reviewer</Badge> : null}
                          {!c.eligible ? <Badge tone="danger">excluded</Badge> : null}
                        </div>
                        {c.excludedBecause && c.excludedBecause.length > 0 ? (
                          <ul className="small" style={{ margin: 0, paddingLeft: 16, color: 'var(--danger)' }}>
                            {c.excludedBecause.map((r, i) => (
                              <li key={i}>{r}</li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    </td>
                    <td className="mono">{c.total.toFixed(2)}</td>
                    <td style={{ minWidth: 320 }}>
                      <ul className="list-plain small">
                        {c.factors.map((f) => (
                          <li key={f.factor} className="row nowrap-row" title={f.note}>
                            <span style={{ width: 80 }}>{f.factor}</span>
                            <span className="bar grow" aria-label={`${f.factor} ${Math.round(f.score * 100)}%`}>
                              <span style={{ width: `${Math.round(Math.max(0, Math.min(1, f.score)) * 100)}%` }} />
                            </span>
                            <span className="subtle nowrap" style={{ width: 52 }}>
                              ×{f.weight.toFixed(1)}
                            </span>
                            <span className="subtle truncate" style={{ maxWidth: 260 }}>
                              {f.note}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <RoutingPreferencesEditor />
    </div>
  );
}

function RoutingPreferencesEditor() {
  const prefs = useAsync(() => call('routing.getPreferences', {}), []);
  const [draft, setDraft] = useState<RoutingPreferences | null>(null);
  const { busy, run } = useRunner();

  useEffect(() => {
    if (prefs.data) setDraft(prefs.data);
  }, [prefs.data]);

  const save = () =>
    run(
      'save',
      async () => {
        if (!draft) return;
        prefs.setData(await call('routing.setPreferences', { preferences: draft }));
      },
      'Routing preferences saved',
    );

  return (
    <div className="card stack">
      <div className="card-header">
        <h3>Preferences</h3>
        <Button variant="primary" size="sm" onClick={() => void save()} busy={busy === 'save'} disabled={!draft}>
          Save preferences
        </Button>
      </div>
      {prefs.error ? <ErrorBanner message={prefs.error} onRetry={prefs.reload} /> : null}
      {!draft ? <Loading /> : null}
      {draft ? (
        <>
          <div className="form-grid">
            {(Object.keys(WEIGHT_LABELS) as Array<keyof RoutingPreferences['weights']>).map((k) => (
              <Field key={k} label={`${WEIGHT_LABELS[k]} — ${draft.weights[k].toFixed(1)}`}>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={draft.weights[k]}
                  onChange={(e) => setDraft({ ...draft, weights: { ...draft.weights, [k]: Number(e.target.value) } })}
                />
              </Field>
            ))}
          </div>
          <div className="row">
            <Checkbox
              checked={draft.localOnly}
              onChange={(v) => setDraft({ ...draft, localOnly: v })}
              label="Local only — exclude every candidate that sends content off this machine"
            />
          </div>
          <Field label="Maximum cost tier" hint="Candidates above this tier are excluded.">
            <select
              value={draft.maxCostTier}
              onChange={(e) => setDraft({ ...draft, maxCostTier: e.target.value as RoutingPreferences['maxCostTier'] })}
              style={{ maxWidth: 260 }}
            >
              <option value="free">Free</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="unknown">No limit (include unknown)</option>
            </select>
          </Field>
        </>
      ) : null}
    </div>
  );
}
