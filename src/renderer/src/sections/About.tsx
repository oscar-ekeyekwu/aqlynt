import type { UpdateChannel, UpdateStatusDTO } from '../../../shared/models';
import { call, errorMessage, openExternal, useAsync, useEvent } from '../api';
import { useApp } from '../state';
import { useRunner, useToast } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, StatusBadge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { Field } from '../components/Field';
import { formatBytes, formatDate, formatRelative } from '../format';

export function AboutSection() {
  const { info } = useApp();
  const { run, busy } = useRunner();

  const reveal = (target: 'dataDir' | 'logs' | 'skills') => run(`reveal:${target}`, () => call('app.revealPath', { target }));

  return (
    <div className="stack">
      <SectionHeader title="About & updates" />
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3>
              {info.name} {info.version}
            </h3>
            {info.packaged ? <Badge tone="success">release</Badge> : <Badge tone="warning">development</Badge>}
          </div>
          <dl className="kv">
            <dt>Platform</dt>
            <dd>
              {info.platform} · {info.arch}
            </dd>
            <dt>Install type</dt>
            <dd>{info.installKind}</dd>
            <dt>Electron</dt>
            <dd>{info.versions.electron}</dd>
            <dt>Chromium</dt>
            <dd>{info.versions.chrome}</dd>
            <dt>Node.js</dt>
            <dd>{info.versions.node}</dd>
            <dt>Credential storage</dt>
            <dd>
              {info.credentialStorage.available ? <Badge tone="success">available</Badge> : <Badge tone="danger">unavailable</Badge>}{' '}
              <span className="subtle">{info.credentialStorage.backend}</span>
            </dd>
            <dt>Data directory</dt>
            <dd className="mono">{info.dataDir}</dd>
          </dl>
          <div className="row" style={{ marginTop: 10 }}>
            <Button size="sm" onClick={() => void reveal('dataDir')} busy={busy === 'reveal:dataDir'}>
              Open data folder
            </Button>
            <Button size="sm" onClick={() => void reveal('logs')} busy={busy === 'reveal:logs'}>
              Open logs
            </Button>
            <Button size="sm" onClick={() => void reveal('skills')} busy={busy === 'reveal:skills'}>
              Open skills folder
            </Button>
          </div>
          <p className="subtle" style={{ marginTop: 10, marginBottom: 0 }}>
            Aqlynt is local-first and sends no telemetry. Content leaves this machine only when you use a remote provider or agent.
          </p>
        </div>
        <UpdatesCard />
      </div>
    </div>
  );
}

function UpdatesCard() {
  const toast = useToast();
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
    });

  return (
    <div className="card stack">
      <div className="card-header">
        <h3>Updates</h3>
        {s ? <StatusBadge status={s.state} /> : null}
      </div>
      {status.error ? <ErrorBanner message={status.error} onRetry={status.reload} /> : null}
      {status.loading && !s ? <Loading /> : null}
      {s ? (
        <>
          <dl className="kv">
            <dt>Current version</dt>
            <dd>{s.currentVersion}</dd>
            <dt>Strategy</dt>
            <dd>
              <Badge tone={s.strategy === 'auto' ? 'success' : s.strategy === 'notify-only' ? 'info' : 'outline'}>{s.strategy}</Badge>{' '}
              <span className="small muted">{s.strategyReason}</span>
            </dd>
            <dt>Last checked</dt>
            <dd>{formatRelative(s.lastCheckedAt)}</dd>
            {s.availableVersion ? (
              <>
                <dt>Available</dt>
                <dd>
                  <strong>{s.availableVersion}</strong>
                  {s.releaseDate ? <span className="subtle"> · {formatDate(s.releaseDate)}</span> : null}
                </dd>
              </>
            ) : null}
          </dl>
          <Field label="Channel">
            <select value={s.channel} onChange={(e) => void setChannel(e.target.value as UpdateChannel)} disabled={busy === 'channel'} style={{ maxWidth: 240 }}>
              <option value="stable">Stable</option>
              <option value="beta">Beta</option>
            </select>
          </Field>
          {s.error ? <ErrorBanner title="Update error" message={s.error} /> : null}
          {s.state === 'downloading' && s.progress ? (
            <div className="stack tight">
              <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.progress.percent)}>
                <span style={{ width: `${Math.max(0, Math.min(100, s.progress.percent))}%` }} />
              </div>
              <span className="subtle">
                {s.progress.percent.toFixed(0)}% · {formatBytes(s.progress.transferred)} of {formatBytes(s.progress.total)} ·{' '}
                {formatBytes(s.progress.bytesPerSecond)}/s
              </span>
            </div>
          ) : null}
          {s.releaseNotes ? (
            <details open={s.state === 'available' || s.state === 'downloaded'}>
              <summary>Release notes</summary>
              <pre>{s.releaseNotes.replace(/<[^>]+>/g, '')}</pre>
            </details>
          ) : null}
          {s.strategy === 'notify-only' && s.state === 'available' ? (
            <Banner tone="info" title="Update available">
              This installation is managed outside Aqlynt ({s.strategyReason}). Install the new version with your package manager or
              download it manually.
            </Banner>
          ) : null}
          <div className="row">
            <Button onClick={() => void act('check')} busy={busy === 'check' || s.state === 'checking'} disabled={s.strategy === 'disabled'}>
              Check for updates
            </Button>
            {s.state === 'available' && s.strategy === 'auto' ? (
              <Button variant="primary" onClick={() => void act('download')} busy={busy === 'download'}>
                Download {s.availableVersion}
              </Button>
            ) : null}
            {s.state === 'downloaded' ? (
              <Button variant="primary" onClick={() => void run('install', () => call('updates.install', {}))} busy={busy === 'install'}>
                Restart and install
              </Button>
            ) : null}
            {s.downloadUrl && s.downloadUrl.startsWith('https://') && s.strategy !== 'auto' ? (
              <Button onClick={() => openExternal(s.downloadUrl ?? '').catch((e: unknown) => toast('error', errorMessage(e)))}>
                Open download page
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
