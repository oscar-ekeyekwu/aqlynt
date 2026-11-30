import { useState } from 'react';
import type { KnowledgeFactDTO, KnowledgeKind, KnowledgeStatus } from '../../../shared/models';
import { call, useAsync, useEvent } from '../api';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, StatusBadge, statusTone } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Field } from '../components/Field';
import { formatActor, formatRelative, splitLines } from '../format';

const KINDS: KnowledgeKind[] = [
  'architecture',
  'module',
  'entrypoint',
  'dependency',
  'convention',
  'decision',
  'issue',
  'finding',
  'test-result',
  'build-result',
  'task',
];
const ADDABLE_KINDS = ['architecture', 'module', 'entrypoint', 'dependency', 'convention', 'decision', 'issue', 'finding'] as const;
type AddableKind = (typeof ADDABLE_KINDS)[number];
const STATUSES: KnowledgeStatus[] = ['verified', 'hypothesis', 'stale', 'rejected'];

const STATUS_HELP: Record<KnowledgeStatus, string> = {
  verified: 'Confirmed by an analyzer, a tool result, or you.',
  hypothesis: 'Proposed by an agent and not yet confirmed.',
  stale: 'The source files changed since this was recorded.',
  rejected: 'Marked as incorrect. Kept for history.',
};

export function KnowledgeSection({ projectId }: { projectId: string }) {
  const [kind, setKind] = useState<KnowledgeKind | ''>('');
  const [status, setStatus] = useState<KnowledgeStatus | ''>('');
  const summary = useAsync(() => call('knowledge.summary', { projectId }), [projectId]);
  const facts = useAsync(
    () => call('knowledge.list', { projectId, ...(kind ? { kind } : {}), ...(status ? { status } : {}) }),
    [projectId, kind, status],
  );
  const [addOpen, setAddOpen] = useState(false);
  const { busy, run } = useRunner();

  useEvent('knowledge.changed', (p) => {
    if (p.projectId !== projectId) return;
    summary.reload();
    facts.reload();
  });

  const refresh = () =>
    run(
      'refresh',
      async () => {
        const s = await call('knowledge.refresh', { projectId });
        summary.setData(s);
        facts.reload();
      },
      'Project knowledge refreshed',
    );

  const setFactStatus = (fact: KnowledgeFactDTO, next: 'verified' | 'hypothesis' | 'rejected') =>
    run(`${fact.id}:${next}`, async () => {
      const updated = await call('knowledge.setStatus', { projectId, factId: fact.id, status: next });
      facts.setData((list) => (list ?? []).map((f) => (f.id === updated.id ? updated : f)));
      summary.reload();
    });

  const s = summary.data;
  const list = facts.data ?? [];

  return (
    <div className="stack">
      <SectionHeader
        title="Project knowledge"
        description="What AQLYNT and its agents have learned about this codebase — architecture, modules, conventions, decisions. Confirmed facts are kept apart from agent guesses, and a fact is marked stale as soon as its source files change."
        actions={
          <>
            <Button onClick={() => setAddOpen(true)}>Add fact</Button>
            <Button variant="primary" onClick={() => void refresh()} busy={busy === 'refresh'}>
              Refresh analysis
            </Button>
          </>
        }
      />
      {summary.error ? <ErrorBanner message={summary.error} onRetry={summary.reload} /> : null}
      {s ? (
        <div className="readout" role="group" aria-label="Filter facts by status">
          <button type="button" className="readout-item button" onClick={() => setStatus('')} aria-pressed={status === ''} title="Show every fact">
            <span className="readout-label">All facts</span>
            <span className="readout-value">
              {s.total}
              <span className="unit">refreshed {formatRelative(s.lastRefreshedAt)}</span>
            </span>
          </button>
          {STATUSES.map((st) => (
            <button
              key={st}
              type="button"
              className="readout-item button"
              onClick={() => setStatus(status === st ? '' : st)}
              aria-pressed={status === st}
              title={STATUS_HELP[st]}
            >
              <span className="readout-label">{st}</span>
              <span className="readout-value">
                <span className={`dot tone-${statusTone(st).tone}${statusTone(st).hollow ? ' hollow' : ''}`} aria-hidden="true" />
                {s.byStatus[st]}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="row">
        <label className="row small">
          <span>Kind</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as KnowledgeKind | '')} style={{ width: 'auto' }}>
            <option value="">All kinds</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
                {s?.byKind[k] !== undefined ? ` (${s.byKind[k]})` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="row small">
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as KnowledgeStatus | '')} style={{ width: 'auto' }}>
            <option value="">All statuses</option>
            {STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </label>
      </div>
      {facts.error ? <ErrorBanner message={facts.error} onRetry={facts.reload} /> : null}
      {facts.loading && !facts.data ? <Loading /> : null}
      {!facts.loading && list.length === 0 ? (
        <EmptyState title="No facts match" action={<Button onClick={() => void refresh()}>Run analysis</Button>}>
          Run the analyzers to map architecture, dependencies, entry points and conventions.
        </EmptyState>
      ) : null}
      {list.map((f) => (
        <article key={f.id} className={`fact-card ${f.status}`}>
          <div className="row between">
            <div className="row">
              <StatusBadge status={f.status} />
              <Badge tone="outline">{f.kind}</Badge>
              <strong>{f.title}</strong>
            </div>
            <div className="row">
              {f.status !== 'verified' ? (
                <Button size="sm" onClick={() => void setFactStatus(f, 'verified')} busy={busy === `${f.id}:verified`}>
                  Verify
                </Button>
              ) : null}
              {f.status !== 'hypothesis' ? (
                <Button size="sm" onClick={() => void setFactStatus(f, 'hypothesis')} busy={busy === `${f.id}:hypothesis`}>
                  Mark hypothesis
                </Button>
              ) : null}
              {f.status !== 'rejected' ? (
                <Button size="sm" onClick={() => void setFactStatus(f, 'rejected')} busy={busy === `${f.id}:rejected`}>
                  Reject
                </Button>
              ) : null}
            </div>
          </div>
          <p style={{ whiteSpace: 'pre-wrap', margin: '8px 0' }}>{f.statement}</p>
          {f.status === 'stale' && f.staleReason ? <Banner tone="warning">Stale: {f.staleReason}</Banner> : null}
          <details>
            <summary className="subtle">
              Provenance: {f.provenance.source}
              {f.provenance.analyzer ? ` · ${f.provenance.analyzer}` : ''}
              {f.provenance.actor ? ` · ${formatActor(f.provenance.actor)}` : ''} · updated {formatRelative(f.updatedAt)}
              {f.verifiedAt ? ` · verified ${formatRelative(f.verifiedAt)}` : ''}
            </summary>
            <div className="stack tight" style={{ marginTop: 6 }}>
              {f.provenance.evidence.length > 0 ? (
                <div>
                  <span className="field-label">Evidence</span>
                  <ul className="small">
                    {f.provenance.evidence.map((ev, i) => (
                      <li key={i}>{ev}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {f.sourceFiles.length > 0 ? (
                <div>
                  <span className="field-label">Source files</span>
                  <ul className="list-plain mono small">
                    {f.sourceFiles.map((sf) => (
                      <li key={sf.path}>
                        {sf.path} <span className="subtle">{sf.hash ? sf.hash.slice(0, 10) : '(missing)'}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {f.tags.length > 0 ? (
                <div className="chips">
                  {f.tags.map((t) => (
                    <Badge key={t} tone="outline">
                      {t}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          </details>
        </article>
      ))}
      <AddFactModal
        open={addOpen}
        projectId={projectId}
        onClose={() => setAddOpen(false)}
        onAdded={(fact) => {
          facts.setData((l) => [fact, ...(l ?? [])]);
          summary.reload();
          setAddOpen(false);
        }}
      />
    </div>
  );
}

function AddFactModal({
  open,
  projectId,
  onClose,
  onAdded,
}: {
  open: boolean;
  projectId: string;
  onClose: () => void;
  onAdded: (fact: KnowledgeFactDTO) => void;
}) {
  const [kind, setKind] = useState<AddableKind>('decision');
  const [title, setTitle] = useState('');
  const [statement, setStatement] = useState('');
  const [tags, setTags] = useState('');
  const [files, setFiles] = useState('');
  const { busy, run } = useRunner();

  const save = () =>
    run(
      'save',
      async () => {
        const tagList = tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        const fileList = splitLines(files);
        const fact = await call('knowledge.add', {
          projectId,
          kind,
          title: title.trim(),
          statement: statement.trim(),
          ...(tagList.length ? { tags: tagList } : {}),
          ...(fileList.length ? { sourceFiles: fileList } : {}),
        });
        setTitle('');
        setStatement('');
        setTags('');
        setFiles('');
        onAdded(fact);
      },
      'Fact recorded',
    );

  return (
    <Modal
      open={open}
      title="Add a project fact"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} busy={busy === 'save'} disabled={!title.trim() || !statement.trim()}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="muted small">Facts you add are recorded as verified by you.</p>
        <div className="form-grid">
          <Field label="Kind">
            <select value={kind} onChange={(e) => setKind(e.target.value as AddableKind)}>
              {ADDABLE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Title">
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
          </Field>
        </div>
        <Field label="Statement">
          <textarea value={statement} onChange={(e) => setStatement(e.target.value)} rows={5} />
        </Field>
        <Field label="Tags" hint="Comma separated">
          <input type="text" value={tags} onChange={(e) => setTags(e.target.value)} />
        </Field>
        <Field label="Source files" hint="Project-relative paths, one per line. Used to detect when this fact goes stale.">
          <textarea className="mono" value={files} onChange={(e) => setFiles(e.target.value)} rows={3} />
        </Field>
      </div>
    </Modal>
  );
}
