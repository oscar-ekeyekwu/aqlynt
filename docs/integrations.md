# Integrations and the toolchain registry

Aqlynt's core is self-contained. Everything else — Git, language servers, test runners, build systems, analysers, debuggers, profilers, agent CLIs — is an **optional integration** that Aqlynt detects, lets you configure, and can install only with your approval. If an integration is missing, the features that need it say so and everything else keeps working.

## Categories

| Category | Examples detected | Used for |
|---|---|---|
| `vcs` | Git | Status, diffs, history, Git checkpoints, worktrees for parallel runs |
| `lsp` | typescript-language-server, pyright, gopls, rust-analyzer, clangd, jdtls, OmniSharp | Symbols, definitions, references, diagnostics |
| `terminal` | Platform shell detection (for display only — commands never run through a shell) | Agent terminal requests via the controlled runner |
| `test-runner` | npm/pnpm/yarn test scripts, Vitest, Jest, pytest, go test, cargo test, dotnet test, Maven/Gradle test | `run_tests` targets |
| `build-system` | npm/pnpm/yarn build scripts, tsc, cargo, go build, Maven, Gradle, CMake, Make, dotnet build | `run_build` targets and diagnostics |
| `static-analysis` | ESLint, tsc `--noEmit`, Ruff, mypy, golangci-lint, Clippy | `run_analysis` targets, `get_diagnostics` |
| `debugger` | lldb-dap, debugpy, Delve, Node inspector | Detection and configuration (debug sessions are planned) |
| `profiler` | Platform and language profilers | Detection and configuration (profiling workflows are planned) |
| `runtime` | Node.js, Python, Go, Rust, Java, .NET | Detecting project runtimes and versions |
| `agent-cli` | ACP agents and adapters, the Claude Code CLI | Agent availability in the registry |

Planned categories (shown as "planned" in the registry): `container` (Docker), `browser-automation` (Playwright), `database` (database clients and migration tools), `security-scanner` (dependency and SAST scanners), `binary-analysis` (disassemblers and decompilers).

## Detection

- Detection runs `which`-style lookups on `PATH` (including Windows `.cmd`/`.exe` shims) and version commands with short timeouts. It never runs installers or project code.
- Project-specific **command targets** are derived from manifests (for example `package.json` scripts, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`, `build.gradle`, `CMakeLists.txt`, `Makefile`, `*.csproj`). Agents choose targets by ID; they cannot supply arbitrary command lines.
- Results are cached and refreshed on demand (Integrations → Refresh) or when a project is re-indexed.

## Configuration

Each integration can be enabled or disabled, and its executable path overridden (useful for non-standard installs or pinned versions). Configuration is stored in `toolchain.json` in the user-data directory.

## Installation (with approval)

Some integrations carry an **install recipe**: human-readable instructions, the homepage and licence, and optionally an automated install command (for example a package-manager command). Automated installation:

1. requires the `integration.install` capability, which can only be *ask* or *deny*;
2. shows the exact command, its source and the licence before you approve;
3. runs through the controlled command runner (no shell, timeout, output cap);
4. re-runs detection to verify the result, and records `integration.installed` in the ledger.

Aqlynt never bundles third-party executables. Before an automated recipe is added to the catalog, its licence, redistribution terms and authentication requirements are reviewed. Agent CLIs that require their own login (for example to a vendor account) are installed, but you sign in through the vendor's own flow.

## Commands and safety

All integration commands run through `src/core/exec`:

- no shell; argument arrays only;
- working directory confined to the project;
- environment scrubbed of credential-like variables;
- timeouts and output caps from Settings → Execution;
- process-tree termination on cancel or timeout;
- a ledger record (`command.executed`) with the command, exit code, duration and truncated output.
