import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, nativeTheme, shell } from 'electron';
import { AqlyntCore, type CoreHandlers } from '../core/app-core';
import { detectInstallKind } from '../core/updates/policy';
import { AqlyntError, ErrorCodes } from '../core/util/errors';
import { FileLogger } from '../core/util/logger';
import { IPC_EVENT_CHANNEL, type IpcEventName, type IpcEvents } from '../shared/ipc';
import type { AppInfo, Theme } from '../shared/models';
import { registerIpcRouter } from './ipc-router';
import { SafeStorageBackend } from './secret-backend';
import { APP_ORIGIN, hardenSession, hardenWebContents, isTrustedSender, registerAppProtocol, registerPrivilegedSchemes } from './security';
import { UpdateService } from './updater';

const here = fileURLToPath(new URL('.', import.meta.url));
const devUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;
/** `--smoke-test`: launch, verify the UI + IPC round trip, print a JSON report and exit (CI / release validation). */
const smokeTest = process.argv.includes('--smoke-test');

// Optional data directory override (isolated test runs, portable/managed setups). Shared with the MCP bridge script.
// Otherwise the folder keeps its original name: the display name is now AQLYNT, Linux paths are
// case-sensitive, and resources/mcp-bridge.cjs looks for this exact folder name.
if (process.env.AQLYNT_DATA_DIR) app.setPath('userData', process.env.AQLYNT_DATA_DIR);
else app.setPath('userData', join(app.getPath('appData'), 'Aqlynt'));

// ── Process-level hardening (before ready) ──
app.enableSandbox();
registerPrivilegedSchemes();
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let mainWindow: BrowserWindow | null = null;
let core: AqlyntCore | null = null;
let updates: UpdateService | null = null;
let quitting = false;

function resourcePath(...parts: string[]): string {
  return app.isPackaged ? join(process.resourcesPath, ...parts) : join(app.getAppPath(), 'resources', ...parts);
}

function send<E extends IpcEventName>(event: E, payload: IpcEvents[E]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_EVENT_CHANNEL, { event, payload });
}

// Painted before the renderer loads; matches the renderer's app background so there is no flash.
function windowBackground(theme: Theme | undefined): string {
  const dark = theme === 'dark' || (theme !== 'light' && nativeTheme.shouldUseDarkColors);
  return dark ? '#111315' : '#ecebe6';
}

let startupTheme: Theme | undefined;

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'AQLYNT',
    backgroundColor: windowBackground(startupTheme),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  hardenWebContents(win.webContents, devUrl);
  if (smokeTest) {
    win.webContents.once('did-finish-load', () => void runSmokeTest(win));
    win.webContents.once('did-fail-load', (_e, code, desc) => finishSmoke({ ok: false, error: `did-fail-load ${code} ${desc}` }));
  } else {
    win.once('ready-to-show', () => win.show());
  }
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadURL(`${APP_ORIGIN}/index.html`);
  return win;
}

/** Launch the stdio relay exactly as agents do (this executable in run-as-node mode) and list tools over MCP. */
async function smokeRelay(): Promise<number> {
  const token = core!.bridge.issueToken({ projectId: 'smoke-test', actor: { kind: 'system' }, label: 'smoke' });
  const cmd = { command: process.execPath, args: [resourcePath('mcp-bridge.cjs')] };
  try {
    return await new Promise<number>((resolve, reject) => {
      const child = spawn(cmd.command, cmd.args, {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', AQLYNT_BRIDGE: core!.bridge.endpoint, AQLYNT_TOKEN: token },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('relay timeout'));
      }, 20_000);
      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d: string) => {
        buf += d;
        for (const line of buf.split('\n').slice(0, -1)) {
          const msg = JSON.parse(line) as { id?: number; result?: { tools?: unknown[] } };
          if (msg.id === 1) {
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
          }
          if (msg.id === 2) {
            clearTimeout(timer);
            child.kill();
            resolve(msg.result?.tools?.length ?? 0);
          }
        }
        buf = buf.slice(buf.lastIndexOf('\n') + 1);
      });
      child.on('error', reject);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } })}\n`);
    });
  } finally {
    core!.bridge.revokeToken(token);
  }
}

function finishSmoke(report: Record<string, unknown>): void {
  process.stdout.write(`AQLYNT_SMOKE ${JSON.stringify(report)}\n`);
  void (core?.shutdown() ?? Promise.resolve()).finally(() => app.exit(report.ok ? 0 : 1));
}

async function runSmokeTest(win: BrowserWindow): Promise<void> {
  try {
    // Give React a moment to mount, then probe the DOM, the preload bridge and a real IPC round trip.
    await new Promise((r) => setTimeout(r, Number(process.env.AQLYNT_SMOKE_DELAY_MS ?? 1500)));
    const probe = (await win.webContents.executeJavaScript(
      `(async () => {
        const rendered = (document.getElementById('root')?.childElementCount ?? 0) > 0;
        const bridge = typeof window.aqlynt?.invoke === 'function' && typeof window.aqlynt?.on === 'function';
        const nodeLeak = typeof window.require !== 'undefined' || typeof window.process !== 'undefined';
        const info = bridge ? await window.aqlynt.invoke('app.info', {}) : null;
        const bad = bridge ? await window.aqlynt.invoke('projects.readFile', { projectId: 'x', path: 'y', injected: true }) : null;
        return { rendered, bridge, nodeLeak, ipcOk: !!info?.ok, version: info?.value?.version, schemaRejects: bad?.ok === false && bad.error.code === 'invalid_input' };
      })()`,
      true,
    )) as Record<string, unknown>;
    const shot = process.env.AQLYNT_SMOKE_SCREENSHOT;
    if (shot) {
      const { writeFile } = await import('node:fs/promises');
      await writeFile(shot, (await win.webContents.capturePage()).toPNG());
    }
    const mcp = await core!.mcpStatus();
    const relayTools = await smokeRelay();
    const ok =
      probe.rendered === true && probe.bridge === true && probe.nodeLeak === false && probe.ipcOk === true && probe.schemaRejects === true && mcp.bridgeRunning && relayTools === mcp.tools.length;
    finishSmoke({ ok, ...probe, mcpBridge: mcp.bridgeRunning, tools: mcp.tools.length, relayTools, skills: (await core!.skills.list()).skills.length });
  } catch (err) {
    finishSmoke({ ok: false, error: (err as Error).message });
  }
}

function mainHandlers(dataDir: string, installKind: AppInfo['installKind']): CoreHandlers {
  return {
    'app.info': async () => ({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      packaged: app.isPackaged,
      installKind,
      dataDir,
      versions: { electron: process.versions.electron ?? '', node: process.versions.node, chrome: process.versions.chrome ?? '' },
      credentialStorage: core!.secrets.available(),
    }),
    'app.openExternal': async ({ url }) => {
      if (!/^https:\/\//i.test(url)) throw new AqlyntError(ErrorCodes.InvalidInput, 'Only https links can be opened.');
      await shell.openExternal(url);
    },
    'app.revealPath': async ({ target, projectId }) => {
      const paths: Record<string, string | undefined> = { dataDir, logs: join(dataDir, 'logs'), skills: core!.paths.userSkillsDir };
      let p = paths[target];
      if (target === 'project') {
        if (!projectId) throw new AqlyntError(ErrorCodes.InvalidInput, 'projectId required');
        p = (await core!.projects.get(projectId)).rootPath;
      }
      if (!p) throw new AqlyntError(ErrorCodes.InvalidInput, 'Unknown target');
      const err = await shell.openPath(p);
      if (err) throw new AqlyntError(ErrorCodes.Internal, err);
    },
    'dialog.selectDirectory': async ({ title }) => {
      const opts = { title: title ?? 'Select folder', properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
      const r = mainWindow ? await dialog.showOpenDialog(mainWindow, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    'updates.status': async () => updates!.get(),
    'updates.check': () => updates!.check(),
    'updates.download': () => updates!.download(),
    'updates.install': async () => updates!.install(),
    'updates.setChannel': async ({ channel }) => {
      await core!.settings.update({ updates: { channel } });
      return updates!.setChannel(channel);
    },
  };
}

async function bootstrap(): Promise<void> {
  const dataDir = app.getPath('userData');
  const logger = new FileLogger(join(dataDir, 'logs'));
  logger.info('Aqlynt starting', { version: app.getVersion(), platform: process.platform, arch: process.arch, packaged: app.isPackaged });

  const installKind = detectInstallKind({ packaged: app.isPackaged, platform: process.platform, execPath: process.execPath, env: process.env, exists: existsSync });
  const bridgeScript = resourcePath('mcp-bridge.cjs');

  core = new AqlyntCore({
    dataDir,
    builtinSkillsDir: resourcePath('skills'),
    version: app.getVersion(),
    secretBackend: new SafeStorageBackend(),
    logger,
    bridgeCommand: () => ({ command: process.execPath, args: [bridgeScript] }),
  });
  await core.init();

  const settings = await core.settings.get();
  let lastUpdateState: string | undefined;
  updates = new UpdateService(
    installKind,
    app.getVersion(),
    settings.updates.channel,
    (s) => {
      send('updates.status', s);
      if (s.state !== lastUpdateState && s.state === 'downloaded') send('toast', { level: 'success', message: `AQLYNT ${s.availableVersion ?? ''} is ready to install.` });
      lastUpdateState = s.state;
    },
    logger.child('updates'),
  );

  hardenSession(devUrl);
  if (!devUrl) registerAppProtocol(join(here, '../renderer'));
  registerIpcRouter({ ...core.handlers(), ...mainHandlers(dataDir, installKind) }, (url) => isTrustedSender(url, devUrl), logger.child('ipc'));
  core.onEvent((event, payload) => send(event, payload));

  startupTheme = await core.settings.get().then(
    (s) => s.theme,
    () => undefined,
  );
  mainWindow = createWindow();
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (settings.updates.checkOnStartup && !smokeTest) {
    setTimeout(() => {
      void updates?.check().then(async (s) => {
        if (s.state === 'available' && s.strategy === 'auto' && (await core!.settings.get()).updates.autoDownload) await updates?.download();
      });
    }, 10_000).unref();
  }
}

app.on('web-contents-created', (_e, contents) => hardenWebContents(contents, devUrl));

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && core) mainWindow = createWindow();
});

app.on('before-quit', (event) => {
  if (quitting || !core) return;
  event.preventDefault();
  quitting = true;
  void core
    .shutdown()
    .catch(() => undefined)
    .finally(() => app.quit());
});

app
  .whenReady()
  .then(bootstrap)
  .catch((err: unknown) => {
    dialog.showErrorBox('AQLYNT failed to start', (err as Error)?.stack ?? String(err));
    app.quit();
  });
