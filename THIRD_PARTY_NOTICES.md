# Third-party notices

Aqlynt is built on open-source software. This file lists the third-party components **distributed inside Aqlynt release packages** and their licences. Licence identifiers were read from each package's `package.json` at the versions locked when this file was last updated (0.1.0). Regenerate this list when dependencies change (see "Maintaining this file").

The full licence texts are included in the packaged application: each npm package keeps its `LICENSE` file inside `resources/app.asar` (`node_modules/<package>/`), and Electron ships `LICENSE` and `LICENSES.chromium.html` next to the executable.

## Application runtime

| Component | Version | Licence | Notes |
|---|---|---|---|
| Electron | 45.5.0 | MIT | Application shell. Includes Chromium, Node.js, V8 and their dependencies; their notices are in `LICENSES.chromium.html` distributed with the app. |
| electron-updater | 6.8.11 | MIT | Update download and verification. |
| @agentclientprotocol/sdk | 2.12.0 | Apache-2.0 | Agent Client Protocol client. |
| @modelcontextprotocol/server | 2.4.0 | Apache-2.0 | Model Context Protocol server. |
| @modelcontextprotocol/core | 2.4.0 | Apache-2.0 | MCP core (dependency of the server package). |
| @anthropic-ai/sdk | 1.14.0 | Apache-2.0 | Anthropic API client. |
| zod | 4.6.7 | MIT | Schema validation. |
| yaml | 2.9.1 | ISC | YAML parsing (skill frontmatter). |
| cross-spawn | 8.0.0 | MIT | Cross-platform process spawning without a shell. |

### Transitive runtime dependencies

| Component | Licence |
|---|---|
| @opentelemetry/api | Apache-2.0 |
| standardwebhooks, @stablelib/base64, json-schema-to-ts, @babel/runtime, ts-algebra | MIT |
| path-key, shebang-command, shebang-regex | MIT |
| builder-util-runtime, fs-extra, jsonfile, universalify, js-yaml, lazy-val, lodash.escaperegexp, lodash.isequal, tiny-typed-emitter, debug, ms | MIT |
| semver | ISC |
| graceful-fs, sax | BlueOak-1.0.0 |
| argparse | Python-2.0 |
| fast-sha256 | Unlicense |

## User interface (bundled into the renderer)

| Component | Version | Licence |
|---|---|---|
| React | 19.3.1 | MIT |
| React DOM | 19.3.1 | MIT |
| Geist (via @fontsource-variable/geist) | 5.3.0 | OFL-1.1 |
| JetBrains Mono (via @fontsource-variable/jetbrains-mono) | 5.3.0 | OFL-1.1 |

The two typefaces are bundled as WOFF2 files under the SIL Open Font License 1.1, which permits embedding them in software. The licence and copyright notices are carried in each font file's metadata and in the packages' `LICENSE` files.

## Build-time only (not distributed)

electron-builder, electron-vite, Vite, TypeScript, Vitest, @vitejs/plugin-react and their dependencies are used to build and test Aqlynt and are not included in release packages.

## Components that are NOT bundled

Aqlynt deliberately does **not** ship third-party executables. The following are optional, installed separately by the user — or by Aqlynt's integration manager **only after explicit approval** — and are governed by their own licences and terms of service, which the user accepts directly with their vendors:

- External coding-agent CLIs and ACP adapters (for example Claude Agent, Codex, Gemini CLI, Goose, OpenCode).
- Language servers, debuggers and profilers.
- Test runners, build systems and static analysers.
- Git, Docker, database tooling, security scanners and binary-analysis tools.
- Model provider services (Anthropic, OpenAI, Google and others), which are accessed over their APIs under the user's own accounts.

Before Aqlynt offers an automated install for any integration, its catalog entry must record the integration's homepage and licence, and redistribution terms and authentication requirements must have been reviewed.

## Maintaining this file

List the production dependency closure with versions and licences, and flag anything that is not on the permissive allow-list:

```bash
node scripts/list-licenses.mjs          # table
node scripts/list-licenses.mjs --json   # machine-readable
```

The script exits with code 1 when a dependency has a missing or non-permissive licence identifier (anything other than MIT, ISC, BSD, Apache-2.0, BlueOak-1.0.0, Unlicense, Python-2.0, CC0-1.0). Such dependencies must be reviewed before they are added, and this file updated.
