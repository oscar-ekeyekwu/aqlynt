import { useMemo, useState } from 'react';
import type { SkillDTO } from '../../../shared/models';
import { call, useAsync } from '../api';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Field } from '../components/Field';
import { useConfirm } from '../components/Confirm';
import { useNav } from '../workspace/nav';
import { useApp } from '../state';

const SOURCE_TONE = { builtin: 'info', user: 'accent', community: 'warning' } as const;

export function SkillsSection() {
  const skills = useAsync(() => call('skills.list', {}), []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();
  const { navigate } = useNav();
  const { projectId } = useApp();

  const reload = () =>
    run('reload', async () => {
      skills.setData(await call('skills.reload', {}));
    }, 'Skills reloaded');

  const list = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const all = skills.data?.skills ?? [];
    return q ? all.filter((s) => `${s.name} ${s.description} ${s.category}`.toLowerCase().includes(q)) : all;
  }, [skills.data, filter]);

  const remove = async (skill: SkillDTO) => {
    const ok = await confirm({
      title: `Remove skill “${skill.name}”?`,
      body: <p>The skill folder will be removed from your {skill.source} skills directory.</p>,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    await run('remove', async () => {
      await call('skills.remove', { id: skill.id });
      if (selectedId === skill.id) setSelectedId(null);
      skills.reload();
    }, 'Skill removed');
  };

  return (
    <div className="stack">
      <SectionHeader
        title="Engineering skills"
        description="Reusable, provider-independent playbooks. Each skill defines its objective, required context, tools, steps, expected outputs and verification criteria."
        actions={
          <>
            <Button onClick={() => setImportOpen(true)}>Import…</Button>
            <Button onClick={() => void reload()} busy={busy === 'reload'}>
              Reload
            </Button>
          </>
        }
      />
      {skills.error ? <ErrorBanner message={skills.error} onRetry={skills.reload} /> : null}
      {skills.data && skills.data.errors.length > 0 ? (
        <Banner tone="warning" title={`${skills.data.errors.length} skill(s) failed to load`}>
          <ul className="list-plain mono">
            {skills.data.errors.map((e) => (
              <li key={e.path}>
                {e.path}: {e.message}
              </li>
            ))}
          </ul>
        </Banner>
      ) : null}
      <input type="search" aria-label="Filter skills" placeholder="Filter skills…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      {skills.loading && !skills.data ? <Loading /> : null}
      {!skills.loading && list.length === 0 ? <EmptyState title="No skills found" /> : null}
      <div className="grid-2">
        {list.map((s) => (
          <article key={s.id} className="card tight" style={{ borderColor: selectedId === s.id ? 'var(--accent)' : undefined }}>
            <div className="row between">
              <strong>{s.name}</strong>
              <div className="row">
                <Badge tone={SOURCE_TONE[s.source]}>{s.source}</Badge>
                {s.overridden ? <Badge tone="outline">overrides builtin</Badge> : null}
                <Badge tone="outline">v{s.version}</Badge>
              </div>
            </div>
            <p className="small muted" style={{ margin: '6px 0' }}>
              {s.description}
            </p>
            <div className="row small">
              <Badge tone="accent">{s.category}</Badge>
              {s.missingTools.length > 0 ? <Badge tone="warning">missing: {s.missingTools.join(', ')}</Badge> : null}
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <Button size="sm" onClick={() => setSelectedId(s.id)}>
                Details
              </Button>
              <Button size="sm" variant="primary" disabled={!projectId} onClick={() => navigate('sessions', { skillId: s.id })}>
                Run in session
              </Button>
              {s.source !== 'builtin' ? (
                <Button size="sm" variant="ghost" onClick={() => void remove(s)}>
                  Remove
                </Button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
      {selectedId ? <SkillDetail id={selectedId} onClose={() => setSelectedId(null)} /> : null}
      <ImportSkillModal open={importOpen} onClose={() => setImportOpen(false)} onImported={() => skills.reload()} />
      {dialog}
    </div>
  );
}

function SkillDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const detail = useAsync(() => call('skills.get', { id }), [id]);
  const d = detail.data;
  return (
    <Modal open wide title={d ? d.name : 'Skill'} onClose={onClose}>
      {detail.loading ? <Loading /> : null}
      {detail.error ? <ErrorBanner message={detail.error} onRetry={detail.reload} /> : null}
      {d ? (
        <div className="stack">
          <div className="row">
            <Badge tone={SOURCE_TONE[d.source]}>{d.source}</Badge>
            <Badge tone="accent">{d.category}</Badge>
            <Badge tone="outline">v{d.version}</Badge>
            {d.author ? <span className="subtle">by {d.author}</span> : null}
            {d.license ? <span className="subtle">· {d.license}</span> : null}
          </div>
          <p>{d.description}</p>
          <span className="subtle mono">{d.path}</span>
          {d.missingTools.length > 0 ? (
            <Banner tone="warning" title="Some tools are unavailable">
              {d.missingTools.join(', ')} — the skill can still run but those steps may be skipped.
            </Banner>
          ) : null}
          <div className="grid-2">
            <DetailList title="Objective" items={[d.objective]} />
            <DetailList title="Required context" items={d.requiredContext} />
            <DetailList title="Tools" items={d.tools} mono />
            <DetailList title="Expected outputs" items={d.outputs} />
          </div>
          <div>
            <h4>Steps</h4>
            <ol className="small">
              {d.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </div>
          <DetailList title="Verification criteria" items={d.verification} />
          {d.body ? (
            <details>
              <summary className="subtle">Full playbook</summary>
              <pre>{d.body}</pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

function DetailList({ title, items, mono = false }: { title: string; items: string[]; mono?: boolean }) {
  return (
    <div>
      <h4>{title}</h4>
      {items.length === 0 ? (
        <span className="subtle">—</span>
      ) : (
        <ul className={`small ${mono ? 'mono' : ''}`} style={{ margin: 0, paddingLeft: 18 }}>
          {items.map((it, i) => (
            <li key={i}>{it}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ImportSkillModal({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: () => void }) {
  const [path, setPath] = useState('');
  const [source, setSource] = useState<'user' | 'community'>('user');
  const { busy, run } = useRunner();

  const browse = () =>
    run('browse', async () => {
      const selected = await call('dialog.selectDirectory', { title: 'Select a skill folder (containing SKILL.md)' });
      if (selected) setPath(selected);
    });

  const doImport = () =>
    run(
      'import',
      async () => {
        await call('skills.import', { path, source });
        setPath('');
        onImported();
        onClose();
      },
      'Skill imported',
    );

  return (
    <Modal
      open={open}
      title="Import a skill"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void doImport()} busy={busy === 'import'} disabled={!path}>
            Import
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">
          A skill is a folder with a <code>SKILL.md</code> file. It is validated and copied into Aqlynt&apos;s skills directory.
          Community skills are text playbooks; they cannot run code by themselves and every tool they use still goes
          through your permissions.
        </p>
        <div className="row nowrap-row" style={{ alignItems: 'flex-end' }}>
          <div className="grow">
            <Field label="Folder">
              <input type="text" className="mono" value={path} onChange={(e) => setPath(e.target.value)} placeholder="Select a folder…" />
            </Field>
          </div>
          <Button onClick={() => void browse()} busy={busy === 'browse'}>
            Browse…
          </Button>
        </div>
        <Field label="Source">
          <select value={source} onChange={(e) => setSource(e.target.value as 'user' | 'community')}>
            <option value="user">User (written by me)</option>
            <option value="community">Community (from someone else)</option>
          </select>
        </Field>
      </div>
    </Modal>
  );
}
