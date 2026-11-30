import { promises as fsp } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { FileContentDTO, FileEntryDTO } from '../../shared/models';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { looksBinary, toPosix } from '../util/fs';
import { DEFAULT_IGNORED_DIRS, IgnoreMatcher, isSensitivePath } from './ignore';

export const MAX_READ_BYTES = 1024 * 1024;

/**
 * Project filesystem sandbox. Every path coming from an agent, a tool or the renderer
 * is resolved through here. Lexical traversal (`..`, absolute paths, drive letters) and
 * symlink escapes are rejected; sensitive files are classified so policy can gate them.
 */
export class ProjectWorkspace {
  private ignore: IgnoreMatcher | null = null;
  private readonly caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';

  constructor(public readonly root: string) {}

  static async open(root: string): Promise<ProjectWorkspace> {
    const real = await fsp.realpath(resolve(root));
    const st = await fsp.stat(real);
    if (!st.isDirectory()) throw new AqlyntError(ErrorCodes.InvalidInput, `Not a directory: ${root}`);
    return new ProjectWorkspace(real);
  }

  private within(absolute: string): boolean {
    const rel = relative(this.root, absolute);
    if (rel === '') return true;
    const a = this.caseInsensitive ? rel.toLowerCase() : rel;
    return !(a === '..' || a.startsWith(`..${sep}`) || isAbsolute(rel));
  }

  /** Lexically resolve a project-relative (or absolute-inside-root) path. */
  resolveLexical(input: string): { abs: string; rel: string } {
    if (input.includes('\0')) throw new AqlyntError(ErrorCodes.InvalidInput, 'Invalid path');
    const cleaned = input.trim() === '' ? '.' : input.trim();
    const abs = isAbsolute(cleaned) ? resolve(cleaned) : resolve(this.root, cleaned);
    if (!this.within(abs)) {
      throw new AqlyntError(ErrorCodes.PathOutsideProject, `Path is outside the project: ${input}`);
    }
    return { abs, rel: toPosix(relative(this.root, abs)) };
  }

  /** Resolve and verify that the real (symlink-resolved) location stays inside the root. */
  async resolve(input: string): Promise<{ abs: string; rel: string; exists: boolean }> {
    const { abs, rel } = this.resolveLexical(input);
    let probe = abs;
    let exists = true;
    // Walk up to the nearest existing ancestor for paths that do not exist yet (new files).
    for (;;) {
      try {
        const real = await fsp.realpath(probe);
        if (!this.within(real)) {
          throw new AqlyntError(ErrorCodes.PathOutsideProject, `Path escapes the project via a symlink: ${input}`);
        }
        break;
      } catch (err) {
        if (err instanceof AqlyntError) throw err;
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        exists = false;
        const parent = dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
    }
    return { abs, rel, exists };
  }

  isSensitive(rel: string): boolean {
    return isSensitivePath(rel);
  }

  async ignoreMatcher(): Promise<IgnoreMatcher> {
    if (this.ignore) return this.ignore;
    const m = new IgnoreMatcher();
    for (const name of ['.gitignore', '.aqlyntignore']) {
      try {
        m.add('', await fsp.readFile(join(this.root, name), 'utf8'));
      } catch {
        // optional
      }
    }
    this.ignore = m;
    return m;
  }

  invalidateIgnore(): void {
    this.ignore = null;
  }

  async isIgnored(rel: string, isDir: boolean): Promise<boolean> {
    const parts = rel.split('/');
    if (parts.some((p, i) => (i < parts.length - 1 || isDir) && DEFAULT_IGNORED_DIRS.has(p))) return true;
    return (await this.ignoreMatcher()).ignores(rel, isDir);
  }

  async listDir(relDir = ''): Promise<FileEntryDTO[]> {
    const { abs, rel } = await this.resolve(relDir || '.');
    const entries = await fsp.readdir(abs, { withFileTypes: true });
    const out: FileEntryDTO[] = [];
    for (const e of entries) {
      if (!e.isFile() && !e.isDirectory()) continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      const isDir = e.isDirectory();
      const entry: FileEntryDTO = {
        name: e.name,
        path: childRel,
        kind: isDir ? 'directory' : 'file',
        ignored: await this.isIgnored(childRel, isDir),
        sensitive: !isDir && this.isSensitive(childRel),
      };
      if (!isDir) {
        try {
          entry.size = (await fsp.stat(join(abs, e.name))).size;
        } catch {
          // ignore races
        }
      }
      out.push(entry);
    }
    out.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1));
    return out;
  }

  /**
   * Walk the project respecting ignore rules (root and nested .gitignore files).
   * Yields project-relative posix paths of files.
   */
  async *walk(options: { maxFiles?: number; maxDepth?: number; includeIgnored?: boolean } = {}): AsyncGenerator<{
    rel: string;
    abs: string;
    size: number;
    mtimeMs: number;
  }> {
    const maxFiles = options.maxFiles ?? 50_000;
    const maxDepth = options.maxDepth ?? 32;
    const matcher = new IgnoreMatcher();
    const rootIgnore = await this.ignoreMatcher();
    let count = 0;
    const stack: Array<{ abs: string; rel: string; depth: number }> = [{ abs: this.root, rel: '', depth: 0 }];
    while (stack.length) {
      const { abs, rel, depth } = stack.pop()!;
      if (rel && !options.includeIgnored) {
        try {
          matcher.add(rel, await fsp.readFile(join(abs, '.gitignore'), 'utf8'));
        } catch {
          // no nested ignore
        }
      }
      let entries: import('node:fs').Dirent[];
      try {
        entries = await fsp.readdir(abs, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const childRel = rel ? `${rel}/${e.name}` : e.name;
        const childAbs = join(abs, e.name);
        if (e.isSymbolicLink()) continue; // never follow symlinks during walks
        const isDir = e.isDirectory();
        if (!options.includeIgnored) {
          if (isDir && DEFAULT_IGNORED_DIRS.has(e.name)) continue;
          if (rootIgnore.ignores(childRel, isDir) || matcher.ignores(childRel, isDir)) continue;
        }
        if (isDir) {
          if (depth + 1 <= maxDepth) stack.push({ abs: childAbs, rel: childRel, depth: depth + 1 });
        } else if (e.isFile()) {
          let st: import('node:fs').Stats;
          try {
            st = await fsp.stat(childAbs);
          } catch {
            continue;
          }
          yield { rel: childRel, abs: childAbs, size: st.size, mtimeMs: st.mtimeMs };
          if (++count >= maxFiles) return;
        }
      }
    }
  }

  async readText(input: string, opts: { maxBytes?: number } = {}): Promise<FileContentDTO> {
    const { abs, rel, exists } = await this.resolve(input);
    if (!exists) throw new AqlyntError(ErrorCodes.NotFound, `File not found: ${rel}`);
    const st = await fsp.stat(abs);
    if (!st.isFile()) throw new AqlyntError(ErrorCodes.InvalidInput, `Not a file: ${rel}`);
    const max = opts.maxBytes ?? MAX_READ_BYTES;
    const handle = await fsp.open(abs, 'r');
    try {
      const len = Math.min(st.size, max);
      const buf = Buffer.alloc(len);
      await handle.read(buf, 0, len, 0);
      const binary = looksBinary(buf);
      return {
        path: rel,
        content: binary ? '' : buf.toString('utf8'),
        size: st.size,
        truncated: st.size > max,
        binary,
        sensitive: this.isSensitive(rel),
      };
    } finally {
      await handle.close();
    }
  }

  async readBuffer(input: string): Promise<Buffer | null> {
    const { abs, exists } = await this.resolve(input);
    if (!exists) return null;
    return fsp.readFile(abs);
  }
}
