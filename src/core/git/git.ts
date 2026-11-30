import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GitFileStatus, GitStatusDTO } from '../../shared/models';
import { runCommand, type RunResult } from '../exec/runner';
import { which } from '../exec/which';
import { AqlyntError, ErrorCodes } from '../util/errors';

const AQLYNT_IDENTITY = {
  GIT_AUTHOR_NAME: 'Aqlynt',
  GIT_AUTHOR_EMAIL: 'checkpoints@aqlynt.local',
  GIT_COMMITTER_NAME: 'Aqlynt',
  GIT_COMMITTER_EMAIL: 'checkpoints@aqlynt.local',
};

/**
 * Checkpoints must round-trip files byte-for-byte. Disable end-of-line conversion and, on Git ≥ 2.40,
 * read attributes from the empty tree so repository filters (eol, LFS, smudge/clean) cannot alter content.
 */
const BYTE_EXACT_CONFIG = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.eol=lf'];
const BYTE_EXACT_ENV = { GIT_ATTR_SOURCE: '4b825dc642cb6eb9a060e54bf8d69288fbee4904' };

/**
 * Git integration via the system `git` CLI (optional). Every method degrades gracefully when Git
 * is not installed. Read operations never take locks (`--no-optional-locks`); checkpoints use a
 * temporary index so the user's staging area and working tree are never touched.
 */
export class GitService {
  private gitPath: string | null | undefined;
  private version: string | null = null;
  private readonly repoCache = new Map<string, { at: number; value: string | null }>();

  constructor(private readonly configuredPath?: () => string | undefined) {}

  async detect(): Promise<{ available: boolean; path: string | null; version: string | null }> {
    if (this.gitPath === undefined) {
      const configured = this.configuredPath?.();
      this.gitPath = configured ?? (await which('git'));
      if (this.gitPath) {
        const r = await runCommand({ command: this.gitPath, args: ['--version'], cwd: tmpdir(), timeoutMs: 10_000, maxOutputBytes: 4096 });
        this.version = r.exitCode === 0 ? r.stdout.trim().replace(/^git version\s*/, '') : null;
        if (r.exitCode !== 0) this.gitPath = null;
      }
    }
    return { available: !!this.gitPath, path: this.gitPath ?? null, version: this.version };
  }

  resetDetection(): void {
    this.gitPath = undefined;
    this.repoCache.clear();
  }

  async run(cwd: string, args: string[], opts: { env?: Record<string, string>; timeoutMs?: number; maxOutputBytes?: number; stdin?: string } = {}): Promise<RunResult> {
    const { path } = await this.detect();
    if (!path) throw new AqlyntError(ErrorCodes.Unavailable, 'Git is not installed or not on PATH.');
    return runCommand({
      command: path,
      args: ['-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args],
      cwd,
      env: { GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...opts.env },
      envMode: 'scrubbed',
      timeoutMs: opts.timeoutMs ?? 60_000,
      maxOutputBytes: opts.maxOutputBytes ?? 8 * 1024 * 1024,
      ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}),
    });
  }

  private async runOk(cwd: string, args: string[], opts: Parameters<GitService['run']>[2] = {}): Promise<string> {
    const r = await this.run(cwd, args, opts);
    if (r.exitCode !== 0) throw new AqlyntError(ErrorCodes.Internal, `git ${args[0]} failed: ${(r.stderr || r.error || '').trim().slice(0, 500)}`);
    return r.stdout;
  }

  /** Top-level directory of the repository containing `root`, or null. */
  async topLevel(root: string): Promise<string | null> {
    const cached = this.repoCache.get(root);
    if (cached && Date.now() - cached.at < 30_000) return cached.value;
    let value: string | null = null;
    if ((await this.detect()).available) {
      const r = await this.run(root, ['rev-parse', '--show-toplevel'], { timeoutMs: 10_000 });
      value = r.exitCode === 0 ? r.stdout.trim() : null;
    }
    this.repoCache.set(root, { at: Date.now(), value });
    return value;
  }

  async isRepo(root: string): Promise<boolean> {
    return (await this.topLevel(root)) !== null;
  }

  async status(root: string): Promise<GitStatusDTO> {
    const det = await this.detect();
    const empty: GitStatusDTO = { available: det.available, isRepo: false, branch: null, head: null, ahead: 0, behind: 0, files: [], clean: true };
    if (!det.available || !(await this.isRepo(root))) return empty;
    const out = await this.runOk(root, ['--no-optional-locks', 'status', '--porcelain=v1', '-b', '-z', '--', '.']);
    // Porcelain paths are relative to the repository root; make them project-relative.
    const prefix = (await this.run(root, ['rev-parse', '--show-prefix'], { timeoutMs: 10_000 })).stdout.trim();
    const parts = out.split('\0').filter(Boolean);
    let branch: string | null = null;
    let ahead = 0;
    let behind = 0;
    const files: GitFileStatus[] = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!;
      if (p.startsWith('## ')) {
        const m = /^## (?:No commits yet on )?([^.\s]+)(?:\.\.\.\S+)?(?: \[(.*)\])?/.exec(p);
        branch = m?.[1] ?? null;
        const info = m?.[2] ?? '';
        ahead = Number(/ahead (\d+)/.exec(info)?.[1] ?? 0);
        behind = Number(/behind (\d+)/.exec(info)?.[1] ?? 0);
        continue;
      }
      const index = p[0] ?? ' ';
      const workingTree = p[1] ?? ' ';
      const rawPath = p.slice(3);
      const path = prefix && rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : rawPath;
      files.push({ path, index, workingTree });
      if (index === 'R' || index === 'C') i++; // skip original path
    }
    const headR = await this.run(root, ['rev-parse', '--short', 'HEAD'], { timeoutMs: 10_000 });
    return {
      available: true,
      isRepo: true,
      branch,
      head: headR.exitCode === 0 ? headR.stdout.trim() : null,
      ahead,
      behind,
      files,
      clean: files.length === 0,
    };
  }

  async diff(root: string, opts: { path?: string; staged?: boolean; ref?: string; maxBytes?: number } = {}): Promise<{ diff: string; truncated: boolean }> {
    const args = ['--no-optional-locks', 'diff', '--relative', '--no-ext-diff', '--no-color'];
    if (opts.staged) args.push('--cached');
    if (opts.ref) {
      if (!/^[\w./^~@{}-]+$/.test(opts.ref) || opts.ref.startsWith('-')) throw new AqlyntError(ErrorCodes.InvalidInput, 'Invalid git ref');
      args.push(opts.ref);
    }
    args.push('--', opts.path ?? '.');
    const r = await this.run(root, args, { maxOutputBytes: opts.maxBytes ?? 512 * 1024 });
    if (r.exitCode !== 0 && !r.truncated) throw new AqlyntError(ErrorCodes.Internal, `git diff failed: ${r.stderr.trim()}`);
    return { diff: r.stdout, truncated: r.truncated };
  }

  async log(root: string, opts: { limit?: number; path?: string } = {}): Promise<Array<{ hash: string; author: string; date: string; subject: string }>> {
    const r = await this.run(root, [
      '--no-optional-locks',
      'log',
      `--max-count=${Math.min(opts.limit ?? 20, 200)}`,
      '--date=iso-strict',
      '--pretty=format:%H%x1f%an%x1f%ad%x1f%s%x1e',
      '--',
      opts.path ?? '.',
    ]);
    if (r.exitCode !== 0) return [];
    return r.stdout
      .split('\x1e')
      .map((rec) => rec.trim())
      .filter(Boolean)
      .map((rec) => {
        const [hash = '', author = '', date = '', subject = ''] = rec.split('\x1f');
        return { hash, author, date, subject };
      });
  }

  /**
   * Snapshot the working tree (tracked + untracked, honouring .gitignore) into a commit object
   * without touching HEAD, the index or files. Returns the commit sha.
   */
  async snapshotCommit(root: string, message: string): Promise<{ commit: string; tree: string }> {
    const tmp = await mkdtemp(join(tmpdir(), 'aqlynt-idx-'));
    const indexFile = join(tmp, 'index');
    const env = { GIT_INDEX_FILE: indexFile, ...AQLYNT_IDENTITY, ...BYTE_EXACT_ENV };
    try {
      const head = await this.run(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], { timeoutMs: 10_000 });
      const hasHead = head.exitCode === 0;
      if (hasHead) await this.runOk(root, ['read-tree', 'HEAD'], { env });
      await this.runOk(root, [...BYTE_EXACT_CONFIG, 'add', '-A', '--', '.'], { env, timeoutMs: 300_000 });
      const tree = (await this.runOk(root, ['write-tree'], { env })).trim();
      const args = ['commit-tree', tree, '-m', message];
      if (hasHead) args.push('-p', head.stdout.trim());
      const commit = (await this.runOk(root, args, { env })).trim();
      return { commit, tree };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  async updateRef(root: string, ref: string, sha: string): Promise<void> {
    if (!/^refs\/aqlynt\/[\w./-]+$/.test(ref)) throw new AqlyntError(ErrorCodes.InvalidInput, 'Aqlynt may only write refs under refs/aqlynt/');
    await this.runOk(root, ['update-ref', ref, sha]);
  }

  async diffTrees(root: string, fromTree: string, toTree: string): Promise<Array<{ status: string; path: string }>> {
    const out = await this.runOk(root, ['diff-tree', '-r', '--relative', '--no-renames', '--name-status', '-z', fromTree, toTree, '--', '.']);
    const parts = out.split('\0').filter(Boolean);
    const res: Array<{ status: string; path: string }> = [];
    for (let i = 0; i + 1 < parts.length; i += 2) res.push({ status: parts[i]!, path: parts[i + 1]! });
    return res;
  }

  async treeOf(root: string, commit: string): Promise<string> {
    return (await this.runOk(root, ['rev-parse', `${commit}^{tree}`])).trim();
  }

  /** Restore paths in the working tree from a commit without touching the index. */
  async restoreWorktree(root: string, commit: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    for (let i = 0; i < paths.length; i += 200) {
      const chunk = paths.slice(i, i + 200);
      await this.runOk(root, [...BYTE_EXACT_CONFIG, 'restore', `--source=${commit}`, '--worktree', '--', ...chunk.map((p) => `:(literal)${p}`)], {
        timeoutMs: 300_000,
        env: BYTE_EXACT_ENV,
      });
    }
  }

  async worktreeAdd(root: string, dir: string, commit: string): Promise<void> {
    await this.runOk(root, ['worktree', 'add', '--detach', dir, commit], { timeoutMs: 300_000 });
  }

  async worktreeRemove(root: string, dir: string): Promise<void> {
    await this.run(root, ['worktree', 'remove', '--force', dir], { timeoutMs: 120_000 });
  }
}
