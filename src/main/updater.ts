import electronUpdater from 'electron-updater';
import type { InstallKind, UpdateChannel, UpdateStatusDTO } from '../shared/models';
import { updateStrategy } from '../core/updates/policy';
import type { Logger } from '../core/util/logger';

const { autoUpdater } = electronUpdater;

/**
 * User-controlled updates: check → show notes → user downloads → user installs.
 * electron-updater verifies the sha512 of every artifact against the signed release metadata,
 * and on Windows validates the publisher signature of signed builds before installing.
 */
export class UpdateService {
  private status: UpdateStatusDTO;
  private readonly strategy: ReturnType<typeof updateStrategy>;

  constructor(
    installKind: InstallKind,
    currentVersion: string,
    channel: UpdateChannel,
    private readonly emit: (s: UpdateStatusDTO) => void,
    private readonly logger: Logger,
  ) {
    this.strategy = updateStrategy(installKind);
    this.status = { channel, strategy: this.strategy.strategy, strategyReason: this.strategy.reason, currentVersion, state: 'idle' };
    if (this.strategy.strategy === 'disabled') return;

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = channel === 'beta';
    autoUpdater.logger = {
      info: (m: unknown) => logger.info(String(m)),
      warn: (m: unknown) => logger.warn(String(m)),
      error: (m: unknown) => logger.error(String(m)),
      debug: (m: unknown) => logger.debug(String(m)),
    };
    autoUpdater.on('checking-for-update', () => this.set({ state: 'checking' }));
    autoUpdater.on('update-not-available', () => this.set({ state: 'not-available', lastCheckedAt: new Date().toISOString() }));
    autoUpdater.on('update-available', (info) =>
      this.set({
        state: 'available',
        availableVersion: info.version,
        releaseDate: info.releaseDate,
        lastCheckedAt: new Date().toISOString(),
        ...(typeof info.releaseNotes === 'string' ? { releaseNotes: info.releaseNotes } : Array.isArray(info.releaseNotes) ? { releaseNotes: info.releaseNotes.map((n) => n.note ?? '').join('\n\n') } : {}),
      }),
    );
    autoUpdater.on('download-progress', (p) => this.set({ state: 'downloading', progress: { percent: p.percent, bytesPerSecond: p.bytesPerSecond, transferred: p.transferred, total: p.total } }));
    autoUpdater.on('update-downloaded', () => this.set({ state: 'downloaded' }));
    autoUpdater.on('error', (err) => this.set({ state: 'error', error: err?.message ?? String(err) }));
  }

  private set(patch: Partial<UpdateStatusDTO>): void {
    this.status = { ...this.status, ...patch };
    if (patch.state && patch.state !== 'error') delete this.status.error;
    this.emit(this.status);
  }

  get(): UpdateStatusDTO {
    return this.status;
  }

  async check(): Promise<UpdateStatusDTO> {
    if (this.strategy.strategy === 'disabled') return this.status;
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      this.set({ state: 'error', error: `Update check failed: ${(err as Error).message}` });
    }
    return this.status;
  }

  async download(): Promise<UpdateStatusDTO> {
    if (this.strategy.strategy !== 'auto') {
      this.set({ state: this.status.state, error: this.strategy.reason });
      return this.status;
    }
    if (this.status.state !== 'available') return this.status;
    try {
      await autoUpdater.downloadUpdate();
    } catch (err) {
      this.set({ state: 'error', error: `Download failed: ${(err as Error).message}` });
    }
    return this.status;
  }

  install(): void {
    if (this.strategy.strategy === 'auto' && this.status.state === 'downloaded') {
      autoUpdater.quitAndInstall(false, true);
    }
  }

  setChannel(channel: UpdateChannel): UpdateStatusDTO {
    autoUpdater.allowPrerelease = channel === 'beta';
    this.set({ channel, state: 'idle' });
    return this.status;
  }
}
