# Code signing and notarisation

Release builds should be signed on Windows and signed **and** notarised on macOS. Unsigned builds still work, but users see OS trust warnings, Windows cannot verify the update publisher, and macOS cannot install updates in place. The release workflow builds unsigned artifacts when credentials are absent and emits a warning annotation.

Signing credentials are provided **only** through GitHub Actions secrets (and, for Azure, repository variables). They are never committed. The workflow maps each secret to a temporary variable and exports it to the packaging step only when it is non-empty, because electron-builder treats an empty value as "set".

## Windows

Choose one method.

### Option A — Azure Trusted Signing (recommended for new setups)

| Kind | Name | Value |
|---|---|---|
| Secret | `AZURE_TENANT_ID` | Microsoft Entra tenant of the signing identity |
| Secret | `AZURE_CLIENT_ID` | App registration (service principal) with the *Trusted Signing Certificate Profile Signer* role |
| Secret | `AZURE_CLIENT_SECRET` | Client secret of that app registration |
| Variable | `AZURE_SIGN_ENDPOINT` | Account endpoint, e.g. `https://weu.codesigning.azure.net` |
| Variable | `AZURE_SIGN_ACCOUNT` | Trusted Signing account name |
| Variable | `AZURE_SIGN_PROFILE` | Certificate profile name |
| Variable | `AZURE_SIGN_PUBLISHER` | Publisher name exactly as in the certificate subject (used for update signature verification) |

The workflow passes these to electron-builder as `-c.win.azureSignOptions.*`; electron-builder installs the TrustedSigning PowerShell module on the runner and signs every executable.

### Option B — Authenticode certificate (.pfx)

| Secret | Value |
|---|---|
| `WIN_CSC_LINK` | Base64 of the `.pfx` (or `CSC_LINK` if the same file is used for all platforms) |
| `WIN_CSC_KEY_PASSWORD` | Its password |

EV certificates stored on hardware tokens cannot be used on hosted runners; use Azure Trusted Signing or a self-hosted runner instead.

`win.verifyUpdateCodeSignature` is enabled, so once releases are signed, electron-updater refuses updates whose publisher does not match the installed application's publisher.

## macOS

| Secret | Value |
|---|---|
| `CSC_LINK` | Base64 of the **Developer ID Application** certificate exported as `.p12` |
| `CSC_KEY_PASSWORD` | Its password |
| `APPLE_API_KEY_BASE64` | Base64 of the App Store Connect API key file `AuthKey_XXXXXXXXXX.p8` |
| `APPLE_API_KEY_ID` | The key ID |
| `APPLE_API_ISSUER` | The issuer ID |

The workflow decodes the `.p8` into the runner's temp directory (mode 600), exports `APPLE_API_KEY` as its path, and deletes it after packaging. electron-builder notarises automatically when `APPLE_API_KEY`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` are present. The API-key method is preferred over Apple ID + app-specific password.

Hardened runtime is enabled with minimal entitlements (`build/entitlements.mac.plist`: JIT only). If a future feature needs another entitlement, add it with a comment explaining why.

Without a certificate the workflow sets `CSC_IDENTITY_AUTO_DISCOVERY=false`; the `resetAdHocDarwinSignature` fuse option re-applies an ad-hoc signature so unsigned Apple Silicon builds still launch.

## Linux

AppImage, DEB and RPM artifacts are not signed by electron-builder. Integrity is provided by `SHA256SUMS.txt` and by electron-updater's SHA-512 verification for AppImage updates. When Aqlynt is published to distribution repositories (APT/RPM repos, Flathub), repository metadata will be signed with a project GPG key managed outside CI; this is planned (see [roadmap](../roadmap.md)).

## Local signed builds

Export the variables listed in `.env.example` in your shell (never commit them), then run `npm run dist:win` or `npm run dist:mac`. To force an unsigned local macOS build, set `CSC_IDENTITY_AUTO_DISCOVERY=false`.

## Rotating credentials

Replace the secret values in the repository settings. Old signatures remain valid; Windows update verification compares the publisher *name*, so keep the same subject when renewing a certificate.
