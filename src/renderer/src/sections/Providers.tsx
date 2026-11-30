import { useEffect, useState } from 'react';
import type { ModelInfo, ProviderDTO, ProviderKind, ProviderKindInfo } from '../../../shared/models';
import { call, useAsync } from '../api';
import { useRunner } from '../toast';
import { useApp } from '../state';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, LocalityBadge, Status } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Checkbox, Field } from '../components/Field';
import { Icon } from '../components/Icon';
import { Tooltip } from '../components/Tooltip';
import { IntegrationsMap } from '../components/IntegrationsMap';
import { useConfirm } from '../components/Confirm';
import { formatRelative } from '../format';
import { useNav } from '../workspace/nav';

export function ProvidersSection() {
  const { params } = useNav();
  return (
    <div className="stack">
      <SectionHeader
        title="Model providers"
        description="Model APIs that power AQLYNT’s native agent. You only need one if you want to use a native agent — external coding agents bring their own model access."
      />
      <IntegrationsMap current="providers" />
      <ProviderManager openNewOn={params.action === 'add-provider' ? params.nonce : undefined} />
    </div>
  );
}

export function CredentialStorageWarning() {
  const { info } = useApp();
  if (info.credentialStorage.available) return null;
  return (
    <Banner tone="danger" title="Secure credential storage is unavailable">
      AQLYNT could not access the operating system credential store ({info.credentialStorage.backend}). API keys cannot be
      saved securely until it is available. On Linux, install and unlock a Secret Service provider such as GNOME Keyring or KWallet.
    </Banner>
  );
}

function ConnectionStatus({ p }: { p: ProviderDTO }) {
  if (!p.enabled) return <Status tone="neutral" hollow label="Disabled" />;
  if (!p.lastTest) return <Status tone="neutral" hollow label="Not tested yet" />;
  return p.lastTest.ok ? (
    <Status tone="success" label={`Connected · checked ${formatRelative(p.lastTest.at)}`} />
  ) : (
    <Status tone="danger" label={`Connection failed · ${formatRelative(p.lastTest.at)}`} title={p.lastTest.message} />
  );
}

/** Provider list + add/edit. Used by the Providers section and onboarding. */
export function ProviderManager({ openNewOn }: { openNewOn?: number } = {}) {
  const providers = useAsync(() => call('providers.list', {}), []);
  const catalog = useAsync(() => call('providers.catalog', {}), []);
  const [editing, setEditing] = useState<ProviderDTO | 'new' | null>(null);
  const [models, setModels] = useState<Record<string, ModelInfo[]>>({});
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();

  useEffect(() => {
    if (openNewOn !== undefined) setEditing('new');
  }, [openNewOn]);

  const test = (p: ProviderDTO) =>
    run(
      `test:${p.id}`,
      async () => {
        const res = await call('providers.test', { id: p.id });
        if (res.models) setModels((m) => ({ ...m, [p.id]: res.models ?? [] }));
        providers.reload();
        if (!res.ok) throw new Error(res.message);
        return res;
      },
      `Connection to ${p.name} works`,
    );

  const loadModels = (p: ProviderDTO) =>
    run(`models:${p.id}`, async () => {
      const list = await call('providers.models', { id: p.id });
      setModels((m) => ({ ...m, [p.id]: list }));
    });

  const remove = async (p: ProviderDTO) => {
    const ok = await confirm({
      title: `Remove ${p.name}?`,
      body: <p>The provider configuration and its stored credential are deleted. Native agents using it become unavailable.</p>,
      confirmLabel: 'Remove provider',
      danger: true,
    });
    if (!ok) return;
    await run(
      `remove:${p.id}`,
      async () => {
        await call('providers.remove', { id: p.id });
        providers.reload();
      },
      'Provider removed',
    );
  };

  const list = providers.data ?? [];

  return (
    <div className="stack">
      <CredentialStorageWarning />
      {providers.error ? <ErrorBanner message={providers.error} onRetry={providers.reload} /> : null}
      {catalog.error ? <ErrorBanner message={catalog.error} onRetry={catalog.reload} /> : null}
      {providers.loading && !providers.data ? <Loading /> : null}
      {!providers.loading && list.length === 0 ? (
        <EmptyState
          icon="layers"
          title="No model provider connected"
          action={
            <Button variant="primary" icon="plus" onClick={() => setEditing('new')} disabled={!catalog.data}>
              Connect a provider
            </Button>
          }
        >
          Add an API key for Anthropic, OpenAI or Gemini, point at an OpenAI-compatible endpoint, or use a local Ollama so nothing
          leaves this machine. Keys are encrypted by your operating system and never shown again.
        </EmptyState>
      ) : null}
      {list.length > 0 ? (
        <>
          <div className="row between">
            <span className="subtle">
              {list.length} connected · {list.filter((p) => p.locality === 'local').length} local
            </span>
            <Button variant="primary" icon="plus" onClick={() => setEditing('new')} disabled={!catalog.data}>
              Add provider
            </Button>
          </div>
          <div className="list">
            {list.map((p) => {
              const pm = models[p.id] ?? p.models;
              return (
                <article key={p.id} className="list-row">
                  <span className="list-row-lead">
                    <Icon name="layers" size={15} />
                  </span>
                  <div className="list-row-main">
                    <div className="list-row-title">
                      <strong>{p.name}</strong>
                      <Badge tone="outline">{p.kind}</Badge>
                      <LocalityBadge locality={p.locality} />
                    </div>
                    <div className="list-row-meta">
                      <ConnectionStatus p={p} />
                      <span className="row tight">
                        <Icon name="key" size={12} />
                        {p.hasCredential ? 'Key stored securely' : 'No key stored'}
                      </span>
                      {p.defaultModel ? <span className="mono">default: {p.defaultModel}</span> : null}
                      {p.baseUrl ? <span className="mono truncate">{p.baseUrl}</span> : null}
                    </div>
                    {p.lastTest && !p.lastTest.ok ? (
                      <div className="small ink-danger" style={{ marginTop: 4 }}>
                        {p.lastTest.message}
                      </div>
                    ) : null}
                    {pm.length > 0 ? (
                      <details className="list-row-extra">
                        <summary className="subtle">{pm.length} models</summary>
                        <div className="table-wrap" style={{ marginTop: 8 }}>
                          <table>
                            <thead>
                              <tr>
                                <th>Model</th>
                                <th>Context</th>
                                <th>Tools</th>
                                <th>Vision</th>
                                <th>$ / M tokens in · out</th>
                              </tr>
                            </thead>
                            <tbody>
                              {pm.map((m) => (
                                <tr key={m.id}>
                                  <td>
                                    {m.displayName} <div className="subtle mono">{m.id}</div>
                                  </td>
                                  <td className="tabular">{m.contextWindow.toLocaleString()}</td>
                                  <td>{m.supportsTools ? 'yes' : 'no'}</td>
                                  <td>{m.supportsVision ? 'yes' : 'no'}</td>
                                  <td className="tabular">
                                    {m.inputCostPerMTok !== undefined ? `$${m.inputCostPerMTok}` : '—'} ·{' '}
                                    {m.outputCostPerMTok !== undefined ? `$${m.outputCostPerMTok}` : '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </details>
                    ) : null}
                  </div>
                  <div className="list-row-actions">
                    <Button size="sm" icon="activity" onClick={() => void test(p)} busy={busy === `test:${p.id}`}>
                      Test
                    </Button>
                    <Button size="sm" onClick={() => void loadModels(p)} busy={busy === `models:${p.id}`}>
                      Models
                    </Button>
                    <Button size="sm" icon="edit" onClick={() => setEditing(p)}>
                      Edit
                    </Button>
                    <Tooltip label="Remove provider and its key">
                      <Button size="sm" variant="ghost" icon="trash" iconOnly aria-label={`Remove ${p.name}`} onClick={() => void remove(p)} busy={busy === `remove:${p.id}`} />
                    </Tooltip>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      ) : null}
      {editing && catalog.data ? (
        <ProviderForm
          provider={editing === 'new' ? null : editing}
          catalog={catalog.data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            providers.reload();
          }}
        />
      ) : null}
      {dialog}
    </div>
  );
}

function ProviderForm({
  provider,
  catalog,
  onClose,
  onSaved,
}: {
  provider: ProviderDTO | null;
  catalog: ProviderKindInfo[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { info } = useApp();
  const [kind, setKind] = useState<ProviderKind>(provider?.kind ?? catalog[0]?.kind ?? 'anthropic');
  const kindInfo = catalog.find((c) => c.kind === kind);
  const [name, setName] = useState(provider?.name ?? kindInfo?.label ?? '');
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? '');
  const [apiKey, setApiKey] = useState('');
  const [enabled, setEnabled] = useState(provider?.enabled ?? true);
  const [defaultModel, setDefaultModel] = useState(provider?.defaultModel ?? '');
  const [testAfterSave, setTestAfterSave] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useRunner();

  const needsBaseUrl = kind === 'openai-compatible';
  const showBaseUrl = needsBaseUrl || kind === 'ollama' || Boolean(provider?.baseUrl);
  const needsKey = kindInfo?.requiresApiKey ?? false;
  const keyMissing = needsKey && !apiKey && !provider?.hasCredential;

  const save = () => {
    setError(null);
    if (needsBaseUrl && !baseUrl.trim()) {
      setError('A base URL is required for OpenAI-compatible providers.');
      return;
    }
    if (baseUrl.trim()) {
      try {
        new URL(baseUrl.trim());
      } catch {
        setError('Base URL is not a valid URL.');
        return;
      }
    }
    void run(
      'save',
      async () => {
        const saved = await call('providers.save', {
          ...(provider ? { id: provider.id } : {}),
          kind,
          name: name.trim(),
          ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
          ...(apiKey ? { apiKey } : {}),
          enabled,
          ...(defaultModel.trim() ? { defaultModel: defaultModel.trim() } : {}),
        });
        setApiKey('');
        if (testAfterSave) {
          const res = await call('providers.test', { id: saved.id });
          if (!res.ok) {
            onSaved();
            throw new Error(`Saved, but the connection test failed: ${res.message}`);
          }
        }
        onSaved();
      },
      testAfterSave ? 'Provider saved and connection verified' : 'Provider saved',
    );
  };

  return (
    <Modal
      open
      title={provider ? `Edit ${provider.name}` : 'Connect a model provider'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} busy={busy === 'save'} disabled={!name.trim() || (keyMissing && !info.credentialStorage.available)}>
            {testAfterSave ? 'Save and test' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="stack">
        <CredentialStorageWarning />
        {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}
        <Field label="Provider">
          <select
            value={kind}
            disabled={provider !== null}
            onChange={(e) => {
              const k = e.target.value as ProviderKind;
              setKind(k);
              const ki = catalog.find((c) => c.kind === k);
              if (!provider && ki) setName(ki.label);
            }}
          >
            {catalog.map((c) => (
              <option key={c.kind} value={c.kind}>
                {c.label} ({c.locality})
              </option>
            ))}
          </select>
        </Field>
        {kindInfo ? (
          <div className="row small">
            <LocalityBadge locality={kindInfo.locality} />
            <span className="muted">{kindInfo.notes}</span>
          </div>
        ) : null}
        <Field label="Display name">
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </Field>
        {showBaseUrl ? (
          <Field label="Base URL" hint={kindInfo?.defaultBaseUrl ? `Default: ${kindInfo.defaultBaseUrl}` : undefined}>
            <input type="url" className="mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={kindInfo?.defaultBaseUrl ?? 'https://…'} />
          </Field>
        ) : null}
        {needsKey || kind === 'openai-compatible' ? (
          <Field
            label="API key"
            hint={
              provider?.hasCredential
                ? 'A key is stored. Leave blank to keep it; enter a new key to replace it.'
                : 'Encrypted by your operating system. AQLYNT never shows it again, and the interface never receives it.'
            }
          >
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={provider?.hasCredential ? '•••••••• (stored)' : needsKey ? 'Required' : 'Optional'}
            />
          </Field>
        ) : null}
        <Field label="Default model" hint="Optional. Native agents created from this provider use it.">
          <input type="text" className="mono" value={defaultModel} onChange={(e) => setDefaultModel(e.target.value)} />
        </Field>
        <div className="row" style={{ gap: 16 }}>
          <Checkbox checked={enabled} onChange={setEnabled} label="Enabled" />
          <Checkbox checked={testAfterSave} onChange={setTestAfterSave} label="Test the connection after saving" />
        </div>
        {kindInfo?.locality === 'remote' ? (
          <Banner tone="warning">
            This provider is remote. Prompts and any project content an agent reads are sent to it when you use it. Your privacy
            settings decide when AQLYNT asks first.
          </Banner>
        ) : null}
      </div>
    </Modal>
  );
}
