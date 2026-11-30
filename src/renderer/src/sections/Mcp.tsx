import { useRef, useState } from 'react';
import type { ExternalMcpServerDTO, McpStatusDTO } from '../../../shared/models';
import { CAPABILITIES } from '../../../shared/capabilities';
import { call, useAsync } from '../api';
import { useRunner, useToast } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Checkbox, Field } from '../components/Field';
import { useConfirm } from '../components/Confirm';
import { envToLines, parseEnvLines, splitLines } from '../format';

export function McpSection() {
  return (
    <div className="stack">
      <SectionHeader
        title="Model Context Protocol"
        description="Aqlynt exposes a controlled set of engineering tools to agents over MCP. Every tool has a schema, a permission requirement, input validation and an audit record. Unrestricted filesystem or terminal access is never exposed."
      />
      <McpPanel />
    </div>
  );
}

export function CopyableSnippet({ text, label }: { text: string; label: string }) {
  const toast = useToast();
  const ref = useRef<HTMLTextAreaElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('success', 'Copied to clipboard');
    } catch {
      ref.current?.focus();
      ref.current?.select();
      toast('info', 'Press Ctrl+C (⌘C) to copy the selected text');
    }
  };
  return (
    <div className="stack tight">
      <textarea ref={ref} className="mono" readOnly value={text} rows={Math.min(14, text.split('\n').length + 1)} aria-label={label} />
      <div className="form-actions">
        <Button size="sm" onClick={() => void copy()}>
          Copy
        </Button>
      </div>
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

  return (
    <div className="stack">
      {status.error ? <ErrorBanner message={status.error} onRetry={status.reload} /> : null}
      {status.loading && !s ? <Loading /> : null}
      {s ? (
        <>
          <div className="card">
            <div className="card-header">
              <h3>Aqlynt MCP server</h3>
              <div className="row">
                {s.bridgeRunning ? <Badge tone="success">running</Badge> : <Badge tone="danger">stopped</Badge>}
                <Badge tone="outline">{s.activeConnections} active connection(s)</Badge>
                <Button size="sm" onClick={status.reload}>
                  Refresh
                </Button>
              </div>
            </div>
            <dl className="kv">
              <dt>Endpoint</dt>
              <dd className="mono">{s.endpoint ?? '—'}</dd>
              <dt>Tools</dt>
              <dd>
                {s.tools.filter((t) => t.available).length} available of {s.tools.length}
              </dd>
            </dl>
            <p className="small muted" style={{ marginTop: 8 }}>
              Agents started by Aqlynt receive this server automatically, bound to their session and project. The endpoint is a
              local pipe/socket that requires a per-session token.
            </p>
            <div className="divider" />
            <Checkbox
              checked={s.externalAccessEnabled}
              onChange={(v) => void setExternal(v)}
              disabled={busy === 'external'}
              label="Allow external MCP clients (e.g. other editors) to connect while Aqlynt is running"
            />
            {s.externalAccessEnabled ? (
              <div className="stack tight" style={{ marginTop: 8 }}>
                <Banner tone="warning">
                  External clients act as an agent: every tool call still goes through your project permissions and approvals and
                  is recorded in the ledger. Treat the token in this snippet like a password.
                </Banner>
                {s.clientConfigSnippet ? <CopyableSnippet text={s.clientConfigSnippet} label="MCP client configuration" /> : null}
              </div>
            ) : null}
          </div>
          {!compact ? (
            <div className="card">
              <div className="card-header">
                <h3>Exposed tools</h3>
              </div>
              <ToolTable tools={s.tools} />
            </div>
          ) : (
            <details>
              <summary className="subtle">{s.tools.length} exposed tools</summary>
              <ToolTable tools={s.tools} />
            </details>
          )}
        </>
      ) : null}
      <ExternalServers />
    </div>
  );
}

export function ToolTable({ tools }: { tools: McpStatusDTO['tools'] }) {
  if (tools.length === 0) return <p className="muted">No tools registered.</p>;
  return (
    <div className="table-wrap">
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
                <strong className="mono">{t.name}</strong>
                <div className="small muted">{t.description}</div>
                {t.requires.length > 0 ? <div className="subtle">requires {t.requires.join(', ')}</div> : null}
              </td>
              <td className="small">{t.category}</td>
              <td className="small" title={t.capability}>
                {CAPABILITIES[t.capability].label}
              </td>
              <td>{t.readOnly ? <Badge tone="success">read-only</Badge> : <Badge tone="warning">writes</Badge>}</td>
              <td>
                {t.available ? (
                  <Badge tone="success">available</Badge>
                ) : (
                  <Badge tone="outline" title={t.unavailableReason}>
                    unavailable
                  </Badge>
                )}
                {!t.available && t.unavailableReason ? <div className="subtle">{t.unavailableReason}</div> : null}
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
    const ok = await confirm({ title: `Remove ${srv.name}?`, body: <p>Agents will no longer be offered this MCP server.</p>, confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    await run(`remove:${srv.id}`, async () => {
      await call('mcp.servers.remove', { id: srv.id });
      servers.reload();
    });
  };

  return (
    <div className="card">
      <div className="card-header">
        <h3>Additional MCP servers</h3>
        <Button size="sm" onClick={() => setEditing('new')}>
          Add server
        </Button>
      </div>
      <p className="small muted">
        Third-party MCP servers you trust can be offered to ACP agent sessions alongside Aqlynt&apos;s own server. They run with your
        user&apos;s permissions, so only add servers you trust.
      </p>
      {servers.error ? <ErrorBanner message={servers.error} onRetry={servers.reload} /> : null}
      {servers.loading && !servers.data ? <Loading /> : null}
      {!servers.loading && list.length === 0 ? <EmptyState title="No additional servers" /> : null}
      {list.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Transport</th>
                <th>Target</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((srv) => (
                <tr key={srv.id}>
                  <td>
                    <strong>{srv.name}</strong>
                  </td>
                  <td>
                    <Badge tone="outline">{srv.transport}</Badge>
                  </td>
                  <td className="mono small">{srv.transport === 'stdio' ? [srv.command, ...(srv.args ?? [])].join(' ') : srv.url}</td>
                  <td>
                    <div className="row">
                      {srv.enabled ? <Badge tone="success">enabled</Badge> : <Badge tone="outline">disabled</Badge>}
                      {srv.shareWithAgents ? <Badge tone="info">shared with agents</Badge> : null}
                    </div>
                  </td>
                  <td>
                    <div className="row">
                      <Button size="sm" onClick={() => setEditing(srv)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void remove(srv)} busy={busy === `remove:${srv.id}`}>
                        Remove
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
    </div>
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
