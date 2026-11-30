# Release readiness checklist

A release is **not complete merely because an installer builds.** Before announcing a release (and before promoting a beta to stable), validate the following on each supported operating system using the **published** artifacts, on a clean machine or VM where noted.

Record the result for each release: copy this file into the release tracking issue and tick the boxes per platform.

Release: `vX.Y.Z` · Channel: stable / beta · Tester: ____ · Date: ____

## Platforms in scope

| Platform | Artifact(s) | Machine |
|---|---|---|
| Windows 11 x64 | NSIS, portable, MSI | clean VM |
| Windows 11 ARM64 | NSIS, portable | device or VM |
| Windows 10 x64 | NSIS | clean VM |
| macOS (latest) Apple Silicon | DMG, ZIP update | clean user account |
| macOS 13 Intel | DMG | device or VM |
| Ubuntu LTS x64 | AppImage, DEB | clean VM |
| Fedora x64 | RPM, AppImage | clean VM |

## 1. Integrity and signing

- [ ] `SHA256SUMS.txt` verifies every downloaded artifact.
- [ ] Windows: installer and installed `Aqlynt.exe` show a valid signature with the expected publisher (or the release is explicitly marked unsigned).
- [ ] macOS: `spctl -a -vv /Applications/Aqlynt.app` reports *accepted, source=Notarized Developer ID* (or the release is explicitly marked unsigned).
- [ ] Release notes, installation docs, system requirements and known issues are up to date.

## 2. Installation

- [ ] Windows NSIS: per-user install without administrator rights; custom install directory works; Start menu and desktop shortcuts created.
- [ ] Windows portable: runs from a user-writable folder without installation.
- [ ] Windows MSI: installs per-machine via `msiexec /i` (interactive and `/qn`).
- [ ] macOS: DMG mounts; drag-to-Applications works; first open is not blocked by Gatekeeper (signed builds).
- [ ] Linux AppImage: runs after `chmod +x`; desktop integration acceptable.
- [ ] Linux DEB / RPM: install with `apt` / `dnf` resolves dependencies; menu entry appears; `aqlynt` launches from a terminal.

## 3. First launch and onboarding

- [ ] App starts within a reasonable time; no console errors in logs.
- [ ] Onboarding shows all 8 steps: welcome, project, providers, agents, MCP, permissions, security, workspace.
- [ ] Every optional step can be skipped; onboarding can be finished with only the welcome step completed.
- [ ] Onboarding can be re-run from Settings without losing configuration.
- [ ] Settings → About shows the correct version, channel, install kind and data directory.

## 4. Provider configuration

- [ ] Adding a remote provider stores the key (Windows DPAPI / macOS Keychain / Linux secret service) and the key is never shown again in the UI.
- [ ] Linux without a secret service: Aqlynt clearly refuses to store the key and explains why; local providers still work.
- [ ] Provider test succeeds with a valid key and fails clearly with an invalid key.
- [ ] A local OpenAI-compatible provider (e.g. Ollama) can be configured without a key.
- [ ] With the provider disconnected (offline), the rest of the app keeps working and the provider shows as unavailable.

## 5. Project access and permissions

- [ ] A project folder can be added, indexed and browsed; ignored and sensitive files are marked.
- [ ] Applying each preset (strict, balanced, autonomous) updates the policy; `command.exec` and `integration.install` can never be set to *allow*.
- [ ] A sensitive file read by an agent triggers an approval (or is denied under strict).
- [ ] Paths outside the project root and symlink escapes are rejected.
- [ ] Approvals appear in the approval centre, time out as configured, and are recorded in the ledger.

## 6. Agent integration

- [ ] Agent discovery lists catalog agents with correct availability (installed / not installed).
- [ ] At least one ACP agent starts a session, streams a response, and ends the turn.
- [ ] An ACP permission request maps to an Aqlynt approval; approve and reject both behave correctly.
- [ ] An ACP file write becomes a change set; the diff is shown; revert restores the original.
- [ ] Cancelling a turn stops the agent and resolves pending approvals as cancelled.
- [ ] A native agent (each configured provider kind) completes a tool-using turn; tool calls appear in the ledger.
- [ ] With the agent CLI uninstalled, the agent shows as not installed and the app remains usable.

## 7. MCP bridge

- [ ] Agents see the `aqlynt` MCP server and can call read-only tools.
- [ ] `run_tests` respects the `command.test` policy; `propose_change` creates a change set.
- [ ] External MCP access is off by default; when enabled, the config snippet works from an external MCP client and an invalid token is rejected.
- [ ] Packaged app: `<resources>/mcp-bridge.cjs` exists outside the ASAR archive, and the relay started as `Aqlynt <resources>/mcp-bridge.cjs` with `ELECTRON_RUN_AS_NODE=1` connects and serves `tools/list`.
- [ ] The relay exits with a clear error when Aqlynt is not running, and when the token is wrong.
- [ ] Packaged app: `NODE_OPTIONS=--require=<file>` and `--inspect` arguments are ignored (fuses disabled); `resources/app.asar` integrity validation is active (a modified ASAR refuses to load).
- [ ] On macOS/Linux the socket directory `<tmpdir>/aqlynt-<uid>/` has mode `0700`.

## 8. Ledger, changes and checkpoints

- [ ] Ledger → Verify reports OK after a session with tool calls and changes.
- [ ] Manual checkpoint, diff and restore work (Git project and non-Git project).
- [ ] "Checkpoint before agent turns" creates a checkpoint per turn when enabled.
- [ ] Restoring a checkpoint creates an automatic pre-restore checkpoint.

## 9. Update delivery

- [ ] **Stable channel:** a build of the previous stable release detects this release, shows release notes, downloads only when asked, installs only when asked, and restarts into the new version (NSIS, macOS, AppImage).
- [ ] **Beta channel:** a beta-channel install detects beta and stable releases; a stable-channel install ignores betas.
- [ ] Portable, MSI, DEB and RPM installs show *notify-only* with a link to the release; they do not modify themselves.
- [ ] A tampered artifact (sha512 mismatch) is rejected by the updater (test on a staging feed).
- [ ] Settings migrations: data from the previous release is migrated, and a backup exists in `settings.backups/`.

## 10. Uninstallation

- [ ] Windows NSIS / MSI uninstall removes the application and shortcuts and keeps the user-data directory.
- [ ] macOS: removing the app leaves user data in place; reinstalling picks it up.
- [ ] Linux: `apt remove` / `dnf remove` removes the application; user data remains.
- [ ] After manually deleting the user-data directory, a fresh start shows onboarding again.

## 11. Recovery

- [ ] Rolling back by installing the previous release works with the current data directory (or with the settings backup restored).
- [ ] A deliberately corrupted settings file is reported and defaults are used without crashing.
- [ ] A truncated final ledger line is tolerated and reported by Verify.
- [ ] A reverted change set with a conflicting local edit reports a conflict instead of overwriting.

## Sign-off

- [ ] All in-scope platforms passed, or failures are documented in [known issues](known-issues.md) with a decision to ship.
- Release owner: ____ · Decision: ship / hold
