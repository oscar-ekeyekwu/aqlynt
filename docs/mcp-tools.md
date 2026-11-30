# Aqlynt MCP tools

Aqlynt exposes a controlled set of engineering tools over the Model Context Protocol. Agents started by Aqlynt receive them automatically (as the `aqlynt` MCP server in their session); external MCP clients can use them only if you enable external MCP access.

**Design rules**

- There is **no** unrestricted shell or filesystem tool. Commands run only as *detected targets* (test, build, analysis); file writes happen only through `propose_change`.
- Every tool has a zod input schema, a capability, input validation, an availability check for the integrations it needs, and ledger records (`tool.invoked`, `tool.completed` / `tool.failed`, `permission.denied`).
- The capability decides the permission outcome per project: **allow**, **ask** (an approval request appears in Aqlynt) or **deny**. See [capabilities](../src/shared/capabilities.ts).
- Tools whose integration is missing report themselves as unavailable with a reason (for example "Git is not installed") rather than failing at call time.

The authoritative definitions are in the core tool catalog (`src/core/tools`). This table must be kept in sync with it.

## How clients connect

Aqlynt's main process hosts the MCP server on a local endpoint — a named pipe `\\.\pipe\aqlynt-<hash>` on Windows, a Unix socket `<tmpdir>/aqlynt-<uid>/bridge.sock` (directory mode `0700`) on macOS and Linux. MCP clients speak stdio, so they launch a tiny relay that ships with Aqlynt:

| Setting | Value |
|---|---|
| command | the Aqlynt executable (for example `C:\Users\<you>\AppData\Local\Programs\Aqlynt\Aqlynt.exe`, `/Applications/Aqlynt.app/Contents/MacOS/Aqlynt`) |
| args | `[<resources>/mcp-bridge.cjs]` |
| env | `ELECTRON_RUN_AS_NODE=1`, `AQLYNT_TOKEN=<token>`, and either `AQLYNT_BRIDGE=<endpoint>` (agent sessions) or `AQLYNT_PROJECT=<projectId>` (external clients; the endpoint is read from `<userData>/mcp-bridge.json`) |

Agent sessions started by Aqlynt get this entry automatically with a per-session token. For external clients, enable **Settings → MCP → External access**; Aqlynt shows a ready-to-paste configuration snippet with the external-access token. The relay performs a one-line token handshake and then only copies bytes; it has no capabilities of its own (see [ADR-0004](adr/0004-mcp-stdio-bridge-script.md)).

## Tools

| Tool | Purpose | Capability | Read-only | Inputs (summary) |
|---|---|---|---|---|
| `project_overview` | Project summary: languages, manifests, entry points, Git state, command targets, knowledge counts | `project.read` | yes | — |
| `project_metadata` | Build-manifest metadata: package names, scripts, dependencies | `project.read` | yes | optional `manifest` |
| `list_files` | List a directory, or glob-search the whole project; ignore rules respected | `project.read` | yes | optional `path`, `glob`, `depth`, `limit` |
| `search_text` | Literal or regex search; skips binary, very large, ignored and sensitive files | `project.read` | yes | `query`, optional `regex`, `caseSensitive`, `glob`, `path`, `maxResults`, `contextLines` |
| `read_file` | Read a text file or a line range. Sensitive files (.env, keys, credentials) escalate to `project.read.sensitive` | `project.read` | yes | `path`, optional `startLine`, `endLine` |
| `git_status` | Branch, HEAD, ahead/behind, changed files | `git.read` | yes | — |
| `git_diff` | Unified diff of the working tree, staged changes, or against a ref | `git.read` | yes | optional `path`, `staged`, `ref` |
| `git_log` | Recent commits, optionally for a path | `git.read` | yes | optional `limit`, `path` |
| `find_symbols` | Search declared symbols by name (built-in regex index; precise LSP-backed navigation is on the roadmap) | `project.read` | yes | `query`, optional `kind`, `limit` |
| `find_definition` | Where a symbol is declared | `project.read` | yes | `symbol` |
| `find_references` | Whole-word occurrences of a symbol in source files | `project.read` | yes | `symbol`, optional `limit` |
| `list_command_targets` | Detected test, build and analysis targets — the only commands tools can run | `project.read` | yes | — |
| `run_tests` | Run a detected test target; returns pass/fail, counts, diagnostics and the output tail; recorded as a verified test result | `command.test` | no | optional `targetId`, `timeoutSec` |
| `run_build` | Run a detected build target and collect compiler diagnostics | `command.build` | no | optional `targetId`, `timeoutSec` |
| `run_analysis` | Run a detected linter / type checker / analyzer and collect diagnostics | `command.analyze` | no | optional `targetId`, `timeoutSec` |
| `get_diagnostics` | Most recent diagnostics from builds, tests and analysis (runs nothing) | `project.read` | yes | optional `path`, `severity` |
| `propose_change` | Propose file edits (create / modify / delete). Applied only after approval (policy or human), snapshotted and revertible; `apply: false` leaves it pending | `project.write` | no | `title`, optional `description`, `edits[]` (`path`, `kind`, `content` or `replacements`), `apply` |
| `list_changes` | Change sets and their status | `project.read` | yes | optional `status`, `limit` |
| `task_history` | Recent engineering tasks with outcomes, plus the latest test/build results | `project.read` | yes | optional `limit` |
| `knowledge_query` | Search project knowledge; each fact is verified, hypothesis, stale or rejected | `project.read` | yes | optional `kind`, `status`, `text`, `limit` |
| `record_finding` | Record a finding; stored as a **hypothesis** until a person verifies it | `knowledge.write` | no | `kind`, `title`, `statement`, `evidence[]`, optional `sourceFiles[]`, `tags[]` |
| `list_skills` | List available engineering skills | `project.read` | yes | — |
| `get_skill` | A skill's full playbook | `project.read` | yes | `id` |

Notes:

- `run_tests`, `run_build` and `run_analysis` execute project code (test scripts, build scripts). Treat them as code execution; the balanced preset asks before tests and builds.
- Agents cannot mark knowledge as verified. Only a user can verify or reject facts.
- Output sent to agents may have the user's home directory replaced with `~` (privacy setting).

## Adding a tool

Follow the checklist in [AGENTS.md](../AGENTS.md#checklist-adding-an-mcp-tool). In short:

1. Define the tool in the core catalog with a zod schema, the narrowest capability, the `readOnly` flag and required integrations.
2. Route any write through change sets; never write files directly.
3. Make missing integrations produce `available: false` with a reason.
4. Add tests: valid input, invalid input, permission denied, happy path on a temporary project.
5. Add a row to this table, and update built-in skills that should use it.
