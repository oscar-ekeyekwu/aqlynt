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

export function ToolsSection({ projectId }: { projectId: string | null }) {
  const [tab, setTab] = useState<'tools' | 'integrations'>('integrations');
  return (
    <div className="stack">
      <SectionHeader
        title="Tools & integrations"
        description="Optional engineering toolchains Aqlynt can detect and use. Nothing third-party is bundled or installed without your approval; missing tools simply make dependent features unavailable."
      />
      <Tabs
        label="Tools views"
        tabs={[
          { id: 'integrations', label: 'Integrations' },
          { id: 'tools', label: 'Engineering tools (MCP)' },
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
      {tools.error ? <ErrorBanner message={tools.error} onRetry={tools.reload} /> : null}
      {tools.loading && !tools.data ? <Loading /> : null}
      {tools.data ? <ToolTable tools={tools.data} /> : null}
    </div>
  );
}

function Integrations({ projectId }: { projectId: string | null }) {
  const list = useAsync(() => call('toolchain.list', projectId ? { projectId } : {}), [projectId]);
  const { busy, run } = useRunner();

  const refresh = () =>
    run('refresh', async () => {
      list.setData(await call('toolchain.refresh', projectId ? { projectId } : {}));
    }, 'Toolchain detection refreshed');

  const grouped = useMemo(() => {
    const map = new Map<IntegrationCategory, IntegrationDTO[]>();
    for (const i of list.data ?? []) {
      const arr = map.get(i.category) ?? [];
      arr.push(i);
      map.set(i.category, arr);
    }
    return Array.from(map.entries());
  }, [list.data]);

  const update = (updated: IntegrationDTO) => list.setData((l) => (l ?? []).map((x) => (x.id === updated.id ? updated : x)));

  return (
    <div className="stack">
      <div className="row between">
        <span className="subtle">
          {(list.data ?? []).filter((i) => i.status === 'available').length} available ·{' '}
          {(list.data ?? []).filter((i) => i.status === 'missing').length} missing ·{' '}
          {(list.data ?? []).filter((i) => i.status === 'planned').length} planned
        </span>
        <Button onClick={() => void refresh()} busy={busy === 'refresh'}>
          Re-detect
        </Button>
      </div>
      {list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
      {list.loading && !list.data ? <Loading label="Detecting toolchains…" /> : null}
      {!list.loading && grouped.length === 0 ? <EmptyState title="No integrations registered" /> : null}
      {grouped.map(([category, items]) => (
        <section key={category} className="stack tight">
          <h3>{CATEGORY_LABEL[category] ?? category}</h3>
          {items.map((i) => (
            <IntegrationCard key={i.id} integration={i} onUpdated={update} />
          ))}
        </section>
      ))}
    </div>
  );
}

function IntegrationCard({ integration: i, onUpdated }: { integration: IntegrationDTO; onUpdated: (i: IntegrationDTO) => void }) {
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

  return (
    <article className="card tight">
      <div className="row between">
        <div className="row">
          <strong>{i.name}</strong>
          <StatusBadge status={i.status} />
          {i.version ? <span className="subtle">v{i.version}</span> : null}
          {i.languages && i.languages.length > 0 ? <span className="subtle">{i.languages.join(', ')}</span> : null}
        </div>
        {i.status !== 'planned' ? (
          <Checkbox checked={i.enabled} onChange={(v) => void configure({ enabled: v })} label="Enabled" disabled={busy === 'configure'} />
        ) : null}
      </div>
      <p className="small muted" style={{ margin: '4px 0' }}>
        {i.description}
      </p>
      {i.path ? <div className="subtle mono">{i.path}</div> : null}
      {i.detail ? <div className="small">{i.detail}</div> : null}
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
        <details style={{ marginTop: 6 }}>
          <summary className="subtle">{i.targets.length} project targets</summary>
          <ul className="list-plain small">
            {i.targets.map((t) => (
              <li key={t.id}>
                <Badge tone="accent">{t.kind}</Badge> <strong>{t.label}</strong>{' '}
                <span className="mono subtle">
                  {[t.command, ...t.args].join(' ')} {t.cwd && t.cwd !== '.' ? `(in ${t.cwd})` : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {i.status !== 'planned' ? (
        <details style={{ marginTop: 6 }}>
          <summary className="subtle">Configure</summary>
          <div className="row nowrap-row" style={{ marginTop: 6 }}>
            <input
              type="text"
              className="mono"
              aria-label={`Custom path for ${i.name}`}
              placeholder="Custom executable path (optional)"
              value={path}
              onChange={(e) => setPath(e.target.value)}
            />
            <Button size="sm" onClick={() => void configure({ path: path.trim() || null })} busy={busy === 'configure'}>
              Save path
            </Button>
            {i.configuredPath ? (
              <Button size="sm" variant="ghost" onClick={() => { setPath(''); void configure({ path: null }); }}>
                Clear
              </Button>
            ) : null}
          </div>
        </details>
      ) : null}
      {(i.status === 'missing' || i.status === 'error') && i.install ? (
        <div className="banner info" style={{ marginTop: 6 }}>
          <div className="banner-body">
            <div className="small" style={{ whiteSpace: 'pre-wrap' }}>
              {i.install.instructions}
            </div>
            <div className="row small" style={{ marginTop: 4 }}>
              {i.install.license ? <span className="subtle">License: {i.install.license}</span> : null}
              {i.install.homepage && i.install.homepage.startsWith('https://') ? (
                <button type="button" className="link" onClick={() => openExternal(i.install?.homepage ?? '').catch((e: unknown) => toast('error', errorMessage(e)))}>
                  Homepage
                </button>
              ) : null}
            </div>
          </div>
          {i.install.command ? (
            <Button size="sm" onClick={() => void install()} busy={busy === 'install'} title={[i.install.command.command, ...i.install.command.args].join(' ')}>
              Install…
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
