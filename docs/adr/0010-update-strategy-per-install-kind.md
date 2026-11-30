# ADR-0010: Update strategy per install kind, with stable and beta channels

- Status: Accepted
- Date: 2026-11-29

## Context

Aqlynt ships as NSIS, portable and MSI on Windows; DMG/ZIP on macOS; AppImage, DEB and RPM on Linux. These install kinds have different owners: an NSIS per-user install can update itself, an MSI is typically managed by IT, a DEB/RPM is owned by the system package manager, and a portable executable has no installer at all. Updates must be user-controlled, integrity-verified, and support stable and beta channels.

## Decision

Detect the install kind at runtime and choose a strategy:

| Install kind | Strategy | Reason |
|---|---|---|
| Development (unpackaged) | disabled | Not a release build. |
| Windows NSIS | auto (user-controlled) | electron-updater NSIS updater; verifies SHA-512 and, when signed, the Authenticode publisher. |
| Windows portable | notify-only | No installer to update in place; the user downloads the new portable build. |
| Windows MSI | notify-only | Managed deployments must be updated by the organisation's tooling. |
| macOS DMG/ZIP | auto (user-controlled) | Squirrel.Mac via electron-updater; **requires a signed app** — unsigned builds fall back to notify-only. |
| Linux AppImage | auto (user-controlled) | electron-updater AppImage updater. |
| Linux DEB / RPM | notify-only | The package manager owns the files; Aqlynt links to the release instead of replacing files itself. |

**User control:** check (on startup if enabled, or on demand) → show version and release notes → the user chooses Download → the user chooses Install and restart. `autoDownload` defaults to off and installing on quit is disabled.

**Channels:** `stable` follows releases without a pre-release suffix; `beta` follows `-beta.N` pre-releases **and** stable releases (electron-builder generates update files for all channels; the updater allows pre-releases on the beta channel). Switching from beta to stable does not downgrade automatically; the user is offered the next stable release.

**Feed:** GitHub Releases is the canonical feed. The repository owner and name are embedded at build time by CI.

**Integrity:** update metadata (`latest*.yml`, `beta*.yml`) carries SHA-512 digests verified by electron-updater; release assets include `SHA256SUMS.txt`; CI verifies metadata against artifacts before publishing.

**Rollback:** no automatic downgrade. Recovery is to install the previous release from GitHub Releases; settings migrations keep backups so older versions can still read their files (see [upgrade and recovery](../distribution/upgrade-and-recovery.md)).

## Consequences

- Linux package users, MSI deployments and portable users are never surprised by self-modifying installs.
- macOS auto-update depends on code signing and notarisation being configured.
- A future signed-metadata scheme (beyond HTTPS + SHA-512 + Authenticode) can be added without changing the user-facing flow.
