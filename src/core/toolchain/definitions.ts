import type { CommandTargetDTO, InstallRecipe, IntegrationCategory, ManifestInfo } from '../../shared/models';

export interface TargetContext {
  manifests: ManifestInfo[];
  files: Set<string>;
  available: (integrationId: string) => boolean;
}

export interface IntegrationDefinition {
  id: string;
  name: string;
  category: IntegrationCategory;
  description: string;
  /** Executable names tried in order (resolved on PATH unless the user configures a path). */
  executables: string[];
  versionArgs?: string[];
  capabilities: string[];
  languages?: string[];
  install?: InstallRecipe;
  /** Detected but not yet deeply integrated (shown as "planned" when missing). */
  planned?: boolean;
  targets?: (ctx: TargetContext) => CommandTargetDTO[];
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

function nodePackageManager(files: Set<string>, dir: string): 'npm' | 'pnpm' | 'yarn' | 'bun' {
  const p = (f: string): string => (dir ? `${dir}/${f}` : f);
  if (files.has(p('pnpm-lock.yaml')) || files.has('pnpm-lock.yaml')) return 'pnpm';
  if (files.has(p('yarn.lock')) || files.has('yarn.lock')) return 'yarn';
  if (files.has(p('bun.lockb')) || files.has(p('bun.lock'))) return 'bun';
  return 'npm';
}

function target(integrationId: string, kind: CommandTargetDTO['kind'], label: string, command: string, args: string[], cwd: string): CommandTargetDTO {
  return { id: `${integrationId}:${kind}:${cwd || '.'}:${args.join(' ')}`, integrationId, label, kind, command, args, cwd };
}

const NPM_SCRIPT_KINDS: Array<{ re: RegExp; kind: CommandTargetDTO['kind'] }> = [
  { re: /^(test|tests|test:[\w:-]+|e2e|spec)$/, kind: 'test' },
  { re: /^(build|build:[\w:-]+|compile)$/, kind: 'build' },
  { re: /^(lint|lint:[\w:-]+|typecheck|type-check|check|tsc|format:check)$/, kind: 'analyze' },
];

export const INTEGRATIONS: IntegrationDefinition[] = [
  // ── VCS ──
  {
    id: 'git',
    name: 'Git',
    category: 'vcs',
    description: 'Status, diffs, history, checkpoints and worktrees for isolated parallel runs.',
    executables: ['git'],
    versionArgs: ['--version'],
    capabilities: ['status', 'diff', 'log', 'checkpoint', 'worktree'],
    install: { instructions: 'Install Git from https://git-scm.com/downloads (optional — Aqlynt falls back to file snapshots).', homepage: 'https://git-scm.com', license: 'GPL-2.0' },
  },
  // ── Terminal ──
  {
    id: 'command-runner',
    name: 'Controlled command runner',
    category: 'terminal',
    description: 'Built-in, shell-free command execution with timeouts, output caps and environment scrubbing.',
    executables: [],
    capabilities: ['execute', 'timeout', 'output-cap', 'tree-kill'],
  },
  // ── Runtimes ──
  { id: 'node', name: 'Node.js', category: 'runtime', description: 'JavaScript runtime (needed by npm-based agents and tools).', executables: ['node'], versionArgs: ['--version'], capabilities: ['runtime'], languages: ['JavaScript', 'TypeScript'], install: { instructions: 'Install Node.js LTS from https://nodejs.org.', homepage: 'https://nodejs.org', license: 'MIT' } },
  { id: 'npm', name: 'npm', category: 'build-system', description: 'Node package manager; runs package.json scripts.', executables: ['npm'], versionArgs: ['--version'], capabilities: ['scripts'], languages: ['JavaScript', 'TypeScript'],
    targets: ({ manifests, files, available }) => {
      const out: CommandTargetDTO[] = [];
      for (const m of manifests.filter((x) => x.kind === 'npm')) {
        const cwd = dirOf(m.path);
        const pm = nodePackageManager(files, cwd);
        if (!available(pm)) continue;
        for (const [name] of Object.entries(m.scripts ?? {})) {
          const k = NPM_SCRIPT_KINDS.find((s) => s.re.test(name));
          if (!k) continue;
          out.push(target(pm, k.kind, `${pm} run ${name}${cwd ? ` (${cwd})` : ''}`, pm, ['run', name], cwd));
        }
      }
      return out;
    },
  },
  { id: 'pnpm', name: 'pnpm', category: 'build-system', description: 'Fast Node package manager.', executables: ['pnpm'], versionArgs: ['--version'], capabilities: ['scripts'], languages: ['JavaScript', 'TypeScript'] },
  { id: 'yarn', name: 'Yarn', category: 'build-system', description: 'Node package manager.', executables: ['yarn'], versionArgs: ['--version'], capabilities: ['scripts'], languages: ['JavaScript', 'TypeScript'] },
  { id: 'bun', name: 'Bun', category: 'runtime', description: 'JavaScript runtime and package manager.', executables: ['bun'], versionArgs: ['--version'], capabilities: ['runtime', 'scripts'], languages: ['JavaScript', 'TypeScript'] },
  { id: 'deno', name: 'Deno', category: 'runtime', description: 'JavaScript/TypeScript runtime.', executables: ['deno'], versionArgs: ['--version'], capabilities: ['runtime', 'test', 'lint'], languages: ['TypeScript'],
    targets: ({ manifests }) => manifests.filter((m) => m.kind === 'deno').flatMap((m) => Object.keys(m.scripts ?? {}).filter((t) => /test|build|lint|check/.test(t)).map((t) => target('deno', /test/.test(t) ? 'test' : /build/.test(t) ? 'build' : 'analyze', `deno task ${t}`, 'deno', ['task', t], dirOf(m.path)))),
  },
  { id: 'python', name: 'Python', category: 'runtime', description: 'Python interpreter.', executables: process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'], versionArgs: ['--version'], capabilities: ['runtime'], languages: ['Python'],
    targets: ({ manifests, files, available }) => {
      if (!manifests.some((m) => m.kind === 'python')) return [];
      const py = process.platform === 'win32' ? 'python' : 'python3';
      const out: CommandTargetDTO[] = [];
      const hasPytest = manifests.some((m) => (m.dependencies ?? []).some((d) => d.toLowerCase() === 'pytest')) || files.has('pytest.ini') || files.has('conftest.py') || [...files].some((f) => /(^|\/)tests?\/test_.*\.py$/.test(f));
      if (hasPytest) out.push(target('python', 'test', 'pytest', py, ['-m', 'pytest', '-q'], ''));
      else if ([...files].some((f) => /(^|\/)test_.*\.py$/.test(f))) out.push(target('python', 'test', 'unittest discover', py, ['-m', 'unittest', 'discover'], ''));
      if (available('ruff')) out.push(target('ruff', 'analyze', 'ruff check', 'ruff', ['check', '.'], ''));
      if (available('mypy') && (files.has('mypy.ini') || manifests.some((m) => (m.dependencies ?? []).includes('mypy')))) out.push(target('mypy', 'analyze', 'mypy', 'mypy', ['.'], ''));
      return out;
    },
  },
  { id: 'go', name: 'Go toolchain', category: 'build-system', description: 'go build / test / vet.', executables: ['go'], versionArgs: ['version'], capabilities: ['build', 'test', 'vet'], languages: ['Go'],
    targets: ({ manifests }) => manifests.filter((m) => m.kind === 'go').flatMap((m) => {
      const cwd = dirOf(m.path);
      return [target('go', 'test', `go test ./...${cwd ? ` (${cwd})` : ''}`, 'go', ['test', './...'], cwd), target('go', 'build', 'go build ./...', 'go', ['build', './...'], cwd), target('go', 'analyze', 'go vet ./...', 'go', ['vet', './...'], cwd)];
    }),
  },
  { id: 'cargo', name: 'Cargo', category: 'build-system', description: 'Rust build system and test runner.', executables: ['cargo'], versionArgs: ['--version'], capabilities: ['build', 'test', 'clippy'], languages: ['Rust'],
    targets: ({ manifests }) => manifests.filter((m) => m.kind === 'cargo').slice(0, 1).flatMap((m) => {
      const cwd = dirOf(m.path);
      return [target('cargo', 'test', 'cargo test', 'cargo', ['test'], cwd), target('cargo', 'build', 'cargo build', 'cargo', ['build'], cwd), target('cargo', 'analyze', 'cargo clippy', 'cargo', ['clippy', '--', '-D', 'warnings'], cwd)];
    }),
  },
  { id: 'dotnet', name: '.NET SDK', category: 'build-system', description: 'dotnet build / test.', executables: ['dotnet'], versionArgs: ['--version'], capabilities: ['build', 'test'], languages: ['C#', 'F#'],
    targets: ({ manifests }) => (manifests.some((m) => m.kind === 'dotnet') ? [target('dotnet', 'test', 'dotnet test', 'dotnet', ['test'], ''), target('dotnet', 'build', 'dotnet build', 'dotnet', ['build'], '')] : []),
  },
  { id: 'maven', name: 'Maven', category: 'build-system', description: 'Java build tool.', executables: ['mvn'], versionArgs: ['--version'], capabilities: ['build', 'test'], languages: ['Java', 'Kotlin'],
    targets: ({ manifests }) => (manifests.some((m) => m.kind === 'maven') ? [target('maven', 'test', 'mvn test', 'mvn', ['-q', 'test'], ''), target('maven', 'build', 'mvn package', 'mvn', ['-q', '-DskipTests', 'package'], '')] : []),
  },
  { id: 'gradle', name: 'Gradle', category: 'build-system', description: 'JVM build tool (prefers the project wrapper).', executables: ['gradle'], versionArgs: ['--version'], capabilities: ['build', 'test'], languages: ['Java', 'Kotlin'],
    targets: ({ manifests, files }) => {
      if (!manifests.some((m) => m.kind === 'gradle')) return [];
      const wrapper = process.platform === 'win32' ? 'gradlew.bat' : 'gradlew';
      const cmd = files.has(wrapper) ? (process.platform === 'win32' ? 'gradlew.bat' : './gradlew') : 'gradle';
      return [target('gradle', 'test', `${cmd} test`, cmd, ['test'], ''), target('gradle', 'build', `${cmd} build`, cmd, ['build', '-x', 'test'], '')];
    },
  },
  { id: 'make', name: 'Make', category: 'build-system', description: 'Makefile targets.', executables: ['make'], versionArgs: ['--version'], capabilities: ['build', 'test'],
    targets: ({ manifests }) => manifests.filter((m) => m.kind === 'make' && !m.path.includes('/')).flatMap((m) => {
      const t = Object.keys(m.scripts ?? {});
      const out: CommandTargetDTO[] = [];
      if (t.includes('test')) out.push(target('make', 'test', 'make test', 'make', ['test'], ''));
      if (t.includes('build')) out.push(target('make', 'build', 'make build', 'make', ['build'], ''));
      if (t.includes('lint')) out.push(target('make', 'analyze', 'make lint', 'make', ['lint'], ''));
      return out;
    }),
  },
  { id: 'cmake', name: 'CMake', category: 'build-system', description: 'C/C++ build generator.', executables: ['cmake'], versionArgs: ['--version'], capabilities: ['build'], languages: ['C', 'C++'] },
  // ── Static analysis ──
  { id: 'ruff', name: 'Ruff', category: 'static-analysis', description: 'Python linter.', executables: ['ruff'], versionArgs: ['--version'], capabilities: ['lint'], languages: ['Python'], install: { instructions: 'pip install ruff', homepage: 'https://docs.astral.sh/ruff/', license: 'MIT', command: { command: process.platform === 'win32' ? 'python' : 'python3', args: ['-m', 'pip', 'install', '--user', 'ruff'] } } },
  { id: 'mypy', name: 'mypy', category: 'static-analysis', description: 'Python type checker.', executables: ['mypy'], versionArgs: ['--version'], capabilities: ['typecheck'], languages: ['Python'] },
  { id: 'golangci-lint', name: 'golangci-lint', category: 'static-analysis', description: 'Go linters aggregator.', executables: ['golangci-lint'], versionArgs: ['--version'], capabilities: ['lint'], languages: ['Go'],
    targets: ({ manifests }) => (manifests.some((m) => m.kind === 'go') ? [target('golangci-lint', 'analyze', 'golangci-lint run', 'golangci-lint', ['run'], '')] : []),
  },
  // ── Language servers ──
  { id: 'typescript-language-server', name: 'TypeScript language server', category: 'lsp', description: 'LSP for TypeScript/JavaScript navigation and diagnostics.', executables: ['typescript-language-server'], versionArgs: ['--version'], capabilities: ['definition', 'references', 'symbols', 'diagnostics'], languages: ['TypeScript', 'JavaScript'], install: { instructions: 'npm install -g typescript-language-server typescript', homepage: 'https://github.com/typescript-language-server/typescript-language-server', license: 'Apache-2.0', command: { command: 'npm', args: ['install', '-g', 'typescript-language-server', 'typescript'] } } },
  { id: 'pyright', name: 'Pyright', category: 'lsp', description: 'Python language server and type checker.', executables: ['pyright-langserver', 'pyright'], versionArgs: ['--version'], capabilities: ['definition', 'references', 'diagnostics'], languages: ['Python'], install: { instructions: 'npm install -g pyright', homepage: 'https://github.com/microsoft/pyright', license: 'MIT', command: { command: 'npm', args: ['install', '-g', 'pyright'] } } },
  { id: 'gopls', name: 'gopls', category: 'lsp', description: 'Go language server.', executables: ['gopls'], versionArgs: ['version'], capabilities: ['definition', 'references', 'diagnostics'], languages: ['Go'], install: { instructions: 'go install golang.org/x/tools/gopls@latest', homepage: 'https://pkg.go.dev/golang.org/x/tools/gopls', license: 'BSD-3-Clause' } },
  { id: 'rust-analyzer', name: 'rust-analyzer', category: 'lsp', description: 'Rust language server.', executables: ['rust-analyzer'], versionArgs: ['--version'], capabilities: ['definition', 'references', 'diagnostics'], languages: ['Rust'], install: { instructions: 'rustup component add rust-analyzer', homepage: 'https://rust-analyzer.github.io', license: 'MIT OR Apache-2.0' } },
  { id: 'clangd', name: 'clangd', category: 'lsp', description: 'C/C++ language server.', executables: ['clangd'], versionArgs: ['--version'], capabilities: ['definition', 'references', 'diagnostics'], languages: ['C', 'C++'], install: { instructions: 'Install clangd from your LLVM distribution.', homepage: 'https://clangd.llvm.org', license: 'Apache-2.0 WITH LLVM-exception' } },
  // ── Debuggers / profilers ──
  { id: 'node-inspector', name: 'Node.js inspector', category: 'debugger', description: 'Built-in V8 inspector (node --inspect).', executables: ['node'], versionArgs: ['--version'], capabilities: ['debug-adapter-planned'], languages: ['JavaScript', 'TypeScript'], planned: true },
  { id: 'debugpy', name: 'debugpy', category: 'debugger', description: 'Python debug adapter.', executables: ['debugpy'], capabilities: ['dap'], languages: ['Python'], planned: true, install: { instructions: 'pip install debugpy', homepage: 'https://github.com/microsoft/debugpy', license: 'MIT' } },
  { id: 'delve', name: 'Delve', category: 'debugger', description: 'Go debugger (dlv dap).', executables: ['dlv'], versionArgs: ['version'], capabilities: ['dap'], languages: ['Go'], planned: true },
  { id: 'lldb-dap', name: 'lldb-dap', category: 'debugger', description: 'LLDB debug adapter for native code.', executables: ['lldb-dap', 'lldb-vscode'], versionArgs: ['--version'], capabilities: ['dap'], languages: ['C', 'C++', 'Rust', 'Swift'], planned: true },
  { id: 'py-spy', name: 'py-spy', category: 'profiler', description: 'Sampling profiler for Python.', executables: ['py-spy'], versionArgs: ['--version'], capabilities: ['profile'], languages: ['Python'], planned: true },
  // ── Future integrations (detected only) ──
  { id: 'docker', name: 'Docker', category: 'container', description: 'Container runtime (future: sandboxed execution, compose-aware tasks).', executables: ['docker'], versionArgs: ['--version'], capabilities: ['containers'], planned: true },
  { id: 'playwright', name: 'Playwright', category: 'browser-automation', description: 'Browser automation (future: UI verification tasks).', executables: ['playwright'], versionArgs: ['--version'], capabilities: ['browser'], planned: true },
  { id: 'psql', name: 'PostgreSQL client', category: 'database', description: 'psql client (future: schema inspection, EXPLAIN plans).', executables: ['psql'], versionArgs: ['--version'], capabilities: ['sql'], planned: true },
  { id: 'sqlite3', name: 'SQLite CLI', category: 'database', description: 'sqlite3 shell (future: schema inspection).', executables: ['sqlite3'], versionArgs: ['--version'], capabilities: ['sql'], planned: true },
  { id: 'semgrep', name: 'Semgrep', category: 'security-scanner', description: 'Static security scanning.', executables: ['semgrep'], versionArgs: ['--version'], capabilities: ['sast'], planned: true,
    targets: ({ available }) => (available('semgrep') ? [target('semgrep', 'analyze', 'semgrep scan (auto)', 'semgrep', ['scan', '--config', 'auto', '--error', '--quiet'], '')] : []),
  },
  { id: 'gitleaks', name: 'Gitleaks', category: 'security-scanner', description: 'Secret scanning.', executables: ['gitleaks'], versionArgs: ['version'], capabilities: ['secrets'], planned: true,
    targets: ({ available }) => (available('gitleaks') ? [target('gitleaks', 'analyze', 'gitleaks detect', 'gitleaks', ['detect', '--no-banner', '--redact'], '')] : []),
  },
  { id: 'trivy', name: 'Trivy', category: 'security-scanner', description: 'Dependency and container vulnerability scanning.', executables: ['trivy'], versionArgs: ['--version'], capabilities: ['sca'], planned: true },
  { id: 'rizin', name: 'Rizin', category: 'binary-analysis', description: 'Reverse-engineering framework (future integration).', executables: ['rizin'], versionArgs: ['-v'], capabilities: ['disassembly'], planned: true },
  { id: 'ghidra', name: 'Ghidra (headless)', category: 'binary-analysis', description: 'Ghidra headless analyzer (future integration).', executables: ['analyzeHeadless'], capabilities: ['decompile'], planned: true },
];

/** Static analyzers expressed as npm script conventions are covered by the npm integration. */
export function integrationById(id: string): IntegrationDefinition | undefined {
  return INTEGRATIONS.find((i) => i.id === id);
}
