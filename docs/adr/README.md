# Architecture decision records

| ADR | Decision |
|---|---|
| [0001](0001-electron-and-electron-builder.md) | Electron with electron-builder and electron-updater |
| [0002](0002-no-native-modules-json-stores.md) | No native Node modules; JSON and JSONL stores |
| [0003](0003-os-credential-storage-via-safestorage.md) | OS credential storage through Electron safeStorage |
| [0004](0004-mcp-stdio-bridge-script.md) | MCP stdio bridge as a dependency-free relay script run by the app binary |
| [0005](0005-acp-for-external-agents-and-separate-provider-layer.md) | ACP for external agents; a separate model-provider layer |
| [0006](0006-append-only-hash-chained-ledger.md) | Append-only, hash-chained execution ledger |
| [0007](0007-checkpoints-git-temp-index-and-snapshots.md) | Checkpoints via Git temporary-index commits, with file snapshots as fallback |
| [0008](0008-provider-agnostic-native-agent-loop.md) | A provider-agnostic native agent loop |
| [0009](0009-routing-without-provider-bias.md) | Routing without built-in provider bias |
| [0010](0010-update-strategy-per-install-kind.md) | Update strategy per install kind, with stable and beta channels |
| [0011](0011-claude-code-cli-runtime.md) | Run the user's Claude Code CLI as an agent runtime, with only AQLYNT's tools |

New ADRs use the next number, the same headings (Context, Decision, Consequences) and status `Proposed` until merged. Superseded ADRs are kept and marked `Superseded by ADR-NNNN`.
