import { useEffect, useState } from 'react';
import type { AgentCapabilityProfile, AgentDTO, ProviderDTO, TaskCategory } from '../../../shared/models';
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
import { useConfirm } from '../components/Confirm';
import { envToLines, formatRelative, parseEnvLines, splitLines } from '../format';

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

export function AgentsSection() {
  return (
    <div className="stack">
      <SectionHeader
        title="Agents"
        description="Agent runtimes Aqlynt can drive: external agents over the Agent Client Protocol (ACP) and Aqlynt-native agents running on a configured model provider. Agents and model providers are separate: an ACP agent manages its own model access."
      />
      <AgentList />
    </div>
  );
}

/** Agent registry list. Used by the Agents section and the onboarding wizard (`compact`). */
export function AgentList({ compact = false }: { compact?: boolean }) {
  const agents = useAsync(() => call('agents.list', {}), []);
  const [editing, setEditing] = useState<AgentDTO | 'new' | null>(null);
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();

  useEvent('agents.changed', (list) => agents.setData(list));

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
    const ok = await confirm({ title: `Remove ${a.name}?`, body: <p>This removes the agent definition from Aqlynt. Installed software is not affected.</p>, confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    await run(`remove:${a.id}`, async () => {
      await call('agents.remove', { agentId: a.id });
      agents.reload();
    });
  };

  const list = agents.data ?? [];

  return (
    <div className="stack">
      <div className="row between">
        <span className="subtle">{list.filter((a) => a.status.availability === 'available').length} of {list.length} agents available</span>
        <div className="row">
          {!compact ? <Button onClick={() => setEditing('new')}>Add agent</Button> : null}
          <Button onClick={() => void refresh()} busy={busy === 'refresh:all'}>
            Detect agents
          </Button>
        </div>
      </div>
      {agents.error ? <ErrorBanner message={agents.error} onRetry={agents.reload} /> : null}
      {agents.loading && !agents.data ? <Loading label="Detecting agents…" /> : null}
      {!agents.loading && list.length === 0 ? <EmptyState title="No agents registered" /> : null}
      {list.map((a) => (
        <article key={a.id} className="card tight">
          <div className="row between">
            <div className="row">
              <strong>{a.name}</strong>
              <Badge tone="outline">{a.runtime === 'acp' ? 'ACP' : 'native'}</Badge>
              <LocalityBadge locality={a.profile.locality} />
              <StatusBadge status={a.enabled ? a.status.availability : 'disabled'} />
              {a.status.version ? <span className="subtle">v{a.status.version}</span> : null}
              {a.source === 'user' ? <Badge tone="accent">custom</Badge> : null}
            </div>
            <div className="row">
              <Checkbox checked={a.enabled} onChange={(v) => void setEnabled(a, v)} label="Enabled" disabled={busy === `enable:${a.id}`} />
              <Button size="sm" onClick={() => void refresh(a.id)} busy={busy === `refresh:${a.id}`}>
                Check
              </Button>
              {!compact ? (
                <Button size="sm" onClick={() => setEditing(a)}>
                  {a.source === 'user' ? 'Edit' : 'Customize'}
                </Button>
              ) : null}
              {a.source === 'user' && !compact ? (
                <Button size="sm" variant="ghost" onClick={() => void remove(a)}>
                  Remove
                </Button>
              ) : null}
            </div>
          </div>
          <p className="small muted" style={{ margin: '6px 0' }}>
            {a.description}
          </p>
          {a.status.detail ? <div className="small">{a.status.detail}</div> : null}
          {a.status.availability === 'not-installed' && a.install ? <InstallHelp agent={a} /> : null}
          {!compact ? <AgentDetails agent={a} /> : null}
        </article>
      ))}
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
    <div className="banner info" style={{ marginTop: 6 }}>
      <div className="banner-body">
        <strong>Not installed</strong>
        <div className="small" style={{ whiteSpace: 'pre-wrap' }}>
          {install.instructions}
        </div>
        {install.command ? (
          <pre style={{ marginTop: 6 }}>{[install.command.command, ...install.command.args].join(' ')}</pre>
        ) : null}
        <div className="row small" style={{ marginTop: 6 }}>
          {install.license ? <span className="subtle">License: {install.license}</span> : null}
          {install.homepage && install.homepage.startsWith('https://') ? (
            <button
              type="button"
              className="link"
              onClick={() => openExternal(install.homepage ?? '').catch((e: unknown) => toast('error', errorMessage(e)))}
            >
              Homepage
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function AgentDetails({ agent }: { agent: AgentDTO }) {
  const n = agent.status.negotiated;
  return (
    <details style={{ marginTop: 6 }}>
      <summary className="subtle">
        Details{agent.status.lastCheckedAt ? ` · checked ${formatRelative(agent.status.lastCheckedAt)}` : ''}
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
  const [runtime, setRuntime] = useState<'acp' | 'native'>(agent?.runtime ?? 'acp');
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
    if (runtime === 'acp' && !command.trim()) {
      setError('A launch command is required for ACP agents.');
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
          ...(runtime === 'acp'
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
            <select value={runtime} onChange={(e) => setRuntime(e.target.value as 'acp' | 'native')} disabled={agent !== null && !isBuiltin}>
              <option value="acp">ACP agent (external process)</option>
              <option value="native">Aqlynt-native agent (model provider)</option>
            </select>
          </Field>
        </div>
        <Field label="Description">
          <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
        </Field>
        {runtime === 'acp' ? (
          <>
            <Field label="Command" hint="Executable to launch. It must speak ACP over stdio.">
              <input type="text" className="mono" value={command} onChange={(e) => setCommand(e.target.value)} />
            </Field>
            <div className="form-grid">
              <Field label="Arguments" hint="One per line">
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
