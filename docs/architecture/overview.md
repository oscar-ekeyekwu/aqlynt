# Architecture overview

Aqlynt is an Electron application whose product logic lives in an Electron-free **core** library. The Electron main process hosts the core, adapts it to the operating system (windows, dialogs, credential storage, updates), and exposes it to a sandboxed React renderer through one validated IPC channel. Agents reach the core through two protocols: **ACP** (Aqlynt is the client; agents are external processes) and **MCP** (Aqlynt is the server; agents call Aqlynt's tools).

## Layers

```mermaid
flowchart TB
  subgraph Renderer["Renderer process (sandboxed, contextIsolation, app:// + strict CSP)"]
    UI["React UI<br/>onboarding · workspace · approvals · ledger"]
  end
  subgraph Preload["Preload (CommonJS, sandboxed)"]
    Bridge["window.aqlynt<br/>invoke(channel, input) · on(event)"]
  end
  subgraph Main["Main process"]
    Router["IPC router<br/>zod validation of every payload"]
    Host["Electron adapters<br/>safeStorage · dialogs · updater · app:// protocol"]
    Core["Aqlynt core (no Electron imports)"]
  end
  subgraph External["Outside the app"]
    ACP["ACP agent processes"]
    MCPC["MCP relay processes<br/>(Aqlynt binary + mcp-bridge.cjs,<br/>ELECTRON_RUN_AS_NODE=1)"]
    Prov["Model provider APIs"]
    Tools["Toolchain executables<br/>git · LSPs · test runners …"]
  end
  UI --> Bridge -->|"aqlynt:invoke"| Router --> Core
  Core -->|"aqlynt:event"| Bridge
  Host --- Core
  Core <-->|"ACP over stdio"| ACP
  ACP -->|spawns| MCPC
  MCPC <-->|"named pipe / unix socket + token"| Core
  Core -->|HTTPS| Prov
  Core -->|"controlled spawn (no shell)"| Tools
```

### Process responsibilities

| Process | Trust | Responsibilities |
|---|---|---|
| Renderer | Untrusted by design | Presentation only. No Node, no secrets, no direct I/O. Talks to main only through `window.aqlynt`. |
| Preload | Minimal | Forwards `invoke` calls on one channel and re-emits a fixed list of events. Contains no logic. |
| Main | Trusted | Lifecycle, window hardening, IPC validation, Electron-specific adapters, hosting the core, the MCP bridge host and the updater. |
| Agent processes | Semi-trusted | External ACP agents. They run as the user and have the user's OS permissions; Aqlynt mediates only what goes through the protocol (see the threat model). |
| Relay processes | Trusted code, untrusted caller | `mcp-bridge.cjs`, run by the Aqlynt binary in run-as-node mode, relays an agent's MCP stdio to the core after a token handshake. It has no capabilities of its own. |

## Core modules (`src/core`)

| Module | Responsibility |
|---|---|
| `platform` | Data-directory layout (`AppPaths`), OS helpers, home-path redaction. |
| `util` | IDs, hashing (SHA-256, canonical JSON), atomic JSON stores, event emitter, logger, diff. |
| `settings` | Versioned settings with schema validation, migrations and backups. |
| `secrets` | `SecretStore` over an injected `SecretBackend` (Electron `safeStorage` in production). Never stores plaintext. |
| `projects` | Project registry; `ProjectWorkspace` sandbox (root confinement, symlink-escape rejection, sensitive-file classification, `.gitignore` rules); indexer (languages, manifests, entry points). |
| `permissions` | Per-project policy (capability → allow/ask/deny, presets), the approval broker (pending requests, remember-for-session/project, timeouts), and the guard that combines them. |
| `ledger` | Hash-chained JSONL ledger; content-addressed blob store; change sets (propose → apply → revert, with conflict detection); checkpoints (Git temporary-index commits or file snapshots). |
| `git` | Git CLI adapter (detection, status, diff, log, snapshot commits, worktrees). Optional. |
| `exec` | Controlled command runner: no shell, argument arrays, timeouts, output caps, scrubbed environment, process-tree kill; `which` resolution including Windows shims. |
| `toolchain` | Integration registry: detection of Git, language servers, test runners, build systems, static analysers, debuggers, profilers; per-project command targets. |
| `tools` | Engineering tool contract (schema, capability, read-only flag, requirements) and the executor pipeline. |
| `mcp` | MCP server factory over the tool catalog, bridge host (named pipe / Unix socket, token auth), bridge client. |
| `agents` | Agent registry and catalog, ACP runtime (client side), Claude Code runtime (the user's own `claude` CLI with only AQLYNT's tools, [ADR-0011](../adr/0011-claude-code-cli-runtime.md)), native runtime (Aqlynt-owned loop over a model provider), session manager. |
| `providers` | Model provider interface and adapters: Anthropic (official SDK), OpenAI/OpenAI-compatible/Ollama, Gemini; model metadata. |
| `skills` | SKILL.md loader and validator (built-in, user, community; override rules), skill rendering into prompts. |
| `intelligence` | Knowledge store with provenance and status (verified / hypothesis / stale / rejected), analyzers, staleness detection, refresh. |
| `routing` | Candidate scoring and hard filters; automatic, manual and collaborative modes. |
| `orchestration` | Parallel and collaborative runs, isolation (Git worktrees or proposal-only), evaluation records. |
| `integrations` | Runtime and integration manager: detect, install with approval, verify, configure. |
| `updates` | Update policy per install kind and channel (pure logic; the Electron updater adapter lives in main). |

## Data layout

All Aqlynt state lives in the Electron user-data directory (`%APPDATA%\Aqlynt`, `~/Library/Application Support/Aqlynt`, `~/.config/Aqlynt`):

```
settings.json, settings.backups/     versioned settings + pre-migration backups
projects.json                        registered projects
providers.json                       provider configuration (no secrets)
secrets.json                         safeStorage-encrypted values only
agents.json, mcp-servers.json, toolchain.json, routing.json
skills/, skills-community/           user and community skills
worktrees/                           Git worktrees for parallel runs
logs/
projects/<projectId>/
  ledger.jsonl                       append-only, hash-chained
  blobs/                             content-addressed file snapshots
  changes/, checkpoints/, runs/, sessions/
  knowledge.json, index.json, permissions.json
```

Nothing is written inside a user's project except, when Git is available, checkpoint refs under `refs/aqlynt/*` and worktree registrations for parallel runs.

## Key flows

### Agent turn over ACP, with a permission request

```mermaid
sequenceDiagram
  autonumber
  participant U as User (renderer)
  participant M as Main / core
  participant L as Ledger
  participant A as ACP agent process
  U->>M: sessions.prompt(sessionId, text)
  M->>M: guard: network.provider (remote agent) → allow / ask
  opt policy setting "checkpoint before agent turns"
    M->>L: checkpoint.created
  end
  M->>L: agent.prompt
  M->>A: session/prompt
  A-->>M: session/update (agent_message_chunk, tool_call …)
  M-->>U: session.event (streamed)
  A->>M: session/request_permission (toolCall kind=edit)
  M->>M: map ACP tool kind → capability (edit → project.write)
  alt policy = ask
    M-->>U: approvals.changed (approval request)
    U->>M: approvals.resolve(approve | reject)
  end
  M->>L: approval.resolved
  M-->>A: outcome: selected(allow_once) | selected(reject_once) | cancelled
  A->>M: fs/write_text_file(path, content)
  M->>M: workspace sandbox → change proposal → snapshot → apply
  M->>L: change.proposed / change.applied
  A-->>M: session/prompt result (stopReason)
  M->>L: agent.turn.completed
  M-->>U: session.event (turn_end)
```

ACP `fs/read_text_file` and `fs/write_text_file` requests pass through the workspace sandbox; `terminal/*` requests run through the controlled command runner under `command.exec` (always ask or deny). Cancelling a turn answers every pending permission request with `cancelled`, as the protocol requires.

### MCP tool call through the bridge

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent
  participant B as mcp-bridge.cjs relay (stdio)
  participant H as Bridge host (main)
  participant E as Tool executor
  participant P as Permission guard
  participant L as Ledger
  A->>B: spawn Aqlynt binary + mcp-bridge.cjs<br/>ELECTRON_RUN_AS_NODE=1, AQLYNT_BRIDGE, AQLYNT_TOKEN
  B->>H: connect (pipe/socket), handshake {token}
  H->>H: token → {projectId, sessionId, agent identity}
  H-->>B: ok
  A->>B: tools/call run_tests {targetId}
  B->>H: relay JSON-RPC
  H->>E: invoke(tool, input, context)
  E->>E: zod-validate input
  E->>E: check required integrations available
  E->>P: capability command.test
  P-->>E: allow | ask→approval | deny
  E->>L: tool.invoked
  E->>E: run (controlled runner, timeout, output cap)
  E->>L: tool.completed (or tool.failed / permission.denied)
  E-->>H: structured result
  H-->>B: JSON-RPC result
  B-->>A: tools/call result
```

### Proposed change → approval → snapshot → apply → revert

```mermaid
flowchart LR
  P["propose_change<br/>(agent, MCP or ACP fs write)"] --> V{"Validate paths<br/>in workspace"}
  V -->|outside root / symlink escape| X["Reject<br/>permission.denied"]
  V --> S["Store before/after blobs<br/>compute diff<br/>change.proposed"]
  S --> D{"project.write policy"}
  D -->|deny| R1["Rejected<br/>change.rejected"]
  D -->|ask| Q["Approval request<br/>with unified diff"]
  Q -->|reject| R1
  Q -->|approve| C
  D -->|allow| C{"Current file hash ==<br/>recorded before-hash?"}
  C -->|no| K["Conflict<br/>change.conflict"]
  C -->|yes| AP["Atomic write per file<br/>(rollback on partial failure)<br/>change.applied"]
  AP --> RV["Revert (user)<br/>verify after-hash → restore before-blob<br/>change.reverted"]
```

### Routing decision

```mermaid
flowchart TB
  T["Task text + project"] --> CL["Classify category<br/>estimate complexity + context tokens"]
  CL --> CA["Candidates: enabled agents<br/>(ACP available + native via configured providers)"]
  CA --> HF{"Hard filters"}
  HF -->|"privacy: local-only excludes remote"| EX["Excluded (with reasons)"]
  HF -->|"required tools / edit capability missing"| EX
  HF -->|"context window too small"| EX
  HF --> SC["Score eligible candidates<br/>capability · history · cost · latency · context<br/>(weights from routing preferences)"]
  SC --> MO{"Mode"}
  MO -->|automatic| PR["Primary = top score"]
  MO -->|manual| MA["Primary = user's choice<br/>(warn if it failed a hard filter)"]
  MO -->|collaborative| CO["Primary + reviewer<br/>(prefer a different vendor)"]
  PR --> LG["routing.decision → ledger<br/>with per-factor breakdown"]
  MA --> LG
  CO --> LG
```

History scores come from the ledger's evaluation and outcome records, smoothed so that a candidate with little history is neither favoured nor penalised. No provider or agent receives a built-in preference.

## Design rules that keep this architecture intact

- Core does not import Electron; Electron-specific services are injected.
- One vocabulary of capabilities governs policy, approvals, ACP permission mapping, tools and audit.
- Agents never receive raw shell or filesystem access through Aqlynt; writes are always change sets.
- Every agent-visible operation produces a ledger record.
- Optional integrations degrade to "unavailable, with a reason" instead of failing.

See also: [ADRs](../adr/), [threat model](../security/threat-model.md), [study of Eleven](eleven-study.md).
