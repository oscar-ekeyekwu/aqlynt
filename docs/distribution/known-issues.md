# Known issues and limitations (0.1.x)

## Platform

- **Linux without a secret service cannot store API keys.** When Electron's `safeStorage` has no secure backend (headless sessions, minimal window managers without GNOME Keyring or KWallet), Aqlynt refuses to save credentials rather than storing them in plaintext. Workarounds: start a secret service (`gnome-keyring-daemon`), use KWallet, or use a local provider that needs no key.
- **macOS auto-update requires a signed build.** Unsigned macOS builds can check for updates and link to the release, but cannot install updates in place.
- **Unsigned Windows builds trigger SmartScreen warnings,** and electron-updater cannot verify an Authenticode publisher for them. Verify `SHA256SUMS.txt` before running.
- **AppImage on some distributions needs `libfuse2`.**
- **Linux ARM64** builds are not yet published.
- **Windows ARM64:** external tools (agent CLIs, language servers) may only be available as x64 binaries running under emulation.

## Agents

- **External ACP agents run with your user privileges.** Aqlynt mediates file reads/writes, terminals and permission prompts that go through the protocol, but cannot prevent an agent from acting outside the protocol with its own tools. Enable "checkpoint before agent turns" and run only agents you trust.
- Agent CLIs and ACP adapters change frequently. Launch commands in the built-in catalog may need adjusting; custom agents can be configured in Settings → Agents.
- Some agents authenticate through their own login flow (browser or terminal). Aqlynt surfaces the agent's advertised authentication methods but does not manage vendor accounts.
- ACP session modes are shown when an agent advertises them; newer ACP features (configuration options, plans as Markdown, sub-agents) may be displayed only partially.

## Tools and intelligence

- Code navigation without a language server uses a lightweight index and can miss dynamic references.
- Databases are not connected directly; the database-optimisation skill works from code and from plans or logs you provide.
- Debugger and profiler integrations are detection-only in 0.1.x.
- Snapshot checkpoints (used when Git is unavailable) skip files over 5 MB and stop at 1 GB or 25,000 files; such checkpoints are marked **partial**.

## Ledger and data

- The ledger is tamper-evident, not tamper-proof. Someone with write access to your user-data directory could rewrite it entirely, and removing the newest entries from the end isn't detected. See [ledger.md](../ledger.md).
- Reverting an applied change is refused if its files were modified afterwards. Restore a checkpoint instead.
- Ledgers are not yet rotated; very long-lived projects accumulate large ledger files.

## Updates

- Switching from the beta to the stable channel does not downgrade; you stay on the beta version until a newer stable release is available, or install the stable release manually.
