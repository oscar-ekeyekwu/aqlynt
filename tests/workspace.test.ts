import { symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IgnoreMatcher, globToRegExp, isSensitivePath } from '../src/core/projects/ignore';
import { ProjectWorkspace } from '../src/core/projects/workspace';
import { makeProject, tempDir } from './helpers';

describe('ProjectWorkspace sandbox', () => {
  it('resolves paths inside the project and rejects traversal', async () => {
    const root = await makeProject({ 'src/a.ts': 'export const a = 1;\n' });
    const ws = await ProjectWorkspace.open(root);
    expect((await ws.resolve('src/a.ts')).rel).toBe('src/a.ts');
    expect((await ws.resolve('./src/../src/a.ts')).rel).toBe('src/a.ts');
    await expect(ws.resolve('../outside.txt')).rejects.toMatchObject({ code: 'path_outside_project' });
    await expect(ws.resolve('src/../../x')).rejects.toMatchObject({ code: 'path_outside_project' });
    const outside = await tempDir();
    await expect(ws.resolve(join(outside, 'x.txt'))).rejects.toMatchObject({ code: 'path_outside_project' });
    await expect(ws.resolve('a\0b')).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('accepts absolute paths inside the root and new (non-existent) files', async () => {
    const root = await makeProject({ 'README.md': '# hi\n' });
    const ws = await ProjectWorkspace.open(root);
    const r = await ws.resolve(join(ws.root, 'docs', 'new.md'));
    expect(r.rel).toBe('docs/new.md');
    expect(r.exists).toBe(false);
  });

  it('rejects symlinks that escape the project', async () => {
    const root = await makeProject({ 'keep.txt': 'x' });
    const outside = await tempDir();
    await writeFile(join(outside, 'secret.txt'), 'top secret');
    try {
      await symlink(outside, join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      return; // symlinks not permitted on this machine
    }
    const ws = await ProjectWorkspace.open(root);
    await expect(ws.resolve('escape/secret.txt')).rejects.toMatchObject({ code: 'path_outside_project' });
    await expect(ws.readText('escape/secret.txt')).rejects.toMatchObject({ code: 'path_outside_project' });
  });

  it('reads text, flags binary and truncates large files', async () => {
    const root = await makeProject({ 'a.txt': 'hello', 'big.txt': 'x'.repeat(2000) });
    await writeFile(join(root, 'bin.dat'), Buffer.from([1, 2, 0, 3]));
    const ws = await ProjectWorkspace.open(root);
    expect((await ws.readText('a.txt')).content).toBe('hello');
    expect((await ws.readText('bin.dat')).binary).toBe(true);
    const big = await ws.readText('big.txt', { maxBytes: 100 });
    expect(big.truncated).toBe(true);
    expect(big.content.length).toBe(100);
  });

  it('walk honours .gitignore, nested ignores and default ignored dirs', async () => {
    const root = await makeProject({
      '.gitignore': 'dist/\n*.log\n!keep.log\n',
      'src/index.ts': '',
      'src/app.log': '',
      'keep.log': '',
      'dist/out.js': '',
      'node_modules/pkg/index.js': '',
      'pkg/.gitignore': 'generated.ts\n',
      'pkg/generated.ts': '',
      'pkg/real.ts': '',
    });
    const ws = await ProjectWorkspace.open(root);
    const files: string[] = [];
    for await (const f of ws.walk()) files.push(f.rel);
    expect(files.sort()).toEqual(['.gitignore', 'keep.log', 'pkg/.gitignore', 'pkg/real.ts', 'src/index.ts']);
  });
});

describe('ignore and sensitivity rules', () => {
  it('implements gitignore semantics', () => {
    const m = new IgnoreMatcher();
    m.add('', ['# comment', 'build/', '/root-only.txt', '**/temp', '*.tmp', '!important.tmp', 'docs/**/*.draft.md'].join('\n'));
    expect(m.ignores('build', true)).toBe(true);
    expect(m.ignores('build', false)).toBe(false);
    expect(m.ignores('root-only.txt', false)).toBe(true);
    expect(m.ignores('sub/root-only.txt', false)).toBe(false);
    expect(m.ignores('a/b/temp', true)).toBe(true);
    expect(m.ignores('x.tmp', false)).toBe(true);
    expect(m.ignores('important.tmp', false)).toBe(false);
    expect(m.ignores('docs/a/b/c.draft.md', false)).toBe(true);
  });

  it('classifies sensitive files', () => {
    for (const p of ['.env', 'config/.env.production', 'id_rsa', 'certs/server.key', 'a/credentials', '.npmrc', 'service-account-prod.json', 'terraform.tfstate', 'secrets.yaml']) {
      expect(isSensitivePath(p), p).toBe(true);
    }
    for (const p of ['.env.example', 'src/env.ts', 'README.md', 'keys.ts', 'docs/secrets-handling.md']) {
      expect(isSensitivePath(p), p).toBe(false);
    }
  });

  it('globs', () => {
    expect(globToRegExp('**/*.test.ts').test('src/a/b.test.ts')).toBe(true);
    expect(globToRegExp('*.md').test('docs/readme.md')).toBe(true);
    expect(globToRegExp('src/*.ts').test('src/x/y.ts')).toBe(false);
  });
});
