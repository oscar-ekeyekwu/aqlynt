# ADR-0003: OS credential storage through Electron safeStorage

- Status: Accepted
- Date: 2026-11-29

## Context

Aqlynt stores API keys for model providers and may inject credentials into agent processes. Credentials must never be embedded in the renderer, packaged frontend assets or release files, and must use operating-system credential storage.

## Decision

- Encrypt credential values with **Electron `safeStorage`**, which uses DPAPI on Windows, the Keychain on macOS, and libsecret (GNOME Keyring) or KWallet on Linux.
- Store only the encrypted bytes (base64) in `secrets.json` in the user data directory. Provider configuration (`providers.json`) holds no secrets.
- The core accesses credentials through a `SecretStore` over an injected `SecretBackend`; the Electron backend lives in `src/main`.
- **Never fall back to plaintext.** On Linux, when `safeStorage` reports that only the `basic_text` backend is available (no secret service running), Aqlynt reports credential storage as unavailable and refuses to save keys. Users can still use local providers that need no key, or start a secret service.
- Credentials are resolved in the main process only: provider adapters receive keys in memory, and agent processes receive them as environment variables (`credentialEnv`) at spawn time. DTOs sent to the renderer expose `hasCredential: boolean` only.
- The controlled command runner scrubs credential-like environment variables (`*_API_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`, …) from commands it runs for tests, builds and analysis.

## Consequences

- No native module (`keytar`) is needed.
- On macOS, the Keychain item is tied to the app's code signature; unsigned development builds may prompt or use a separate item.
- Encrypted values are not portable between machines or OS users; moving a profile requires re-entering keys. This is intended.
- Headless Linux environments without a secret service cannot store keys; this is documented in [known issues](../distribution/known-issues.md).
