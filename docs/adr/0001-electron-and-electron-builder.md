# ADR-0001: Electron with electron-builder and electron-updater

- Status: Accepted
- Date: 2026-11-29

## Context

Aqlynt must ship as an installable desktop application on Windows (x64, ARM64), macOS (Apple Silicon, Intel) and Linux (x64 first), launching on Windows first but with platform abstractions from day one. Users must not need Node.js, Python or developer tooling to install it. The application spawns external processes (ACP agents, toolchains), hosts a local MCP endpoint, stores credentials in OS facilities, and needs signed installers and a controlled update path with stable and beta channels.

Options considered: Electron; Tauri (Rust core, system webview); a native toolkit; GPUI-based rendering (as used by Eleven).

## Decision

Use **Electron** (currently 45.x) for the shell, **electron-vite** for bundling main, preload and renderer, **electron-builder** for packaging and **electron-updater** for updates.

## Rationale

- One Chromium version on every platform gives consistent rendering, CSP and sandbox behaviour; system webviews differ in capabilities and update cadence.
- Electron embeds Node, which the ACP and MCP TypeScript SDKs, and the official Anthropic SDK, target directly — no second language runtime.
- electron-builder produces every required format (NSIS, MSI, portable, DMG, ZIP, AppImage, DEB, RPM), handles Authenticode, Azure Trusted Signing, Developer ID signing and notarisation, flips Electron fuses, and generates update metadata consumed by electron-updater.
- `safeStorage` provides OS-backed credential encryption without native add-ons ([ADR-0003](0003-os-credential-storage-via-safestorage.md)).

## Consequences

- Larger installers and memory footprint than a system-webview approach. Accepted: the workload (agents, indexing) dominates resource use.
- Chromium security updates arrive through Electron releases; we must track Electron's supported-version window and release promptly (Dependabot groups the Electron toolchain).
- Hardening is our responsibility: sandboxed renderer, context isolation, strict CSP, custom protocol, navigation blocking, and fuses (`enableNodeOptionsEnvironmentVariable` and `enableNodeCliInspectArguments` off; cookie encryption, ASAR integrity and `onlyLoadAppFromAsar` on). `runAsNode` stays enabled for the MCP stdio relay — see [ADR-0004](0004-mcp-stdio-bridge-script.md).
- Platform minimums follow Electron 45: Windows 10+, macOS 13+, current mainstream Linux distributions.
