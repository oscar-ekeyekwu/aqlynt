# Privacy

Aqlynt is **local first**. By default, everything it does with your projects happens on your machine. This page states exactly when data leaves the machine and how you stay in control.

## What stays on your machine

- Project indexing (file inventory, languages, manifests, entry points, symbols).
- Project knowledge (facts, findings, decisions) and their provenance.
- The execution ledger, change sets, snapshots and checkpoints.
- Git operations (Aqlynt uses your local Git; it never pushes).
- Tool execution: tests, builds, static analysis, language servers.
- Settings and encrypted credentials.

All of this lives in Aqlynt's user-data directory (`%APPDATA%\Aqlynt`, `~/Library/Application Support/Aqlynt`, `~/.config/Aqlynt`). Aqlynt writes nothing into your project folder except, when Git is available, checkpoint refs under `refs/aqlynt/*` and worktree registrations for parallel runs.

## When data leaves your machine

| Situation | What is sent | To whom |
|---|---|---|
| You prompt a **native agent backed by a remote provider** (Anthropic, OpenAI, Gemini, or a remote OpenAI-compatible endpoint) | Your prompt, the conversation, tool definitions, and the tool results the agent requested (for example file contents it read, search results, test output) | That provider, under your account |
| You prompt an **external ACP agent** | Whatever the agent sends to its own backend — Aqlynt cannot see or limit what an external agent transmits | The agent's vendor |
| You prompt the **Claude Code agent** | Your prompt, the conversation, the results of the AQLYNT tools Claude used (its own tools are switched off), plus whatever Claude Code itself adds: your Claude settings and the project's `CLAUDE.md` files. Claude Code also keeps its conversation history under `~/.claude` on this computer. | Anthropic, under the Claude account or API key that Claude Code is signed in with. AQLYNT never sees those credentials. |
| You **check for updates** | A request for the release metadata file (no project data, no identifiers beyond what any HTTPS request carries) | GitHub |
| You open an **external link** | The URL | Your browser |
| You **install an integration** with approval | Whatever the installer downloads | The integration's distribution source |

Local providers (for example Ollama or another OpenAI-compatible server on `localhost`) keep model traffic on your machine. Aqlynt classifies each provider and agent as `local` or `remote`.

## Disclosure and consent

- Sending project content to a remote provider or agent is governed by the **`network.provider`** capability for each project (default: ask).
- Session views show whether the agent is remote and name the provider or agent vendor.
- Privacy modes (Settings → Privacy):
  - **local-only** — remote providers and remote agents are excluded from routing and cannot be started.
  - **ask** (default) — the first remote use in a project asks for approval, with the destination named.
  - **allow-configured** — providers and agents you configured may be used without asking; the session still shows the destination.
- **Redact home path** (default on) replaces your home directory with `~` in tool output sent to agents.
- Sensitive files (`.env`, private keys, credential files, Terraform state, …) are not readable by agents without explicit approval.

## Credentials

API keys are encrypted with your operating system's credential protection and are only decrypted in Aqlynt's main process when a request is made. They are never shown in the UI after entry, never written to logs, and never included in release files.

## Telemetry

Aqlynt sends **no telemetry**, analytics or crash reports. If crash reporting is added in a future version, it will be opt-in and documented here first.

## Deleting your data

Remove a project from Aqlynt with "purge data" to delete its ledger, snapshots and knowledge. Uninstalling keeps the user-data directory by default; delete it manually to remove everything (see [upgrade and recovery](distribution/upgrade-and-recovery.md)). Data already sent to a provider is subject to that provider's retention policy.
