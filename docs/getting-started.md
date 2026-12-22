# Getting started

No release of Aqlynt has been published yet, so for now the way to run it is from source. This page takes you from a clean machine to a running app, and then through a first project.

## 1. What you need

- **Node.js 22.12 or later**, with npm. Check with `node -v`.
- **Git**, to clone the repository. Aqlynt itself also uses Git, optionally, for diffs and checkpoints.
- **A supported operating system.** Windows 10 or 11 is the launch target. macOS and Linux are experimental. See [platform support](distribution/system-requirements.md#platform-support).
- **On Linux**, a secret service such as GNOME Keyring or KWallet, if you want to store provider API keys ([known issues](distribution/known-issues.md)).

## 2. Get the code and install

```bash
git clone https://github.com/oscar-ekeyekwu/aqlynt.git
cd aqlynt
npm ci
```

`npm ci` installs the exact versions in `package-lock.json`. The repository's `.npmrc` sets `legacy-peer-deps=true`; leave it in place ([why](../README.md#development-commands)).

## 3. Check the build

```bash
npm run verify
```

This runs the type checks, the Vitest suites, the production build and a headless first-launch smoke test. It ends by printing one line that starts `AQLYNT_SMOKE` and includes `"ok":true`.

To run the smoke test against a throwaway data folder instead of your real one, set `AQLYNT_DATA_DIR` first. On Windows PowerShell:

```powershell
$env:AQLYNT_DATA_DIR = "$env:TEMP\aqlynt-smoke"; npm run verify
```

On macOS or Linux:

```bash
AQLYNT_DATA_DIR=/tmp/aqlynt-smoke npm run verify
```

On Linux without a display, CI runs the smoke test under `xvfb-run -a`.

## 4. Run it

```bash
npm run dev
```

This starts Aqlynt with hot reload.

To package an app you can install, run `npm run dist:win`, `npm run dist:mac` or `npm run dist:linux`; the output goes into `dist/`. These builds are unsigned, so Windows SmartScreen and macOS Gatekeeper will warn about them ([signing](distribution/signing.md)).

## 5. First run

Onboarding walks you through these steps:

1. Welcome.
2. Project folder.
3. Model providers.
4. Agent discovery.
5. MCP configuration.
6. Project permissions.
7. Execution security.
8. Workspace.

You can skip every step after the welcome and finish it later in Settings.

To be useful, Aqlynt needs at least one of these:

- **A coding agent.** For example the Claude Code CLI, already signed in, which Aqlynt runs with its built-in tools switched off ([ADR-0011](adr/0011-claude-code-cli-runtime.md)), or another agent that speaks ACP.
- **A model provider** for Aqlynt's native agents. That's an API key for Anthropic, OpenAI or Gemini, or a local OpenAI-compatible server such as Ollama.

## 6. A first task

1. **Add a project folder.** Its permission policy starts on **balanced**: reading is allowed, while writing files and running tests or builds ask you first. See [the permission model](permissions.md).
2. **Start a session** with an agent and describe the task.
3. **Review changes.**
   - When the agent wants to change a file, it proposes a diff and the session pauses on the approval.
   - Approve or reject it. Rejecting is always safe, because nothing has been written yet.
4. **Look at the record.**
   - **Changes** lists every change set, with per-file diffs and a revert action.
   - **Checkpoints** lists the restore points taken before agent turns.
   - **Ledger** shows the hash-chained log of the session, with **Verify integrity**.
   - See [ledger and change tracking](ledger.md) for what these records do and don't prove.

## Where your data goes

Aqlynt keeps its data in your user-data folder (`%APPDATA%\Aqlynt`, `~/Library/Application Support/Aqlynt` or `~/.config/Aqlynt`). Aqlynt itself sends project content to a remote model provider only under the `network.provider` permission and your privacy setting. External agents talk to their own services in their own way. Aqlynt has no telemetry. See [privacy](privacy.md).

## If something goes wrong

- [Known issues](distribution/known-issues.md)
- [Upgrade and recovery](distribution/upgrade-and-recovery.md)
- Security problems: see [SECURITY.md](../SECURITY.md). Don't open a public issue.
