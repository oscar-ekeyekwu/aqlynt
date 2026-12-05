import { useEffect, useState } from 'react';
import type { AgentCapabilityProfile, AgentDTO, AgentRuntimeKind, ProviderDTO, TaskCategory } from '../../../shared/models';
import { call, errorMessage, openExternal, useAsync, useEvent } from '../api';
import { useRunner, useToast } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, LocalityBadge, StatusBadge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Checkbox, Field } from '../components/Field';
import { Icon } from '../components/Icon';
import { Tooltip } from '../components/Tooltip';
import { Segmented } from '../components/Segmented';
import { CodeBlock } from '../components/Markdown';
import { IntegrationsMap } from '../components/IntegrationsMap';
import { useConfirm } from '../components/Confirm';
import { envToLines, formatRelative, parseEnvLines, runtimeLabel, splitLines } from '../format';
import { useNav } from '../workspace/nav';

const CATEGORIES: TaskCategory[] = [
  'understand',
  'architecture',
  'implement',
  'debug',
  'refactor',
  'review',
  'security',
  'database',
  'test',
  'readiness',
  'general',
];

const AVAILABILITY_LABEL: Record<string, string> = {
  available: 'Ready',
  'not-installed': 'Not installed',
  misconfigured: 'Needs configuration',
  error: 'Error',
  checking: 'Checking…',
  disabled: 'Disabled',
};

export function AgentsSection() {
  const { params } = useNav();
  return (
    <div className="stack">
      <SectionHeader
        title="Agents"
        description="The agents that do the work. External agents (ACP) are coding CLIs you install separately and run with their own model access. Native agents run inside AQLYNT on a model provider you connect."
      />
      <IntegrationsMap current="agents" />
      <AgentList openNewOn={params.action === 'add-agent' ? params.nonce : undefined} />
    </div>
  );
}

type AgentFilter = 'all' | 'ready' | 'setup';

/** Agent registry list. Used by the Agents section and the onboarding wizard (`compact`). */
export function AgentList({ compact = false, openNewOn }: { compact?: boolean; openNewOn?: number }) {
  const agents = useAsync(() => call('agents.list', {}), []);
  const [editing, setEditing] = useState<AgentDTO | 'new' | null>(null);
  const [filter, setFilter] = useState<AgentFilter>('all');
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();

  useEvent('agents.changed', (list) => agents.setData(list));

  useEffect(() => {
    if (openNewOn !== undefined) setEditing('new');
  }, [openNewOn]);

  const refresh = (agentId?: string) =>
    run(`refresh:${agentId ?? 'all'}`, async () => {
      agents.setData(await call('agents.refresh', agentId ? { agentId } : {}));
    });

  const setEnabled = (a: AgentDTO, enabled: boolean) =>
    run(`enable:${a.id}`, async () => {
      const updated = await call('agents.setEnabled', { agentId: a.id, enabled });
      agents.setData((list) => (list ?? []).map((x) => (x.id === updated.id ? updated : x)));
    });

  const remove = async (a: AgentDTO) => {
    const ok = await confirm({
      title: `Remove ${a.name}?`,
      body: <p>This removes the agent definition from AQLYNT. Installed software is not affected.</p>,
      confirmLabel: 'Remove agent',
      danger: true,
    });
    if (!ok) return;
    await run(`remove:${a.id}`, async () => {
      await call('agents.remove', { agentId: a.id });
      agents.reload();
    });
  };

  const all = agents.data ?? [];
  const isReady = (a: AgentDTO) => a.enabled && a.status.availability === 'available';
  const ready = all.filter(isReady).length;
  const list = all.filter((a) => (filter === 'ready' ? isReady(a) : filter === 'setup' ? !isReady(a) : true));

  return (
    <div className="stack">
      <div className="row between">
        <Segmented
          label="Filter agents"
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: all.length },
            { id: 'ready', label: 'Ready', count: ready },
            { id: 'setup', label: 'Needs setup', count: all.length - ready },
          ]}
        />
        <div className="row">
          {!compact ? (
            <Button icon="plus" onClick={() => setEditing('new')}>
              Add agent
            </Button>
          ) : null}
          <Tooltip label="Re-run detection (version checks only — nothing with side effects is executed)">
            <Button icon="refresh" onClick={() => void refresh()} busy={busy === 'refresh:all'}>
              Detect agents
            </Button>
          </Tooltip>
        </div>
      </div>
      {agents.error ? <ErrorBanner message={agents.error} onRetry={agents.reload} /> : null}
      {agents.loading && !agents.data ? <Loading label="Detecting agents…" /> : null}
      {!agents.loading && all.length === 0 ? <EmptyState icon="cpu" title="No agents registered" /> : null}
      {!agents.loading && all.length > 0 && list.length === 0 ? (
        <EmptyState plain title={filter === 'ready' ? 'No agent is ready yet' : 'Every agent is ready'}>
          {filter === 'ready' ? 'Install an external agent below, or connect a model provider to use the native agent.' : null}
        </EmptyState>
      ) : null}
      {list.length > 0 ? (
        <div className="list">
          {list.map((a) => {
            const availability = a.enabled ? a.status.availability : 'disabled';
            return (
              <article key={a.id} className="list-row">
                <span className="list-row-lead">
                  <Icon name="cpu" size={15} />
                </span>
                <div className="list-row-main">
                  <div className="list-row-title">
                    <strong>{a.name}</strong>
                    <Badge tone="outline">{runtimeLabel(a.runtime, 'long')}</Badge>
                    <LocalityBadge locality={a.profile.locality} />
                    {a.source === 'user' ? <Badge tone="accent">custom</Badge> : null}
                  </div>
                  <div className="list-row-meta">
                    <StatusBadge status={availability} label={AVAILABILITY_LABEL[availability] ?? availability} />
                    {a.status.version ? <span>v{a.status.version}</span> : null}
                    {a.native ? <span className="mono">{a.native.model}</span> : null}
                    {a.status.activeSessions > 0 ? <span>{a.status.activeSessions} active session(s)</span> : null}
                    {a.status.lastCheckedAt ? <span>checked {formatRelative(a.status.lastCheckedAt)}</span> : null}
                  </div>
                  <p className="list-row-desc" style={{ marginTop: 4 }}>
                    {a.description}
                  </p>
                  {a.status.detail ? <div className="small muted">{a.status.detail}</div> : null}
                  {a.status.availability === 'not-installed' && a.install ? <InstallHelp agent={a} /> : null}
                  {!compact ? <AgentDetails agent={a} /> : null}
                </div>
                <div className="list-row-actions">
                  <Checkbox checked={a.enabled} onChange={(v) => void setEnabled(a, v)} label="Enabled" disabled={busy === `enable:${a.id}`} />
                  <Tooltip label="Check this agent again">
                    <Button size="sm" icon="refresh" iconOnly aria-label={`Check ${a.name}`} onClick={() => void refresh(a.id)} busy={busy === `refresh:${a.id}`} />
                  </Tooltip>
                  {!compact ? (
                    <Button size="sm" icon="edit" onClick={() => setEditing(a)}>
                      {a.source === 'user' ? 'Edit' : 'Customize'}
                    </Button>
                  ) : null}
                  {a.source === 'user' && !compact ? (
                    <Tooltip label="Remove this agent definition">
                      <Button size="sm" variant="ghost" icon="trash" iconOnly aria-label={`Remove ${a.name}`} onClick={() => void remove(a)} />
                    </Tooltip>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
      {editing ? (
        <AgentEditor
          agent={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            agents.setData((l) => {
              const prev = l ?? [];
              return prev.some((x) => x.id === saved.id) ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved];
            });
            setEditing(null);
          }}
        />
      ) : null}
      {dialog}
    </div>
  );
}

function InstallHelp({ agent }: { agent: AgentDTO }) {
  const toast = useToast();
  const install = agent.install;
  if (!install) return null;
  return (
    <div className="stack tight list-row-extra inset-box">
      <span className="eyebrow">How to install</span>
      <div className="small" style={{ whiteSpace: 'pre-wrap' }}>
        {install.instructions}
      </div>
      {install.command ? <CodeBlock code={[install.command.command, ...install.command.args].join(' ')} lang="shell" terminal /> : null}
      <div className="row small">
        {install.license ? <span className="subtle">Licence: {install.license}</span> : null}
        {install.homepage && install.homepage.startsWith('https://') ? (
          <button type="button" className="link row tight" onClick={() => openExternal(install.homepage ?? '').catch((e: unknown) => toast('error', errorMessage(e)))}>
            Homepage <Icon name="external" size={12} />
          </button>
        ) : null}
        <span className="subtle">AQLYNT never installs third-party software without asking.</span>
      </div>
    </div>
  );
}

function AgentDetails({ agent }: { agent: AgentDTO }) {
  const n = agent.status.negotiated;
  return (
    <details className="list-row-extra">
      <summary className="subtle">
        Capabilities & runtime
      </summary>
      <div className="grid-2" style={{ marginTop: 8 }}>
        <div>
          <h4>Profile</h4>
          <dl className="kv small">
            <dt>Strengths</dt>
            <dd>{agent.profile.strengths.join(', ') || '—'}</dd>
            <dt>Edits files</dt>
            <dd>{agent.profile.canEditFiles ? 'yes' : 'no'}</dd>
            <dt>Runs commands</dt>
            <dd>{agent.profile.canRunCommands ? 'yes' : 'no'}</dd>
            <dt>MCP</dt>
            <dd>{agent.profile.supportsMcp ? 'yes' : 'no'}</dd>
            <dt>Context</dt>
            <dd>{agent.profile.contextWindow ? agent.profile.contextWindow.toLocaleString() : 'unknown'}</dd>
            <dt>Cost tier</dt>
            <dd>{agent.profile.costTier}</dd>
          </dl>
        </div>
        <div>
          <h4>Runtime</h4>
          <dl className="kv small">
            {agent.launch ? (
              <>
                <dt>Command</dt>
                <dd className="mono">{[agent.status.resolvedCommand ?? agent.launch.command, ...agent.launch.args].join(' ')}</dd>
              </>
            ) : null}
            {agent.native ? (
              <>
                <dt>Provider</dt>
                <dd className="mono">{agent.native.providerId}</dd>
                <dt>Model</dt>
                <dd className="mono">{agent.native.model}</dd>
              </>
            ) : null}
            {n ? (
              <>
                <dt>Protocol</dt>
                <dd>v{n.protocolVersion ?? '?'}{n.agentInfo ? ` · ${n.agentInfo.title ?? n.agentInfo.name} ${n.agentInfo.version ?? ''}` : ''}</dd>
                <dt>Negotiated</dt>
                <dd>
                  <div className="chips">
                    {n.loadSession ? <Badge tone="info">load session</Badge> : null}
                    {n.image ? <Badge tone="info">images</Badge> : null}
                    {n.audio ? <Badge tone="info">audio</Badge> : null}
                    {n.embeddedContext ? <Badge tone="info">embedded context</Badge> : null}
                    {n.mcpHttp ? <Badge tone="info">MCP http</Badge> : null}
                    {n.mcpSse ? <Badge tone="info">MCP sse</Badge> : null}
                  </div>
                </dd>
                {n.authMethods && n.authMethods.length > 0 ? (
                  <>
                    <dt>Auth</dt>
                    <dd>{n.authMethods.map((m) => m.name).join(', ')}</dd>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <dt>Negotiated</dt>
                <dd className="subtle">Not yet connected</dd>
              </>
            )}
            <dt>Active sessions</dt>
            <dd>{agent.status.activeSessions}</dd>
          </dl>
        </div>
      </div>
    </details>
  );
}

function AgentEditor({ agent, onClose, onSaved }: { agent: AgentDTO | null; onClose: () => void; onSaved: (a: AgentDTO) => void }) {
  const isBuiltin = agent?.source === 'builtin';
  const providers = useAsync(() => call('providers.list', {}), []);
  const [name, setName] = useState(agent ? (isBuiltin ? `${agent.name} (custom)` : agent.name) : '');
  const [description, setDescription] = useState(agent?.description ?? '');
  const [runtime, setRuntime] = useState<AgentRuntimeKind>(agent?.runtime ?? 'acp');
  const [command, setCommand] = useState(agent?.launch?.command ?? '');
  const [args, setArgs] = useState((agent?.launch?.args ?? []).join('\n'));
  const [env, setEnv] = useState(envToLines(agent?.launch?.env));
  const [providerId, setProviderId] = useState(agent?.native?.providerId ?? '');
  const [model, setModel] = useState(agent?.native?.model ?? '');
  const [profile, setProfile] = useState<AgentCapabilityProfile>(
    agent?.profile ?? {
      strengths: ['general'],
      canEditFiles: true,
      canRunCommands: true,
      supportsMcp: true,
      locality: 'remote',
      costTier: 'unknown',
    },
  );
  const [enabled, setEnabled] = useState(agent?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useRunner();

  const provider: ProviderDTO | undefined = (providers.data ?? []).find((p) => p.id === providerId);

  useEffect(() => {
    if (runtime === 'native' && provider) {
      setProfile((p) => ({ ...p, locality: provider.locality }));
      if (!model && provider.defaultModel) setModel(provider.defaultModel);
    }
  }, [runtime, provider, model]);

  const save = () => {
    setError(null);
    const parsedEnv = parseEnvLines(env);
    if (parsedEnv.error) {
      setError(parsedEnv.error);
      return;
    }
    if (runtime !== 'native' && !command.trim()) {
      setError(runtime === 'acp' ? 'A launch command is required for ACP agents.' : 'Enter the Claude Code command (usually `claude`).');
      return;
    }
    if (runtime === 'native' && (!providerId || !model.trim())) {
      setError('Choose a provider and a model for native agents.');
      return;
    }
    void run(
      'save',
      async () => {
        const saved = await call('agents.save', {
          ...(agent && !isBuiltin ? { id: agent.id } : {}),
          name: name.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          runtime,
          ...(runtime !== 'native'
            ? {
                launch: {
                  command: command.trim(),
                  args: splitLines(args),
                  ...(Object.keys(parsedEnv.env).length ? { env: parsedEnv.env } : {}),
                  ...(agent?.launch?.credentialEnv ? { credentialEnv: agent.launch.credentialEnv } : {}),
                },
              }
            : { native: { providerId, model: model.trim() } }),
          profile,
          enabled,
        });
        onSaved(saved);
      },
      'Agent saved',
    );
  };

  const toggleStrength = (c: TaskCategory) =>
    setProfile((p) => ({ ...p, strengths: p.strengths.includes(c) ? p.strengths.filter((s) => s !== c) : [...p.strengths, c] }));

  return (
    <Modal
      open
      wide
      title={agent ? (isBuiltin ? `Customize ${agent.name}` : `Edit ${agent.name}`) : 'Add agent'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} busy={busy === 'save'} disabled={!name.trim()}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        {isBuiltin ? <Banner tone="info">Built-in agents are not modified; this creates a custom copy you can adjust.</Banner> : null}
        {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}
        <div className="form-grid">
          <Field label="Name">
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          </Field>
          <Field label="Runtime">
            <select
              value={runtime}
              onChange={(e) => {
                const next = e.target.value as AgentRuntimeKind;
                setRuntime(next);
                if (next === 'claude-code' && !command.trim()) setCommand('claude');
              }}
              disabled={agent !== null && !isBuiltin}
            >
              <option value="acp">ACP agent (external process)</option>
              <option value="claude-code">Claude Code CLI (your Claude sign-in)</option>
              <option value="native">AQLYNT-native agent (model provider)</option>
            </select>
          </Field>
        </div>
        <Field label="Description">
          <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
        </Field>
        {runtime !== 'native' ? (
          <>
            {runtime === 'claude-code' ? (
              <Banner tone="info">
                Runs your installed Claude Code under its own sign-in, so a Claude subscription is used instead of API credits. Its built-in shell and file tools are switched off; it works only through AQLYNT&apos;s tools.
              </Banner>
            ) : null}
            <Field label="Command" hint={runtime === 'acp' ? 'Executable to launch. It must speak ACP over stdio.' : 'The Claude Code executable, usually `claude`.'}>
              <input type="text" className="mono" value={command} onChange={(e) => setCommand(e.target.value)} />
            </Field>
            <div className="form-grid">
              <Field label="Arguments" hint={runtime === 'acp' ? 'One per line' : 'One per line. Only --model, --effort and --fallback-model, e.g. --model and opus on separate lines.'}>
                <textarea className="mono" value={args} onChange={(e) => setArgs(e.target.value)} rows={4} />
              </Field>
              <Field label="Environment" hint="KEY=VALUE per line. Do not put secrets here — configure provider credentials instead.">
                <textarea className="mono" value={env} onChange={(e) => setEnv(e.target.value)} rows={4} />
              </Field>
            </div>
          </>
        ) : (
          <div className="form-grid">
            <Field label="Provider">
              <select value={providerId} onChange={(e) => { setProviderId(e.target.value); setModel(''); }}>
                <option value="">Choose…</option>
                {(providers.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.locality})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Model">
              {provider && provider.models.length > 0 ? (
                <select value={model} onChange={(e) => setModel(e.target.value)}>
                  <option value="">Choose…</option>
                  {provider.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
              ) : (
                <input type="text" className="mono" value={model} onChange={(e) => setModel(e.target.value)} placeholder="model id" />
              )}
            </Field>
          </div>
        )}
        <div>
          <span className="field-label">Declared strengths</span>
          <p className="subtle" style={{ margin: '2px 0 6px' }}>
            Starting points for routing only — measured results in your projects take precedence over time.
          </p>
          <div className="row">
            {CATEGORIES.map((c) => (
              <Checkbox key={c} checked={profile.strengths.includes(c)} onChange={() => toggleStrength(c)} label={c} />
            ))}
          </div>
        </div>
        <div className="form-grid">
          <Field label="Locality">
            <select value={profile.locality} onChange={(e) => setProfile({ ...profile, locality: e.target.value as 'local' | 'remote' })}>
              <option value="remote">Remote — sends content off this machine</option>
              <option value="local">Local — runs entirely on this machine</option>
            </select>
          </Field>
          <Field label="Cost tier">
            <select value={profile.costTier} onChange={(e) => setProfile({ ...profile, costTier: e.target.value as AgentCapabilityProfile['costTier'] })}>
              {(['free', 'low', 'medium', 'high', 'unknown'] as const).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Context window (tokens)">
            <input
              type="number"
              min={1}
              value={profile.contextWindow ?? ''}
              onChange={(e) => {
                const v = Number(e.target.value);
                setProfile({ ...profile, contextWindow: e.target.value && v > 0 ? Math.floor(v) : undefined });
              }}
            />
          </Field>
        </div>
        <div className="row">
          <Checkbox checked={profile.canEditFiles} onChange={(v) => setProfile({ ...profile, canEditFiles: v })} label="Can edit files" />
          <Checkbox checked={profile.canRunCommands} onChange={(v) => setProfile({ ...profile, canRunCommands: v })} label="Can run commands" />
          <Checkbox checked={profile.supportsMcp} onChange={(v) => setProfile({ ...profile, supportsMcp: v })} label="Supports MCP" />
          <Checkbox checked={enabled} onChange={setEnabled} label="Enabled" />
        </div>
      </div>
    </Modal>
  );
}
