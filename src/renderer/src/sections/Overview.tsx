import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { FileContentDTO, FileEntryDTO, LedgerEntryDTO, ProjectOverviewDTO } from '../../../shared/models';
import { call, errorMessage, useAsync, useEvent } from '../api';
import { useRunner } from '../toast';
import { Button } from '../components/Button';
import { Badge, Status } from '../components/Badge';
import { ErrorBanner } from '../components/ErrorBanner';
import { Loading, Spinner } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { Panel } from '../components/Panel';
import { CopyButton } from '../components/CopyButton';
import { useConfirm } from '../components/Confirm';
import { formatActor, formatBytes, formatDate, formatRelative, shortHash } from '../format';
import { readLocal, useApp, writeLocal } from '../state';
import { useNav } from '../workspace/nav';
import { PHASE_META, sessionPhase, useWorkspaceData } from '../workspace/data';
import { logTone } from '../workspace/ActivityPanel';

const LANG_TONES = ['var(--accent-ink)', 'var(--info)', 'var(--success)', 'var(--warning)', 'var(--danger)', 'var(--fg-3)'];

function initials(name: string): string {
  const parts = name.replace(/[-_.]/g, ' ').trim().split(/\s+/);
  return `${parts[0]?.[0] ?? '?'}${parts.length > 1 ? (parts[1]?.[0] ?? '') : (parts[0]?.[1] ?? '')}`;
}

export function OverviewSection({ projectId }: { projectId: string }) {
  const overview = useAsync(() => call('projects.overview', { projectId }), [projectId]);
  const { busy, run } = useRunner();
  const { reloadProjects, currentProject } = useApp();
  const { navigate } = useNav();
  const { dialog, confirm } = useConfirm();

  useEvent('knowledge.changed', (p) => p.projectId === projectId && overview.reload());

  const reindex = () =>
    run(
      'index',
      async () => {
        await call('projects.index', { projectId });
        overview.reload();
      },
      'Project re-indexed',
    );

  const setTrust = async (trusted: boolean) => {
    if (trusted) {
      const ok = await confirm({
        title: 'Trust this project?',
        body: (
          <div className="stack tight">
            <p style={{ margin: 0 }}>
              Trusting lets AQLYNT run the test, build and analysis commands it detects in this project (for example{' '}
              <code>npm test</code>) — still only when your permissions allow it, and always without a shell.
            </p>
            <p className="muted" style={{ margin: 0 }}>
              Only trust code you would run yourself. Untrusted projects never run project-defined commands.
            </p>
          </div>
        ),
        confirmLabel: 'Trust project',
      });
      if (!ok) return;
    }
    await run('trust', async () => {
      await call('projects.setTrust', { projectId, trusted });
      await reloadProjects();
      overview.reload();
    });
  };

  const data = overview.data;
  const project = data?.project ?? currentProject;

  return (
    <div className="stack loose">
      {project ? (
        <header className="project-hero" style={{ marginBottom: 0 }}>
          <span className="project-hero-mono" aria-hidden="true">
            {initials(project.name)}
          </span>
          <div className="grow" style={{ minWidth: 0 }}>
            <h1>{project.name}</h1>
            <div className="path-line">
              <Icon name="folder" size={13} />
              <span className="mono path-tail" title={project.rootPath}>
                <bdi>{project.rootPath}</bdi>
              </span>
              <CopyButton text={project.rootPath} label="Copy path" />
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              {data?.git?.isRepo ? (
                <Badge tone="outline">
                  <Icon name="branch" size={11} strokeWidth={2} />
                  {data.git.branch ?? 'detached'}
                </Badge>
              ) : (
                <Badge tone="outline">no Git</Badge>
              )}
              {project.trusted ? <Badge tone="success">trusted</Badge> : <Badge tone="outline">untrusted</Badge>}
              <Badge tone="outline">{project.preset} permissions</Badge>
            </div>
          </div>
          <div className="row hero-actions">
            <Button icon="refresh" onClick={() => void reindex()} busy={busy === 'index'}>
              Re-index
            </Button>
            <Button onClick={() => void setTrust(!project.trusted)} busy={busy === 'trust'} icon={project.trusted ? 'lock' : 'shieldCheck'}>
              {project.trusted ? 'Revoke trust' : 'Trust project…'}
            </Button>
            <Button variant="primary" icon="plus" onClick={() => navigate('sessions', { action: 'new-session' })}>
              New session
            </Button>
          </div>
        </header>
      ) : null}

      {overview.error ? <ErrorBanner message={overview.error} onRetry={overview.reload} /> : null}

      <NextSteps projectId={projectId} trusted={project?.trusted ?? false} />

      {overview.loading && !data ? <Loading label="Reading project…" /> : null}
      {data ? <Readout data={data} /> : null}

      <div className="home-grid">
        <div className="stack">
          <RecentSessions />
          <RecentActivity projectId={projectId} />
        </div>
        <div className="stack">{data ? <ProjectFacts data={data} onReindex={() => void reindex()} reindexing={busy === 'index'} /> : null}</div>
      </div>

      <Panel title="Files" icon="folder" meta="Read-only. Sensitive files are flagged and never shown to agents without approval." flush>
        <FileBrowser projectId={projectId} />
      </Panel>
      {dialog}
    </div>
  );
}

// ─────────────────────────────── Next steps ───────────────────────────────

function NextSteps({ projectId, trusted }: { projectId: string; trusted: boolean }) {
  const { navigate } = useNav();
  const { projectSessions } = useWorkspaceData();
  const agents = useAsync(() => call('agents.list', {}), []);
  const changes = useAsync(() => call('changes.list', { projectId }), [projectId]);
  useEvent('agents.changed', (list) => agents.setData(list));
  useEvent('changes.changed', (p) => p.projectId === projectId && changes.reload());
  const key = `aqlynt.nextSteps.hidden.${projectId}`;
  const [hidden, setHidden] = useState(() => readLocal(key) === '1');
  const [showHow, setShowHow] = useState(false);

  if (!agents.data || !changes.data) return null;

  const agentReady = agents.data.some((a) => a.enabled && a.status.availability === 'available');
  const hasSession = projectSessions.length > 0;
  const reviewed = changes.data.some((c) => c.status !== 'pending' && c.status !== 'conflict');
  const pending = changes.data.filter((c) => c.status === 'pending').length;
  const steps: Array<{ done: boolean; title: string; text: string; action?: ReactNode }> = [
    { done: true, title: 'Add a project', text: 'Agents can only work inside this folder, through AQLYNT’s audited tools.' },
    {
      done: agentReady,
      title: 'Make an agent available',
      text: 'Connect a model provider for AQLYNT’s native agent, or use a coding agent you have installed.',
      action: agentReady ? null : (
        <div className="row tight">
          <Button size="sm" onClick={() => navigate('agents')}>
            Detect agents
          </Button>
          <Button size="sm" variant="primary" onClick={() => navigate('providers', { action: 'add-provider' })}>
            Connect provider
          </Button>
        </div>
      ),
    },
    {
      done: hasSession,
      title: 'Start your first session',
      text: 'Describe a task. You will see each file read, search and command as the agent works.',
      action: hasSession ? null : (
        <Button size="sm" variant={agentReady ? 'primary' : 'secondary'} onClick={() => navigate('sessions', { action: 'new-session' })}>
          New session
        </Button>
      ),
    },
    {
      done: reviewed,
      title: 'Review a proposed change',
      text: 'Agent edits arrive as diffs. Nothing is written until you apply, and every apply can be reverted.',
      action:
        !reviewed && pending > 0 ? (
          <Button size="sm" variant="primary" onClick={() => navigate('changes')}>
            Review {pending}
          </Button>
        ) : null,
    },
    {
      done: trusted,
      title: 'Optional: trust this project',
      text: 'Lets agents run its detected tests and builds (still subject to your permissions).',
    },
  ];
  const required = steps.slice(0, 4);
  const allDone = required.every((s) => s.done);

  if (hidden || allDone) {
    return showHow ? (
      <HowItWorks onClose={() => setShowHow(false)} />
    ) : (
      <div className="row" style={{ marginTop: -12 }}>
        <button type="button" className="link small" onClick={() => setShowHow(true)}>
          How AQLYNT works
        </button>
      </div>
    );
  }

  const doneCount = required.filter((s) => s.done).length;
  return (
    <div className="stack">
      <HowItWorks />
      <Panel
        title="Get started"
        icon="flag"
        meta={`${doneCount} of ${required.length} done`}
        flush
        actions={
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              writeLocal(key, '1');
              setHidden(true);
            }}
          >
            Hide
          </Button>
        }
      >
        <ol className="checklist">
          {steps.map((s) => (
            <li key={s.title} className={`check-item${s.done ? ' done' : ''}`}>
              <span className="check-mark" aria-hidden="true">
                <Icon name="check" size={12} strokeWidth={2.4} />
              </span>
              <span className="check-text">
                <strong>
                  {s.title}
                  <span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span>
                </strong>
                <span>{s.text}</span>
              </span>
              {s.action}
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}

export function HowItWorks({ onClose }: { onClose?: () => void }) {
  const steps: Array<{ icon: IconName; title: string; text: string }> = [
    { icon: 'sessions', title: 'You set the task', text: 'Start a session and describe what you need.' },
    { icon: 'cpu', title: 'An agent works', text: 'It reads, searches and runs tools — only through AQLYNT.' },
    { icon: 'shieldCheck', title: 'You approve', text: 'Anything risky pauses until you say yes.' },
    { icon: 'diff', title: 'You review changes', text: 'Edits arrive as diffs to apply or reject.' },
    { icon: 'ledger', title: 'Everything is recorded', text: 'A ledger and snapshots make it all traceable and reversible.' },
  ];
  return (
    <section aria-label="How AQLYNT works" className="stack tight">
      <div className="row between">
        <span className="eyebrow">How AQLYNT works</span>
        {onClose ? (
          <button type="button" className="link small" onClick={onClose}>
            Hide
          </button>
        ) : null}
      </div>
      <ol className="how" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {steps.map((s, i) => (
          <li key={s.title} className="how-step">
            <span className="how-num">
              <Icon name={s.icon} size={15} />
              0{i + 1}
            </span>
            <strong>{s.title}</strong>
            <span>{s.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ─────────────────────────────── Readout ───────────────────────────────

function Readout({ data }: { data: ProjectOverviewDTO }) {
  const { index, git, knowledge } = data;
  const { pendingChanges } = useWorkspaceData();
  const { navigate } = useNav();
  return (
    <div className="readout" aria-label="Project status">
      <div className="readout-item">
        <span className="readout-label">Files</span>
        <span className="readout-value">
          {index ? index.fileCount.toLocaleString() : '—'}
          {index ? <span className="unit">{formatBytes(index.totalBytes)}</span> : null}
        </span>
      </div>
      <div className="readout-item">
        <span className="readout-label">Languages</span>
        <span className="readout-value">
          {index ? index.languages.length : '—'}
          {index?.languages[0] ? <span className="unit">{index.languages[0].language} leads</span> : null}
        </span>
      </div>
      <div className="readout-item">
        <span className="readout-label">Working tree</span>
        <span className="readout-value">
          {!git?.available || !git.isRepo ? (
            <span className="unit">snapshots only</span>
          ) : git.clean ? (
            <Status tone="success" label="clean" />
          ) : (
            <Status tone="warning" label={`${git.files.length} changed`} />
          )}
        </span>
      </div>
      <button type="button" className="readout-item button" onClick={() => navigate('knowledge')}>
        <span className="readout-label">Knowledge</span>
        <span className="readout-value">
          {knowledge ? knowledge.byStatus.verified : 0}
          <span className="unit">{knowledge && knowledge.byStatus.hypothesis > 0 ? `verified · ${knowledge.byStatus.hypothesis} to confirm` : 'verified'}</span>
        </span>
      </button>
      <button type="button" className="readout-item button" onClick={() => navigate('changes')}>
        <span className="readout-label">To review</span>
        <span className="readout-value">
          {pendingChanges ?? '—'}
          <span className="unit">{pendingChanges === 1 ? 'change' : 'changes'}</span>
        </span>
      </button>
      <div className="readout-item">
        <span className="readout-label">Indexed</span>
        <span className="readout-value" title={index ? formatDate(index.indexedAt) : undefined}>
          {index ? formatRelative(index.indexedAt) : <span className="unit">not yet</span>}
        </span>
      </div>
    </div>
  );
}

// ─────────────────────────────── Sessions & activity ───────────────────────────────

function RecentSessions() {
  const { projectSessions } = useWorkspaceData();
  const { approvals } = useApp();
  const { navigate } = useNav();
  const recent = projectSessions.slice(0, 5);
  return (
    <Panel
      title="Recent sessions"
      icon="sessions"
      flush
      actions={
        projectSessions.length > 0 ? (
          <Button size="sm" variant="ghost" onClick={() => navigate('sessions')}>
            All sessions
          </Button>
        ) : null
      }
    >
      {recent.length === 0 ? (
        <EmptyState plain icon="sessions" title="No sessions yet" action={<Button size="sm" variant="primary" icon="plus" onClick={() => navigate('sessions', { action: 'new-session' })}>New session</Button>}>
          Sessions you start appear here so you can pick up where you left off.
        </EmptyState>
      ) : (
        <div className="list flush">
          {recent.map((s) => {
            const meta = PHASE_META[sessionPhase(s, approvals)];
            return (
              <button key={s.id} type="button" className="list-row compact interactive" onClick={() => navigate('sessions', { sessionId: s.id })}>
                <span className={`dot tone-${meta.tone}${meta.pulse ? ' pulse' : ''}${meta.hollow ? ' hollow' : ''}`} aria-hidden="true" />
                <span className="list-row-main">
                  <span className="list-row-title">
                    <span className="truncate">{s.title}</span>
                  </span>
                  <span className="list-row-meta">
                    <span>{s.agentName}</span>
                    <span>{meta.label}</span>
                  </span>
                </span>
                <span className="subtle nowrap">{formatRelative(s.updatedAt)}</span>
              </button>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

function RecentActivity({ projectId }: { projectId: string }) {
  const { navigate } = useNav();
  const [entries, setEntries] = useState<LedgerEntryDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    call('ledger.query', { projectId, limit: 8 }).then(
      (rows) => !cancelled && setEntries([...rows].sort((a, b) => b.seq - a.seq)),
      (err: unknown) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEvent('ledger.appended', ({ projectId: pid, entry }) => {
    if (pid !== projectId) return;
    setEntries((list) => (list ? [entry, ...list.filter((e) => e.seq !== entry.seq)].slice(0, 8) : list));
  });

  return (
    <Panel
      title="Recent activity"
      icon="activity"
      flush
      actions={
        <Button size="sm" variant="ghost" onClick={() => navigate('ledger')}>
          Open ledger
        </Button>
      }
    >
      {error ? (
        <div style={{ padding: 12 }}>
          <ErrorBanner message={error} />
        </div>
      ) : null}
      {entries && entries.length === 0 ? (
        <EmptyState plain icon="activity" title="Nothing recorded yet">
          Every file read, command, approval and change in this project is recorded here.
        </EmptyState>
      ) : null}
      {entries && entries.length > 0 ? (
        <div className="activity-log" style={{ padding: '6px 0' }}>
          {entries.map((e) => (
            <button key={e.seq} type="button" className="log-line" style={{ gridTemplateColumns: '64px 130px minmax(0, 1fr)' }} title={`${formatDate(e.ts)} · ${formatActor(e.actor)}`} onClick={() => navigate('ledger', e.taskId ? { taskId: e.taskId } : {})}>
              <span className="log-time">{formatRelative(e.ts).replace(' ago', '')}</span>
              <span className={`log-type ${logTone(e.type)}`}>{e.type}</span>
              <span className="log-summary">{e.summary}</span>
            </button>
          ))}
        </div>
      ) : null}
      {!entries && !error ? (
        <div style={{ padding: 14 }}>
          <Loading />
        </div>
      ) : null}
    </Panel>
  );
}

// ─────────────────────────────── Project facts ───────────────────────────────

function ProjectFacts({ data, onReindex, reindexing }: { data: ProjectOverviewDTO; onReindex: () => void; reindexing: boolean }) {
  const { index, git } = data;
  const langs = index?.languages.slice(0, 6) ?? [];
  return (
    <>
      <Panel title="Languages" icon="hash" meta={index?.truncated ? 'index truncated at limits' : undefined}>
        {!index ? (
          <EmptyState plain title="Not indexed yet" action={<Button size="sm" onClick={onReindex} busy={reindexing}>Index now</Button>}>
            Indexing maps files, languages and entry points. It runs locally.
          </EmptyState>
        ) : langs.length === 0 ? (
          <span className="muted small">No source languages detected.</span>
        ) : (
          <>
            <div className="lang-bar" role="img" aria-label={langs.map((l) => `${l.language} ${((l.bytes / Math.max(1, index.totalBytes)) * 100).toFixed(0)}%`).join(', ')}>
              {langs.map((l, i) => (
                <span key={l.language} style={{ width: `${Math.max(1.5, (l.bytes / Math.max(1, index.totalBytes)) * 100)}%`, background: LANG_TONES[i] }} />
              ))}
            </div>
            <div className="lang-legend">
              {langs.map((l, i) => (
                <span key={l.language} style={{ display: 'contents' }}>
                  <span className="truncate">
                    <span className="swatch" style={{ background: LANG_TONES[i] }} />
                    {l.language}
                  </span>
                  <span className="subtle tabular">{l.files} files</span>
                  <span className="tabular" style={{ textAlign: 'right' }}>
                    {((l.bytes / Math.max(1, index.totalBytes)) * 100).toFixed(1)}%
                  </span>
                </span>
              ))}
            </div>
          </>
        )}
      </Panel>

      <Panel title="Git" icon="branch">
        {!git || !git.available ? (
          <p className="muted small" style={{ margin: 0 }}>
            Git is not installed or not detected. AQLYNT still works; checkpoints use local snapshots.
          </p>
        ) : !git.isRepo ? (
          <p className="muted small" style={{ margin: 0 }}>
            This folder is not a Git repository. Checkpoints use local snapshots instead.
          </p>
        ) : (
          <div className="stack tight">
            <dl className="kv small">
              <dt>Branch</dt>
              <dd className="mono">{git.branch ?? '(detached)'}</dd>
              <dt>HEAD</dt>
              <dd className="mono">{shortHash(git.head)}</dd>
              <dt>Ahead / behind</dt>
              <dd className="tabular">
                {git.ahead} / {git.behind}
              </dd>
              <dt>Working tree</dt>
              <dd>{git.clean ? <Status tone="success" label="clean" /> : <Status tone="warning" label={`${git.files.length} changed files`} />}</dd>
            </dl>
            {git.files.length > 0 ? (
              <details>
                <summary className="subtle">Show changed files</summary>
                <ul className="list-plain mono" style={{ fontSize: 11, marginTop: 6, maxHeight: 220, overflow: 'auto' }}>
                  {git.files.slice(0, 200).map((f) => (
                    <li key={f.path} className="truncate" title={f.path}>
                      <span className="muted">
                        {f.index}
                        {f.workingTree}
                      </span>{' '}
                      {f.path}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        )}
      </Panel>

      <Panel title="Manifests & entry points" icon="package">
        {!index || (index.manifests.length === 0 && index.entryPoints.length === 0) ? (
          <p className="muted small" style={{ margin: 0 }}>
            No manifests or entry points detected.
          </p>
        ) : (
          <div className="stack tight">
            {index.manifests.map((m) => (
              <details key={m.path}>
                <summary className="small">
                  <Badge tone="outline">{m.kind}</Badge> <span className="mono">{m.path}</span>
                  {m.name ? <span className="muted"> — {m.name}</span> : null}
                </summary>
                <div className="stack tight" style={{ padding: '8px 0 6px 14px' }}>
                  {m.scripts && Object.keys(m.scripts).length > 0 ? (
                    <div>
                      <span className="eyebrow">Scripts</span>
                      <ul className="list-plain mono" style={{ fontSize: 11 }}>
                        {Object.entries(m.scripts).map(([k, v]) => (
                          <li key={k} className="truncate" title={v}>
                            <strong>{k}</strong> <span className="muted">{v}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {m.dependencies && m.dependencies.length > 0 ? (
                    <div>
                      <span className="eyebrow">Dependencies · {m.dependencies.length}</span>
                      <div className="chips" style={{ marginTop: 4 }}>
                        {m.dependencies.slice(0, 40).map((d) => (
                          <Badge key={d} tone="outline" mono>
                            {d}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </details>
            ))}
            {index.entryPoints.length > 0 ? (
              <div>
                <span className="eyebrow">Entry points</span>
                <ul className="list-plain mono" style={{ fontSize: 11 }}>
                  {index.entryPoints.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </Panel>
    </>
  );
}

// ─────────────────────────────── File browser ───────────────────────────────

function sortEntries(entries: FileEntryDTO[]): FileEntryDTO[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function FileBrowser({ projectId }: { projectId: string }) {
  const [children, setChildren] = useState<Record<string, FileEntryDTO[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['']));
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set());
  const [treeError, setTreeError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [file, setFile] = useState<FileContentDTO | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileLoading, setFileLoading] = useState(false);

  const loadDir = useCallback(
    async (dir: string) => {
      setLoadingDirs((s) => new Set(s).add(dir));
      try {
        const entries = await call('projects.tree', dir ? { projectId, dir } : { projectId });
        setChildren((c) => ({ ...c, [dir]: sortEntries(entries) }));
        setTreeError(null);
      } catch (err) {
        setTreeError(errorMessage(err));
      } finally {
        setLoadingDirs((s) => {
          const next = new Set(s);
          next.delete(dir);
          return next;
        });
      }
    },
    [projectId],
  );

  useEffect(() => {
    setChildren({});
    setExpanded(new Set(['']));
    setSelected(null);
    setFile(null);
    void loadDir('');
  }, [projectId, loadDir]);

  const toggleDir = (dir: string) => {
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(dir)) next.delete(dir);
      else {
        next.add(dir);
        if (!children[dir]) void loadDir(dir);
      }
      return next;
    });
  };

  const openFile = async (path: string) => {
    setSelected(path);
    setFileLoading(true);
    setFileError(null);
    try {
      setFile(await call('projects.readFile', { projectId, path }));
    } catch (err) {
      setFile(null);
      setFileError(errorMessage(err));
    } finally {
      setFileLoading(false);
    }
  };

  const renderDir = (dir: string, depth: number): ReactNode => {
    const entries = children[dir];
    if (!entries) {
      return loadingDirs.has(dir) ? (
        <div style={{ paddingLeft: depth * 14 + 12, height: 26, display: 'flex', alignItems: 'center', gap: 6 }} className="subtle">
          <Spinner /> loading…
        </div>
      ) : null;
    }
    if (entries.length === 0) {
      return (
        <div style={{ paddingLeft: depth * 14 + 30 }} className="subtle">
          empty
        </div>
      );
    }
    return entries.map((e) => {
      const isDir = e.kind === 'directory';
      const isOpen = expanded.has(e.path);
      return (
        <div key={e.path}>
          <button
            type="button"
            className={`tree-node ${selected === e.path ? 'selected' : ''} ${e.ignored ? 'ignored' : ''}`}
            style={{ paddingLeft: depth * 14 + 8 }}
            onClick={() => (isDir ? toggleDir(e.path) : void openFile(e.path))}
            aria-expanded={isDir ? isOpen : undefined}
            title={e.path}
          >
            <span className="tree-icon" aria-hidden="true">
              {isDir ? <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} /> : null}
            </span>
            <Icon name={isDir ? 'folder' : 'file'} size={13} className="muted" />
            <span className="truncate grow">{e.name}</span>
            {e.sensitive ? <Badge tone="danger">sensitive</Badge> : null}
            {e.ignored ? <span className="subtle">ignored</span> : null}
          </button>
          {isDir && isOpen ? renderDir(e.path, depth + 1) : null}
        </div>
      );
    });
  };

  return (
    <div className="file-browser">
      <div className="tree" role="group" aria-label="Project files">
        {treeError ? (
          <div style={{ padding: 8 }}>
            <ErrorBanner message={treeError} onRetry={() => void loadDir('')} />
          </div>
        ) : null}
        {renderDir('', 0)}
      </div>
      <div className="file-view">
        {fileLoading ? (
          <div style={{ padding: 14 }}>
            <Loading label="Reading file…" />
          </div>
        ) : null}
        {fileError ? (
          <div style={{ padding: 12 }}>
            <ErrorBanner message={fileError} />
          </div>
        ) : null}
        {!selected && !fileLoading ? (
          <EmptyState plain icon="file" title="Select a file">
            Choose a file on the left to read it. Viewing here never changes anything.
          </EmptyState>
        ) : null}
        {file && !fileLoading ? (
          <>
            <div className="file-view-head">
              <Icon name="file" size={14} className="muted" />
              <span className="mono truncate grow">{file.path}</span>
              <span className="subtle">{formatBytes(file.size)}</span>
              {file.sensitive ? <Badge tone="danger">sensitive</Badge> : null}
              {file.binary ? <Badge tone="warning">binary</Badge> : null}
              {file.truncated ? <Badge tone="warning">truncated</Badge> : null}
              {!file.binary ? <CopyButton text={file.content} label="Copy file content" /> : null}
            </div>
            {file.binary ? <p className="muted" style={{ padding: 14, margin: 0 }}>Binary file — content not shown.</p> : <pre>{file.content}</pre>}
          </>
        ) : null}
      </div>
    </div>
  );
}
