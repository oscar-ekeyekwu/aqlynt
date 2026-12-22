# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report vulnerabilities privately through GitHub's **"Report a vulnerability"** feature on the Aqlynt repository: <https://github.com/oscar-ekeyekwu/aqlynt/security/advisories/new>. Include:

- the affected version and platform (Windows / macOS / Linux, architecture, installer type);
- a description of the issue and its impact;
- steps to reproduce or a proof of concept;
- any suggested mitigation.

We aim to acknowledge reports within 3 working days and to provide an initial assessment within 10 working days. We will coordinate disclosure with you and credit you in the advisory unless you prefer otherwise.

## Supported versions

Aqlynt is pre-1.0, and **no release has been published yet**. Until the first release, security fixes go to the default branch (`development`) only. Report against the commit you built from.

Once releases exist, security fixes will be released for the **latest stable release** and the **latest beta**. Older versions won't be patched; update through Settings → Updates or download the latest release.

| Version | Supported |
|---|---|
| Default branch (`development`), until the first release | Yes |
| Latest stable (0.x), once published | Yes |
| Latest beta, once published | Yes |
| Anything older | No |

## Security model (summary)

The full threat model is in [docs/security/threat-model.md](docs/security/threat-model.md). In short:

- **Renderer isolation.** The UI runs sandboxed with context isolation, no Node integration, a strict Content-Security-Policy, and is served from a custom `app://` protocol. It reaches the main process only through one IPC channel whose payloads are validated with zod.
- **Credentials.** Provider API keys are encrypted with Electron `safeStorage` (Windows DPAPI, macOS Keychain, Linux libsecret/KWallet). They never reach the renderer. If no secure backend is available (for example a Linux session without a secret service), Aqlynt refuses to store keys rather than writing plaintext.
- **Agents and tools.** Agents receive controlled capabilities, not raw access. Every tool has a schema, a capability, a permission decision (allow / ask / deny per project) and a ledger record. There is no unrestricted shell or filesystem tool. File changes are proposed, approved, snapshotted and revertible.
- **External agent processes.** ACP agents run as separate processes **with your user account's operating-system permissions**. Aqlynt mediates what flows through the protocol (permission requests, file reads/writes, terminals) and can checkpoint the project before agent turns, but it cannot sandbox what an external agent executable does on its own. Only run agents you trust.
- **MCP bridge.** Aqlynt's MCP server listens on a local named pipe (Windows) or a Unix domain socket in a user-only (`0700`) directory, and every connection must present a 256-bit per-session token. Agents reach it through a tiny relay script with no capabilities of its own. External MCP clients are disabled by default.
- **Ledger.** The execution ledger is tamper-evident, not tamper-proof. See [docs/ledger.md](docs/ledger.md#what-it-doesnt-protect-against) for what verification does and doesn't detect.
- **Hardened binaries.** Electron fuses disable `NODE_OPTIONS` and inspector CLI flags, enable cookie encryption, ASAR integrity validation and loading only from the ASAR archive. The `runAsNode` fuse is deliberately left **enabled** because the MCP relay runs in that mode; this means the signed binary can act as a Node runtime for programs already running as the user. The trade-off and its mitigations are documented in the threat model and ADR-0004.
- **Updates.** Update metadata and artifacts are fetched from GitHub Releases over HTTPS; electron-updater verifies SHA-512 digests, and on Windows the Authenticode publisher when releases are signed. Release assets ship with `SHA256SUMS.txt`.
- **No telemetry.** Aqlynt does not send usage data anywhere.

## Security advisories

Published advisories are listed under the repository's Security → Advisories tab and summarised in [CHANGELOG.md](CHANGELOG.md) under the affected release.
