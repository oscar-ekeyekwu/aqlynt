# ADR-0004: MCP stdio bridge as a dependency-free relay script run by the app binary

- Status: Accepted
- Date: 2026-11-29

## Context

Aqlynt exposes engineering tools over MCP. ACP agents receive MCP servers in `session/new`; stdio servers are the transport every ACP agent must support (HTTP/SSE are optional capabilities). A stdio MCP server is a command the agent spawns. The tools, however, need Aqlynt's in-process state: the workspace sandbox, permission policy, approval broker and ledger.

Eleven solves this with a small MCP stub, spawned in the agent's process tree, that relays to the app over a local socket or named pipe. We considered three ways to run such a relay:

1. **The full app in a windowless `--mcp-bridge` mode.** Rejected: Electron's main-process stdin/stdout is unreliable for GUI-subsystem executables on Windows, which breaks stdio transports, and it boots a full Electron browser process per agent session.
2. **A separate native relay executable.** Robust and lets the `runAsNode` fuse be disabled, but adds a second binary to build, sign and notarise for six platform/architecture combinations.
3. **A tiny Node script run by the app's own binary with `ELECTRON_RUN_AS_NODE=1`.** Plain Node stdio semantics on every platform, nothing extra to install (users need no Node.js), nothing extra to sign. Requires keeping the `runAsNode` fuse enabled.

## Decision

Option 3.

- The main process hosts the MCP server over a **local endpoint that is stable per user-data directory**: on Windows a named pipe `\\.\pipe\aqlynt-<hash>`; on macOS and Linux a Unix domain socket `<tmpdir>/aqlynt-<uid>/bridge.sock` inside a directory created with mode `0700`.
- The relay is **`resources/mcp-bridge.cjs`**: dependency-free CommonJS using only `node:net`, `node:fs`, `node:path` and `node:os`. It is shipped outside the ASAR archive via electron-builder `extraResources` (packaged: `<resources>/mcp-bridge.cjs`; development: `<repo>/resources/mcp-bridge.cjs`).
- Agents receive a stdio MCP server entry: `command` = the Aqlynt executable (`process.execPath`), `args` = [path to `mcp-bridge.cjs`], `env` = `ELECTRON_RUN_AS_NODE=1`, `AQLYNT_BRIDGE=<endpoint>`, `AQLYNT_TOKEN=<token>`.
- The relay connects, sends a one-line handshake `{ aqlyntBridge: 1, token[, project] }`, waits for `{ ok: true }`, and from then on only copies bytes between stdio and the socket. It has **no capabilities of its own**.
- The host maps the **256-bit per-session token** to `{ projectId, sessionId, agent identity }`; the relay cannot choose its identity. Unknown tokens are refused and the connection closed. Tokens are revoked when the session ends.
- **External MCP clients** (other applications) can use the same relay only when the user enables "external MCP access". They set `AQLYNT_TOKEN` (the external-access token shown in the UI) and `AQLYNT_PROJECT=<projectId>`; the endpoint is read from the discovery file `<userData>/mcp-bridge.json` (or `AQLYNT_BRIDGE` / `AQLYNT_DATA_DIR`).
- Every MCP call runs through the same executor as all other tool calls in the main process: validation → availability → permission → approval → audit → run → audit.
- The `runAsNode` fuse remains **enabled**. All other hardening fuses stay as configured: cookie encryption on, `NODE_OPTIONS` off, `--inspect` CLI arguments off, embedded ASAR integrity validation on, `onlyLoadAppFromAsar` on.

## Consequences

- Users need no Node.js installation; the relay works identically on Windows, macOS and Linux.
- **Trade-off:** with `runAsNode` enabled, the signed Aqlynt binary can be used as a general Node runtime by anyone who can already execute programs as the user (a known "living off the land" concern for signed Electron apps). This does not grant extra privileges — the binary runs with the caller's own permissions — but it can lend a trusted signature to arbitrary scripts. Mitigations and residual risk are recorded in the [threat model](../security/threat-model.md).
- `NODE_OPTIONS` and inspector arguments remain disabled, so the run-as-node mode cannot be used to inject code into a running Aqlynt instance.
- If Aqlynt is not running, the relay exits with a clear error.
- Revisit: replacing the script with a small signed native relay would allow disabling `runAsNode`. This is tracked in the [roadmap](../roadmap.md).
