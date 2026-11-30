# Engineering rules for Aqlynt

These rules apply to every contributor — human or coding agent — working on this repository. When a rule conflicts with convenience, the rule wins. If a rule blocks legitimate work, change the rule in a reviewed pull request rather than working around it.

## 1. Module boundaries

| Layer | May import | Must not import |
|---|---|---|
| `src/shared` | nothing but `zod` and other `src/shared` files | Node built-ins, Electron, `src/core`, React |
| `src/core` | `src/shared`, Node built-ins, runtime dependencies | **`electron`**, `src/main`, `src/renderer` |
| `src/main` | `src/core`, `src/shared`, `electron` | `src/renderer` |
| `src/preload` | `electron` (`contextBridge`, `ipcRenderer`), `src/shared/ipc-constants.ts` | `src/core`, validation libraries, anything heavy |
| `src/renderer` | `src/shared` (types and constants), React | Node built-ins, `electron`, `src/core`, `src/main` |

- `src/core` is the product. It must run under plain Node (it is what the tests exercise). Anything Electron-specific — `safeStorage`, dialogs, `app.getPath`, `autoUpdater` — is injected from `src/main` through an interface (`SecretBackend`, `AppPaths`, …).
- Platform differences (paths, process spawning, Windows `.cmd` shims, named pipes vs. Unix sockets) live behind helpers in `src/core/platform` and `src/core/exec`. Do not scatter `process.platform` checks.

## 2. Typed contracts

- The renderer ↔ main contract is `src/shared/ipc.ts`. Every channel has a zod input schema and a typed output. Adding a channel means: schema, output type, handler in main, and the renderer call — in one change.
- Main validates **every** IPC payload with its schema before any handler runs. Never trust renderer input, even though we ship the renderer.
- No `any`. Use `unknown` and narrow. Avoid `as` casts except at validated boundaries (after a zod parse) and document why.
- Errors crossing IPC are `{ ok: false, error: { code, message } }`. Do not throw raw objects across process boundaries.

## 3. Security invariants

- The renderer never sees secrets: no API keys, tokens or decrypted values in DTOs, events, logs or error messages. DTOs expose `hasCredential: boolean`, never the value.
- Secrets are stored only through `SecretStore` (OS-backed encryption). If the backend is unavailable, fail; never fall back to plaintext.
- No unrestricted shell or filesystem capability is exposed to agents — not through MCP, not through ACP handlers, not through IPC.
- Commands run only through `src/core/exec` (no shell, timeouts, output caps, scrubbed environment, process-tree kill).
- All project file access goes through `ProjectWorkspace` (root confinement, symlink-escape rejection, sensitive-file classification).
- All project writes go through the change service (propose → approve → snapshot → apply → revertible). Nothing else writes inside a user's project, except Git checkpoint refs (`refs/aqlynt/*`) and worktrees registered for parallel runs.
- The renderer is sandboxed, context-isolated, served from `app://`, with a strict CSP. Do not add `nodeIntegration`, disable `sandbox`/`contextIsolation`, enable `webviewTag`, or loosen the CSP without an ADR.
- Navigation and `window.open` are denied by default; external links go through the `app.openExternal` channel (https only).

## 4. Every engineering tool needs four things

A tool (MCP-exposed or internal) is not done until it has:

1. **A zod input schema** (and output schema where the result is structured).
2. **A capability** from `src/shared/capabilities.ts`. Choose the narrowest one. If none fits, add a capability with a risk level and allowed decisions — never reuse a broader one for convenience.
3. **Audit records**: the executor writes `tool.invoked` / `tool.completed` / `tool.failed` (and `permission.denied`) ledger entries; make sure the tool's summary is informative and does not embed secrets or whole file contents.
4. **Tests**: valid input, invalid input rejected, permission denied path, and the happy path against a temporary project.

### Checklist: adding an MCP tool

- [ ] Implement the tool in the core tool catalog with schema, capability, `readOnly` flag and `requires` (toolchain integrations it depends on).
- [ ] Make availability explicit: if a required integration is missing, the tool reports `available: false` with a reason instead of failing at call time.
- [ ] Ensure write-like behaviour goes through `propose_change` semantics (no direct writes).
- [ ] Add tests (see above).
- [ ] Document it in `docs/mcp-tools.md` (purpose, capability, read-only, inputs).
- [ ] If a built-in skill should use it, update the skill's `tools` list.

### Checklist: adding an ACP agent to the catalog

- [ ] Add a catalog entry with id, name, vendor, homepage, launch command/args, and an install recipe with **licence and homepage**. Do not bundle third-party executables.
- [ ] Detection must not execute anything with side effects (version checks only).
- [ ] Declare a capability profile honestly (strengths default to neutral; locality is `remote` unless the agent is known to run fully locally).
- [ ] Map credentials via `credentialEnv` (resolved in main from `SecretStore`), never by writing keys into config files.
- [ ] Test with the fake ACP agent harness: initialize, session/new with the Aqlynt MCP bridge, a prompt turn, permission request, fs read/write mapping.

### Checklist: adding a model provider adapter

- [ ] Implement the provider interface in its own file; no provider-specific types leak outside the adapter.
- [ ] Prefer the vendor's official SDK where one exists for TypeScript.
- [ ] Streaming, tool use, cancellation via `AbortSignal`, typed error mapping (auth / rate limit / bad request / unavailable).
- [ ] Validate every tool-call input against the tool schema before execution; never execute tools from a truncated or refused turn.
- [ ] Declare locality (`local`/`remote`) correctly — it drives privacy filtering and disclosure.
- [ ] Model metadata (context window, cost) comes from the provider's API where available; static values must be dated and easy to update.
- [ ] Tests with a mocked transport; no live API calls in CI.

## 5. Data and storage

- Stores are JSON/JSONL under the user data directory, written atomically (write temp + rename). No native modules.
- Settings changes that alter the schema need a migration and a backup of the previous file.
- The ledger is append-only. Never rewrite or delete ledger lines; corrections are new entries.

## 6. Code style

- TypeScript strict mode, ESM, no default exports in `src/core`.
- Small modules with a single responsibility; constructor injection for dependencies.
- Comments explain *why*, not *what*. No commented-out code.
- User-facing text is plain, specific and honest about limitations.

## 7. Tests and verification

- `npm run verify` must pass before a change is merged (typecheck, tests, build, packaged-style smoke launch).
- Tests must not touch the network, the real user data directory, or real credentials. Use temporary directories and fakes (`tests/helpers.ts` → `createTestCore()`; scripted model providers; the real ACP agent fixture in `tests/fixtures/fake-acp-agent.mjs`).
- Bug fixes come with a regression test.
- Contract guards run in CI: every IPC channel must have exactly one handler, and `docs/mcp-tools.md` must match the tool catalog (name, capability, read-only). Update both together.

## 8. Releases

- Version tags `vX.Y.Z` (stable) and `vX.Y.Z-beta.N` (beta) trigger the release workflow. The tag must match `package.json`.
- Update `CHANGELOG.md` before tagging; the release notes are taken from it.
- Never commit signing material or secrets. Signing is configured exclusively through CI secrets.

## 9. Commits and pull requests

- No AI attribution in commit messages, pull request titles or descriptions, or review comments: no `Co-Authored-By` trailers naming an AI tool or model, no "Generated with …" lines, no tool links or badges. This applies to coding agents committing on someone's behalf too.
- The person who commits is the author and is accountable for the change, however it was produced.
