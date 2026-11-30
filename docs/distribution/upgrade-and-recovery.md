# Upgrade and recovery

## Where your data lives

| Platform | User-data directory |
|---|---|
| Windows | `%APPDATA%\Aqlynt` |
| macOS | `~/Library/Application Support/Aqlynt` |
| Linux | `~/.config/Aqlynt` (or `$XDG_CONFIG_HOME/Aqlynt`) |

Contents: `settings.json` (+ `settings.backups/`), `projects.json`, `providers.json` (no secrets), `secrets.json` (OS-encrypted), `agents.json`, `mcp-servers.json`, `toolchain.json`, `routing.json`, `skills/`, `skills-community/`, `worktrees/`, `logs/`, and `projects/<projectId>/` with each project's `ledger.jsonl`, `blobs/`, `changes/`, `checkpoints/`, `knowledge.json`, `index.json`, `permissions.json`, `runs/` and `sessions/`.

Settings → About shows the exact path and has a button to open it.

## Backing up

Quit Aqlynt and copy the whole user-data directory. Encrypted credentials (`secrets.json`) can only be decrypted by the same OS user on the same machine; on another machine you will need to re-enter API keys. Everything else is portable.

## Upgrading

- **In-app (NSIS, macOS, AppImage):** Settings → Updates → Check → Download → Install and restart. You choose when each step happens.
- **Portable, MSI, DEB, RPM:** Aqlynt notifies you; install the new version the usual way for that format.
- **Channels:** *stable* receives releases; *beta* receives pre-releases (`x.y.z-beta.N`) and stable releases.

### Settings migrations

When a new version changes the settings format, Aqlynt migrates `settings.json` on first start and first saves a copy of the previous file in `settings.backups/` (named with the previous schema version and a timestamp). Other stores are versioned and migrated the same way when their format changes. Ledger files are never rewritten by migrations.

## Rolling back to a previous version

Aqlynt does not downgrade automatically.

1. Quit Aqlynt.
2. Back up the user-data directory.
3. Install the previous release from GitHub Releases (uninstalling the current version first is optional; your data is kept).
4. If the older version cannot read settings written by the newer one, restore the matching file from `settings.backups/` to `settings.json`.

## Verifying and repairing data

- **Ledger integrity:** Ledger → Verify (per project) checks the hash chain. A report of a broken chain names the first bad entry. A torn last line after a crash is reported but harmless; do not edit ledger files by hand.
- **Corrupted JSON store:** Aqlynt writes stores atomically, so corruption is rare. If a store cannot be parsed, Aqlynt reports which file and starts with defaults for that store; restore the file from your backup.
- **Re-index a project:** Project → Re-index rebuilds `index.json`; Knowledge → Refresh re-runs analyzers and marks stale facts.

## Recovering project files

- **Revert a change set:** Changes → select an applied change → Revert. Aqlynt checks that the files still match what it applied and restores the snapshots; if you have edited them since, it reports a conflict instead of overwriting your work.
- **Restore a checkpoint:** Checkpoints → select → Diff (to preview) → Restore (all files or selected paths). Restoring takes an automatic checkpoint first, so you can undo the restore.
- **Git checkpoints** are ordinary commits referenced by `refs/aqlynt/checkpoints/<id>`. Even without Aqlynt you can inspect them: `git log refs/aqlynt/checkpoints/<id>` and `git checkout <commit> -- <path>`.

## Resetting onboarding

Settings → General → Run onboarding again. Projects, providers and other configuration are kept; onboarding simply walks through the steps again.

## Removing all data

1. Uninstall Aqlynt (see [install](install.md#uninstalling)).
2. Delete the user-data directory listed above.
3. Optionally remove Aqlynt's Git refs from your repositories:
   `git for-each-ref --format="%(refname)" refs/aqlynt | xargs -n1 git update-ref -d`
   and prune worktrees: `git worktree prune`.
4. Remove stored provider keys from the OS store if you want: they are encrypted inside `secrets.json`, which step 2 already deleted; on macOS you may also delete the "Aqlynt Safe Storage" item in Keychain Access.
