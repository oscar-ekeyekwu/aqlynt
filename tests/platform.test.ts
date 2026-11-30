import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SettingsService } from '../src/core/settings/settings';
import { parseDiagnostics, summarizeTestOutput } from '../src/core/tools/diagnostics';
import { detectInstallKind, updateStrategy } from '../src/core/updates/policy';
import { runCommand, buildEnv } from '../src/core/exec/runner';
import { redact } from '../src/core/util/logger';
import { tempDir } from './helpers';

describe('settings', () => {
  it('provides safe defaults, deep-merges patches and pins telemetry off', async () => {
    const dir = await tempDir();
    const s = new SettingsService(dir);
    const d = await s.get();
    expect(d.privacy.mode).toBe('ask');
    expect(d.execution.checkpointBeforeAgentTurns).toBe(true);
    const u = await s.update({ execution: { commandTimeoutSec: 60 }, telemetry: { enabled: true } });
    expect(u.execution.commandTimeoutSec).toBe(60);
    expect(u.execution.maxOutputKb).toBe(d.execution.maxOutputKb);
    expect(u.telemetry.enabled).toBe(false);
    await expect(s.update({ execution: { commandTimeoutSec: 1 } })).rejects.toThrow();
    const reloaded = await new SettingsService(dir).get();
    expect(reloaded.execution.commandTimeoutSec).toBe(60);
  });

  it('backs up settings before migrating an older schema', async () => {
    const dir = await tempDir();
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ settings: { theme: 'dark' }, onboarding: { steps: { welcome: 'completed' }, completedAt: null } }));
    const s = new SettingsService(dir);
    expect((await s.get()).theme).toBe('dark');
    expect((await s.getOnboarding()).steps.welcome).toBe('completed');
    expect((await readdir(join(dir, 'settings.backups')))[0]).toMatch(/^settings\.v0\.\d+\.json$/);
  });

  it('recovers from corrupt data files by quarantining them (never deleting)', async () => {
    const dir = await tempDir();
    await writeFile(join(dir, 'settings.json'), '{"schemaVersion":1, "settings": {"theme": "da');
    await writeFile(join(dir, 'projects.json'), '{"projects":[{"rootPath":"C:\\projects"}]}'.replace('\\\\', '\\'));
    expect((await new SettingsService(dir).get()).theme).toBe('system');
    const { ProjectRegistry } = await import('../src/core/projects/registry');
    expect(await new ProjectRegistry(dir, async () => false).list()).toEqual([]);
    const files = await readdir(dir);
    expect(files.filter((f) => f.includes('.invalid-')).length).toBe(2);
  });

  it('tracks onboarding with skippable steps', async () => {
    const s = new SettingsService(await tempDir());
    await s.updateOnboarding('welcome', 'completed');
    await s.updateOnboarding('providers', 'skipped');
    const done = await s.finishOnboarding();
    expect(done.completedAt).not.toBeNull();
    expect(done.steps.agents).toBe('skipped');
    expect((await s.resetOnboarding()).completedAt).toBeNull();
  });
});

describe('controlled command runner', () => {
  it('runs without a shell, captures output and enforces timeouts and output caps', async () => {
    const dir = await tempDir();
    const ok = await runCommand({ command: process.execPath, args: ['-e', 'console.log("a&b|c"); console.error("err")'], cwd: dir, timeoutMs: 10_000, maxOutputBytes: 10_000 });
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout.trim()).toBe('a&b|c');
    expect(ok.stderr.trim()).toBe('err');
    const slow = await runCommand({ command: process.execPath, args: ['-e', 'setTimeout(()=>{}, 20000)'], cwd: dir, timeoutMs: 500, maxOutputBytes: 1000 });
    expect(slow.timedOut).toBe(true);
    const noisy = await runCommand({ command: process.execPath, args: ['-e', 'process.stdout.write("x".repeat(100000))'], cwd: dir, timeoutMs: 10_000, maxOutputBytes: 1000 });
    expect(noisy.truncated).toBe(true);
    expect(noisy.stdout.length).toBe(1000);
    // Shell metacharacters are passed literally as arguments.
    const meta = await runCommand({ command: process.execPath, args: ['-e', 'console.log(process.argv[1])', '$(whoami) && echo pwned'], cwd: dir, timeoutMs: 10_000, maxOutputBytes: 1000 });
    expect(meta.stdout.trim()).toBe('$(whoami) && echo pwned');
  });

  it('scrubs credentials from child environments', () => {
    process.env.FAKE_SERVICE_API_KEY = 'secret';
    process.env.AQLYNT_TOKEN = 'tok';
    const env = buildEnv('scrubbed', { EXTRA: '1' });
    expect(env.FAKE_SERVICE_API_KEY).toBeUndefined();
    expect(env.AQLYNT_TOKEN).toBeUndefined();
    expect(env.EXTRA).toBe('1');
    expect(buildEnv('inherit').FAKE_SERVICE_API_KEY).toBe('secret');
    expect(buildEnv('inherit').AQLYNT_TOKEN).toBeUndefined();
    delete process.env.FAKE_SERVICE_API_KEY;
    delete process.env.AQLYNT_TOKEN;
  });

  it('redacts secrets in logs', () => {
    expect(redact({ apiKey: 'x', nested: { authorization: 'Bearer y', ok: 1 } })).toEqual({ apiKey: '[redacted]', nested: { authorization: '[redacted]', ok: 1 } });
  });
});

describe('diagnostics parsing', () => {
  it('parses tsc, gcc/go, rustc, eslint stylish and mypy output', () => {
    const out = [
      'src/a.ts(3,7): error TS2322: Type string is not assignable to number.',
      'main.go:10:2: undefined: foo',
      'error[E0308]: mismatched types',
      '  --> src/main.rs:4:9',
      '/repo/src/b.js',
      '  12:5  warning  Unexpected console statement  no-console',
      'app/models.py:8: error: Incompatible return value',
    ].join('\n');
    const d = parseDiagnostics(out, 'build', '/repo');
    expect(d).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'src/a.ts', line: 3, column: 7, severity: 'error', code: 'TS2322' }),
        expect.objectContaining({ path: 'main.go', line: 10, severity: 'error' }),
        expect.objectContaining({ path: 'src/main.rs', line: 4, code: 'E0308' }),
        expect.objectContaining({ path: 'src/b.js', line: 12, severity: 'warning', code: 'no-console' }),
        expect.objectContaining({ path: 'app/models.py', line: 8, severity: 'error' }),
      ]),
    );
    expect(summarizeTestOutput('Tests  3 failed | 41 passed (44)')).toEqual({ passed: 41, failed: 3 });
    expect(summarizeTestOutput('===== 12 passed, 1 skipped in 0.5s =====')).toEqual({ passed: 12, skipped: 1 });
  });
});

describe('update policy', () => {
  const probe = (over: Partial<Parameters<typeof detectInstallKind>[0]>) => ({ packaged: true, platform: 'win32' as NodeJS.Platform, execPath: 'C:\\x\\Aqlynt.exe', env: {}, exists: () => false, ...over });
  it('detects install kinds', () => {
    expect(detectInstallKind(probe({ packaged: false }))).toBe('development');
    expect(detectInstallKind(probe({ env: { PORTABLE_EXECUTABLE_DIR: 'C:\\p' } }))).toBe('portable');
    expect(detectInstallKind(probe({ execPath: 'C:\\Users\\me\\AppData\\Local\\Programs\\aqlynt\\Aqlynt.exe', env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' } }))).toBe('nsis');
    expect(detectInstallKind(probe({ execPath: 'C:\\Program Files\\Aqlynt\\Aqlynt.exe' }))).toBe('msi');
    expect(detectInstallKind(probe({ platform: 'linux', env: { APPIMAGE: '/home/me/Aqlynt.AppImage' } }))).toBe('appimage');
    expect(detectInstallKind(probe({ platform: 'linux', exists: (p) => p === '/etc/debian_version' }))).toBe('deb');
    expect(detectInstallKind(probe({ platform: 'linux', exists: (p) => p === '/etc/fedora-release' }))).toBe('rpm');
    expect(detectInstallKind(probe({ platform: 'darwin' }))).toBe('dmg');
  });
  it('never self-updates package-manager or managed installs', () => {
    expect(updateStrategy('nsis').strategy).toBe('auto');
    expect(updateStrategy('appimage').strategy).toBe('auto');
    for (const k of ['deb', 'rpm', 'msi', 'portable'] as const) expect(updateStrategy(k).strategy).toBe('notify-only');
    expect(updateStrategy('development').strategy).toBe('disabled');
  });
});

describe('release tooling', () => {
  it('ships the bridge script without dependencies', async () => {
    const src = await readFile(join(process.cwd(), 'resources', 'mcp-bridge.cjs'), 'utf8');
    const requires = [...src.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]);
    expect(requires.every((r) => r!.startsWith('node:'))).toBe(true);
  });
});
