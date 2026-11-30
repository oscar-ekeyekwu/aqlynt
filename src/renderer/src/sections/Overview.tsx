import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { FileContentDTO, FileEntryDTO, ProjectOverviewDTO } from '../../../shared/models';
import { call, errorMessage, useAsync } from '../api';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, StatusBadge } from '../components/Badge';
import { ErrorBanner } from '../components/ErrorBanner';
import { Loading, Spinner } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { formatBytes, formatDate, formatRelative, shortHash } from '../format';
import { useApp } from '../state';

export function OverviewSection({ projectId }: { projectId: string }) {
  const overview = useAsync(() => call('projects.overview', { projectId }), [projectId]);
  const { busy, run } = useRunner();
  const { reloadProjects } = useApp();

  const reindex = () =>
    run(
      'index',
      async () => {
        await call('projects.index', { projectId });
        overview.reload();
      },
      'Project re-indexed',
    );

  const setTrust = (trusted: boolean) =>
    run('trust', async () => {
      await call('projects.setTrust', { projectId, trusted });
      await reloadProjects();
      overview.reload();
    });

  return (
    <div className="stack">
      <SectionHeader
        title="Overview"
        description="What Aqlynt knows about this project. Indexing and analysis run locally on this machine."
        actions={
          <Button onClick={() => void reindex()} busy={busy === 'index'}>
            Re-index
          </Button>
        }
      />
      {overview.error ? <ErrorBanner message={overview.error} onRetry={overview.reload} /> : null}
      {overview.loading && !overview.data ? <Loading label="Loading project overview…" /> : null}
      {overview.data ? (
        <OverviewCards data={overview.data} onTrust={(t) => void setTrust(t)} trustBusy={busy === 'trust'} />
      ) : null}
      <div className="card">
        <div className="card-header">
          <h3>Files</h3>
          <span className="subtle">Sensitive files are flagged and their content is only readable by you.</span>
        </div>
        <FileBrowser projectId={projectId} />
      </div>
    </div>
  );
}

function OverviewCards({
  data,
  onTrust,
  trustBusy,
}: {
  data: ProjectOverviewDTO;
  onTrust: (trusted: boolean) => void;
  trustBusy: boolean;
}) {
  const { project, index, git, knowledge } = data;
  return (
    <div className="grid-2">
      <section className="card" aria-label="Project">
        <div className="card-header">
          <h3>{project.name}</h3>
          <div className="row">
            {project.trusted ? <Badge tone="success">trusted</Badge> : <Badge tone="warning">untrusted</Badge>}
            {project.isGitRepo ? <Badge tone="info">git</Badge> : <Badge tone="outline">no git</Badge>}
            <Badge tone="accent">{project.preset} policy</Badge>
          </div>
        </div>
        <dl className="kv">
          <dt>Path</dt>
          <dd className="mono">{project.rootPath}</dd>
          <dt>Added</dt>
          <dd>{formatDate(project.addedAt)}</dd>
          <dt>Last opened</dt>
          <dd>{formatRelative(project.lastOpenedAt)}</dd>
        </dl>
        <div className="divider" />
        <div className="row between">
          <span className="small muted">
            {project.trusted
              ? 'Trusted projects can run detected tooling once permissions allow it.'
              : 'Untrusted projects never run project-defined commands.'}
          </span>
          <Button size="sm" busy={trustBusy} onClick={() => onTrust(!project.trusted)}>
            {project.trusted ? 'Revoke trust' : 'Trust project'}
          </Button>
        </div>
      </section>

      <section className="card" aria-label="Index">
        <div className="card-header">
          <h3>Index</h3>
          {index ? <span className="subtle">Indexed {formatRelative(index.indexedAt)}</span> : null}
        </div>
        {!index ? (
          <p className="muted">Not indexed yet. Use Re-index to build the project map.</p>
        ) : (
          <div className="stack tight">
            <div className="grid-3">
              <div className="stat">
                <span className="stat-value">{index.fileCount.toLocaleString()}</span>
                <span className="stat-label">files</span>
              </div>
              <div className="stat">
                <span className="stat-value">{formatBytes(index.totalBytes)}</span>
                <span className="stat-label">total size</span>
              </div>
              <div className="stat">
                <span className="stat-value">{index.skippedFiles.toLocaleString()}</span>
                <span className="stat-label">skipped</span>
              </div>
            </div>
            {index.truncated ? <Badge tone="warning">index truncated (limits reached)</Badge> : null}
            <h4>Languages</h4>
            {index.languages.length === 0 ? (
              <span className="muted small">No source languages detected.</span>
            ) : (
              <ul className="list-plain">
                {index.languages.slice(0, 8).map((l) => {
                  const pct = index.totalBytes > 0 ? (l.bytes / index.totalBytes) * 100 : 0;
                  return (
                    <li key={l.language} className="row nowrap-row">
                      <span style={{ width: 120 }} className="truncate">
                        {l.language}
                      </span>
                      <span className="bar grow" aria-hidden="true">
                        <span style={{ width: `${Math.max(2, pct)}%` }} />
                      </span>
                      <span className="subtle nowrap">
                        {l.files} files · {pct.toFixed(1)}%
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="card" aria-label="Manifests and entry points">
        <div className="card-header">
          <h3>Manifests &amp; entry points</h3>
        </div>
        {!index || (index.manifests.length === 0 && index.entryPoints.length === 0) ? (
          <p className="muted">No manifests or entry points detected.</p>
        ) : (
          <div className="stack tight">
            {index.manifests.map((m) => (
              <details key={m.path}>
                <summary>
                  <Badge tone="accent">{m.kind}</Badge> <span className="mono">{m.path}</span>
                  {m.name ? <span className="muted"> — {m.name}</span> : null}
                </summary>
                <div className="stack tight" style={{ padding: '6px 0 6px 12px' }}>
                  {m.scripts && Object.keys(m.scripts).length > 0 ? (
                    <div>
                      <span className="field-label">Scripts</span>
                      <ul className="list-plain small mono">
                        {Object.entries(m.scripts).map(([k, v]) => (
                          <li key={k}>
                            <strong>{k}</strong>: {v}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {m.dependencies && m.dependencies.length > 0 ? (
                    <div className="small">
                      <span className="field-label">Dependencies ({m.dependencies.length})</span>
                      <div className="chips">
                        {m.dependencies.slice(0, 40).map((d) => (
                          <Badge key={d} tone="outline">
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
              <>
                <h4>Entry points</h4>
                <ul className="list-plain mono small">
                  {index.entryPoints.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        )}
      </section>

      <section className="card" aria-label="Git">
        <div className="card-header">
          <h3>Git</h3>
          {git?.isRepo ? (git.clean ? <Badge tone="success">clean</Badge> : <Badge tone="warning">changes</Badge>) : null}
        </div>
        {!git || !git.available ? (
          <p className="muted">Git is not installed or not detected. Aqlynt still works; checkpoints use local snapshots.</p>
        ) : !git.isRepo ? (
          <p className="muted">This folder is not a Git repository. Checkpoints use local snapshots.</p>
        ) : (
          <div className="stack tight">
            <dl className="kv">
              <dt>Branch</dt>
              <dd className="mono">{git.branch ?? '(detached)'}</dd>
              <dt>HEAD</dt>
              <dd className="mono">{shortHash(git.head)}</dd>
              <dt>Ahead / behind</dt>
              <dd>
                {git.ahead} / {git.behind}
              </dd>
            </dl>
            {git.files.length > 0 ? (
              <details>
                <summary>{git.files.length} changed files</summary>
                <ul className="list-plain mono small">
                  {git.files.slice(0, 200).map((f) => (
                    <li key={f.path}>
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
      </section>

      <section className="card" aria-label="Knowledge">
        <div className="card-header">
          <h3>Project knowledge</h3>
          {knowledge ? <span className="subtle">Refreshed {formatRelative(knowledge.lastRefreshedAt)}</span> : null}
        </div>
        {!knowledge ? (
          <p className="muted">No knowledge recorded yet.</p>
        ) : (
          <div className="row">
            <StatusBadge status="verified" /> {knowledge.byStatus.verified}
            <StatusBadge status="hypothesis" /> {knowledge.byStatus.hypothesis}
            <StatusBadge status="stale" /> {knowledge.byStatus.stale}
            <StatusBadge status="rejected" /> {knowledge.byStatus.rejected}
          </div>
        )}
      </section>
    </div>
  );
}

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
        <div style={{ paddingLeft: depth * 14 + 8 }} className="subtle">
          <Spinner /> loading…
        </div>
      ) : null;
    }
    if (entries.length === 0) {
      return (
        <div style={{ paddingLeft: depth * 14 + 8 }} className="subtle">
          (empty)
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
              {isDir ? (isOpen ? '▾' : '▸') : '·'}
            </span>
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
        {treeError ? <ErrorBanner message={treeError} onRetry={() => void loadDir('')} /> : null}
        {renderDir('', 0)}
      </div>
      <div className="stack tight" style={{ minWidth: 0 }}>
        {fileLoading ? <Loading label="Reading file…" /> : null}
        {fileError ? <ErrorBanner message={fileError} /> : null}
        {!selected && !fileLoading ? (
          <EmptyState title="Select a file">Choose a file on the left to view it read-only.</EmptyState>
        ) : null}
        {file && !fileLoading ? (
          <>
            <div className="row">
              <strong className="mono truncate grow">{file.path}</strong>
              <span className="subtle">{formatBytes(file.size)}</span>
              {file.sensitive ? <Badge tone="danger">sensitive</Badge> : null}
              {file.binary ? <Badge tone="warning">binary</Badge> : null}
              {file.truncated ? <Badge tone="warning">truncated</Badge> : null}
            </div>
            {file.binary ? (
              <p className="muted">Binary file — content not shown.</p>
            ) : (
              <pre style={{ maxHeight: 520 }}>{file.content}</pre>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
