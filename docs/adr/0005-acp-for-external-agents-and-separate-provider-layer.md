# ADR-0005: ACP for external agents; a separate model-provider layer

- Status: Accepted
- Date: 2026-11-29

## Context

Aqlynt must work with many coding agents (Claude, Codex, Gemini, Goose, OpenCode and others) without coupling to any one of them, and must also run Aqlynt-controlled agents directly against model APIs. The specification requires that agent runtimes and foundational model providers remain separate abstractions, and that Aqlynt keeps working when a provider is unavailable or an agent is disconnected.

## Decision

Two independent abstractions:

1. **Agent runtimes** — things that run an agent loop and hold a session.
   - `acp`: an external process speaking the **Agent Client Protocol** (stable v1, `@agentclientprotocol/sdk`). Aqlynt is the client. It advertises `fs.readTextFile`, `fs.writeTextFile` and `terminal` capabilities and implements them through the workspace sandbox, the change service and the controlled command runner. Permission requests map to Aqlynt capabilities and approvals. The agent's own model and authentication remain the agent's concern.
   - `native`: Aqlynt's own agent loop ([ADR-0008](0008-provider-agnostic-native-agent-loop.md)) using a configured model provider and Aqlynt's tool catalog.
2. **Model providers** — stateless adapters for model APIs (Anthropic, OpenAI/OpenAI-compatible including local servers, Gemini) with model metadata (context window, costs, locality).

A unified **agent registry** lists both kinds with declared capability profiles, negotiated ACP capabilities (from `initialize`), availability (detected, not installed, misconfigured, disabled) and active sessions. Native agents are derived from configured providers.

## Consequences

- New ACP agents need only a catalog entry (launch command, install recipe with licence, capability profile) or a user-defined custom agent.
- A provider outage affects only native agents using it; ACP agents are unaffected, and vice versa.
- Routing ([ADR-0009](0009-routing-without-provider-bias.md)) can compare both kinds on the same terms.
- External ACP agents run as separate OS processes with the user's permissions. Aqlynt controls what passes through the protocol and records it, but cannot prevent an agent executable from acting outside the protocol. This is stated in the threat model and the UI; checkpoints before agent turns provide recovery.
