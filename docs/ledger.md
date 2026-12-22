# Ledger, change tracking and reversibility

Aqlynt keeps three linked records for each project:

- the **ledger**, an append-only log of what happened;
- **change sets**, the file changes agents proposed, with snapshots to revert them;
- **checkpoints**, restore points for the whole working tree.

This page explains what each one records, what it can and can't show, and the threats it does and doesn't address. It describes 0.1.0 as it is in the code: [`src/core/ledger/`](../src/core/ledger/). The design decisions are in [ADR-0006](adr/0006-append-only-hash-chained-ledger.md) and [ADR-0007](adr/0007-checkpoints-git-temp-index-and-snapshots.md).

## Where it's stored

Everything is stored locally, in the per-user application-data folder. Nothing is sent anywhere.

```
<user-data>/projects/<projectId>/
  ledger.jsonl     the ledger: one JSON object per line
  blobs/           content-addressed file contents (SHA-256), for snapshots
  changes/         change-set records
  checkpoints/     checkpoint records
```

`<user-data>` is `%APPDATA%\Aqlynt` on Windows, `~/Library/Application Support/Aqlynt` on macOS and `~/.config/Aqlynt` on Linux.

The only thing Aqlynt writes inside your project is Git checkpoint refs under `refs/aqlynt/*`, and only when Git is available.

## The ledger

### What it records

Each entry has a type. The full list is `LEDGER_EVENT_TYPES` in [`src/shared/models.ts`](../src/shared/models.ts). By area:

| Area | Event types |
|---|---|
| Tasks and routing | `task.started`, `task.completed`, `routing.decision` |
| Agent sessions | `agent.session.started`, `agent.session.ended`, `agent.prompt`, `agent.turn.completed`, `agent.tool_call`, `provider.request` |
| Files and tools | `file.read`, `file.list`, `file.search`, `tool.invoked`, `tool.completed`, `tool.failed`, `command.executed` |
| Permissions | `approval.requested`, `approval.resolved`, `permission.denied` |
| Changes | `change.proposed`, `change.applied`, `change.rejected`, `change.reverted`, `change.conflict` |
| Checkpoints | `checkpoint.created`, `checkpoint.restored` |
| Results | `test.result`, `build.result`, `knowledge.updated`, `skill.started`, `skill.completed`, `orchestration.started`, `orchestration.completed`, `evaluation.recorded` |

An entry has these fields:

- `seq`: its sequence number, starting at 1;
- `id`;
- `ts`: an ISO timestamp from the local clock;
- `type`;
- `projectId`, plus `taskId` and `sessionId` where they apply;
- `actor`: the user, the system, or an agent with its runtime and model;
- `summary`;
- `data`: structured details, such as the capability, paths or the change id;
- `prevHash` and `hash`.

The ledger records operations that go through Aqlynt (see [what the permission model covers](permissions.md#what-the-model-covers-and-what-it-doesnt)). If an external agent acts outside the protocol with its own tools, those actions aren't in the ledger.

### How the chain works

- The first entry's `prevHash` is 64 zeros.
- Each later entry's `prevHash` is the previous entry's `hash`.
- `hash` is the SHA-256 of the entry's canonical JSON, without the `hash` field: keys are sorted, so the same content always gives the same hash.
- Entries are only ever appended. Aqlynt has no operation that edits or deletes them.

### What verification shows

**Verify integrity** reads the whole file, in the Ledger section or through the `ledger.verify` IPC call. It reports the first entry where any of these is found:

| Finding | Meaning |
|---|---|
| unparseable entry | A line isn't valid JSON, for example a write torn by a crash. |
| sequence gap | An entry is missing or out of order. |
| chain broken (prevHash mismatch) | An entry was removed, inserted or reordered. |
| entry content modified | An entry's content no longer matches its hash. |

### What it doesn't protect against

The ledger is **tamper-evident, not tamper-proof**. A passing verification means the file is internally consistent. It doesn't mean the file is complete or authentic.

| Threat | Detected? | Why |
|---|---|---|
| One entry edited, removed or reordered in the middle | Yes | The chain or the hash no longer matches. |
| Accidental corruption | Yes | It's reported as unparseable, a sequence gap or a mismatch. |
| **The newest entries removed from the end** | **No** | The remaining chain is still valid, and the latest hash isn't stored anywhere else. |
| **The whole file rewritten, with every hash recomputed** | **No** | Anyone who can write to your user-data folder can produce a new, valid chain. |
| **A forged timestamp** | **No** | Timestamps come from the local clock and aren't independently attested. |
| The ledger read by other programs running as you | Not prevented | The file isn't encrypted. It relies on the operating system's per-user file permissions. |
| Actions outside Aqlynt | Not recorded | See above. |

Signed or external **ledger anchors** would close the truncation and rewrite gaps. They're planned, not built ([roadmap](roadmap.md), stage 8). Ledger files aren't rotated or exported yet.

## Change sets: proposed, approved, applied, reverted

Agents can't write files through Aqlynt's tools. They propose a change, through the MCP tool `propose_change` or an ACP `fs/write_text_file` request, and Aqlynt turns it into a change set:

1. **Proposed.** Aqlynt checks each path against the project root: anything outside it, and symlinks that resolve outside it, are rejected. It stores the before and after contents as blobs, computes a diff and records `change.proposed`. Nothing has been written yet.
2. **Decided.** The project's `project.write` policy decides (see [permissions](permissions.md)):
   - `deny` → `change.rejected`;
   - `ask` → an approval request showing the diff;
   - `allow` → straight to the next step.
3. **Checked.** Before applying, Aqlynt compares each file's current hash with the hash recorded at proposal time. If any file has changed since, the change set becomes a **conflict** (`change.conflict`) and nothing is written.
4. **Applied.** Each file is written atomically. If a write fails part-way, the files already written are rolled back. Then `change.applied` is recorded.
5. **Reverted** (by you). Aqlynt checks that each file still matches the applied content, restores the before content from the blob store and records `change.reverted`.

### Limits on reverting

- A revert is refused if any file in the change was modified after the change was applied, by you, another change or another program. The message says so and points you to a checkpoint. This stops a revert from silently overwriting later work.
- A revert covers only the files in that change set. It doesn't undo side effects such as commands run, packages installed or network calls.
- Blobs live in your user-data folder. If that folder is deleted, changes can no longer be reverted.

## Checkpoints

A checkpoint captures the working tree so it can be restored later. By default, Aqlynt takes one before each agent turn (setting: *checkpoint before agent turns*, on by default).

| Strategy | When | How | Limits |
|---|---|---|---|
| Git | The project is a Git repository | Uses a temporary index to write a commit under `refs/aqlynt/*`, without touching your index, `HEAD` or branches | Only content Git sees. Files ignored by `.gitignore` aren't captured. |
| Snapshot | No Git | Copies files into the blob store | Skips files over 5 MB, and stops at 1 GB or 25,000 files. Such checkpoints are marked **partial**. |

Aqlynt creates checkpoints itself, and you restore them from the Checkpoints section. In 0.1.0, agents have no tool to create or restore one.

Before restoring, Aqlynt takes a new checkpoint, so a restore can itself be undone. A restore is recorded as `checkpoint.restored`.

## Related

- [Permission model](permissions.md)
- [Threat model](security/threat-model.md), section 8
- [Known issues](distribution/known-issues.md)
