# Release process

GitHub Releases is the canonical distribution source and the update feed. Releases are produced only by the `Release` workflow (`.github/workflows/release.yml`) from version tags.

## Versioning and channels

- Semantic versioning: `MAJOR.MINOR.PATCH`. While in 0.x, minor versions may contain breaking changes to stored data formats (always with migrations and backups).
- **Stable** releases: tag `vX.Y.Z`. Published as the latest GitHub release.
- **Beta** releases: tag `vX.Y.Z-beta.N`. Published as GitHub pre-releases. Users on the beta channel receive betas and stables; users on the stable channel receive stables only.
- `package.json` `version` must equal the tag without the `v`; the workflow fails otherwise.

## Preparing a release

1. Make sure the commit you are about to tag is green (CI: typecheck, tests and build on Windows, macOS and Linux).
2. Update `CHANGELOG.md`: move entries from *Unreleased* into a new `## [X.Y.Z] - YYYY-MM-DD` section. The release notes are taken from this section.
3. Bump `version` in `package.json` (and `package-lock.json`): `npm version X.Y.Z --no-git-tag-version`.
4. Review [known issues](known-issues.md) and [system requirements](system-requirements.md) for changes.
5. Commit, open a pull request, merge.
6. Tag the merge commit and push the tag:
   ```bash
   git tag -s vX.Y.Z -m "Aqlynt X.Y.Z"
   git push origin vX.Y.Z
   ```

## What the pipeline does

| Stage | Job / step | Details |
|---|---|---|
| 1. Dependency installation | `verify`, `build`: `npm ci` | Locked dependencies only. |
| 2. Type checking | `verify`: `npm run typecheck` | Node and web TypeScript projects. |
| 3. Unit and integration tests | `verify`: `npm test` | Vitest suites. |
| 4. Platform builds | `build` matrix | Windows (NSIS x64+arm64, portable x64+arm64, MSI x64), macOS (DMG + ZIP for arm64 and x64), Linux (AppImage, DEB, RPM x64). Built with `--publish never`; the GitHub owner/repo are injected for the embedded update configuration. |
| 5. Code signing | `build`: *Configure code signing* | Azure Trusted Signing or Authenticode on Windows; Developer ID + notarisation on macOS — only when secrets exist. Unsigned builds produce a warning annotation. See [signing](signing.md). |
| 6. Artifact integrity verification | `build` and `release`: `scripts/verify-artifacts.mjs` | Expected artifacts exist and are non-empty; every file referenced in `latest*.yml` / `beta*.yml` exists with matching size and SHA-512. Re-run after artifacts are transferred to the release job. |
| 7. Checksums and release metadata | `release`: `scripts/checksums.mjs` | `SHA256SUMS.txt` and `release-metadata.json` (size, SHA-256, SHA-512 per asset, version, commit). |
| 8. GitHub Release publication | `release`: `gh release create` | Notes from `CHANGELOG.md` (`scripts/release-notes.mjs`) or generated notes; pre-release for tags with `-`. |
| 9. Update feed publication | `release` | The update metadata files (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`, and channel variants) and blockmaps are uploaded with the installers; electron-updater reads them from the release. |

The release job runs only if every platform build succeeded, so a release is never published with missing platforms.

## After publishing

1. Download each installer from the release page and verify `SHA256SUMS.txt`.
2. Work through the [release readiness checklist](release-readiness-checklist.md) for the platforms in scope. A release is not complete merely because an installer builds.
3. Announce the release (website download links point to the GitHub release assets).

## Promoting a beta to stable

Betas are never "re-labelled". After a beta (`vX.Y.Z-beta.N`) has passed the readiness checklist, tag the same commit (or a later fix) as `vX.Y.Z`, with a CHANGELOG section for `X.Y.Z`. The pipeline rebuilds and publishes it as the latest stable release.

## Fixing a bad release

- If a release is broken, **do not delete it** after users may have updated. Publish a fixed patch release (`vX.Y.Z+1`) promptly.
- If artifacts must be withdrawn before anyone updates, mark the release as a draft (this removes it from the update feed) and publish a fix.
- Security fixes: follow [SECURITY.md](../../SECURITY.md); publish an advisory and a patch release.

## Future distribution channels

Microsoft Store, Homebrew Cask, Flathub and Linux package repositories are planned. GitHub Releases remains the source of truth; other channels will be fed from the same verified artifacts.
