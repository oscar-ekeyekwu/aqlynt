import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GitService } from '../src/core/git/git';
import { CheckpointService } from '../src/core/ledger/checkpoints';
import { LedgerService } from '../src/core/ledger/ledger';
import { ProjectWorkspace } from '../src/core/projects/workspace';
import { runCommand } from '../src/core/exec/runner';
import { makeProject, tempDir } from './helpers';

const git = new GitService();
const gitAvailable = (await git.detect()).available;

async function setup(files: Record<string, string>) {
  const root = await makeProject(files);
  const data = await tempDir();
  const ws = await ProjectWorkspace.open(root);
  const ledger = new LedgerService(() => data);
  const svc = new CheckpointService(() => data, async () => ws, git, ledger);
  return { root, ws, svc };
}

async function g(root: string, ...args: string[]): Promise<string> {
  const r = await runCommand({ command: 'git', args, cwd: root, timeoutMs: 30_000, maxOutputBytes: 1 << 20, env: { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  if (r.exitCode !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}

describe('checkpoints (snapshot strategy, no git)', () => {
  it('captures, diffs and restores modified, deleted and added files', async () => {
    const { root, svc } = await setup({ 'a.txt': 'A1', 'dir/b.txt': 'B1' });
    const cp = await svc.create('p', 'before', { kind: 'user' });
    expect(cp.strategy === 'snapshot' || cp.strategy === 'git').toBe(true);
    if (cp.strategy !== 'snapshot') return; // temp dir happens to be inside a git repo
    await writeFile(join(root, 'a.txt'), 'A2');
    await rm(join(root, 'dir/b.txt'));
    await writeFile(join(root, 'c.txt'), 'C new');
    const diff = await svc.diff('p', cp.id);
    expect(diff.changed).toEqual([
      { path: 'a.txt', status: 'modified' },
      { path: 'c.txt', status: 'added' },
      { path: 'dir/b.txt', status: 'deleted' },
    ]);
    const res = await svc.restore('p', cp.id, { kind: 'user' });
    expect(res.restored.sort()).toEqual(['a.txt', 'dir/b.txt']);
    expect(res.removed).toEqual(['c.txt']);
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('A1');
    expect(await readFile(join(root, 'dir/b.txt'), 'utf8')).toBe('B1');
    // The restore created a safety checkpoint first.
    expect((await svc.list('p')).length).toBe(2);
  });
});

describe.skipIf(!gitAvailable)('checkpoints (git strategy)', () => {
  it('snapshots via a temporary index without touching HEAD, index or files', async () => {
    const { root, svc } = await setup({ 'tracked.txt': 'v1\n', '.gitignore': 'ignored.log\n' });
    await g(root, 'init', '-q');
    await g(root, 'add', '.');
    await g(root, 'commit', '-q', '-m', 'init');
    const head = await g(root, 'rev-parse', 'HEAD');
    await writeFile(join(root, 'tracked.txt'), 'v2-uncommitted\n');
    await writeFile(join(root, 'untracked.txt'), 'u1\n');
    await writeFile(join(root, 'ignored.log'), 'noise');
    await g(root, 'add', 'tracked.txt'); // staged change must survive
    const statusBefore = await g(root, 'status', '--porcelain');

    const cp = await svc.create('p', 'cp1', { kind: 'user' });
    expect(cp.strategy).toBe('git');
    expect(await g(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(await g(root, 'status', '--porcelain')).toBe(statusBefore);
    expect(await g(root, 'for-each-ref', '--format=%(refname)', 'refs/aqlynt/')).toContain(`refs/aqlynt/checkpoints/${cp.id}`);

    await writeFile(join(root, 'tracked.txt'), 'v3-agent\n');
    await rm(join(root, 'untracked.txt'));
    await writeFile(join(root, 'agent-new.txt'), 'new\n');
    const diff = await svc.diff('p', cp.id);
    expect(diff.changed).toEqual([
      { path: 'agent-new.txt', status: 'added' },
      { path: 'tracked.txt', status: 'modified' },
      { path: 'untracked.txt', status: 'deleted' },
    ]);
    await svc.restore('p', cp.id, { kind: 'user' });
    expect(await readFile(join(root, 'tracked.txt'), 'utf8')).toBe('v2-uncommitted\n');
    expect(await readFile(join(root, 'untracked.txt'), 'utf8')).toBe('u1\n');
    await expect(readFile(join(root, 'agent-new.txt'))).rejects.toThrow();
    expect(await readFile(join(root, 'ignored.log'), 'utf8')).toBe('noise');
    expect(await g(root, 'rev-parse', 'HEAD')).toBe(head);
  });
});
