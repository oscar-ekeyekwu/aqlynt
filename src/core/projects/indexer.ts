import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import type { LanguageStat, ManifestInfo, ProjectIndexSummary } from '../../shared/models';
import { readJsonFile, writeJsonFile } from '../util/fs';
import { nowIso } from '../util/ids';
import type { ProjectWorkspace } from './workspace';
import { CODE_LANGUAGES, detectLanguage, extractSymbols, type CodeSymbol } from './languages';

export interface IndexedFile {
  path: string;
  size: number;
  mtimeMs: number;
  language: string | null;
}

export interface ProjectIndex {
  summary: ProjectIndexSummary;
  files: IndexedFile[];
}

const MANIFEST_NAMES = new Set([
  'package.json',
  'Cargo.toml',
  'go.mod',
  'pyproject.toml',
  'requirements.txt',
  'setup.py',
  'Pipfile',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'settings.gradle',
  'CMakeLists.txt',
  'Makefile',
  'composer.json',
  'Gemfile',
  'Package.swift',
  'deno.json',
  'pubspec.yaml',
  'mix.exs',
]);

function tomlSection(text: string, section: string): string {
  const re = new RegExp(`^\\[${section.replace(/[.[\]]/g, '\\$&')}\\]\\s*$([\\s\\S]*?)(?=^\\[|$(?![\\s\\S]))`, 'm');
  return re.exec(text)?.[1] ?? '';
}

function tomlString(text: string, key: string): string | undefined {
  return new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm').exec(text)?.[1];
}

async function parseManifest(ws: ProjectWorkspace, rel: string): Promise<ManifestInfo | null> {
  const name = rel.split('/').pop()!;
  let text: string;
  try {
    const f = await ws.readText(rel, { maxBytes: 512 * 1024 });
    if (f.binary) return null;
    text = f.content;
  } catch {
    return null;
  }
  try {
    switch (name) {
      case 'package.json': {
        const pkg = JSON.parse(text) as {
          name?: string;
          scripts?: Record<string, string>;
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        return {
          path: rel,
          kind: 'npm',
          ...(pkg.name ? { name: pkg.name } : {}),
          scripts: pkg.scripts ?? {},
          dependencies: Object.keys(pkg.dependencies ?? {}),
          devDependencies: Object.keys(pkg.devDependencies ?? {}),
        };
      }
      case 'composer.json': {
        const c = JSON.parse(text) as { name?: string; require?: Record<string, string>; scripts?: Record<string, string> };
        return { path: rel, kind: 'composer', ...(c.name ? { name: c.name } : {}), dependencies: Object.keys(c.require ?? {}) };
      }
      case 'deno.json': {
        const d = JSON.parse(text) as { tasks?: Record<string, string> };
        return { path: rel, kind: 'deno', scripts: d.tasks ?? {} };
      }
      case 'Cargo.toml': {
        const pkgName = tomlString(tomlSection(text, 'package'), 'name');
        const deps = [...tomlSection(text, 'dependencies').matchAll(/^\s*([A-Za-z0-9_-]+)\s*=/gm)].map((m) => m[1]!);
        return { path: rel, kind: 'cargo', ...(pkgName ? { name: pkgName } : {}), dependencies: deps };
      }
      case 'go.mod': {
        const mod = /^module\s+(\S+)/m.exec(text)?.[1];
        const deps = [...text.matchAll(/^\s*(?:require\s+)?([\w.\-/]+\.[\w.\-/]+)\s+v[\w.\-+]+/gm)].map((m) => m[1]!);
        return { path: rel, kind: 'go', ...(mod ? { name: mod } : {}), dependencies: [...new Set(deps)] };
      }
      case 'pyproject.toml': {
        const project = tomlSection(text, 'project');
        const poetry = tomlSection(text, 'tool.poetry');
        const pname = tomlString(project, 'name') ?? tomlString(poetry, 'name');
        const depsBlock = /dependencies\s*=\s*\[([\s\S]*?)\]/m.exec(project)?.[1] ?? '';
        const deps = [...depsBlock.matchAll(/["']([A-Za-z0-9_.-]+)/g)].map((m) => m[1]!);
        const poetryDeps = [...tomlSection(text, 'tool.poetry.dependencies').matchAll(/^\s*([A-Za-z0-9_.-]+)\s*=/gm)].map((m) => m[1]!).filter((d) => d !== 'python');
        const scripts = Object.fromEntries(
          [...tomlSection(text, 'project.scripts').matchAll(/^\s*([A-Za-z0-9_.-]+)\s*=\s*["']([^"']+)["']/gm)].map((m) => [m[1]!, m[2]!]),
        );
        return { path: rel, kind: 'python', ...(pname ? { name: pname } : {}), dependencies: [...deps, ...poetryDeps], scripts };
      }
      case 'requirements.txt':
      case 'Pipfile':
      case 'setup.py': {
        const deps =
          name === 'requirements.txt'
            ? text
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter((l) => l && !l.startsWith('#') && !l.startsWith('-'))
                .map((l) => l.split(/[<>=!~\[;\s]/)[0]!)
            : [];
        return { path: rel, kind: 'python', dependencies: deps };
      }
      case 'pom.xml': {
        const artifact = /<artifactId>([^<]+)<\/artifactId>/.exec(text)?.[1];
        const deps = [...text.matchAll(/<dependency>[\s\S]*?<artifactId>([^<]+)<\/artifactId>/g)].map((m) => m[1]!);
        return { path: rel, kind: 'maven', ...(artifact ? { name: artifact } : {}), dependencies: deps };
      }
      case 'build.gradle':
      case 'build.gradle.kts':
      case 'settings.gradle': {
        const deps = [...text.matchAll(/(?:implementation|api|compileOnly|testImplementation)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]!);
        return { path: rel, kind: 'gradle', dependencies: deps };
      }
      case 'CMakeLists.txt': {
        const proj = /project\s*\(\s*([\w-]+)/i.exec(text)?.[1];
        return { path: rel, kind: 'cmake', ...(proj ? { name: proj } : {}) };
      }
      case 'Makefile': {
        const targets = [...text.matchAll(/^([A-Za-z0-9_.-]+)\s*:(?!=)/gm)].map((m) => m[1]!).filter((t) => !t.startsWith('.'));
        return { path: rel, kind: 'make', scripts: Object.fromEntries(targets.slice(0, 50).map((t) => [t, `make ${t}`])) };
      }
      case 'Gemfile': {
        const deps = [...text.matchAll(/^\s*gem\s+["']([^"']+)["']/gm)].map((m) => m[1]!);
        return { path: rel, kind: 'ruby', dependencies: deps };
      }
      case 'Package.swift':
        return { path: rel, kind: 'swift' };
      case 'pubspec.yaml': {
        const pname = /^name:\s*(\S+)/m.exec(text)?.[1];
        return { path: rel, kind: 'dart', ...(pname ? { name: pname } : {}) };
      }
      case 'mix.exs':
        return { path: rel, kind: 'elixir' };
      default:
        return null;
    }
  } catch {
    return { path: rel, kind: 'unknown' };
  }
}

const ENTRY_PATTERNS: RegExp[] = [
  /^(src\/)?(main|index|app|server|cli)\.(ts|tsx|js|mjs|cjs|py|go|rs)$/,
  /^cmd\/[^/]+\/main\.go$/,
  /^main\.go$/,
  /^src\/(main|lib)\.rs$/,
  /^src\/bin\/[^/]+\.rs$/,
  /(^|\/)__main__\.py$/,
  /^manage\.py$/,
  /^(src\/)?(wsgi|asgi)\.py$/,
  /(^|\/)Program\.cs$/,
  /(^|\/)Main\.(java|kt)$/,
  /(^|\/)Application\.(java|kt)$/,
  /^(src\/)?main\.(c|cpp|cc|swift|dart)$/,
  /^lib\/main\.dart$/,
  /^index\.html$/,
  /^(src\/)?electron\/main\.(ts|js)$/,
  /^src\/main\/index\.(ts|js)$/,
];

export async function buildProjectIndex(projectId: string, ws: ProjectWorkspace, opts: { maxFiles?: number } = {}): Promise<ProjectIndex> {
  const maxFiles = opts.maxFiles ?? 50_000;
  const files: IndexedFile[] = [];
  const langs = new Map<string, LanguageStat>();
  const manifestPaths: string[] = [];
  let totalBytes = 0;
  let skipped = 0;
  let truncated = false;

  for await (const f of ws.walk({ maxFiles: maxFiles + 1 })) {
    if (files.length >= maxFiles) {
      truncated = true;
      break;
    }
    const language = detectLanguage(f.rel);
    if (f.size > 20 * 1024 * 1024) skipped++;
    files.push({ path: f.rel, size: f.size, mtimeMs: f.mtimeMs, language });
    totalBytes += f.size;
    if (language) {
      const s = langs.get(language) ?? { language, files: 0, bytes: 0 };
      s.files++;
      s.bytes += f.size;
      langs.set(language, s);
    }
    const base = f.rel.split('/').pop()!;
    const depth = f.rel.split('/').length;
    if ((MANIFEST_NAMES.has(base) || base.endsWith('.csproj') || base.endsWith('.sln')) && depth <= 4) manifestPaths.push(f.rel);
  }

  const manifests: ManifestInfo[] = [];
  for (const p of manifestPaths.sort((a, b) => a.split('/').length - b.split('/').length).slice(0, 60)) {
    if (p.endsWith('.csproj') || p.endsWith('.sln')) {
      manifests.push({ path: p, kind: 'dotnet', name: p.split('/').pop()!.replace(/\.(csproj|sln)$/, '') });
      continue;
    }
    const m = await parseManifest(ws, p);
    if (m) manifests.push(m);
  }

  const entryPoints = new Set<string>();
  for (const f of files) if (ENTRY_PATTERNS.some((re) => re.test(f.path))) entryPoints.add(f.path);
  for (const m of manifests.filter((x) => x.kind === 'npm')) {
    try {
      const pkg = JSON.parse((await ws.readText(m.path)).content) as { main?: string; module?: string; bin?: string | Record<string, string> };
      const dir = m.path.includes('/') ? m.path.slice(0, m.path.lastIndexOf('/') + 1) : '';
      for (const e of [pkg.main, pkg.module, ...(typeof pkg.bin === 'string' ? [pkg.bin] : Object.values(pkg.bin ?? {}))]) {
        if (e) entryPoints.add(`${dir}${e.replace(/^\.\//, '')}`);
      }
    } catch {
      // ignore malformed package.json
    }
  }

  const languages = [...langs.values()].sort((a, b) => {
    const ac = CODE_LANGUAGES.has(a.language) ? 1 : 0;
    const bc = CODE_LANGUAGES.has(b.language) ? 1 : 0;
    return bc - ac || b.bytes - a.bytes;
  });

  return {
    summary: {
      projectId,
      indexedAt: nowIso(),
      fileCount: files.length,
      totalBytes,
      skippedFiles: skipped,
      languages,
      manifests,
      entryPoints: [...entryPoints].slice(0, 100),
      truncated,
    },
    files,
  };
}

/** Persisted index + lazily built symbol table for a project. */
export class ProjectIndexStore {
  private index: ProjectIndex | null = null;
  private symbols: { builtAt: number; list: CodeSymbol[] } | null = null;

  constructor(
    private readonly projectId: string,
    private readonly ws: ProjectWorkspace,
    private readonly dataDir: string,
  ) {}

  async get(): Promise<ProjectIndex | null> {
    if (this.index) return this.index;
    const cached = await readJsonFile<ProjectIndex>(join(this.dataDir, 'index.json'));
    this.index = cached ?? null;
    return this.index;
  }

  async rebuild(): Promise<ProjectIndex> {
    this.ws.invalidateIgnore();
    const idx = await buildProjectIndex(this.projectId, this.ws);
    this.index = idx;
    this.symbols = null;
    await writeJsonFile(join(this.dataDir, 'index.json'), idx);
    return idx;
  }

  async ensure(maxAgeMs = 10 * 60 * 1000): Promise<ProjectIndex> {
    const idx = await this.get();
    if (idx && Date.now() - Date.parse(idx.summary.indexedAt) < maxAgeMs) return idx;
    return this.rebuild();
  }

  async symbolTable(): Promise<CodeSymbol[]> {
    if (this.symbols && Date.now() - this.symbols.builtAt < 60_000) return this.symbols.list;
    const idx = await this.ensure();
    const list: CodeSymbol[] = [];
    for (const f of idx.files) {
      if (!f.language || !CODE_LANGUAGES.has(f.language) || f.size > 512 * 1024) continue;
      if (this.ws.isSensitive(f.path)) continue;
      try {
        const text = await fsp.readFile(join(this.ws.root, f.path), 'utf8');
        list.push(...extractSymbols(f.path, f.language, text));
      } catch {
        // file vanished
      }
      if (list.length > 200_000) break;
    }
    this.symbols = { builtAt: Date.now(), list };
    return list;
  }
}
