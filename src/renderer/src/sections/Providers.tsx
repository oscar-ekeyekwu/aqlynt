import { useState } from 'react';
import type { ModelInfo, ProviderDTO, ProviderKind, ProviderKindInfo } from '../../../shared/models';
import { call, useAsync } from '../api';
import { useRunner } from '../toast';
import { useApp } from '../state';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, LocalityBadge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Checkbox, Field } from '../components/Field';
import { useConfirm } from '../components/Confirm';
import { formatRelative } from '../format';

export function ProvidersSection() {
  return (
    <div className="stack">
      <SectionHeader
        title="Model providers"
        description="Direct model API integrations used by Aqlynt-native agents. Credentials are stored with your operating system's credential protection and never sent to the UI."
      />
      <ProviderManager />
    </div>
  );
}

export function CredentialStorageWarning() {
  const { info } = useApp();
  if (info.credentialStorage.available) return null;
  return (
    <Banner tone="danger" title="Secure credential storage is unavailable">
      Aqlynt could not access the operating system credential store ({info.credentialStorage.backend}). API keys cannot be
      saved securely until it is available. On Linux, install and unlock a Secret Service provider such as GNOME Keyring or KWallet.
    </Banner>
  );
}

/** Provider list + add/edit. Used by the Providers section and onboarding. */
export function ProviderManager() {
  const providers = useAsync(() => call('providers.list', {}), []);
  const catalog = useAsync(() => call('providers.catalog', {}), []);
  const [editing, setEditing] = useState<ProviderDTO | 'new' | null>(null);
  const [models, setModels] = useState<Record<string, ModelInfo[]>>({});
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();

  const test = (p: ProviderDTO) =>
    run(`test:${p.id}`, async () => {
      const res = await call('providers.test', { id: p.id });
      if (res.models) setModels((m) => ({ ...m, [p.id]: res.models ?? [] }));
      providers.reload();
      if (!res.ok) throw new Error(res.message);
      return res;
    }, `Connection to ${p.name} works`);

  const loadModels = (p: ProviderDTO) =>
    run(`models:${p.id}`, async () => {
      const list = await call('providers.models', { id: p.id });
      setModels((m) => ({ ...m, [p.id]: list }));
    });

  const remove = async (p: ProviderDTO) => {
    const ok = await confirm({
      title: `Remove ${p.name}?`,
      body: <p>The provider configuration and its stored credential are deleted. Native agents using it become unavailable.</p>,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    await run(`remove:${p.id}`, async () => {
      await call('providers.remove', { id: p.id });
      providers.reload();
    }, 'Provider removed');
  };

  const list = providers.data ?? [];

  return (
    <div className="stack">
      <CredentialStorageWarning />
      <div className="row between">
        <span className="subtle">
          {list.length === 0 ? 'No providers configured.' : `${list.length} provider(s) configured.`} Local providers keep everything on this machine.
        </span>
        <Button variant="primary" onClick={() => setEditing('new')} disabled={!catalog.data}>
          Add provider
        </Button>
      </div>
      {providers.error ? <ErrorBanner message={providers.error} onRetry={providers.reload} /> : null}
      {catalog.error ? <ErrorBanner message={catalog.error} onRetry={catalog.reload} /> : null}
      {providers.loading && !providers.data ? <Loading /> : null}
      {!providers.loading && list.length === 0 ? (
        <EmptyState title="No providers yet" action={<Button onClick={() => setEditing('new')}>Add a provider</Button>}>
          Providers are optional — ACP agents bring their own model access.
        </EmptyState>
      ) : null}
      {list.map((p) => {
        const pm = models[p.id] ?? p.models;
        return (
          <article key={p.id} className="card tight">
            <div className="row between">
              <div className="row">
                <strong>{p.name}</strong>
                <Badge tone="outline">{p.kind}</Badge>
                <LocalityBadge locality={p.locality} />
                {p.enabled ? <Badge tone="success">enabled</Badge> : <Badge tone="outline">disabled</Badge>}
                {p.hasCredential ? <Badge tone="info">credential stored</Badge> : null}
                {p.lastTest ? (
                  <Badge tone={p.lastTest.ok ? 'success' : 'danger'} title={p.lastTest.message}>
                    {p.lastTest.ok ? 'test ok' : 'test failed'} · {formatRelative(p.lastTest.at)}
                  </Badge>
                ) : null}
              </div>
              <div className="row">
                <Button size="sm" onClick={() => void test(p)} busy={busy === `test:${p.id}`}>
                  Test
                </Button>
                <Button size="sm" onClick={() => void loadModels(p)} busy={busy === `models:${p.id}`}>
                  Models
                </Button>
                <Button size="sm" onClick={() => setEditing(p)}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void remove(p)} busy={busy === `remove:${p.id}`}>
                  Remove
                </Button>
              </div>
            </div>
            <div className="subtle" style={{ marginTop: 4 }}>
              {p.baseUrl ? <span className="mono">{p.baseUrl}</span> : null}
              {p.defaultModel ? <span> · default model <span className="mono">{p.defaultModel}</span></span> : null}
            </div>
            {p.lastTest && !p.lastTest.ok ? <div className="small" style={{ color: 'var(--danger)' }}>{p.lastTest.message}</div> : null}
            {pm.length > 0 ? (
              <details style={{ marginTop: 6 }}>
                <summary className="subtle">{pm.length} models</summary>
                <div className="table-wrap" style={{ marginTop: 6 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Model</th>
                        <th>Context</th>
                        <th>Tools</th>
                        <th>Vision</th>
                        <th>$/M in · out</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pm.map((m) => (
                        <tr key={m.id}>
                          <td>
                            {m.displayName} <div className="subtle mono">{m.id}</div>
                          </td>
                          <td className="small">{m.contextWindow.toLocaleString()}</td>
                          <td className="small">{m.supportsTools ? 'yes' : 'no'}</td>
                          <td className="small">{m.supportsVision ? 'yes' : 'no'}</td>
                          <td className="small">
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
          </article>
        );
      })}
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
      title={provider ? `Edit ${provider.name}` : 'Add model provider'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} busy={busy === 'save'} disabled={!name.trim() || (keyMissing && !info.credentialStorage.available)}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <CredentialStorageWarning />
        {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}
        <Field label="Provider type">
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
                : 'Stored encrypted by your operating system. It is never shown again.'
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
        <Field label="Default model" hint="Optional. Used by native agents created from this provider.">
          <input type="text" className="mono" value={defaultModel} onChange={(e) => setDefaultModel(e.target.value)} />
        </Field>
        <div className="row">
          <Checkbox checked={enabled} onChange={setEnabled} label="Enabled" />
          <Checkbox checked={testAfterSave} onChange={setTestAfterSave} label="Test connection after saving" />
        </div>
        {kindInfo?.locality === 'remote' ? (
          <Banner tone="warning">
            This provider is remote. Prompts and any project content an agent reads are sent to it when you use it. Aqlynt asks
            before sending project content according to your privacy settings.
          </Banner>
        ) : null}
      </div>
    </Modal>
  );
}
