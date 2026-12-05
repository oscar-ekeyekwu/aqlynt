# Aqlynt

Aqlynt is a cross-platform, local-first desktop environment for doing software engineering **with** coding agents — under explicit permissions, with every agent operation recorded and every file change reversible.

It is not a chat client that happens to talk to several model providers. It is an **agent-first engineering environment**: external coding agents connect through the Agent Client Protocol (ACP), Aqlynt exposes controlled engineering tools to them through the Model Context Protocol (MCP), and Aqlynt can also run its own agent loop directly against model provider APIs. Agent runtimes and model providers are separate abstractions; neither is assumed to be universally better than another.

> Status: **0.1.0 (pre-release)**. Windows is the first launch platform; macOS and Linux builds are produced from the same code base. See [docs/roadmap.md](docs/roadmap.md).

## Principles

- **Local first.** Project indexing, project memory, the execution ledger, Git operations and tool execution run on your machine. Project content leaves the machine only when you use a remote model provider or an external agent, and Aqlynt discloses when that happens ([docs/privacy.md](docs/privacy.md)).
- **Nothing irreversible without approval.** Agents cannot write files directly. Changes are proposed, shown as diffs, approved according to the project's policy, snapshotted, applied, and can be reverted. Checkpoints can be taken before agent turns.
- **Everything is recorded.** An append-only, hash-chained ledger per project records agent and model identity, routing decisions, files accessed, tool invocations, commands, proposed changes, approvals, test results and outcomes.
- **Controlled capabilities, not raw access.** There is no unrestricted shell or filesystem tool. Every tool has a schema, a capability, validation and an audit record. Commands run only as detected targets (tests, builds, analysis) or after explicit approval.
- **Useful when parts are missing.** A provider can be down, an agent disconnected, a language server not installed — Aqlynt keeps working with what is available and says what is not.
- **No credentials in the renderer.** API keys are encrypted with the operating system's credential protection and never reach the UI process or release files.

## What it does (0.1.0)

| Area | Summary |
|---|---|
| Secure desktop foundation | Electron with sandboxed renderer, context isolation, strict CSP, custom `app://` protocol, hardened fuses, single typed IPC channel validated with zod. |
| Projects | Add project folders, a sandboxed workspace (path validation, symlink-escape protection, sensitive-file classification), `.gitignore`-aware indexing of languages, manifests and entry points. |
| Agents (ACP) | Registry of known ACP agents with detection and capability negotiation, custom agents, sessions with streaming updates, permission requests mapped to Aqlynt approvals, fs/terminal requests routed through the workspace sandbox and command runner. |
| Claude Code | Runs your installed Claude Code CLI under its own sign-in, so a Claude subscription can be used instead of API credits. Its built-in tools are switched off and it works only through Aqlynt's tools. See [ADR-0011](docs/adr/0011-claude-code-cli-runtime.md). |
| MCP server | Aqlynt's engineering tools exposed over MCP to agents (and, if you enable it, to external MCP clients) through a token-authenticated local bridge. See [docs/mcp-tools.md](docs/mcp-tools.md). |
| Model providers | Anthropic (official SDK), OpenAI and OpenAI-compatible endpoints (including Ollama and other local servers), Google Gemini — used by Aqlynt's native agent runtime. |
| Toolchain registry | Detection and configuration of Git, language servers, test runners, build systems, static analysers, debuggers and profilers; approval-gated installation. See [docs/integrations.md](docs/integrations.md). |
| Engineering skills | Ten built-in, provider-independent playbooks (understand a project, architecture analysis, feature implementation, bug investigation, refactoring, code review, security assessment, database optimisation, test generation, production readiness); user and community skills. See [docs/skills.md](docs/skills.md). |
| Project intelligence | Project-scoped knowledge with provenance; verified facts kept separate from agent hypotheses; staleness detection and controlled refresh. |
| Execution ledger | Hash-chained JSONL ledger, change sets with snapshots and revert, checkpoints via Git (without touching your index or HEAD) or file snapshots. |
| Routing | Recommends agents by capability, task complexity, measured history, cost, latency, context capacity, tool availability and privacy. Automatic, manual and collaborative modes. |
| Orchestration | Parallel runs of several agents on the same task (isolated in Git worktrees or proposal-only) with evaluation records that feed routing. |
| Distribution | NSIS per-user installer, portable and MSI on Windows; DMG/ZIP on macOS; AppImage, DEB and RPM on Linux; stable and beta update channels. |

## Install

Download the installer for your platform from the [GitHub Releases page](https://github.com/oscar-ekeyekwu/aqlynt/releases) and verify it against `SHA256SUMS.txt`. Platform-specific instructions, including how to verify signatures and checksums, are in [docs/distribution/install.md](docs/distribution/install.md). System requirements: [docs/distribution/system-requirements.md](docs/distribution/system-requirements.md).

You do **not** need Node.js, Python or Git to install or run Aqlynt. Git is an optional integration: with it, Aqlynt can show status and diffs and use Git-based checkpoints; without it, file snapshots are used.

## First run

A guided onboarding walks through: welcome → project folder → model providers → agent discovery → MCP configuration → project permissions → execution security → workspace. Every step after the welcome can be skipped and completed later from Settings.

## Develop

Requirements: Node.js 22.12+ and npm. Git is recommended.

```bash
npm ci
npm run dev          # start Electron with hot reload
npm run typecheck    # TypeScript (node + web projects)
npm test             # Vitest unit and integration tests (real ACP agent process, MCP relay, git)
npm run build        # production bundles into out/
npm run smoke        # launch the built app headlessly and verify first launch, IPC and the MCP relay
npm run verify       # typecheck + test + build + smoke
npm run dist:win     # package for Windows into dist/ (also dist:mac, dist:linux)
```

Notes:

- `.npmrc` sets `legacy-peer-deps=true`: optional peer chains in the Vite 8 toolchain otherwise trip an npm arborist bug. Required peers are declared explicitly.
- `npm test` goes through `scripts/vitest.mjs`, which normalises a lower-case Windows drive letter (`c:\…`, common in VS Code terminals) that otherwise makes Vitest load two runner instances.
- `--smoke-test` prints one `AQLYNT_SMOKE {…}` JSON line and exits non-zero on failure. Set `AQLYNT_DATA_DIR` to run it against an isolated data directory (CI does this for both the dev build and the packaged app).

Packaging uses `electron-builder.yml`. Signing is configured through environment variables only ([docs/distribution/signing.md](docs/distribution/signing.md)). Releases are produced by GitHub Actions from version tags ([docs/distribution/release-process.md](docs/distribution/release-process.md)).

Read [AGENTS.md](AGENTS.md) before contributing — it defines module boundaries and the checklists for adding tools, agents and providers.

## Repository layout

```
src/
  shared/      Typed contracts shared by main and renderer (capabilities, DTOs, IPC schema)
  core/        Electron-free engine: projects, permissions, ledger, git, exec, toolchain,
               tools, mcp, agents, providers, skills, intelligence, routing, orchestration,
               integrations, updates
  main/        Electron main process: lifecycle, security hardening, IPC router, updater
  preload/     Sandboxed preload exposing a narrow API on window.aqlynt
  renderer/    React UI, including onboarding
resources/skills/   Built-in SKILL.md playbooks (shipped as extra resources)
build/              Packaging resources (icon, macOS entitlements)
scripts/            Release tooling (artifact verification, checksums, release notes, icon)
docs/               Architecture, ADRs, security, privacy, distribution
tests/              Vitest suites
```

## Documentation

- Architecture: [overview](docs/architecture/overview.md) · [study of Eleven](docs/architecture/eleven-study.md) · [ADRs](docs/adr/)
- Security: [threat model](docs/security/threat-model.md) · [SECURITY.md](SECURITY.md) · [privacy](docs/privacy.md)
- Features: [MCP tools](docs/mcp-tools.md) · [skills](docs/skills.md) · [integrations](docs/integrations.md)
- Distribution: [install](docs/distribution/install.md) · [system requirements](docs/distribution/system-requirements.md) · [known issues](docs/distribution/known-issues.md) · [upgrade and recovery](docs/distribution/upgrade-and-recovery.md) · [signing](docs/distribution/signing.md) · [release process](docs/distribution/release-process.md) · [release readiness checklist](docs/distribution/release-readiness-checklist.md)
- [Roadmap](docs/roadmap.md) · [Changelog](CHANGELOG.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

## Licence

Aqlynt is licensed under the [Apache License, Version 2.0](LICENSE). Copyright 2026 Oscar Ekeyekwu; see [NOTICE](NOTICE). Contributions are accepted under the same licence (section 5 of the Apache License).

Third-party components keep their own licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
