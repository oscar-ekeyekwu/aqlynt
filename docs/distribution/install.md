# Installing Aqlynt

> **No release has been published yet.** Aqlynt 0.1.0 is pre-release and has no tagged release, so there's nothing to download. Until there is, run it from source: see [Getting started](../getting-started.md). This page describes the release files as they are configured.

Aqlynt will be distributed through **GitHub Releases**, the canonical source. You won't need Node.js, Python, Git or any developer tooling to install or run a release.

Platform status is in [system requirements](system-requirements.md#platform-support). Only Windows is the launch target. macOS and Linux builds are experimental.

Check [system requirements](system-requirements.md) first.

## Verify your download

Every release includes `SHA256SUMS.txt` and `release-metadata.json`. Verify the file you downloaded before running it:

```bash
# Linux
sha256sum -c SHA256SUMS.txt --ignore-missing
# macOS
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

```powershell
# Windows (PowerShell) — compare with the line for your file in SHA256SUMS.txt
Get-FileHash -Algorithm SHA256 .\AQLYNT-Setup-0.1.0.exe
```

Signed releases can also be checked with the OS: right-click → Properties → Digital Signatures (Windows), or `spctl -a -vv /Applications/Aqlynt.app` (macOS). Builds published without signing are marked as unsigned in the release notes.

## Windows (10/11, x64 and ARM64)

| File | Use |
|---|---|
| `AQLYNT-Setup-<version>.exe` | **Recommended.** Per-user installer (no administrator rights). Contains both x64 and ARM64 and installs the right one. Supports in-app updates. |
| `AQLYNT-<version>-portable.exe` | Runs without installing. Does not self-update — Aqlynt tells you when a new version is available. |
| `AQLYNT-<version>-x64.msi` | For managed/enterprise deployment (per-machine). Updated by your organisation's tooling; Aqlynt only notifies. |

Installer steps: run the setup, choose the install location (default `%LOCALAPPDATA%\Programs\Aqlynt`), finish. If Windows SmartScreen warns about an unsigned or newly signed build, choose "More info" only if you verified the checksum.

## macOS (13 Ventura or later; Apple Silicon and Intel)

| File | Use |
|---|---|
| `AQLYNT-<version>-arm64.dmg` | Apple Silicon (M-series) Macs. |
| `AQLYNT-<version>-x64.dmg` | Intel Macs. |
| `AQLYNT-<version>-<arch>-mac.zip` | Used by the in-app updater; can also be unzipped manually. |

Open the DMG and drag **Aqlynt** to **Applications**. Signed and notarised builds open normally. In-app updates on macOS require a signed build.

## Linux (x64)

| File | Use |
|---|---|
| `AQLYNT-<version>-x86_64.AppImage` | Runs on most distributions. Supports in-app updates. `chmod +x AQLYNT-*.AppImage && ./AQLYNT-*.AppImage`. Some distributions need `libfuse2` for AppImages. |
| `aqlynt_<version>_amd64.deb` | Debian, Ubuntu and derivatives: `sudo apt install ./aqlynt_<version>_amd64.deb`. Updates via your package workflow; Aqlynt notifies. |
| `aqlynt-<version>.x86_64.rpm` | Fedora, RHEL and derivatives: `sudo dnf install ./aqlynt-<version>.x86_64.rpm`. Updates via your package workflow; Aqlynt notifies. |

To store provider API keys, Linux needs a running secret service (GNOME Keyring, KWallet or another libsecret provider). Without one, Aqlynt works but will not save API keys (see [known issues](known-issues.md)).

## Optional components

Aqlynt detects and can (with your approval) help install optional integrations after first launch: Git, language servers, test runners, coding-agent CLIs and others. None are required to start. See [integrations](../integrations.md).

## Uninstalling

- **Windows (NSIS):** Settings → Apps → Aqlynt → Uninstall. **MSI:** via Settings → Apps or your deployment tool. **Portable:** delete the file.
- **macOS:** quit Aqlynt and move it from Applications to the Bin.
- **Linux:** delete the AppImage, or `sudo apt remove aqlynt` / `sudo dnf remove aqlynt`.

Uninstalling **keeps your data** (projects' ledgers, knowledge, settings, encrypted credentials) so a reinstall picks up where you left off. To remove everything, delete the user-data directory afterwards — see [upgrade and recovery](upgrade-and-recovery.md#removing-all-data). Aqlynt never stores its data inside your projects, apart from optional Git refs under `refs/aqlynt/*`, which you can delete with `git for-each-ref --format="%(refname)" refs/aqlynt | xargs -n1 git update-ref -d`.
