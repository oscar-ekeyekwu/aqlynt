# Aqlynt

Aqlynt is a local-first desktop environment for doing software engineering **with** coding agents. Agents work under permissions you set. What they do through Aqlynt is recorded in a hash-chained ledger, and the file changes they make through it can be reverted.

> **Status: 0.1.0, pre-release.** No release has been published, and builds are unsigned. Aqlynt isn't ready for production use.
>
> Windows is the launch target. macOS and Linux builds are experimental (see [platform support](#platform-support)). To try it now, [build it from source](docs/getting-started.md).

## Overview

Aqlynt isn't a chat client that happens to talk to several model providers. It's an **agent-first engineering environment** that connects to agents in three ways:

- External coding agents connect through the **Agent Client Protocol (ACP)**.
- Aqlynt offers them controlled engineering tools through the **Model Context Protocol (MCP)**.
- Aqlynt can run its own agent loop directly against model provider APIs.

Agent runtimes and model providers are separate abstractions, and neither is assumed to be better than another.

## The problem

Coding agents can change a codebase faster than a person can review it. Often the only record of what they did is a chat transcript.

Aqlynt aims to give agent work the controls teams already expect for human changes:

- what was changed, and by which agent and model;
- whose approval it went through;
- what tests ran;
- a way back.

## Philosophy

- **Local first.** These run on your machine:
  - project indexing and project memory;
  - the execution ledger;
  - Git operations and tool execution.

  Project content leaves the machine only when you use a remote model provider or an external agent, and Aqlynt tells you when that happens ([privacy](docs/privacy.md)).
- **Nothing written without passing the policy.** Agents change files through Aqlynt only by proposing a diff. The project's policy approves it, or you do. The change is then snapshotted, applied and can be reverted.
- **What goes through Aqlynt is recorded.** An append-only, hash-chained ledger per project records:
  - agent and model identity;
  - routing decisions;
  - files accessed and tools invoked;
  - commands;
  - proposed changes and approvals;
  - test results.
- **Controlled capabilities, not raw access.** There is no unrestricted shell or filesystem tool. Every tool has a schema, a capability, validation and an audit record.
- **Useful when parts are missing.** If a provider is down or an agent is disconnected, Aqlynt keeps working with what's available and says what isn't.
- **No credentials in the renderer.** API keys are encrypted with the operating system's credential protection and never reach the UI process.

## Capabilities

What the statuses mean:

- **Implemented:** in the code with tests. That doesn't mean production-ready.
- **In development:** a working first version with known gaps, or built but not yet released.
- **Planned:** not built.

Details are in the [roadmap](docs/roadmap.md).

| Area | What it does | Status |
|---|---|---|
| Secure desktop foundation | Sandboxed renderer, context isolation, strict CSP, a custom `app://` protocol, hardened Electron fuses, and one typed IPC channel validated with zod | Implemented |
| Projects | Project folders in a sandboxed workspace that checks paths and symlink escapes and classifies sensitive files. Indexing respects `.gitignore`. | Implemented |
| Agents over ACP | Agent registry with detection and capability negotiation, plus custom agents. Sessions stream updates. Permission requests map to Aqlynt approvals, and file and terminal requests go through the sandbox and command runner. | Implemented |
| Claude Code agent | Runs your installed Claude Code CLI under its own sign-in, with its built-in tools switched off, so it works only through Aqlynt's tools ([ADR-0011](docs/adr/0011-claude-code-cli-runtime.md)) | Implemented |
| MCP server | Aqlynt's engineering tools offered to agents over MCP, through a token-authenticated local bridge ([tools](docs/mcp-tools.md)) | Implemented |
| Model providers | Anthropic (official SDK), OpenAI and OpenAI-compatible endpoints including local servers such as Ollama, and Google Gemini | Implemented. The OpenAI and Gemini adapters haven't yet been checked against the live APIs. |
| Engineering skills | Ten built-in, provider-independent playbooks, plus user and community skills ([skills](docs/skills.md)) | Implemented |
| Execution ledger and change tracking | Hash-chained ledger with verification; change sets with snapshots and revert; Git or file-snapshot checkpoints ([ledger](docs/ledger.md)) | Implemented |
| Toolchain registry | Git, test runners, build systems and static analysis are detected and run as targets. Language servers, debuggers, profilers, Docker, Playwright and database clients are only detected for now ([integrations](docs/integrations.md)). | In development |
| Project intelligence | Project knowledge with provenance, keeping verified facts separate from agent hypotheses, with staleness detection | In development |
| Routing | Recommends an agent by capability, history, cost, latency, context capacity and privacy | In development |
| Orchestration | Parallel runs of several agents on one task, in Git worktrees or as proposals only, with evaluation records | In development |
| Distribution and updates | Windows NSIS, portable and MSI; macOS DMG and ZIP; Linux AppImage, deb and rpm; stable and beta update channels | In development. Configured, but no release yet and builds are unsigned. |
| Ledger anchors, rotation and export | Close the gaps described in [ledger.md](docs/ledger.md#what-it-doesnt-protect-against) | Planned |
| Debugging (DAP), Docker sandboxes, Playwright, database tooling | See the [roadmap](docs/roadmap.md#toolchain-integrations) | Planned |

## Architecture

Aqlynt is an Electron app. Its product logic lives in an Electron-free **core** (`src/core`), which the main process hosts and offers to a sandboxed React renderer through one validated IPC channel.

Agents reach the core in two ways:

- **ACP:** Aqlynt is the client, and agents are external processes.
- **MCP:** Aqlynt is the server, and agents call its tools through a relay.

See the [architecture overview](docs/architecture/overview.md) and the [ADRs](docs/adr/).

## Platform support

| Platform | Status |
|---|---|
| Windows 10 and 11, x64 | Experimental: launch target |
| Windows 10 and 11, ARM64 | Experimental |
| macOS 13 or later, Apple Silicon and Intel | Experimental |
| Linux x64 | Experimental |
| Linux ARM64 | Planned |
| 32-bit Windows, Windows 8.1 or earlier, macOS 12 or earlier | Unsupported |

No platform is **Supported** until a release is published and tested on it. What each status rests on is in [system requirements](docs/distribution/system-requirements.md#platform-support).

## Requirements

- **To run Aqlynt** (system requirements: [details](docs/distribution/system-requirements.md)):
  - 4 GB of memory (8 GB recommended);
  - 500 MB of disk;
  - a 1280 × 720 display.

  Git, a coding agent and a model provider are optional, and detected at runtime.
- **To build it:** Node.js 22.12 or later, and npm.

## Installation

There's no published release yet, so there's nothing to download. Follow [Getting started](docs/getting-started.md) to build and run Aqlynt from source:

```bash
git clone https://github.com/oscar-ekeyekwu/aqlynt.git
cd aqlynt
npm ci
npm run dev
```

When releases exist, they'll be on [GitHub Releases](https://github.com/oscar-ekeyekwu/aqlynt/releases) with `SHA256SUMS.txt`, and won't need Node.js ([install](docs/distribution/install.md)).

## Setup

On first run, onboarding walks through eight steps:

1. Welcome.
2. Project folder.
3. Model providers.
4. Agent discovery.
5. MCP configuration.
6. Project permissions.
7. Execution security.
8. Workspace.

Every step after the welcome can be skipped and finished later in Settings.

You'll need at least one of these:

- **a coding agent**, such as a signed-in Claude Code CLI or another ACP agent;
- **a model provider**: an API key, or a local server such as Ollama.

## Usage

1. Add a project.
2. Start a session with an agent and describe the task.
3. When the agent proposes a file change, review the diff and approve or reject it.
4. Review what happened afterwards:
   - **Changes** has diffs and revert;
   - **Checkpoints** has restore points;
   - **Ledger** has the record and **Verify integrity**.

A walkthrough is in [Getting started](docs/getting-started.md#6-a-first-task).

## Permission model

Every operation maps to one of 13 capabilities. Each project's policy sets each capability to allow, ask or deny. Three presets are built in:

| Preset | What it does |
|---|---|
| strict | Asks for almost everything |
| **balanced** (default) | Reads freely; asks before writing files or running tests and builds |
| autonomous | Applies file changes and runs tests and builds without asking |

Some limits hold under every preset:

- Running arbitrary commands (`command.exec`) and installing integrations can never be set to allow.
- Reading sensitive files such as `.env` and keys can never be set to allow.
- An approval that gets no answer expires as a rejection.

See [the permission model](docs/permissions.md).

**What it doesn't cover:** external ACP agents run as separate programs with your account's permissions. Aqlynt controls and records what they do through the protocol. It can't prevent or record what they do outside it with their own tools ([threat model](docs/security/threat-model.md)).

## Change tracking and reversibility

Agents' file changes go through Aqlynt in this order:

1. proposed;
2. checked against the project root;
3. approved by the policy or by you;
4. snapshotted;
5. applied atomically, with rollback if a write fails part-way.

Revert has limits:

- An applied change can be reverted as long as its files haven't been modified since. If they have, Aqlynt refuses and points you to a checkpoint.
- A revert doesn't undo side effects such as commands run.
- Checkpoints are taken before agent turns by default: Git-based without touching your index or `HEAD`, or file snapshots when Git isn't available.

The ledger is **tamper-evident, not tamper-proof**:

- Verification detects an entry that was edited, reordered or removed from the middle of the record.
- It doesn't detect the newest entries being removed, or a chain rewritten in full by someone with write access to your data folder.

See [ledger, change tracking and reversibility](docs/ledger.md).

## Security

Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md). The threat model is in [docs/security/threat-model.md](docs/security/threat-model.md).

In short:

- The renderer is sandboxed, with one validated IPC channel.
- Credentials are encrypted by the operating system and never reach the UI.
- The MCP bridge needs a per-session token.
- There's no telemetry.

Aqlynt can't sandbox external agent executables, so run only agents you trust.

## Limitations

Beyond what's above, see [known issues](docs/distribution/known-issues.md). The main ones:

- **Unsigned builds** trigger SmartScreen and Gatekeeper warnings.
- **Linux without a secret service** can't store API keys.
- **Code navigation** without a language server can miss dynamic references.
- **Debuggers and profilers** are only detected.
- **Snapshot checkpoints** skip files over 5 MB.
- **Ledger files** aren't rotated yet.

## Roadmap

Aqlynt is built in ten stages, keeping working software at every stage. See the [roadmap](docs/roadmap.md) for what 0.1.0 contains and what comes next, and the [changelog](CHANGELOG.md).

## Contributing

Read [AGENTS.md](AGENTS.md) first. It defines module boundaries and the checklists for adding tools, agents and providers.

Before opening a pull request, run `npm run verify` and make sure it passes. Contributions are accepted under the Apache License 2.0 (section 5).

### Development commands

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

- **`.npmrc` sets `legacy-peer-deps=true`.** Without it, optional peer chains in the Vite 8 toolchain trip an npm arborist bug. Required peers are declared explicitly.
- **`npm test` goes through `scripts/vitest.mjs`.** It normalises a lower-case Windows drive letter (`c:\…`, common in VS Code terminals), which otherwise makes Vitest load two runner instances.
- **`--smoke-test` prints one `AQLYNT_SMOKE {…}` JSON line** and exits non-zero on failure. Set `AQLYNT_DATA_DIR` to run it against an isolated data directory.
- **Packaging** uses `electron-builder.yml`. Signing is configured through environment variables only ([signing](docs/distribution/signing.md)). Releases are produced by GitHub Actions from version tags ([release process](docs/distribution/release-process.md)).

### Repository layout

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

### Documentation

- **Start here:**
  - [Getting started](docs/getting-started.md)
  - [Permission model](docs/permissions.md)
  - [Ledger, change tracking and reversibility](docs/ledger.md)
- **Architecture:**
  - [Overview](docs/architecture/overview.md)
  - [Study of Eleven](docs/architecture/eleven-study.md)
  - [ADRs](docs/adr/)
- **Security:**
  - [Threat model](docs/security/threat-model.md)
  - [SECURITY.md](SECURITY.md)
  - [Privacy](docs/privacy.md)
- **Features:**
  - [MCP tools](docs/mcp-tools.md)
  - [Skills](docs/skills.md)
  - [Integrations](docs/integrations.md)
- **Distribution:**
  - [Install](docs/distribution/install.md)
  - [System requirements and platform support](docs/distribution/system-requirements.md)
  - [Known issues](docs/distribution/known-issues.md)
  - [Upgrade and recovery](docs/distribution/upgrade-and-recovery.md)
  - [Signing](docs/distribution/signing.md)
  - [Release process](docs/distribution/release-process.md)
  - [Release readiness checklist](docs/distribution/release-readiness-checklist.md)
- **Project:**
  - [Roadmap](docs/roadmap.md)
  - [Changelog](CHANGELOG.md)
  - [Third-party notices](THIRD_PARTY_NOTICES.md)

## Licence

Aqlynt is licensed under the [Apache License, Version 2.0](LICENSE). Copyright 2026 Oscar Ekeyekwu; see [NOTICE](NOTICE).

Third-party components keep their own licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
