import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import type { ProjectIndex } from '../projects/indexer';
import { CODE_LANGUAGES } from '../projects/languages';
import type { ProjectWorkspace } from '../projects/workspace';
import type { AnalyzerFact } from './knowledge';

/**
 * Deterministic analyzers. Every fact they emit is backed by concrete files (evidence + source
 * hashes), which is what allows it to be marked "verified" and later detected as stale.
 */
export async function runAnalyzers(ws: ProjectWorkspace, index: ProjectIndex): Promise<AnalyzerFact[]> {
  const facts: AnalyzerFact[] = [];
  const files = new Set(index.files.map((f) => f.path));
  const s = index.summary;
  const code = s.languages.filter((l) => CODE_LANGUAGES.has(l.language));

  // ── Architecture overview ──
  if (code.length) {
    const primary = code[0]!;
    const manifests = s.manifests.map((m) => m.path);
    facts.push({
      key: 'architecture:overview',
      kind: 'architecture',
      title: 'Project composition',
      statement: `${s.fileCount} indexed files. Primary language: ${primary.language} (${primary.files} files). Other languages: ${code
        .slice(1, 6)
        .map((l) => `${l.language} (${l.files})`)
        .join(', ') || 'none'}. Build manifests: ${manifests.length ? manifests.slice(0, 10).join(', ') : 'none detected'}.`,
      analyzer: 'composition',
      evidence: [`Index built at ${s.indexedAt}`],
      sourceFiles: manifests.slice(0, 10),
      tags: code.slice(0, 5).map((l) => l.language),
    });
  }

  const workspaceSignals: string[] = [];
  const rootPkg = s.manifests.find((m) => m.path === 'package.json');
  if (rootPkg) {
    try {
      const pkg = JSON.parse((await ws.readText('package.json')).content) as { workspaces?: unknown };
      if (pkg.workspaces) workspaceSignals.push('package.json workspaces');
    } catch {
      // ignore
    }
  }
  for (const f of ['pnpm-workspace.yaml', 'lerna.json', 'nx.json', 'turbo.json', 'go.work', 'rush.json']) if (files.has(f)) workspaceSignals.push(f);
  if (s.manifests.filter((m) => m.kind === s.manifests[0]?.kind).length > 2) workspaceSignals.push('multiple manifests of the same kind');
  if (workspaceSignals.length) {
    facts.push({
      key: 'architecture:monorepo',
      kind: 'architecture',
      title: 'Monorepo / multi-package layout',
      statement: `The repository appears to contain multiple packages (signals: ${workspaceSignals.join(', ')}).`,
      analyzer: 'workspace-layout',
      evidence: workspaceSignals,
      sourceFiles: workspaceSignals.filter((x) => files.has(x)),
    });
  }

  // ── Modules: top-level (and src/*) directories ──
  const dirStats = new Map<string, { files: number; langs: Map<string, number> }>();
  for (const f of index.files) {
    const parts = f.path.split('/');
    if (parts.length < 2) continue;
    const key = (parts[0] === 'src' || parts[0] === 'packages' || parts[0] === 'apps' || parts[0] === 'libs') && parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0]!;
    const st = dirStats.get(key) ?? { files: 0, langs: new Map() };
    st.files++;
    if (f.language && CODE_LANGUAGES.has(f.language)) st.langs.set(f.language, (st.langs.get(f.language) ?? 0) + 1);
    dirStats.set(key, st);
  }
  const modules = [...dirStats.entries()].filter(([, st]) => st.langs.size > 0).sort((a, b) => b[1].files - a[1].files).slice(0, 25);
  for (const [dir, st] of modules) {
    const langs = [...st.langs.entries()].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} ${n}`);
    facts.push({
      key: `module:${dir}`,
      kind: 'module',
      title: dir,
      statement: `Directory \`${dir}\` contains ${st.files} files (${langs.join(', ')}).`,
      analyzer: 'module-map',
      evidence: [`${st.files} files under ${dir}/`],
      sourceFiles: [],
    });
  }

  // ── Entry points ──
  for (const e of s.entryPoints.slice(0, 20)) {
    facts.push({
      key: `entrypoint:${e}`,
      kind: 'entrypoint',
      title: e,
      statement: `\`${e}\` is a likely entry point${files.has(e) ? '' : ' (declared in a manifest; file not found in index)'}.`,
      analyzer: 'entrypoints',
      evidence: ['Matched entry-point conventions or manifest main/bin fields'],
      sourceFiles: files.has(e) ? [e] : [],
    });
  }

  // ── Dependencies ──
  for (const m of s.manifests.slice(0, 15)) {
    const deps = m.dependencies ?? [];
    const dev = m.devDependencies ?? [];
    if (!deps.length && !dev.length) continue;
    facts.push({
      key: `dependency:${m.path}`,
      kind: 'dependency',
      title: `${m.kind} dependencies (${m.path})`,
      statement: `${deps.length} runtime dependencies${dev.length ? ` and ${dev.length} dev dependencies` : ''}. Runtime: ${deps.slice(0, 30).join(', ')}${deps.length > 30 ? ', …' : ''}.`,
      analyzer: 'manifests',
      evidence: [m.path],
      sourceFiles: [m.path],
      tags: [m.kind],
    });
  }

  // ── Conventions ──
  const conv = async (key: string, title: string, statement: string, sourceFiles: string[]): Promise<void> => {
    facts.push({ key: `convention:${key}`, kind: 'convention', title, statement, analyzer: 'conventions', evidence: sourceFiles, sourceFiles });
  };
  if (files.has('.editorconfig')) {
    const text = (await ws.readText('.editorconfig')).content;
    const style = /indent_style\s*=\s*(\w+)/.exec(text)?.[1];
    const size = /indent_size\s*=\s*(\w+)/.exec(text)?.[1];
    await conv('editorconfig', 'Editor formatting', `EditorConfig defines indentation${style ? `: ${style}` : ''}${size ? `, size ${size}` : ''}.`, ['.editorconfig']);
  }
  const prettier = [...files].find((f) => /^\.prettierrc(\.\w+)?$|^prettier\.config\.\w+$/.test(f));
  if (prettier) await conv('prettier', 'Prettier formatting', `Code is formatted with Prettier (${prettier}).`, [prettier]);
  const eslint = [...files].find((f) => /^\.eslintrc(\.\w+)?$|^eslint\.config\.\w+$/.test(f));
  if (eslint) await conv('eslint', 'ESLint rules', `JavaScript/TypeScript linting is configured via ${eslint}.`, [eslint]);
  if (files.has('tsconfig.json')) {
    const text = (await ws.readText('tsconfig.json')).content;
    const strict = /"strict"\s*:\s*true/.test(text);
    await conv('typescript', 'TypeScript configuration', `TypeScript is configured${strict ? ' with strict mode enabled' : ' (strict mode not detected in tsconfig.json)'}.`, ['tsconfig.json']);
  }
  if (files.has('pyproject.toml')) {
    const text = (await ws.readText('pyproject.toml')).content;
    const tools = ['ruff', 'black', 'isort', 'mypy', 'pytest'].filter((t) => text.includes(`[tool.${t}`));
    if (tools.length) await conv('python-tools', 'Python tooling', `pyproject.toml configures: ${tools.join(', ')}.`, ['pyproject.toml']);
  }
  for (const [f, statement] of [
    ['rustfmt.toml', 'Rust formatting is configured with rustfmt.toml.'],
    ['.golangci.yml', 'Go linting uses golangci-lint (.golangci.yml).'],
    ['.golangci.yaml', 'Go linting uses golangci-lint (.golangci.yaml).'],
    ['.clang-format', 'C/C++ formatting uses clang-format.'],
  ] as const) {
    if (files.has(f)) await conv(f, f, statement, [f]);
  }
  const testPatterns: Array<[RegExp, string]> = [
    [/\.test\.[jt]sx?$/, '*.test.ts/js'],
    [/\.spec\.[jt]sx?$/, '*.spec.ts/js'],
    [/(^|\/)test_[^/]+\.py$/, 'test_*.py'],
    [/_test\.go$/, '*_test.go'],
    [/(^|\/)tests?\//, 'tests/ directories'],
  ];
  const testCounts = testPatterns.map(([re, label]) => [label, index.files.filter((f) => re.test(f.path)).length] as const).filter(([, n]) => n > 0);
  if (testCounts.length) {
    await conv('tests', 'Test layout', `Test files follow: ${testCounts.map(([l, n]) => `${l} (${n})`).join(', ')}.`, []);
  }
  const ci = [...files].filter((f) => /^\.github\/workflows\/.+\.ya?ml$|^\.gitlab-ci\.yml$|^azure-pipelines\.yml$|^\.circleci\/config\.yml$|^Jenkinsfile$/.test(f));
  if (ci.length) await conv('ci', 'Continuous integration', `CI is defined in: ${ci.slice(0, 8).join(', ')}.`, ci.slice(0, 8));
  const docker = [...files].filter((f) => /(^|\/)(Dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/.test(f));
  if (docker.length) await conv('containers', 'Containerization', `Container definitions: ${docker.slice(0, 8).join(', ')}.`, docker.slice(0, 8));

  // ── Architectural decisions (ADRs) ──
  const adrs = index.files.filter((f) => /(^|\/)(adr|adrs|decisions|architecture\/decisions)\/[^/]+\.md$/i.test(f.path)).slice(0, 40);
  for (const adr of adrs) {
    let title = adr.path.split('/').pop()!.replace(/\.md$/, '');
    try {
      const text = (await ws.readText(adr.path, { maxBytes: 16 * 1024 })).content;
      title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? title;
      const status = /status:?\s*\**\s*(accepted|proposed|deprecated|superseded|rejected)/i.exec(text)?.[1];
      facts.push({
        key: `decision:${adr.path}`,
        kind: 'decision',
        title,
        statement: `Architectural decision record${status ? ` (${status.toLowerCase()})` : ''}: ${title}.`,
        analyzer: 'adr',
        evidence: [adr.path],
        sourceFiles: [adr.path],
      });
    } catch {
      // unreadable ADR
    }
  }

  // ── Known issues: TODO/FIXME/HACK markers ──
  const markerFiles: Array<{ path: string; count: number }> = [];
  for (const f of index.files) {
    if (!f.language || !CODE_LANGUAGES.has(f.language) || f.size > 256 * 1024 || ws.isSensitive(f.path)) continue;
    if (markerFiles.length > 2000) break;
    try {
      const text = await fsp.readFile(join(ws.root, f.path), 'utf8');
      const count = (text.match(/\b(TODO|FIXME|HACK|XXX)\b/g) ?? []).length;
      if (count) markerFiles.push({ path: f.path, count });
    } catch {
      // ignore
    }
  }
  if (markerFiles.length) {
    const total = markerFiles.reduce((a, b) => a + b.count, 0);
    const top = markerFiles.sort((a, b) => b.count - a.count).slice(0, 10);
    facts.push({
      key: 'issue:markers',
      kind: 'issue',
      title: 'TODO / FIXME markers',
      statement: `${total} TODO/FIXME/HACK/XXX markers across ${markerFiles.length} files. Most: ${top.map((t) => `${t.path} (${t.count})`).join(', ')}.`,
      analyzer: 'markers',
      evidence: top.map((t) => t.path),
      sourceFiles: top.map((t) => t.path),
    });
  }

  return facts;
}
