# Permission model

Every operation an agent or tool asks Aqlynt to carry out maps to one **capability**. Each project has a **policy** that sets every capability to `allow`, `ask` or `deny`. One code path, the guard (`src/core/permissions/guard.ts`), turns that decision into an outcome and writes it to the project's [ledger](ledger.md).

This page describes Aqlynt 0.1.0 as it is in the code. The source of truth is [`src/shared/capabilities.ts`](../src/shared/capabilities.ts) and [`src/core/permissions/`](../src/core/permissions/).

## What the model covers, and what it doesn't

The policy governs operations that go **through Aqlynt**:

- Aqlynt's MCP tools;
- the file and terminal requests an ACP agent sends over the protocol;
- Aqlynt's own native agents;
- the Claude Code runtime, whose built-in tools are switched off so it works only through Aqlynt's tools ([ADR-0011](adr/0011-claude-code-cli-runtime.md)).

External ACP agents are separate programs running with **your** operating-system account. If such an agent writes files, runs commands or uses the network with its own tools rather than through the protocol, Aqlynt can't stop it and doesn't record it. See [threat model §2](security/threat-model.md#2-main--external-acp-agent). The mitigations are:

- checkpoints before each agent turn, which are on by default;
- Git status and diffs;
- running only agents you trust.

## Capabilities

| Capability | What it allows | Risk | Decisions you can choose |
|---|---|---|---|
| `project.read` | List, search and read files in the project root, excluding sensitive files | Low | allow · ask · deny |
| `project.read.sensitive` | Read files that commonly hold secrets: `.env` files, keys, credentials and certificates | High | ask · deny |
| `project.write` | Apply file changes. Each applied change is snapshotted first. | Medium | allow · ask · deny |
| `git.read` | Read Git status, diffs and history | Low | allow · ask · deny |
| `git.write` | Create Aqlynt checkpoint refs and restore working-tree files from them | Medium | allow · ask · deny |
| `command.test` | Run detected test targets, such as `npm test`, `pytest` or `cargo test` | Medium | allow · ask · deny |
| `command.build` | Run detected build targets | Medium | allow · ask · deny |
| `command.analyze` | Run detected linters, type checkers and analysers | Low | allow · ask · deny |
| `command.exec` | Run a command an agent asks for. The full command is shown before it runs. | Critical | ask · deny |
| `network.provider` | Send prompts and project content to a remote model provider or external agent | High | allow · ask · deny |
| `knowledge.write` | Record findings in project memory. Agents can record only hypotheses. | Low | allow · ask · deny |
| `agent.session` | Start an external agent process or a native agent on this project | Medium | allow · ask · deny |
| `integration.install` | Install or update optional third-party tooling on this machine | Critical | ask · deny |

In 0.1.0 no agent tool uses `git.write`: Aqlynt creates checkpoints itself and you restore them. The capability is reserved for agent-driven checkpoints.

Critical capabilities can never be set to `allow`, and neither can `project.read.sensitive`. If a policy file asks for a decision a capability doesn't permit, Aqlynt clamps it to `ask` (`clampDecision`).

## Presets

A new project starts on **balanced**. You can switch preset or override single capabilities in the Permissions section. An override makes the policy `custom`.

| Capability | strict | balanced (default) | autonomous |
|---|---|---|---|
| `project.read` | ask | allow | allow |
| `project.read.sensitive` | deny | ask | ask |
| `project.write` | ask | ask | **allow** |
| `git.read` | ask | allow | allow |
| `git.write` | ask | ask | **allow** |
| `command.test` | ask | ask | **allow** |
| `command.build` | ask | ask | **allow** |
| `command.analyze` | ask | allow | allow |
| `command.exec` | deny | ask | ask |
| `network.provider` | ask | ask | **allow** |
| `knowledge.write` | ask | allow | allow |
| `agent.session` | ask | allow | allow |
| `integration.install` | ask | ask | ask |

Under **autonomous**, agents' file changes are applied without asking you first. They are still proposed as diffs, snapshotted, recorded in the ledger and reversible (see [ledger and change tracking](ledger.md)). Choose it only for projects where that trade-off is acceptable.

## How a decision is made

For each request, `PermissionService.decide` checks these in order:

1. **Capability limits.** A capability's permitted decisions always apply (see above).
2. **Privacy mode**, for `network.provider` only. The setting is `local-only`, `ask` (the default) or `allow-configured`.
   - A local destination, such as a model server on this machine, is allowed.
   - `local-only` denies every remote destination.
   - `allow-configured` turns the project's `ask` into `allow`.
3. **Session grants.** "Remember for this session" allows the same operation again until the agent session ends.
4. **Project rules.** The project's preset, or its custom rules.

Then the guard acts on the decision:

| Decision | What happens | Ledger entries |
|---|---|---|
| allow | The operation proceeds. | The operation's own entries |
| deny | The operation fails with `permission.denied`. | `permission.denied` |
| ask | The agent waits while Aqlynt shows an approval request in its own interface. The request names the capability and the exact path, diff or command, not only the agent's description. | `approval.requested`, then `approval.resolved` |

## Approvals

- You can **approve** or **reject** a request.
- A request that gets no answer **expires** and counts as a rejection. The default timeout is 600 seconds; you can set 15 seconds to 24 hours in settings.
- A request is also **cancelled** if the operation that raised it is cancelled.
- When you approve, you can remember the decision for this request only (**once**), for the rest of the agent **session**, or for the **project**. Remembering for the project writes `allow` into the project's rules.
  - **Session** is offered only when the request comes from an agent session.
  - **Project** is offered only for capabilities that permit `allow` and aren't critical. So `command.exec` and `integration.install` are asked every time.
- Rejecting is always safe: nothing has been written yet.

## Related

- [Ledger, change tracking and reversibility](ledger.md)
- [Threat model](security/threat-model.md)
- [Architecture overview](architecture/overview.md)
