import { useMemo, useState } from 'react';
import type { IntegrationCategory, IntegrationDTO } from '../../../shared/models';
import { call, errorMessage, openExternal, useAsync } from '../api';
import { useRunner, useToast } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, StatusBadge } from '../components/Badge';
import { ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Tabs } from '../components/Tabs';
import { Checkbox } from '../components/Field';
import { Icon } from '../components/Icon';
import { Segmented } from '../components/Segmented';
import { IntegrationsMap } from '../components/IntegrationsMap';
import { ToolTable } from './Mcp';

const CATEGORY_LABEL: Record<IntegrationCategory, string> = {
  vcs: 'Version control',
  lsp: 'Language servers',
  terminal: 'Terminal & execution',
  'test-runner': 'Test runners',
  'build-system': 'Build systems',
  'static-analysis': 'Static analysis',
  debugger: 'Debuggers',
  profiler: 'Profilers',
  runtime: 'Runtimes',
  'agent-cli': 'Agent CLIs',
  container: 'Containers',
  'browser-automation': 'Browser automation',
  database: 'Database tooling',
  'security-scanner': 'Security scanners',
  'binary-analysis': 'Binary analysis',
};

const STATUS_LABEL: Record<string, string> = {
  available: 'Detected',
  missing: 'Not found',
  planned: 'Planned — not yet supported',
  error: 'Error',
  disabled: 'Disabled',
};

export function ToolsSection({ projectId }: { projectId: string | null }) {
  const [tab, setTab] = useState<'tools' | 'integrations'>('integrations');
  return (
    <div className="stack">
      <SectionHeader
        title="Toolchain"
        description="Developer tools AQLYNT detected on this machine — Git, test runners, build systems and more. Agents use them only through AQLYNT’s tools. Nothing third-party is bundled or installed without your approval; a missing tool simply makes the features that need it unavailable."
      />
      <IntegrationsMap current="tools" />
      <Tabs
        label="Toolchain views"
        tabs={[
          { id: 'integrations', label: 'Detected tools' },
          { id: 'tools', label: 'What agents can do with them' },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'tools' ? <EngineeringTools projectId={projectId} /> : <Integrations projectId={projectId} />}
    </div>
  );
}

function EngineeringTools({ projectId }: { projectId: string | null }) {
  const tools = useAsync(() => call('tools.list', projectId ? { projectId } : {}), [projectId]);
  return (
    <div className="stack">
      <p className="muted small" style={{ margin: 0 }}>
        The engineering tools agents can call{projectId ? ' in this project' : ''}, and which of them are available given the toolchain
        detected here.
      </p>
      {tools.error ? <ErrorBanner message={tools.error} onRetry={tools.reload} /> : null}
      {tools.loading && !tools.data ? <Loading /> : null}
      {tools.data ? <ToolTable tools={tools.data} /> : null}
    </div>
  );
}

type Filter = 'all' | 'available' | 'missing';

function Integrations({ projectId }: { projectId: string | null }) {
  const list = useAsync(() => call('toolchain.list', projectId ? { projectId } : {}), [projectId]);
  const [filter, setFilter] = useState<Filter>('all');
  const { busy, run } = useRunner();

  const refresh = () =>
    run(
      'refresh',
      async () => {
        list.setData(await call('toolchain.refresh', projectId ? { projectId } : {}));
      },
      'Toolchain detection refreshed',
    );

  const all = list.data ?? [];
  const counts = {
    available: all.filter((i) => i.status === 'available').length,
    missing: all.filter((i) => i.status === 'missing' || i.status === 'error').length,
  };

  const grouped = useMemo(() => {
    const map = new Map<IntegrationCategory, IntegrationDTO[]>();
    for (const i of list.data ?? []) {
      if (filter === 'available' && i.status !== 'available') continue;
      if (filter === 'missing' && i.status !== 'missing' && i.status !== 'error') continue;
      const arr = map.get(i.category) ?? [];
      arr.push(i);
      map.set(i.category, arr);
    }
    return Array.from(map.entries());
  }, [list.data, filter]);

  const update = (updated: IntegrationDTO) => list.setData((l) => (l ?? []).map((x) => (x.id === updated.id ? updated : x)));

  return (
    <div className="stack">
      <div className="row between">
        <Segmented
          label="Filter tools"
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: all.length },
            { id: 'available', label: 'Detected', count: counts.available },
            { id: 'missing', label: 'Not found', count: counts.missing },
          ]}
        />
        <Button icon="refresh" onClick={() => void refresh()} busy={busy === 'refresh'}>
          Re-detect
        </Button>
      </div>
      {list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
      {list.loading && !list.data ? <Loading label="Detecting toolchains…" /> : null}
      {!list.loading && grouped.length === 0 ? <EmptyState icon="package" title="Nothing in this view" /> : null}
      {grouped.length > 0 ? (
        <div className="list">
          {grouped.map(([category, items]) => (
            <div key={category}>
              <div className="list-group-title eyebrow">{CATEGORY_LABEL[category] ?? category}</div>
              {items.map((i) => (
                <IntegrationRow key={i.id} integration={i} onUpdated={update} />
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function IntegrationRow({ integration: i, onUpdated }: { integration: IntegrationDTO; onUpdated: (i: IntegrationDTO) => void }) {
  const toast = useToast();
  const [path, setPath] = useState(i.configuredPath ?? '');
  const { busy, run } = useRunner();

  const configure = (patch: { enabled?: boolean; path?: string | null }) =>
    run('configure', async () => onUpdated(await call('toolchain.configure', { id: i.id, ...patch })));

  const install = () =>
    run('install', async () => {
      const res = await call('toolchain.install', { id: i.id });
      toast(res.started ? 'info' : 'warning', res.message);
    });

  const planned = i.status === 'planned';

  return (
    <article className="list-row" style={planned ? { opacity: 0.7 } : undefined}>
      <div className="list-row-main">
        <div className="list-row-title">
          <strong>{i.name}</strong>
          {i.version ? <span className="subtle mono">v{i.version}</span> : null}
          {i.languages && i.languages.length > 0 ? <span className="subtle">{i.languages.join(', ')}</span> : null}
        </div>
        <div className="list-row-meta">
          <StatusBadge status={i.status} label={STATUS_LABEL[i.status] ?? i.status} />
          {i.path ? <span className="mono truncate">{i.path}</span> : null}
        </div>
        <p className="list-row-desc" style={{ marginTop: 2 }}>
          {i.description}
        </p>
        {i.detail ? <div className="small muted">{i.detail}</div> : null}
        {i.capabilities.length > 0 ? (
          <div className="chips" style={{ marginTop: 4 }}>
            {i.capabilities.map((c) => (
              <Badge key={c} tone="outline">
                {c}
              </Badge>
            ))}
          </div>
        ) : null}
        {i.targets && i.targets.length > 0 ? (
          <details className="list-row-extra">
            <summary className="subtle">{i.targets.length} targets found in this project</summary>
            <ul className="list-plain small" style={{ marginTop: 6 }}>
              {i.targets.map((t) => (
                <li key={t.id} className="row tight nowrap-row">
                  <Badge tone="outline">{t.kind}</Badge> <strong>{t.label}</strong>
                  <span className="mono subtle truncate">
                    {[t.command, ...t.args].join(' ')} {t.cwd && t.cwd !== '.' ? `(in ${t.cwd})` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {!planned ? (
          <details className="list-row-extra">
            <summary className="subtle">Use a custom executable path</summary>
            <div className="row nowrap-row" style={{ marginTop: 6 }}>
              <input
                type="text"
                className="mono"
                aria-label={`Custom path for ${i.name}`}
                placeholder="Path to the executable (optional)"
                value={path}
                onChange={(e) => setPath(e.target.value)}
              />
              <Button size="sm" onClick={() => void configure({ path: path.trim() || null })} busy={busy === 'configure'}>
                Save path
              </Button>
              {i.configuredPath ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPath('');
                    void configure({ path: null });
                  }}
                >
                  Clear
                </Button>
              ) : null}
            </div>
          </details>
        ) : null}
        {(i.status === 'missing' || i.status === 'error') && i.install ? (
          <div className="stack tight list-row-extra inset-box">
            <span className="eyebrow">How to install</span>
            <div className="small" style={{ whiteSpace: 'pre-wrap' }}>
              {i.install.instructions}
            </div>
            <div className="row small">
              {i.install.license ? <span className="subtle">Licence: {i.install.license}</span> : null}
              {i.install.homepage && i.install.homepage.startsWith('https://') ? (
                <button type="button" className="link row tight" onClick={() => openExternal(i.install?.homepage ?? '').catch((e: unknown) => toast('error', errorMessage(e)))}>
                  Homepage <Icon name="external" size={12} />
                </button>
              ) : null}
              <span className="grow" />
              {i.install.command ? (
                <Button size="sm" icon="download" onClick={() => void install()} busy={busy === 'install'} title={[i.install.command.command, ...i.install.command.args].join(' ')}>
                  Install…
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {!planned ? (
        <div className="list-row-actions">
          <Checkbox checked={i.enabled} onChange={(v) => void configure({ enabled: v })} label="Enabled" disabled={busy === 'configure'} />
        </div>
      ) : null}
    </article>
  );
}
