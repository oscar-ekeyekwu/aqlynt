import { rmSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AqlyntCore, type CoreOptions } from '../src/core/app-core';
import { InsecureTestBackend } from '../src/core/secrets/secret-store';
import { MemoryLogger } from '../src/core/util/logger';

const created: string[] = [];

process.once('exit', () => {
  for (const d of created) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 2 });
    } catch {
      // best effort
    }
  }
});

export async function tempDir(prefix = 'aqlynt-test-'): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), prefix));
  created.push(d);
  return d;
}

export async function makeProject(files: Record<string, string>): Promise<string> {
  const root = await tempDir('aqlynt-proj-');
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, content);
  }
  return root;
}

export const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const BRIDGE_SCRIPT = join(REPO_ROOT, 'resources', 'mcp-bridge.cjs');
export const BUILTIN_SKILLS = join(REPO_ROOT, 'resources', 'skills');

let endpointCounter = 0;
export function testEndpoint(): string {
  const id = `${process.pid}-${Date.now().toString(36)}-${endpointCounter++}`;
  return process.platform === 'win32' ? `\\\\.\\pipe\\aqlynt-test-${id}` : join(tmpdir(), `aqlynt-test-${id}`, 'bridge.sock');
}

export async function createTestCore(overrides: Partial<CoreOptions> = {}): Promise<{ core: AqlyntCore; dataDir: string; logger: MemoryLogger }> {
  const dataDir = await tempDir('aqlynt-data-');
  const logger = new MemoryLogger();
  const core = new AqlyntCore({
    dataDir,
    builtinSkillsDir: BUILTIN_SKILLS,
    version: '0.0.0-test',
    secretBackend: new InsecureTestBackend(),
    logger,
    bridgeCommand: () => ({ command: process.execPath, args: [BRIDGE_SCRIPT] }),
    bridgeEndpoint: testEndpoint(),
    ...overrides,
  });
  await core.init();
  return { core, dataDir, logger };
}

/** Wait until predicate is true (polling), or throw after timeout. */
export async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 10_000, label = 'condition'): Promise<void> {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
