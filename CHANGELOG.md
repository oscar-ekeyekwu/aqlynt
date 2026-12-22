# Changelog

All notable changes to Aqlynt are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/). Pre-release versions (`-beta.N`) are published on the beta update channel.

## [Unreleased]

### Changed

- The Claude ACP adapter is described as API-key only: Anthropic does not allow third-party products built on its Agent SDK to offer claude.ai sign-in. Use the Claude Code agent for a subscription.
- New interface design ("Precision Engineering"): a token-based design system with dark and warm-light themes (plus follow-system), bundled Geist and JetBrains Mono fonts, a dedicated icon set, and respect for the operating system's reduced-motion setting.
- New application shell: collapsible sidebar with grouped navigation and live badges, a project switcher menu, a contextual header (location, agents working, local/remote status, approvals), a command palette (Ctrl/⌘ K) with keyboard shortcuts, a right-hand details panel, and a resizable Activity panel that streams the project's ledger live.
- Sessions are shown as an execution timeline: instructions, agent responses with copyable code blocks, tool calls by kind and status, plans with progress, and an explicit "waiting for approval" state with a direct path to review. Session details (agent, model, plan, files touched, usage) live in the details panel.
- Changes are reviewed in a list-and-detail view with per-file diffs and line numbers; revert is visibly destructive and always confirmed.
- The project overview is now a project home with a getting-started checklist built from the project's real state, a plain-language explanation of how AQLYNT works, a status readout, recent sessions and recent activity.
- Agents, model providers, MCP and the toolchain are presented as distinct, related concepts; settings are organised into General, Appearance, Privacy, Execution, Updates and About.
- Onboarding explains why each sensitive permission is requested and keeps every optional step skippable.

- New identity: a keystone-arch symbol, a drawn AQLYNT wordmark and new application icons (the Windows icon carries a separate drawing for 32 px and below). The SVG logo files are in `docs/brand/logo/`.
- The name is written AQLYNT in the interface, window title, installer and shortcuts. The data folder keeps its original name, so settings, credentials and projects carry over.

### Added

- Claude Code agent: AQLYNT can run your installed Claude Code CLI under its own sign-in, so a Claude Pro, Max, Team or Enterprise subscription is used instead of API credits. Claude Code's built-in shell and file tools are switched off; it works only through AQLYNT's tools, permissions and change proposals. Each session says who is billed (subscription or API key) and warns when a plan limit is near or reached. Custom copies can choose a model (`--model opus`) and effort.
- Remove a project from AQLYNT (from the project menu) without touching its files.
- A short launch animation while AQLYNT starts: the arch is built and the keystone set. It is shown still when the system asks for reduced motion, and never delays a workspace that is already ready.
- `npm run brand` regenerates the application icons, the SVG logo files and the in-app logo from one geometry file (`scripts/brand/geometry.mjs`).
- Documentation: [Getting started](docs/getting-started.md) (build and run from source), [the permission model](docs/permissions.md), and [ledger, change tracking and reversibility](docs/ledger.md), including what ledger verification does and doesn't detect. The README now marks each capability as implemented, in development or planned, and includes a platform support table.

### Fixed

- Wording that overstated the ledger:
  - The Ledger section no longer says that verification "can prove nothing was altered". It detects an entry that was edited, reordered or removed from the middle of the record. Removing the newest entries, or rewriting the whole chain, isn't detected.
  - Onboarding, navigation and the threat model now say the ledger records what agents do *through* AQLYNT.
- Platform and release wording:
  - The README and install guide no longer describe Aqlynt as cross-platform, or point to releases that haven't been published.
  - Windows is the launch target; macOS and Linux are experimental.
- The licence's appendix boilerplate names the copyright holder, matching NOTICE.
- `package-lock.json` now lists the macOS, Linux and Windows-on-ARM packages of TypeScript's native compiler, rolldown and lightningcss. They were missing, so a clean `npm ci` on macOS or Linux couldn't typecheck or build. Existing entries are unchanged.

## [0.1.0] - Unreleased

First preview release. Not yet tagged. Licensed under the Apache License 2.0.

### Added

- Secure Electron foundation: sandboxed, context-isolated renderer served from a custom `app://` protocol with a strict CSP; a single typed IPC channel with zod validation of every payload; navigation and new-window blocking; hardened Electron fuses.
- Guided first-run onboarding (welcome, project, providers, agents, MCP, permissions, execution security, workspace), with every optional step skippable.
- Project management: sandboxed workspace (root confinement, symlink-escape protection, sensitive-file classification), `.gitignore`-aware indexing of languages, manifests and entry points.
- Permission policy per project (allow / ask / deny per capability) with strict, balanced and autonomous presets, and an approval centre.
- Agent Client Protocol (ACP) integration: agent registry with detection and capability negotiation, custom agents, streaming sessions, permission requests mapped to approvals, file and terminal requests mediated by Aqlynt.
- Aqlynt MCP server with controlled engineering tools (project inspection, file search and reading, Git status/diff/log, code navigation, test/build/analysis targets, diagnostics, proposed changes, task history, project knowledge, skills), reachable through a token-authenticated local bridge.
- Model provider adapters: Anthropic (official SDK), OpenAI and OpenAI-compatible endpoints (including local servers such as Ollama), and Google Gemini, used by the native agent runtime.
- Toolchain registry with detection of Git, language servers, test runners, build systems, static analysers, debuggers and profilers; approval-gated installation of optional integrations.
- Ten built-in engineering skills and support for user and community skills.
- Project intelligence: knowledge with provenance, separation of verified facts and agent hypotheses, staleness detection and refresh.
- Execution ledger: append-only hash-chained JSONL per project with verification; change sets with snapshots, apply, reject and revert; checkpoints via Git temporary-index commits or file snapshots.
- Routing recommendations (automatic, manual, collaborative) based on capabilities, complexity, history, cost, latency, context capacity, tool availability and privacy.
- Parallel and collaborative agent runs with evaluation records.
- Credential storage through the operating system (Electron `safeStorage`).
- Distribution: NSIS per-user installer, portable executable and MSI (Windows); DMG and ZIP (macOS); AppImage, DEB and RPM (Linux); stable and beta update channels with user-controlled download and install.
- Release pipeline: tag-triggered GitHub Actions workflow with type checking, tests, platform builds, optional signing and notarisation, artifact integrity verification, checksums and release metadata, and GitHub Release publication.

### Security

- No telemetry. Credentials never reach the renderer. Aqlynt refuses to store credentials when no OS credential backend is available.

[Unreleased]: https://github.com/oscar-ekeyekwu/aqlynt/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/oscar-ekeyekwu/aqlynt/releases/tag/v0.1.0
