# Changelog

All notable changes to Aqlynt are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/). Pre-release versions (`-beta.N`) are published on the beta update channel.

## [Unreleased]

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
