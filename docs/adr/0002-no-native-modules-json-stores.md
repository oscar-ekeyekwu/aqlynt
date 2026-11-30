# ADR-0002: No native Node modules; JSON and JSONL stores

- Status: Accepted
- Date: 2026-11-29

## Context

Aqlynt persists settings, project registrations, permissions, knowledge, change sets, checkpoints and an execution ledger. Common choices are SQLite (via `better-sqlite3`) and `keytar` for credentials. Both are native add-ons that must be rebuilt for each Electron ABI, each OS and each CPU architecture (x64 and ARM64 on Windows and macOS), which complicates CI, cross-compilation and reproducibility. `keytar` is also archived.

Electron 45 embeds Node 24, while tests run under the developer's Node (22+); native modules would need to work in both.

## Decision

Ship **no native modules**. Persist state as:

- **JSON documents** written atomically (write to a temporary file, then rename) for settings, registries, policies, knowledge and records.
- **Append-only JSONL** for the per-project ledger ([ADR-0006](0006-append-only-hash-chained-ledger.md)).
- **A content-addressed blob store** (files named by SHA-256) for snapshots.

Credentials use Electron `safeStorage` ([ADR-0003](0003-os-credential-storage-via-safestorage.md)).

## Consequences

- Packaging is identical across architectures; no rebuild step; the core is testable under plain Node.
- Stores are human-inspectable, which helps support and recovery.
- Query capabilities are limited. Ledger queries scan JSONL; this is adequate for per-project ledgers of the expected size. If profiling shows otherwise, an index file or an embedded database can be introduced behind the existing interfaces in a later ADR.
- Concurrency is handled in-process (one main process owns the stores; a single-instance lock prevents two app instances writing the same data directory).
