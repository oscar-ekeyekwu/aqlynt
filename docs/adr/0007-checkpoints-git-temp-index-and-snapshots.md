# ADR-0007: Checkpoints via Git temporary-index commits, with file snapshots as fallback

- Status: Accepted
- Date: 2026-11-29

## Context

The original project must never be irreversibly modified by an unapproved agent operation. Change sets make Aqlynt's own writes reversible, but external agents may also modify files directly. We need recovery points that (a) do not disturb the user's Git state — branch, HEAD, index, stash — and (b) work when Git is not installed or the folder is not a repository.

## Decision

**With Git available and the project a repository:**

1. Build a tree of the current working directory using a **temporary index file** (`GIT_INDEX_FILE` pointing into Aqlynt's data directory): add all files respecting `.gitignore`, `write-tree`, then `commit-tree` with HEAD as parent when it exists.
2. Pin the commit under **`refs/aqlynt/checkpoints/<id>`** so `git gc` keeps it.
3. HEAD, the real index, branches, stashes and working files are untouched.
4. Restoring writes files from the checkpoint tree into the working tree only, and removes files created after the checkpoint (excluding ignored files).

**Without Git:**

1. Walk the workspace (respecting ignore rules), store each file in the content-addressed **blob store** (deduplicated across checkpoints) and record a manifest of path → hash.
2. Limits: 5 MB per file, 1 GB total, 25,000 files. Exceeding a limit marks the checkpoint **partial** and the UI says so.

**Both strategies:**

- Restores first take an automatic checkpoint, so a restore can itself be undone.
- Restores can be limited to selected paths, and report restored, removed and skipped files.
- Checkpoints can be created manually, before agent turns (setting), and before applying change sets.

## Consequences

- Git checkpoints are cheap and complete for tracked and untracked, non-ignored files. Ignored files (build outputs, `node_modules`, local secrets) are not captured — deliberately.
- Snapshot checkpoints can be partial on very large projects; users are told which.
- Refs under `refs/aqlynt/*` are visible to Git tooling (`git for-each-ref`). They are local and never pushed unless a user explicitly pushes them.
