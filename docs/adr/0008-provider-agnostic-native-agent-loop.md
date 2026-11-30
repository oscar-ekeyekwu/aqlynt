# ADR-0008: A provider-agnostic native agent loop

- Status: Accepted
- Date: 2026-11-29

## Context

Aqlynt runs its own agents directly against model APIs (Anthropic, OpenAI-compatible, Gemini). Each vendor SDK offers conveniences such as built-in tool runners. If each adapter ran its own loop, tool execution would happen inside vendor-specific code paths, making it hard to guarantee that every tool call passes Aqlynt's validation, permission, approval and audit pipeline, and impossible to compare providers fairly.

## Decision

- The **native runtime owns a single agent loop** for all providers. A provider adapter implements one streamed model turn: send the conversation and tool definitions, stream text, return the completed assistant message with tool calls and a normalised stop reason.
- Tool calls are executed by the runtime through Aqlynt's **tool executor** (validate → availability → permission/approval → ledger → run → ledger). Results go back to the model in the next turn.
- The loop never executes tools from a turn that stopped for `max_tokens` or `refusal`, validates every tool input against its schema before running it (returning an error result on invalid input so the model can retry), and enforces a maximum number of iterations and cancellation via `AbortSignal`.
- Provider-specific state that must be replayed unchanged (for example thinking blocks) is preserved opaquely on assistant messages and only interpreted by the adapter that produced it.

### Anthropic adapter specifics

- Uses the **official `@anthropic-ai/sdk`** with **streaming** (`messages.stream()` and `finalMessage()`), not raw HTTP and not an OpenAI-compatible shim.
- Sets **`eager_input_streaming: true`** on Aqlynt's tool definitions so large tool inputs (such as file contents for `propose_change`) stream as generated; because the server then no longer validates them, every parsed input is validated against the tool's zod schema before execution, as above.
- Uses **adaptive thinking** and sets **`output_config.effort` explicitly** (configurable per agent) rather than relying on model defaults.
- Enables **server-side refusal fallbacks** with `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) by default, so a policy decline is retried on an appropriate model inside the same call; this is disclosed in the provider settings and can be turned off.
- Default model is `claude-opus-5-5`; the model list comes from the Models API where available, falling back to a dated static catalog.

## Consequences

- Every native tool call is visible in the ledger with the same structure, regardless of provider.
- Routing and evaluation compare providers on identical tool surfaces.
- Adapters stay small and independently testable with mocked transports.
- Vendor tool-runner conveniences are not used; the runtime re-implements the loop once, with the safety checks above.
