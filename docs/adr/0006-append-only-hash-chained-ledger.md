# ADR-0006: Append-only, hash-chained execution ledger

- Status: Accepted
- Date: 2026-11-29

## Context

Every agent operation must be recorded: agent and model identity, routing decisions, files accessed, tool invocations, commands, proposed changes, approvals, test results and outcomes. The record must be trustworthy enough to answer "what did the agent do to my project, and who approved it?" and to feed routing with historical performance.

## Decision

- One **JSONL ledger per project** (`projects/<id>/ledger.jsonl`), append-only.
- Each entry has `seq`, `id`, `ts`, `type`, `projectId`, optional `taskId`/`sessionId`, `actor` (user / agent / system, with agent id, runtime, provider and model where applicable), a human-readable `summary`, structured `data`, `prevHash` and `hash`.
- `hash = SHA-256(canonical JSON of the entry without hash)`; `prevHash` is the previous entry's hash (genesis: 64 zeros). Any modification, deletion or reordering breaks the chain and is reported by `ledger.verify`.
- Large strings in `data` are truncated; file contents are never stored in the ledger (snapshots live in the blob store and are referenced by hash).
- Appends are serialised in-process. A torn final line (for example after a crash during a write) is tolerated on load and reported by verification.
- Corrections are new entries; existing lines are never rewritten.

## Consequences

- Tamper-evident, not tamper-proof: a local attacker with write access to the data directory can rewrite the whole chain. The ledger detects accidental corruption and casual edits, and is a reliable record of what Aqlynt observed. Signing or external anchoring can be added later.
- The ledger records only what passes through Aqlynt. Actions an external agent performs outside the protocol are not visible (see the threat model); checkpoints mitigate their effects.
- Ledgers grow without bound. Rotation/archiving with chain continuation is a planned enhancement.
