# Roadmap

Aqlynt is built in ten stages, keeping working software at every stage. This page records what 0.1.0 contains and what is planned. "Implemented" means present in the code base with tests; "initial" means a working first version with known gaps listed.

## Development stages

| # | Stage | 0.1.0 | Planned next |
|---|---|---|---|
| 1 | Secure desktop foundation | Implemented: sandboxed renderer, context isolation, strict CSP, `app://` protocol, typed and validated IPC, navigation blocking, hardened fuses, single-instance lock, OS credential storage, onboarding. | Crash diagnostics bundle (local, opt-in sharing). |
| 2 | Project and filesystem management | Implemented: project registry, workspace sandbox (traversal and symlink-escape checks), sensitive-file classification, `.gitignore`-aware indexing, built-in symbol index for code navigation, file browsing. | File watching for incremental re-indexing; LSP-backed navigation (language servers are detected today); multi-root workspaces. |
| 3 | ACP integration and agent registry | Implemented: ACP client (stable v1) with fs/terminal capabilities, permission mapping, agent catalog and detection, custom agents, sessions. | Session resume/load, configuration options, richer plan display, agent authentication helpers. |
| 4 | MCP server and controlled tool exposure | Implemented: MCP server with the tools in [mcp-tools.md](mcp-tools.md), token-authenticated stdio relay (`mcp-bridge.cjs` run by the app binary in run-as-node mode), optional external access. | Filtering proxy for third-party MCP servers; MCP resources and prompts for knowledge and skills; **revisit the relay** — a small signed native relay would allow disabling Electron's `runAsNode` fuse ([ADR-0004](adr/0004-mcp-stdio-bridge-script.md)). |
| 5 | Direct model provider adapters | Implemented: Anthropic (official SDK: streaming, eager tool-input streaming with schema validation, adaptive thinking, explicit effort, server-side refusal fallbacks, system-prompt caching), OpenAI/OpenAI-compatible (incl. local servers), Gemini; provider-agnostic native agent loop. | Per-provider cost tracking; more local runtimes; live validation of the OpenAI and Gemini adapters against current APIs. |
| 6 | Engineering skills | Implemented: ten built-in skills, user and community skills, validation, overrides. | Skill verification automation; signed community skill bundles. |
| 7 | Project intelligence and persistent memory | Initial: knowledge store with provenance and status (verified / hypothesis / stale / rejected), analyzers (composition, module map, manifests and dependencies, entry points, conventions, CI/containers, ADR ingestion, TODO/FIXME markers), tool-observed test/build results, staleness detection, controlled refresh. | Dependency graphs from language servers; architecture maps. |
| 8 | Execution ledger and Git integration | Implemented: hash-chained ledger with verification, change sets with snapshots and revert, Git and snapshot checkpoints. | Ledger rotation and export; signed ledger anchors. |
| 9 | Intelligent routing | Initial: capability/history/cost/latency/context scoring with hard filters; automatic, manual, collaborative modes; advisory. | Learned per-category weights; budget-aware routing. |
| 10 | Parallel orchestration and performance evaluation | Initial: parallel and collaborative runs (Git worktrees or proposal-only), evaluation records, user ratings feeding routing. | Automatic test-based evaluation; result merging assistance. |

## Toolchain integrations

Available in 0.1.0 (detection, configuration, targets): Git, test runners, build systems, static analysis (including Semgrep / Gitleaks targets when installed). Language servers, debuggers, profilers, Docker, Playwright, database clients and binary-analysis tools are detection-only for now.

Planned:

- Debug sessions (DAP) and profiling workflows.
- **Docker** (containerised test/build targets, isolated agent sandboxes).
- **Playwright** (browser automation for end-to-end tests).
- **Database tooling** (connections with explicit approval, query plans for the database-optimisation skill).
- **Security scanners** (dependency audit, SAST, secret scanning).
- **Binary analysis engines** (disassemblers/decompilers as optional integrations).

## Platforms and distribution

- 0.1.0: Windows is the launch target (x64, ARM64). macOS (Apple Silicon, Intel) and Linux x64 builds come from the same pipeline and are experimental ([platform support](distribution/system-requirements.md#platform-support)). GitHub Releases will be the canonical source; nothing has been released yet.
- Planned: Linux ARM64; **Microsoft Store**; **Homebrew Cask**; **Flathub**; signed APT/RPM repositories.

## Not planned

- Telemetry by default.
- Bundling third-party agent CLIs or toolchains inside Aqlynt installers.
- Unrestricted shell or filesystem access for agents.
