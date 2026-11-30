import type { UpdateChannel, UpdateStatusDTO } from '../../../shared/models';
import { call, errorMessage, openExternal, useAsync, useEvent } from '../api';
import { useApp } from '../state';
import { useRunner, useToast } from '../toast';
import { Button } from '../components/Button';
import { Badge, Status, StatusBadge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { BrandMark } from '../components/Icon';
import { CopyButton } from '../components/CopyButton';
import { SettingRow } from '../components/Panel';
import { formatBytes, formatDate, formatRelative } from '../format';

/** Product identity, runtime versions and local data locations (Settings → About). */
export function AboutPanel() {
  const { info } = useApp();
  const { run, busy } = useRunner();
  const reveal = (target: 'dataDir' | 'logs' | 'skills') => run(`reveal:${target}`, () => call('app.revealPath', { target }));

  const system = [
    `${info.name} ${info.version}`,
    `${info.platform} ${info.arch} (${info.installKind})`,
    `Electron ${info.versions.electron} · Chromium ${info.versions.chrome} · Node ${info.versions.node}`,
  ].join('\n');

  return (
    <div className="stack loose">
      <div className="row nowrap-row" style={{ gap: 16, alignItems: 'center' }}>
        <BrandMark size={44} />
        <div>
          <div className="row tight" style={{ alignItems: 'baseline' }}>
            <span style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em' }}>AQLYNT</span>
            <span className="mono subtle">{info.version}</span>
            {info.packaged ? <Badge tone="outline">release</Badge> : <Badge tone="warning">development build</Badge>}
          </div>
          <div className="muted">Intelligence for engineering.</div>
          <div className="subtle">A product by OICE Technologies Limited</div>
        </div>
      </div>

      <section className="settings-group">
        <h2>System</h2>
        <div className="list">
          <SettingRow label="Platform" description={`${info.platform} · ${info.arch}`}>
            <span className="subtle">{info.installKind}</span>
          </SettingRow>
          <SettingRow label="Runtime" description={`Electron ${info.versions.electron} · Chromium ${info.versions.chrome} · Node.js ${info.versions.node}`}>
            <CopyButton text={system} label="Copy system details" size="md" />
          </SettingRow>
          <SettingRow
            label="Credential storage"
            description={info.credentialStorage.available ? `API keys are encrypted by ${info.credentialStorage.backend}.` : `Unavailable (${info.credentialStorage.backend}) — API keys cannot be saved.`}
          >
            {info.credentialStorage.available ? <Status tone="success" label="Available" /> : <Status tone="danger" label="Unavailable" />}
          </SettingRow>
        </div>
      </section>

      <section className="settings-group">
        <h2>Local data</h2>
        <p>Everything AQLYNT records — ledger, snapshots, knowledge, settings — stays in this folder on your machine.</p>
        <div className="list">
          <SettingRow label="Data folder" description={<span className="mono">{info.dataDir}</span>}>
            <Button size="sm" icon="folder" onClick={() => void reveal('dataDir')} busy={busy === 'reveal:dataDir'}>
              Open
            </Button>
          </SettingRow>
          <SettingRow label="Logs" description="Diagnostic logs. They never contain API keys.">
            <Button size="sm" icon="folder" onClick={() => void reveal('logs')} busy={busy === 'reveal:logs'}>
              Open
            </Button>
          </SettingRow>
          <SettingRow label="Skills folder" description="Your own and imported skill playbooks.">
            <Button size="sm" icon="folder" onClick={() => void reveal('skills')} busy={busy === 'reveal:skills'}>
              Open
            </Button>
          </SettingRow>
        </div>
      </section>
      <p className="subtle" style={{ margin: 0 }}>
        AQLYNT is local-first and sends no telemetry. Content leaves this machine only when you use a remote provider or agent.
      </p>
    </div>
  );
}

/** Update status and actions (Settings → Updates). */
export function UpdatesPanel() {
  const toast = useToast();
  const { settings, updateSettings } = useApp();
  const status = useAsync(() => call('updates.status', {}), []);
  const { busy, run } = useRunner();
  useEvent('updates.status', (s) => status.setData(s));

  const s: UpdateStatusDTO | undefined = status.data;

  const act = (key: 'check' | 'download') =>
    run(key, async () => {
      status.setData(await call(key === 'check' ? 'updates.check' : 'updates.download', {}));
    });

  const setChannel = (channel: UpdateChannel) =>
    run('channel', async () => {
      status.setData(await call('updates.setChannel', { channel }));
      await updateSettings({ updates: { channel } });
    });

  return (
    <div className="stack loose">
      <section className="settings-group">
        <h2>Version</h2>
        {status.error ? <ErrorBanner message={status.error} onRetry={status.reload} /> : null}
        {status.loading && !s ? <Loading /> : null}
        {s ? (
          <div className="stack">
            <div className="list">
              <SettingRow
                label={
                  <span className="row tight">
                    AQLYNT {s.currentVersion}
                    <StatusBadge status={s.state === 'not-available' ? 'completed' : s.state} label={s.state === 'not-available' ? 'up to date' : s.state === 'idle' ? 'not checked yet' : s.state.replace(/-/g, ' ')} />
                  </span>
                }
                description={`Last checked ${formatRelative(s.lastCheckedAt)}. ${s.strategyReason}`}
              >
                <Button icon="refresh" onClick={() => void act('check')} busy={busy === 'check' || s.state === 'checking'} disabled={s.strategy === 'disabled'}>
                  Check now
                </Button>
              </SettingRow>
              {s.availableVersion ? (
                <SettingRow
                  label={`Version ${s.availableVersion} is available`}
                  description={s.releaseDate ? `Released ${formatDate(s.releaseDate)}` : undefined}
                >
                  {s.state === 'available' && s.strategy === 'auto' ? (
                    <Button variant="primary" icon="download" onClick={() => void act('download')} busy={busy === 'download'}>
                      Download
                    </Button>
                  ) : null}
                  {s.state === 'downloaded' ? (
                    <Button variant="primary" onClick={() => void run('install', () => call('updates.install', {}))} busy={busy === 'install'}>
                      Restart and install
                    </Button>
                  ) : null}
                  {s.downloadUrl && s.downloadUrl.startsWith('https://') && s.strategy !== 'auto' ? (
                    <Button icon="external" onClick={() => openExternal(s.downloadUrl ?? '').catch((e: unknown) => toast('error', errorMessage(e)))}>
                      Download page
                    </Button>
                  ) : null}
                </SettingRow>
              ) : null}
            </div>
            {s.error ? <ErrorBanner title="Update error" message={s.error} /> : null}
            {s.state === 'downloading' && s.progress ? (
              <div className="stack tight">
                <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.progress.percent)}>
                  <span style={{ width: `${Math.max(0, Math.min(100, s.progress.percent))}%` }} />
                </div>
                <span className="subtle tabular">
                  {s.progress.percent.toFixed(0)}% · {formatBytes(s.progress.transferred)} of {formatBytes(s.progress.total)} · {formatBytes(s.progress.bytesPerSecond)}/s
                </span>
              </div>
            ) : null}
            {s.strategy === 'notify-only' && s.state === 'available' ? (
              <Banner tone="info" title="Update available">
                This installation is managed outside AQLYNT ({s.strategyReason}). Install the new version with your package manager or
                download it manually.
              </Banner>
            ) : null}
            {s.releaseNotes ? (
              <details open={s.state === 'available' || s.state === 'downloaded'}>
                <summary className="small">Release notes</summary>
                <pre style={{ marginTop: 8 }}>{s.releaseNotes.replace(/<[^>]+>/g, '')}</pre>
              </details>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="settings-group">
        <h2>Preferences</h2>
        <div className="list">
          <SettingRow label="Update channel" description="Beta builds arrive earlier and may contain rough edges.">
            <select value={s?.channel ?? settings.updates.channel} onChange={(e) => void setChannel(e.target.value as UpdateChannel)} disabled={busy === 'channel'}>
              <option value="stable">Stable</option>
              <option value="beta">Beta (pre-release)</option>
            </select>
          </SettingRow>
          <SettingRow label="Check when AQLYNT starts">
            <input
              type="checkbox"
              aria-label="Check for updates when AQLYNT starts"
              checked={settings.updates.checkOnStartup}
              onChange={(e) => void updateSettings({ updates: { checkOnStartup: e.target.checked } })}
            />
          </SettingRow>
          <SettingRow label="Download updates automatically" description="Installation always waits for you.">
            <input
              type="checkbox"
              aria-label="Download updates automatically"
              checked={settings.updates.autoDownload}
              onChange={(e) => void updateSettings({ updates: { autoDownload: e.target.checked } })}
            />
          </SettingRow>
        </div>
      </section>
    </div>
  );
}
