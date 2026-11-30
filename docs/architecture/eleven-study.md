# Study of Eleven and what Aqlynt takes from it

[Eleven](https://github.com/Zfinix/eleven) (by Zfinix, Apache-2.0) is an agent-first **reverse-engineering** application: you open a binary, app package, GPU kernel, shader or model, and ask an agent what it does while approving its actions in the same window. Aqlynt was asked to study Eleven for architectural inspiration while designing an agent-first environment for **general software engineering**. This document records what Eleven does, which principles Aqlynt adopts or adapts, and which it rejects — and why.

The study is based on Eleven's public README, `AGENTS.md`, `docs/mcp-tools.md`, `docs/skills.md` and repository layout. Aqlynt does not copy Eleven's code; every design decision below was re-derived against Aqlynt's requirements.

## What Eleven is, technically

- **Stack.** TypeScript and React rendered natively on GPUI (through GPUIX), with Bun as runtime and package manager — not Electron and not a webview.
- **Engines.** Ghidra-based decompilation (REA), Rizin, jadx for Android, lldb-dap for debugging, platform GPU profilers.
- **Agents.** Any Agent Client Protocol (ACP) agent; ACP adapters are installed on first run when needed. Several agents can work on one project, each in its own chat.
- **Its own MCP server.** Eleven serves MCP tools (`current_view`, `rename_function`, `add_note`, `propose_patch`, …). The MCP server process is spawned in the agent's process tree and talks to the app over a local socket or Windows named pipe, one JSON line per call, with identity passed through environment variables.
- **Wrapped third-party MCP.** The REA MCP server is offered through a filter that hides its write tools and redirects agents to Eleven's equivalents, so all writes stay in Eleven's log.
- **Permissions by tool kind.** A `TOOL_KIND` table maps every tool to a row in Settings → Permissions with Allow / Ask / Never.
- **Logged, undoable agent edits.** Every change by a user or agent is attributed (agent and chat) and shown in a history tab with undo. Byte patches are proposals that write a patched copy; the original is never touched.
- **Skills.** Folders with a `SKILL.md` (frontmatter `name`, `description`; body up to 8,000 characters), built-in and user-defined; user skills override built-ins with the same name.
- **Project file.** A project is one target saved to a single `.eleven` file on explicit save.
- **No routing** between agents or models, and no direct model-provider layer — models belong to the ACP agents.

## Principle-by-principle assessment

| Eleven principle | Aqlynt decision | Rationale |
|---|---|---|
| ACP as the way to integrate external agents | **Adopted** | ACP is an open protocol supported by many coding agents; it keeps Aqlynt decoupled from any single agent. Aqlynt implements the client side with explicit capability negotiation (`fs`, `terminal`) and maps permission requests to its own approval system. See [ADR-0005](../adr/0005-acp-for-external-agents-and-separate-provider-layer.md). |
| App-specific MCP server offered to every agent session | **Adopted** | Agents get Aqlynt's engineering tools through MCP, which every ACP agent must support over stdio. |
| MCP stub in the agent's process tree relaying to the app over a socket/pipe, identity via env vars | **Adapted** | Aqlynt also relays stdio ↔ a local named pipe / Unix socket, but the relay is a tiny dependency-free script (`mcp-bridge.cjs`) executed by **Aqlynt's own binary in run-as-node mode**, so users need no Node.js installation and there is no extra executable to sign. The relay is a byte pipe with no capabilities; identity is bound to an unguessable 256-bit per-session **token** verified by the host, not trusted from environment variables. The cost — keeping Electron's `runAsNode` fuse enabled — is documented in [ADR-0004](../adr/0004-mcp-stdio-bridge-script.md) and the threat model. |
| Permission table keyed by tool kind (Allow/Ask/Never) | **Adapted** | Aqlynt uses a single **capability** vocabulary (e.g. `project.read`, `project.write`, `command.test`, `command.exec`, `network.provider`) shared by MCP tools, ACP permission requests (ACP tool kinds map onto capabilities), approvals and the ledger. Policies are per project with presets, and critical capabilities (`command.exec`, `integration.install`) can never be set to "allow". |
| Every agent mutation goes through one logged, undoable path | **Adopted and strengthened** | All writes are change sets: proposed, diffed, approved per policy, snapshotted into a content-addressed blob store, applied atomically, and revertible with conflict detection. |
| Suggestions vs. direct application (patches never touch the original) | **Adapted** | Aqlynt edits the real project (that is the point of an engineering tool) but only through approved change sets with before-snapshots, plus checkpoints. Parallel agent runs use isolated Git worktrees or proposal-only mode so the original is untouched until a result is chosen. |
| Filtering third-party MCP servers to hide write tools | **Adapted (planned scope)** | Aqlynt lets users register external MCP servers and choose whether to share them with agents; write-capable third-party tools are the user's explicit choice. A filtering proxy is on the roadmap. |
| History log of agent actions | **Adapted** | Replaced by an **append-only, hash-chained ledger** per project that records agent and model identity, routing decisions, files accessed, tool invocations, commands, proposals, approvals, test results and outcomes, and can be verified for tampering. See [ADR-0006](../adr/0006-append-only-hash-chained-ledger.md). |
| Single project file saved explicitly | **Rejected** | An explicit-save model can lose the audit trail on a crash and makes partial history hard to reason about. Aqlynt persists continuously and atomically in its data directory and never writes its state into the user's repository. |
| SKILL.md playbooks, built-in and user, user overrides built-in | **Adopted and extended** | Aqlynt's skill format adds structured fields required by its specification — objective, required context, tools, steps, outputs, verification — while keeping the Markdown body and the 8,000-character limit. Community skills are a third source. See [skills](../skills.md). |
| Agents own their models; no provider layer | **Rejected** | Aqlynt also integrates model providers directly (Anthropic, OpenAI-compatible, Gemini) for an Aqlynt-controlled native agent, keeps **agent runtimes and model providers as separate abstractions**, and works when no external agent is installed. |
| No routing between agents | **Rejected** | Aqlynt adds routing based on capabilities, task complexity, measured history, cost, latency, context capacity, tool availability and privacy, with automatic, manual and collaborative modes. |
| Project memory = the project file contents | **Rejected / replaced** | Aqlynt keeps project knowledge with provenance, separates verified facts from agent hypotheses, and detects stale facts when their source files change. |
| GPUI native rendering | **Rejected** | Aqlynt targets Electron for mature cross-platform packaging, signing, auto-update and accessibility. See [ADR-0001](../adr/0001-electron-and-electron-builder.md). |
| Heavy bundled engines (REA bundled; Ghidra/JDK downloaded on first run) | **Rejected for core; adapted for integrations** | Aqlynt bundles only its core. Toolchains (language servers, test runners, agent CLIs, future binary-analysis engines) are optional integrations detected or installed with approval after a licence review. |
| Install via `curl … \| bash` / `irm … \| iex` scripts | **Rejected** | Aqlynt ships signed installers through GitHub Releases with checksums and an update feed. Script-pipe installs are hard to verify and audit. |
| `AGENTS.md` with strict engineering rules for contributors and agents | **Adopted** | See [AGENTS.md](../../AGENTS.md). |

## What Aqlynt adds that Eleven does not have

- A direct model-provider layer and a provider-agnostic native agent loop ([ADR-0008](../adr/0008-provider-agnostic-native-agent-loop.md)).
- Intelligent routing without built-in provider bias ([ADR-0009](../adr/0009-routing-without-provider-bias.md)).
- Project intelligence with provenance and staleness.
- A tamper-evident ledger and Git/snapshot checkpoints ([ADR-0007](../adr/0007-checkpoints-git-temp-index-and-snapshots.md)).
- A toolchain registry spanning Git, LSP, test runners, build systems, static analysis, debuggers and profilers.
- Parallel agent orchestration with evaluation records.
- A per-install-kind update strategy with stable and beta channels ([ADR-0010](../adr/0010-update-strategy-per-install-kind.md)).

## Weaknesses observed in Eleven that informed Aqlynt

- Platform documentation is macOS-centric; Aqlynt documents Windows, macOS and Linux paths and behaviours explicitly.
- No credential or auto-update story was visible in the documentation; Aqlynt defines both ([ADR-0003](../adr/0003-os-credential-storage-via-safestorage.md), [ADR-0010](../adr/0010-update-strategy-per-install-kind.md)).
- Heavy first-run dependencies slow onboarding; Aqlynt's onboarding lets users skip every optional integration.
- Permission mapping covered MCP tool kinds; the handling of ACP-native permission prompts was not described. Aqlynt maps both onto the same capability policy.
