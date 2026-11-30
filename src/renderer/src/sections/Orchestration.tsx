import { useState } from 'react';
import type { RunDTO } from '../../../shared/models';
import { call, useAsync, useEvent } from '../api';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, StatusBadge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Field } from '../components/Field';
import { formatCost, formatDuration, formatRelative } from '../format';
import { useNav } from '../workspace/nav';

export function OrchestrationSection({ projectId }: { projectId: string }) {
  const runs = useAsync(() => call('orchestration.list', { projectId }), [projectId]);
  const agents = useAsync(() => call('agents.list', {}), []);
  const [task, setTask] = useState('');
  const [mode, setMode] = useState<'parallel' | 'collaborative'>('parallel');
  const [selected, setSelected] = useState<string[]>([]);
  const { busy, run } = useRunner();
  const { navigate } = useNav();

  useEvent('orchestration.changed', (r) => {
    if (r.projectId !== projectId) return;
    runs.setData((list) => {
      const prev = list ?? [];
      return prev.some((x) => x.id === r.id) ? prev.map((x) => (x.id === r.id ? r : x)) : [r, ...prev];
    });
  });

  const usable = (agents.data ?? []).filter((a) => a.enabled && a.status.availability === 'available');

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= 6 ? s : [...s, id]));

  const start = () =>
    run(
      'start',
      async () => {
        const r = await call('orchestration.start', { projectId, task: task.trim(), mode, agentIds: selected });
        runs.setData((list) => [r, ...(list ?? []).filter((x) => x.id !== r.id)]);
        setTask('');
      },
      'Run started',
    );

  const minAgents = mode === 'collaborative' ? 2 : 1;
  const list = [...(runs.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="stack">
      <SectionHeader
        title="Orchestration"
        description="Run several agents on the same task in parallel and compare their results, or pair an implementer with a reviewer. Candidates work in isolated worktrees or proposal-only mode so your project is not modified without approval."
      />
      <div className="card stack">
        <Field label="Task">
          <textarea value={task} onChange={(e) => setTask(e.target.value)} rows={4} placeholder="Describe the task…" />
        </Field>
        <div className="row">
          <label className={`radio-card ${mode === 'parallel' ? 'selected' : ''}`}>
            <input type="radio" name="orch-mode" checked={mode === 'parallel'} onChange={() => setMode('parallel')} />
            <span>
              <strong>Parallel</strong>
              <br />
              <span className="small muted">Each agent attempts the task independently; compare the outcomes.</span>
            </span>
          </label>
          <label className={`radio-card ${mode === 'collaborative' ? 'selected' : ''}`}>
            <input type="radio" name="orch-mode" checked={mode === 'collaborative'} onChange={() => setMode('collaborative')} />
            <span>
              <strong>Collaborative</strong>
              <br />
              <span className="small muted">First agent implements, the next reviews. Order follows your selection.</span>
            </span>
          </label>
        </div>
        <div>
          <span className="field-label">Agents (up to 6)</span>
          {agents.loading ? <Loading /> : null}
          {agents.error ? <ErrorBanner message={agents.error} onRetry={agents.reload} /> : null}
          {!agents.loading && usable.length === 0 ? <p className="muted small">No available agents.</p> : null}
          <div className="row" style={{ marginTop: 6 }}>
            {usable.map((a) => {
              const idx = selected.indexOf(a.id);
              return (
                <label key={a.id} className={`radio-card ${idx >= 0 ? 'selected' : ''}`} style={{ alignItems: 'center' }}>
                  <input type="checkbox" checked={idx >= 0} onChange={() => toggle(a.id)} />
                  <span>
                    {idx >= 0 && mode === 'collaborative' ? <Badge tone="accent">{idx === 0 ? 'implementer' : 'reviewer'}</Badge> : null}{' '}
                    {a.name} <span className="subtle">({a.profile.locality})</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
        {usable.some((a) => selected.includes(a.id) && a.profile.locality === 'remote') ? (
          <Banner tone="warning">Some selected agents are remote; the task and project content they read will be sent to them.</Banner>
        ) : null}
        <div className="form-actions">
          <Button variant="primary" onClick={() => void start()} busy={busy === 'start'} disabled={!task.trim() || selected.length < minAgents}>
            Start run
          </Button>
        </div>
      </div>

      {runs.error ? <ErrorBanner message={runs.error} onRetry={runs.reload} /> : null}
      {runs.loading && !runs.data ? <Loading /> : null}
      {!runs.loading && list.length === 0 ? <EmptyState title="No runs yet" /> : null}
      {list.map((r) => (
        <RunCard key={r.id} run={r} onOpenSession={(sessionId) => navigate('sessions', { sessionId })} onChanged={(updated) => runs.setData((l) => (l ?? []).map((x) => (x.id === updated.id ? updated : x)))} />
      ))}
    </div>
  );
}

function RunCard({ run: r, onOpenSession, onChanged }: { run: RunDTO; onOpenSession: (id: string) => void; onChanged: (r: RunDTO) => void }) {
  const { busy, run } = useRunner();
  return (
    <article className="card stack">
      <div className="card-header">
        <div style={{ minWidth: 0 }}>
          <strong className="truncate">{r.task}</strong>
          <div className="subtle">
            {r.mode} · {formatRelative(r.createdAt)}
          </div>
        </div>
        <div className="row">
          <StatusBadge status={r.status} />
          {r.status === 'running' ? (
            <Button size="sm" onClick={() => void run('cancel', () => call('orchestration.cancel', { runId: r.id }), 'Run cancelled')} busy={busy === 'cancel'}>
              Cancel
            </Button>
          ) : null}
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Agent</th>
              <th>Status</th>
              <th>Duration</th>
              <th>Changes</th>
              <th>Tests</th>
              <th>Cost</th>
              <th>Workspace</th>
              <th>Rating</th>
            </tr>
          </thead>
          <tbody>
            {r.candidates.map((c) => (
              <tr key={c.id}>
                <td>
                  <div className="stack tight" style={{ gap: 2 }}>
                    <strong>{c.agentName}</strong>
                    <span className="row">
                      <Badge tone="outline">{c.role}</Badge>
                      {c.sessionId ? (
                        <button type="button" className="link small" onClick={() => onOpenSession(c.sessionId ?? '')}>
                          session
                        </button>
                      ) : null}
                    </span>
                    {c.summary ? <span className="small muted">{c.summary}</span> : null}
                  </div>
                </td>
                <td>
                  <StatusBadge status={c.status} />
                  {c.stopReason ? <div className="subtle">{c.stopReason}</div> : null}
                </td>
                <td className="small nowrap">{formatDuration(c.durationMs)}</td>
                <td className="small nowrap">
                  {c.filesChanged} files · {c.linesChanged} lines
                  {c.changeSetIds.length > 0 ? <div className="subtle">{c.changeSetIds.length} change set(s)</div> : null}
                </td>
                <td>
                  {c.testsPassed === true ? (
                    <Badge tone="success">passed</Badge>
                  ) : c.testsPassed === false ? (
                    <Badge tone="danger">failed</Badge>
                  ) : (
                    <span className="subtle">—</span>
                  )}
                </td>
                <td className="small">{formatCost(c.costUsd)}</td>
                <td>
                  <Badge tone="outline">{c.workspace}</Badge>
                </td>
                <td>
                  <select
                    aria-label={`Rate ${c.agentName}`}
                    value={c.rating ?? ''}
                    disabled={c.status === 'running' || busy !== null}
                    style={{ width: 'auto' }}
                    onChange={(e) => {
                      const rating = Number(e.target.value);
                      if (!rating) return;
                      void run('rate', async () => onChanged(await call('orchestration.rate', { runId: r.id, candidateId: c.id, rating })));
                    }}
                  >
                    <option value="">—</option>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {'★'.repeat(n)}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="subtle" style={{ margin: 0 }}>
        Ratings feed the routing history for this project. Review each candidate&apos;s change sets in Changes before applying.
      </p>
    </article>
  );
}
