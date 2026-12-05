# ADR-0011: Run the user's Claude Code CLI as an agent runtime, with only AQLYNT's tools

- Status: Proposed
- Date: 2026-12-05

## Context

Many users already pay for a Claude subscription (Pro, Max, Team, Enterprise) and want AQLYNT to use it rather than buy API credits. AQLYNT's model providers call vendor APIs with an API key, so they are always billed per token.

Anthropic's terms set the boundary (code.claude.com/docs/en/legal-and-compliance, read 2026-12-05):

- Subscription OAuth is "intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications".
- Third-party developers may not offer claude.ai login, route requests through a user's plan credentials, or "collect, store, or intermediate Claude.ai credentials or session tokens". The Agent SDK documentation repeats this for products built on the SDK, unless Anthropic has approved them.
- This "does not prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription". The binary must be run as published, without removing any of its authentication methods, and each user authenticates with their own credentials.

So the existing `claude-agent` ACP adapter, which is built on the Agent SDK, cannot be offered as a way to use a subscription. Reusing the CLI's OAuth token inside AQLYNT's Anthropic provider would mean intermediating credentials, which is forbidden, and it would also break AQLYNT's rule that secrets live only in `SecretStore`.

## Decision

Add a third agent runtime, `claude-code`, next to `acp` and `native`. It runs the user's installed `claude` executable, unmodified, under whatever sign-in that CLI already has. AQLYNT never reads, stores or forwards Claude credentials.

- **One process per turn.** `claude --print --input-format text --output-format stream-json --verbose --include-partial-messages`, with the prompt on stdin (never on the command line). The first turn passes `--session-id <uuid>`; later turns pass `--resume <uuid>`. Cancelling kills the process tree, so no undocumented control protocol is needed.
- **AQLYNT's tools only.** `--tools ""` switches off every built-in tool (shell, file edits, web). `--strict-mcp-config --mcp-config <file>` gives Claude exactly one MCP server, AQLYNT's bridge relay ([ADR-0004](0004-mcp-stdio-bridge-script.md)), and `--allowedTools mcp__aqlynt --permission-mode dontAsk` lets those tools run without Claude Code's own prompt while refusing anything else. Every call then goes through AQLYNT's executor (validation, permission, approval, ledger), and writes go through `propose_change`. Reads therefore get the same workspace confinement and sensitive-file handling as native agents.
- **No project-level Claude settings.** `--print` skips Claude Code's workspace-trust prompt, so `--setting-sources user` keeps a repository's `.claude/settings*.json` (hooks, MCP servers) from running. The user's own settings still apply.
- **Fixed flags.** Users may add only `--model`, `--effort` and `--fallback-model` (checked on save and at session start), so an edited agent can't turn the built-in tools back on or skip permissions.
- **Environment.** The environment is scrubbed, so an `ANTHROPIC_API_KEY` in AQLYNT's own environment can't silently switch billing. API billing happens only when the user maps a provider credential through `credentialEnv`. The bridge token reaches the relay through the inherited environment, so the MCP config file on disk holds no secret. `MCP_CONNECTION_NONBLOCKING=0` makes Claude Code wait for AQLYNT's tools before its first model call.
- **Billing is shown.** At session start (never during detection), `claude auth status --json` reports how the CLI is signed in. AQLYNT keeps only `loggedIn`, `authMethod`, `apiProvider` and `subscriptionType`, and shows a notice ("signed in with your Claude Pro subscription…"). A session that isn't signed in fails with instructions. The API-equivalent price Claude Code reports is shown as cost only when Claude Code says it is using an API key. Plan rate-limit warnings become session notices.
- The ACP adapter's catalog entry now says it needs an API key and points subscription users to the Claude Code agent.

## Consequences

- Users with a Claude subscription can use it in AQLYNT, with the same mediation level as native agents rather than the weaker ACP one.
- Each turn pays Claude Code's start-up cost (about a second, plus connecting the relay).
- The runtime depends on Claude Code's CLI flags and stream-json format. Unknown message kinds are ignored, and a fake CLI in the tests (`tests/fixtures/fake-claude-code.mjs`) pins the format we rely on. It was verified against Claude Code 2.1.96.
- Claude Code still loads the user's own Claude settings (including their hooks) and the project's `CLAUDE.md` files, and keeps its usual conversation history under `~/.claude`. The session consent text says so.
- External MCP servers shared with agents are not passed to Claude Code yet. Passing them would need per-call mediation that `dontAsk` doesn't provide.
- Revisit if Anthropic publishes different guidance for tools that drive Claude Code, or if Claude Code gains a native ACP mode.
