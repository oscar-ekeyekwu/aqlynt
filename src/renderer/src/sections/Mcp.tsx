import { useState } from 'react';
import type { ExternalMcpServerDTO, McpStatusDTO } from '../../../shared/models';
import { CAPABILITIES } from '../../../shared/capabilities';
import { call, useAsync } from '../api';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, Status } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Checkbox, Field } from '../components/Field';
import { Icon } from '../components/Icon';
import { Panel } from '../components/Panel';
import { Tooltip } from '../components/Tooltip';
import { CodeBlock } from '../components/Markdown';
import { IntegrationsMap } from '../components/IntegrationsMap';
import { useConfirm } from '../components/Confirm';
import { envToLines, parseEnvLines, splitLines } from '../format';

export function McpSection() {
  return (
    <div className="stack">
      <SectionHeader
        title="Model Context Protocol"
        description="MCP is how agents use tools. AQLYNT gives every agent it starts a controlled set of engineering tools — each with a schema, a permission check and an audit record. Unrestricted filesystem or terminal access is never exposed."
      />
      <IntegrationsMap current="mcp" />
      <McpPanel />
    </div>
  );
}

/** MCP status, exposed tools, external access and external servers. Used by the MCP section and onboarding. */
export function McpPanel({ compact = false }: { compact?: boolean }) {
  const status = useAsync(() => call('mcp.status', {}), []);
  const { busy, run } = useRunner();

  const setExternal = (enabled: boolean) =>
    run('external', async () => {
      status.setData(await call('mcp.setExternalAccess', { enabled }));
    });

  const s: McpStatusDTO | undefined = status.data;
  const available = s ? s.tools.filter((t) => t.available).length : 0;

  return (
    <div className="stack">
      {status.error ? <ErrorBanner message={status.error} onRetry={status.reload} /> : null}
      {status.loading && !s ? <Loading /> : null}
      {s ? (
        <>
          <Panel
            title="AQLYNT MCP server"
            icon="plug"
            actions={
              <Tooltip label="Refresh status">
                <Button size="sm" variant="ghost" icon="refresh" iconOnly aria-label="Refresh MCP status" onClick={status.reload} />
              </Tooltip>
            }
          >
            <div className="stack">
              <div className="readout" style={{ border: 'none', background: 'transparent' }}>
                <div className="readout-item" style={{ paddingLeft: 0 }}>
                  <span className="readout-label">Server</span>
                  <span className="readout-value">{s.bridgeRunning ? <Status tone="success" label="Running" /> : <Status tone="danger" label="Stopped" />}</span>
                </div>
                <div className="readout-item">
                  <span className="readout-label">Connections</span>
                  <span className="readout-value">{s.activeConnections}</span>
                </div>
                <div className="readout-item">
                  <span className="readout-label">Tools available</span>
                  <span className="readout-value">
                    {available}
                    <span className="unit">of {s.tools.length}</span>
                  </span>
                </div>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                Agents started by AQLYNT receive this server automatically, bound to their session and project. The endpoint is a local
                pipe/socket and every connection needs a per-session token.
              </p>
              <dl className="kv small">
                <dt>Endpoint</dt>
                <dd className="mono">{s.endpoint ?? '—'}</dd>
              </dl>
              <div className="divider" style={{ margin: 0 }} />
              <Checkbox
                checked={s.externalAccessEnabled}
                onChange={(v) => void setExternal(v)}
                disabled={busy === 'external'}
                label="Allow external MCP clients (such as other editors) to connect while AQLYNT is running"
              />
              {s.externalAccessEnabled ? (
                <div className="stack tight">
                  <Banner tone="warning">
                    External clients act as an agent: every tool call still goes through your project permissions and approvals and is
                    recorded in the ledger. Treat the token in this snippet like a password.
                  </Banner>
                  {s.clientConfigSnippet ? <CodeBlock code={s.clientConfigSnippet} lang="MCP client configuration" /> : null}
                </div>
              ) : null}
            </div>
          </Panel>
          {!compact ? (
            <Panel title="Tools agents can use" icon="bolt" meta={`${available} available · read-only tools never change files`} flush>
              <ToolTable tools={s.tools} flush />
            </Panel>
          ) : (
            <details>
              <summary className="subtle">{s.tools.length} tools exposed to agents</summary>
              <div style={{ marginTop: 8 }}>
                <ToolTable tools={s.tools} />
              </div>
            </details>
          )}
        </>
      ) : null}
      <ExternalServers />
    </div>
  );
}

export function ToolTable({ tools, flush = false }: { tools: McpStatusDTO['tools']; flush?: boolean }) {
  if (tools.length === 0) return <p className="muted">No tools registered.</p>;
  return (
    <div className={flush ? 'table-wrap flush' : 'table-wrap'}>
      <table>
        <thead>
          <tr>
            <th>Tool</th>
            <th>Category</th>
            <th>Permission</th>
            <th>Access</th>
            <th>Availability</th>
          </tr>
        </thead>
        <tbody>
          {tools.map((t) => (
            <tr key={t.name}>
              <td>
                <strong className="mono" style={{ fontWeight: 500 }}>
                  {t.name}
                </strong>
                <div className="small muted">{t.description}</div>
                {t.requires.length > 0 ? <div className="subtle">requires {t.requires.join(', ')}</div> : null}
              </td>
              <td className="small nowrap">{t.category}</td>
              <td className="small" title={t.capability}>
                {CAPABILITIES[t.capability].label}
              </td>
              <td>{t.readOnly ? <Badge tone="outline">read-only</Badge> : <Badge tone="warning">proposes changes</Badge>}</td>
              <td>
                {t.available ? (
                  <Status tone="success" label="available" />
                ) : (
                  <>
                    <Status tone="neutral" hollow label="unavailable" />
                    {t.unavailableReason ? <div className="subtle">{t.unavailableReason}</div> : null}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ExternalServers() {
  const servers = useAsync(() => call('mcp.servers.list', {}), []);
  const [editing, setEditing] = useState<ExternalMcpServerDTO | 'new' | null>(null);
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();
  const list = servers.data ?? [];

  const remove = async (srv: ExternalMcpServerDTO) => {
    const ok = await confirm({ title: `Remove ${srv.name}?`, body: <p>Agents will no longer be offered this MCP server.</p>, confirmLabel: 'Remove server', danger: true });
    if (!ok) return;
    await run(`remove:${srv.id}`, async () => {
      await call('mcp.servers.remove', { id: srv.id });
      servers.reload();
    });
  };

  return (
    <Panel
      title="Additional MCP servers"
      icon="plug"
      flush
      actions={
        <Button size="sm" icon="plus" onClick={() => setEditing('new')}>
          Add server
        </Button>
      }
      footer="Third-party servers run with your user’s permissions. Only add servers you trust."
    >
      {servers.error ? (
        <div style={{ padding: 12 }}>
          <ErrorBanner message={servers.error} onRetry={servers.reload} />
        </div>
      ) : null}
      {servers.loading && !servers.data ? (
        <div style={{ padding: 14 }}>
          <Loading />
        </div>
      ) : null}
      {!servers.loading && list.length === 0 ? (
        <EmptyState plain icon="plug" title="No additional servers">
          You can offer trusted third-party MCP servers to external agent sessions alongside AQLYNT’s own tools.
        </EmptyState>
      ) : null}
      {list.length > 0 ? (
        <div className="list flush">
          {list.map((srv) => (
            <div key={srv.id} className="list-row">
              <span className="list-row-lead">
                <Icon name={srv.transport === 'stdio' ? 'terminal' : 'globe'} size={15} />
              </span>
              <div className="list-row-main">
                <div className="list-row-title">
                  <strong>{srv.name}</strong>
                  <Badge tone="outline">{srv.transport}</Badge>
                </div>
                <div className="list-row-meta">
                  {srv.enabled ? <Status tone="success" label="Enabled" /> : <Status tone="neutral" hollow label="Disabled" />}
                  {srv.shareWithAgents ? <span>Offered to agent sessions</span> : <span>Not offered to agents</span>}
                </div>
                <span className="mono subtle truncate" style={{ marginTop: 2 }}>
                  {srv.transport === 'stdio' ? [srv.command, ...(srv.args ?? [])].join(' ') : srv.url}
                </span>
              </div>
              <div className="list-row-actions">
                <Button size="sm" icon="edit" onClick={() => setEditing(srv)}>
                  Edit
                </Button>
                <Tooltip label="Remove server">
                  <Button size="sm" variant="ghost" icon="trash" iconOnly aria-label={`Remove ${srv.name}`} onClick={() => void remove(srv)} busy={busy === `remove:${srv.id}`} />
                </Tooltip>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {editing ? (
        <ServerEditor
          server={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            servers.reload();
          }}
        />
      ) : null}
      {dialog}
    </Panel>
  );
}

function ServerEditor({ server, onClose, onSaved }: { server: ExternalMcpServerDTO | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(server?.name ?? '');
  const [transport, setTransport] = useState<'stdio' | 'http'>(server?.transport ?? 'stdio');
  const [command, setCommand] = useState(server?.command ?? '');
  const [args, setArgs] = useState((server?.args ?? []).join('\n'));
  const [url, setUrl] = useState(server?.url ?? '');
  const [env, setEnv] = useState(envToLines(server?.env));
  const [enabled, setEnabled] = useState(server?.enabled ?? true);
  const [share, setShare] = useState(server?.shareWithAgents ?? true);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useRunner();

  const save = () => {
    setError(null);
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) {
      setError('Name may only contain letters, digits, dot, dash and underscore.');
      return;
    }
    const parsed = parseEnvLines(env);
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    if (transport === 'stdio' && !command.trim()) {
      setError('A command is required for stdio servers.');
      return;
    }
    if (transport === 'http' && !url.trim()) {
      setError('A URL is required for HTTP servers.');
      return;
    }
    void run(
      'save',
      async () => {
        await call('mcp.servers.save', {
          ...(server ? { id: server.id } : {}),
          name,
          transport,
          ...(transport === 'stdio' ? { command: command.trim(), args: splitLines(args) } : { url: url.trim() }),
          ...(Object.keys(parsed.env).length ? { env: parsed.env } : {}),
          enabled,
          shareWithAgents: share,
        });
        onSaved();
      },
      'MCP server saved',
    );
  };

  return (
    <Modal
      open
      title={server ? `Edit ${server.name}` : 'Add MCP server'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} busy={busy === 'save'} disabled={!name}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        {error ? <ErrorBanner message={error} onDismiss={() => setError(null)} /> : null}
        <div className="form-grid">
          <Field label="Name">
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          </Field>
          <Field label="Transport">
            <select value={transport} onChange={(e) => setTransport(e.target.value as 'stdio' | 'http')}>
              <option value="stdio">stdio (local process)</option>
              <option value="http">HTTP</option>
            </select>
          </Field>
        </div>
        {transport === 'stdio' ? (
          <>
            <Field label="Command">
              <input type="text" className="mono" value={command} onChange={(e) => setCommand(e.target.value)} />
            </Field>
            <Field label="Arguments" hint="One per line">
              <textarea className="mono" value={args} onChange={(e) => setArgs(e.target.value)} rows={3} />
            </Field>
          </>
        ) : (
          <Field label="URL">
            <input type="url" className="mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          </Field>
        )}
        <Field label="Environment" hint="KEY=VALUE per line">
          <textarea className="mono" value={env} onChange={(e) => setEnv(e.target.value)} rows={3} />
        </Field>
        <div className="row">
          <Checkbox checked={enabled} onChange={setEnabled} label="Enabled" />
          <Checkbox checked={share} onChange={setShare} label="Offer to ACP agent sessions" />
        </div>
      </div>
    </Modal>
  );
}
