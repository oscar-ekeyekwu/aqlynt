# System requirements

Aqlynt 0.1.x is built on Electron 45. Operating-system support follows Electron 45's platform support.

## Operating systems

| Platform | Versions | Architectures | Notes |
|---|---|---|---|
| Windows | Windows 10 and Windows 11 | x64, ARM64 | Windows is the first launch platform. |
| macOS | macOS 13 (Ventura) and later | Apple Silicon (arm64), Intel (x64) | Separate DMGs per architecture. |
| Linux | Current releases of mainstream distributions still supported by their vendors (for example Ubuntu LTS, Debian stable, Fedora) | x64 | ARM64 Linux builds are planned separately. glibc-based distributions; the prebuilt Electron binaries are built on Ubuntu. |

## Platform support

This is the status of Aqlynt 0.1.0. It's a pre-release with no published release, so no platform is **Supported** yet.

| Platform | Status | What that rests on |
|---|---|---|
| Windows 10 and 11, x64 | **Experimental: launch target** | Type checks, tests, build and the first-launch smoke test pass on Windows 11 x64. Installers are configured but unsigned, and none has been released. |
| Windows 10 and 11, ARM64 | **Experimental** | In the installer configuration. Not yet run on ARM64 hardware. |
| macOS 13 or later, Apple Silicon and Intel | **Experimental** | CI runs the type checks, tests, build and smoke test on macOS. Not yet tried on a Mac outside CI. Builds are unsigned and not notarised. |
| Linux x64 (glibc distributions) | **Experimental** | CI runs the same checks on Ubuntu. Not yet tried on a desktop distribution. AppImage, deb and rpm packages are configured. |
| Linux ARM64 | **Planned** | Not built. |
| 32-bit Windows; Windows 8.1 or earlier; macOS 12 or earlier | **Unsupported** | Not built, or not supported by Electron 45. |

What the statuses mean:

- **Supported:** a published release, tested on the platform, with security fixes.
- **Experimental:** builds and runs, but isn't released or fully tested there. Expect problems.
- **Planned:** on the [roadmap](../roadmap.md), not built.
- **Unsupported:** not built and not planned.

The statuses are kept the same in the README, [install](install.md) and here.

## Hardware

| Resource | Minimum | Recommended |
|---|---|---|
| Memory | 4 GB | 8 GB or more (agents, language servers and builds run alongside Aqlynt) |
| Disk | 500 MB for the application | Additional space for checkpoints and snapshots, which grow with project size and activity |
| Display | 1280 × 720 | 1920 × 1080 or larger |

## Software

Required: none beyond the operating system.

Optional, detected at runtime:

- **Git** — status, diffs, history, Git-based checkpoints, isolated worktrees for parallel agent runs. Without Git, Aqlynt uses file snapshots for checkpoints.
- **A secret service on Linux** (GNOME Keyring, KWallet or another libsecret provider) — required to store provider API keys. Windows and macOS use built-in OS facilities.
- **Coding-agent CLIs / ACP adapters** — to use external agents. Each has its own requirements (often Node.js) and its own account or API key.
- **Language servers, test runners, build tools, analysers** — for code navigation, diagnostics, tests and builds in the languages you use.
- **A model provider** — an API key for a remote provider, or a local OpenAI-compatible server (for example Ollama), to use Aqlynt's native agents.

## Network

Aqlynt works offline for local features (projects, indexing, ledger, knowledge, local tools and local models). Network access is needed for remote model providers, external agents that call their own services, update checks (GitHub over HTTPS), and installing optional integrations.
