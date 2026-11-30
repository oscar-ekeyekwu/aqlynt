import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IPC_EVENT_NAMES, ipcInputSchemas } from '../src/shared/ipc';
import { createTestCore, REPO_ROOT } from './helpers';

/** Channels implemented by the Electron main process itself (dialogs, shell, updater). */
const MAIN_ONLY = ['app.info', 'app.openExternal', 'app.revealPath', 'dialog.selectDirectory', 'updates.status', 'updates.check', 'updates.download', 'updates.install', 'updates.setChannel'];

describe('IPC contract', () => {
  it('every channel has exactly one implementation (core or main)', async () => {
    const { core } = await createTestCore();
    const coreChannels = Object.keys(core.handlers());
    const all = Object.keys(ipcInputSchemas);
    expect(coreChannels.filter((c) => MAIN_ONLY.includes(c))).toEqual([]);
    expect(all.filter((c) => !coreChannels.includes(c) && !MAIN_ONLY.includes(c))).toEqual([]);
    const mainSource = await readFile(join(REPO_ROOT, 'src', 'main', 'index.ts'), 'utf8');
    for (const c of MAIN_ONLY) expect(mainSource, c).toContain(`'${c}'`);
    await core.shutdown();
  });

  it('rejects unknown keys and malformed payloads at the schema level', () => {
    expect(ipcInputSchemas['projects.readFile'].safeParse({ projectId: 'p', path: 'a', extra: 1 }).success).toBe(false);
    expect(ipcInputSchemas['permissions.set'].safeParse({ projectId: 'p', capability: 'root.access', decision: 'allow' }).success).toBe(false);
    expect(ipcInputSchemas['app.openExternal'].safeParse({ url: 'not a url' }).success).toBe(false);
    expect(ipcInputSchemas['sessions.prompt'].safeParse({ sessionId: 's', text: '' }).success).toBe(false);
  });

  it('docs/mcp-tools.md matches the tool catalog (names, capabilities, read-only)', async () => {
    const { createToolCatalog } = await import('../src/core/tools/catalog');
    const doc = await readFile(join(REPO_ROOT, 'docs', 'mcp-tools.md'), 'utf8');
    const rows = [...doc.matchAll(/^\| `([a-z_]+)` \| .*? \| `([a-z.]+)` \| (yes|no) \|/gm)].map((m) => ({ name: m[1], capability: m[2], readOnly: m[3] === 'yes' }));
    const catalog = createToolCatalog().map((t) => ({ name: t.name, capability: t.capability, readOnly: t.readOnly }));
    expect(rows.sort((a, b) => a.name!.localeCompare(b.name!))).toEqual(catalog.sort((a, b) => a.name.localeCompare(b.name)));
  });

  it('every renderer event is emitted by main', async () => {
    const coreSource = await readFile(join(REPO_ROOT, 'src', 'core', 'app-core.ts'), 'utf8');
    const mainSource = await readFile(join(REPO_ROOT, 'src', 'main', 'index.ts'), 'utf8');
    for (const e of IPC_EVENT_NAMES.filter((n) => n !== 'toast')) expect(coreSource + mainSource, e).toContain(`'${e}'`);
  });
});
