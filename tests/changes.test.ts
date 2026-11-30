import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChangeService } from '../src/core/ledger/changes';
import { LedgerService } from '../src/core/ledger/ledger';
import { ProjectWorkspace } from '../src/core/projects/workspace';
import { unifiedDiff } from '../src/core/util/diff';
import { makeProject, tempDir } from './helpers';

const agent = { kind: 'agent' as const, agentId: 'test-agent' };

async function setup(files: Record<string, string>) {
  const root = await makeProject(files);
  const data = await tempDir();
  const ws = await ProjectWorkspace.open(root);
  const ledger = new LedgerService(() => data);
  const changes = new ChangeService(() => data, async () => ws, ledger);
  return { root, ws, ledger, changes };
}

describe('change sets', () => {
  it('proposes without touching files, applies with snapshots, and reverts', async () => {
    const { root, changes, ledger } = await setup({ 'src/a.ts': 'const a = 1;\nconst b = 2;\n', 'old.txt': 'bye\n' });
    const p = await changes.propose({
      projectId: 'p',
      title: 'Edit',
      description: '',
      actor: agent,
      edits: [
        { path: 'src/a.ts', kind: 'modify', replacements: [{ search: 'const b = 2;', replace: 'const b = 3;' }] },
        { path: 'src/new.ts', kind: 'create', content: 'export {};\n' },
        { path: 'old.txt', kind: 'delete' },
      ],
    });
    expect(p.status).toBe('pending');
    expect(p.diffs.find((d) => d.path === 'src/a.ts')!.diff).toContain('+const b = 3;');
    expect(await readFile(join(root, 'src/a.ts'), 'utf8')).toContain('const b = 2;');

    await changes.apply('p', p.id, { kind: 'user' });
    expect(await readFile(join(root, 'src/a.ts'), 'utf8')).toContain('const b = 3;');
    expect(await readFile(join(root, 'src/new.ts'), 'utf8')).toBe('export {};\n');
    await expect(readFile(join(root, 'old.txt'))).rejects.toThrow();

    const reverted = await changes.revert('p', p.id, { kind: 'user' });
    expect(reverted.status).toBe('reverted');
    expect(await readFile(join(root, 'src/a.ts'), 'utf8')).toBe('const a = 1;\nconst b = 2;\n');
    await expect(readFile(join(root, 'src/new.ts'))).rejects.toThrow();
    expect(await readFile(join(root, 'old.txt'), 'utf8')).toBe('bye\n');

    const types = (await ledger.forProject('p').query()).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['change.proposed', 'change.applied', 'change.reverted']));
  });

  it('refuses to apply over concurrent modifications (conflict) and to revert over later edits', async () => {
    const { root, changes } = await setup({ 'f.txt': 'one\n' });
    const p = await changes.propose({ projectId: 'p', title: 't', description: '', actor: agent, edits: [{ path: 'f.txt', kind: 'modify', content: 'two\n' }] });
    await writeFile(join(root, 'f.txt'), 'user edit\n');
    await expect(changes.apply('p', p.id, { kind: 'user' })).rejects.toMatchObject({ code: 'conflict' });
    expect(await readFile(join(root, 'f.txt'), 'utf8')).toBe('user edit\n');

    const q = await changes.propose({ projectId: 'p', title: 't2', description: '', actor: agent, edits: [{ path: 'f.txt', kind: 'modify', content: 'three\n' }] });
    await changes.apply('p', q.id, { kind: 'user' });
    await writeFile(join(root, 'f.txt'), 'edited after apply\n');
    await expect(changes.revert('p', q.id, { kind: 'user' })).rejects.toMatchObject({ code: 'conflict' });
    expect(await readFile(join(root, 'f.txt'), 'utf8')).toBe('edited after apply\n');
  });

  it('validates edits: ambiguity, escapes, .git, binary, kind mismatches', async () => {
    const { root, changes } = await setup({ 'dup.txt': 'x x\n', 'exists.txt': 'e' });
    await writeFile(join(root, 'img.bin'), Buffer.from([0, 1, 2]));
    const base = { projectId: 'p', title: 't', description: '', actor: agent };
    await expect(changes.propose({ ...base, edits: [{ path: 'dup.txt', kind: 'modify', replacements: [{ search: 'x', replace: 'y' }] }] })).rejects.toMatchObject({ code: 'conflict' });
    await expect(changes.propose({ ...base, edits: [{ path: '../evil.txt', kind: 'create', content: 'x' }] })).rejects.toMatchObject({ code: 'path_outside_project' });
    await expect(changes.propose({ ...base, edits: [{ path: '.git/config', kind: 'create', content: 'x' }] })).rejects.toMatchObject({ code: 'permission_denied' });
    await expect(changes.propose({ ...base, edits: [{ path: 'img.bin', kind: 'modify', content: 'x' }] })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(changes.propose({ ...base, edits: [{ path: 'exists.txt', kind: 'create', content: 'x' }] })).rejects.toMatchObject({ code: 'conflict' });
    await expect(changes.propose({ ...base, edits: [{ path: 'missing.txt', kind: 'modify', content: 'x' }] })).rejects.toMatchObject({ code: 'not_found' });
    const all = await changes.propose({ ...base, edits: [{ path: 'dup.txt', kind: 'modify', replacements: [{ search: 'x', replace: 'y', replaceAll: true }] }] });
    expect(all.diffs[0]!.diff).toContain('+y y');
  });
});

describe('unified diff', () => {
  it('produces correct hunks', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
    const after = before.replace('line 3\n', 'line three\n').replace('line 18\n', '');
    const { diff, stats } = unifiedDiff('f.txt', before, after);
    expect(stats).toEqual({ additions: 1, deletions: 2 });
    expect(diff).toContain('@@ -1,6 +1,6 @@');
    expect(diff).toContain('-line 3');
    expect(diff).toContain('+line three');
    expect(diff).toContain('-line 18');
    expect(unifiedDiff('x', 'same\n', 'same\n').diff).toBe('');
    expect(unifiedDiff('n.txt', null, 'a\nb\n').diff).toContain('--- /dev/null');
  });
});
