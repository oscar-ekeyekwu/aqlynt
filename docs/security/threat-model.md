# Threat model

This document describes what Aqlynt protects, where trust changes, the threats we considered and how they are mitigated — including the threats we **cannot** fully mitigate. It covers version 0.1.0.

## Assets

| Asset | Why it matters |
|---|---|
| User source code and project files | Confidential IP; integrity is essential — silent modification is the worst outcome. |
| Provider credentials (API keys) | Direct financial and data-access risk. |
| Secrets inside projects (`.env`, keys, cloud credentials) | Often grant production access. |
| The execution ledger | The record of what agents did and who approved it. |
| Aqlynt's own code and update channel | Compromise affects every user. |
| The user's machine | External agent processes and toolchains run with the user's privileges. |

## Trust boundaries

```mermaid
flowchart LR
  R["Renderer<br/>(untrusted)"] -- "1 · IPC (zod-validated)" --> M["Main + core<br/>(trusted)"]
  M -- "2 · ACP stdio" --> A["External agent process<br/>(semi-trusted, user privileges)"]
  A -- "3 · spawns" --> B["mcp-bridge.cjs relay<br/>(app binary, run-as-node)"]
  B -- "4 · pipe/socket + token" --> M
  X["External MCP client<br/>(opt-in)"] -- "4 · pipe/socket + token" --> M
  M -- "5 · HTTPS" --> P["Model providers"]
  M -- "6 · controlled spawn" --> T["Toolchain executables"]
  U["Update feed<br/>(GitHub Releases)"] -- "7 · HTTPS + SHA-512 + signature" --> M
  M -- "8 · fs (sandboxed)" --> F["Project files"]
```

## Threats and mitigations

### 1. Renderer → main

| Threat | Mitigation |
|---|---|
| Compromised or injected renderer content (XSS via Markdown, agent output, file previews) gains Node access | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`; strict CSP (no remote scripts, no `unsafe-eval`); renderer served from a custom `app://` protocol; agent output rendered as text, not HTML. |
| Renderer calls privileged operations with crafted input | Single IPC channel; every payload validated with a zod schema; unknown channels rejected; sender frame checked. |
| Navigation to remote content or new windows | `will-navigate` and `setWindowOpenHandler` deny by default; external links only via `app.openExternal` (https only). |
| Secrets exfiltrated through the UI | Secrets never leave main; DTOs expose `hasCredential` only; errors and logs are scrubbed. |

### 2. Main ↔ external ACP agent

| Threat | Mitigation |
|---|---|
| Agent writes or deletes project files through the protocol | `fs/write_text_file` becomes a change set: sandboxed path, snapshot, approval per `project.write` policy, revertible, ledgered. |
| Agent reads secrets through the protocol | Workspace sandbox classifies sensitive files; reading them requires `project.read.sensitive` (ask or deny only). |
| Agent runs commands through the protocol | `terminal/*` runs through the controlled runner under `command.exec` — never auto-allowed; the exact command is shown before approval; environment scrubbed; timeouts and output caps. |
| Agent escapes the project root via paths or symlinks | Root confinement with canonicalised paths; symlinks resolving outside the root are rejected. |
| **Agent acts outside the protocol** (its own shell, its own file writes, its own network calls) | **Not preventable by Aqlynt.** ACP agents are ordinary processes running as the user. Mitigations are limited to: only launching agents the user configured; showing which agents are remote; optional **checkpoints before every agent turn** so changes can be rolled back; Git status/diff visibility. Users should run agents they trust, and use OS-level sandboxing (VMs, containers, separate accounts) for untrusted ones. |
| Agent spoofs permission prompts or titles | Approval dialogs are rendered by Aqlynt from the mapped capability and the concrete operation (path, diff, command), not only from agent-supplied text. |

### 2b. Main ↔ Claude Code CLI ([ADR-0011](../adr/0011-claude-code-cli-runtime.md))

| Threat | Mitigation |
|---|---|
| Claude acts outside AQLYNT's tools (its own shell, file edits, web) | Built-in tools are switched off (`--tools ""`), only the `aqlynt` MCP server is loaded (`--strict-mcp-config`), and anything not allowed is refused (`--permission-mode dontAsk`). Every remaining action is an AQLYNT tool call: validation → permission → approval → ledger. |
| An edited agent re-enables tools or skips permissions | Only `--model`, `--effort` and `--fallback-model` are accepted, checked on save and again at session start. AQLYNT appends the safety flags itself. |
| A repository's `.claude/settings.json` runs hooks or adds MCP servers (`--print` skips Claude Code's trust prompt) | Only user-level Claude settings are loaded (`--setting-sources user`). The project's `CLAUDE.md` is still read as instructions, which is the same as running Claude Code in that folder directly. |
| Claude credentials leak or are misused | AQLYNT never reads, stores or forwards them: the CLI uses its own sign-in. Only `loggedIn`, the method and the plan name are taken from `claude auth status`. The environment is scrubbed, so a stray `ANTHROPIC_API_KEY` can't silently switch billing. |
| Bridge token exposure | The per-session token reaches the relay through Claude Code's environment and is never written to the MCP config file. It is revoked when the session ends. Claude Code's own hooks (from the user's settings) can see it, just as any process running as the user could reach the bridge with a token. |
| User's Claude settings add behaviour (hooks, API key helper) | They are the user's own configuration. If Claude Code reports using an API key while signed in with a subscription, the session shows a warning. |

### 3–4. MCP bridge

| Threat | Mitigation |
|---|---|
| Another local process connects to the MCP endpoint | Endpoint is a named pipe (`\\.\pipe\aqlynt-<hash>`) or a Unix socket in `<tmpdir>/aqlynt-<uid>/` (mode `0700`); every connection must present a valid 256-bit token in a one-line handshake before any MCP traffic; tokens are random, single-session and revoked on session end; unknown tokens are refused and the connection closed. |
| A bridge claims another project's or agent's identity | Identity comes from the token mapping held by the host, not from client-supplied fields or environment variables. |
| External MCP clients get broad access | Disabled by default; when enabled, external clients are bound to one project and pass through the same permission policy and ledger as agents. |
| Abuse of `ELECTRON_RUN_AS_NODE`: the `runAsNode` fuse is **enabled** because the relay depends on it, so the signed Aqlynt binary can act as a general Node runtime for anyone who can already run programs as the user ("living off the land") | **Accepted trade-off, partially mitigated.** It grants no privileges beyond the caller's own, but can lend Aqlynt's signature to arbitrary scripts. Mitigations: the relay script is a dumb byte pipe with no capabilities of its own; every connection must present a 256-bit per-session token over a user-private named pipe or a Unix socket in a `0700` directory; tokens are revoked when sessions end; every tool call still goes through validation → permission → approval → audit in the main process; `NODE_OPTIONS` and inspector-argument fuses stay disabled, so run-as-node cannot inject code into a running Aqlynt. Candidate for revisiting with a signed native relay that would allow disabling the fuse ([roadmap](../roadmap.md)). |

### 5. Model providers

| Threat | Mitigation |
|---|---|
| Unintended disclosure of project content to a remote provider | `network.provider` capability (ask by default); privacy modes (local-only / ask / allow-configured); disclosure in the session UI naming the provider; local providers available. See [privacy](../privacy.md). |
| Credential leakage | Keys only in main memory and OS-encrypted storage; never logged; HTTPS only. |
| Prompt injection from project content or tool output steering the agent into harmful actions | Agents cannot act beyond their capabilities: writes require change sets, commands require approval, sensitive reads require approval. Injection can still cause bad *proposals*; review diffs before approving. |

### 6. Toolchain execution

| Threat | Mitigation |
|---|---|
| Command injection through arguments | No shell; argument arrays only; Windows `.cmd` shims handled by cross-spawn with escaping. |
| Runaway or hostile processes | Timeouts, output caps, process-tree kill on cancel. |
| Malicious repository content executed by tests/builds (e.g. a `test` script that exfiltrates data) | Running tests or builds executes project code; `command.test`/`command.build` default to **ask** in the balanced preset, and the target command is shown. Untrusted projects should be opened with the strict preset. |
| Installing third-party tools | `integration.install` is ask-or-deny only; recipes record homepage and licence; nothing is bundled. |

### 7. Update channel

| Threat | Mitigation |
|---|---|
| Tampered update artifacts | electron-updater verifies SHA-512 from update metadata; Windows verifies the Authenticode publisher when signed; macOS requires a valid signature for Squirrel.Mac; CI verifies metadata against artifacts before publishing; `SHA256SUMS.txt` published with each release. |
| Compromised CI or signing credentials | Secrets only in protected GitHub secrets; mapped per step and only when non-empty; never echoed; the macOS API key is written to a temp file and deleted after packaging. Branch protection and required reviews are recommended for release tags. |
| Silent downgrades or forced installs | Updates are user-initiated (download and install are separate user actions); no automatic downgrade. |

### 8. Local data

| Threat | Mitigation |
|---|---|
| Ledger tampering | The hash chain detects an entry modified, deleted or reordered before the latest one (`ledger.verify`). It does **not** detect the newest entries being truncated from the end, because the head hash isn't anchored anywhere else. A local attacker who can rewrite the whole file can forge a new chain. The ledger is tamper-evident, not tamper-proof; signed anchors are planned. See [ledger.md](../ledger.md). |
| Data directory readable by other local users | Stored in the per-user application-data directory with OS default user permissions. Credentials are additionally encrypted by the OS. |
| Corruption on crash | Atomic writes for JSON stores; torn final ledger lines tolerated and reported. |

## Out of scope / residual risk

- A compromised user account or malware running as the user.
- Behaviour of external agents and toolchains outside the protocols Aqlynt mediates.
- Security of model providers' services.
- Physical access to an unlocked machine.

## Review

Revisit this model when adding: a new trust boundary (e.g. remote agents over HTTP), a new capability, external MCP server proxying, or any feature that writes outside the data directory.
