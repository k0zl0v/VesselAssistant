# 0016. Code signing on demand and the auto-updater

- Status: accepted
- Date: 2026-12-14
- Amends: [0004](./0004-webview-security-surface.md) — the webview gains `updater:allow-check` and `updater:allow-download-and-install`, nothing else of the plugin.

## Контекст

PROJ-0021/09 of the vault project: once more than one tester runs the app, an unsigned build costs each of them the Gatekeeper and SmartScreen bypass, and Windows 11 with Smart App Control does not start it at all. Every new version also has to reach every tester by hand.

Constraints of the owner (13.12.2026): no money is spent and no account is opened by an agent. The project has no company; the licence is PolyForm Strict 1.0.0, not OSI, so SignPath Foundation and Certum Open Source Code Signing are not available. Microsoft Artifact Signing serves private individuals only in the USA and Canada (Research/07). v0.2.0 is in a tester's hands and is not re-released.

## Решение

1. **Signing runs only when its secrets exist.** `scripts/ci-signing.mjs` runs before `tauri-action` in every build of `release.yml`. An absent GitHub secret is an empty string; the script exports a variable to `$GITHUB_ENV` only when its whole set is present, so Tauri never sees an empty `APPLE_CERTIFICATE`. No secrets — no variable, no extra `--config`: the bundles are the unsigned bundles of v0.2.0. Half a set (a typo in a name) fails the build with the missing names.
2. **macOS: Developer ID Application + notarisation with an App Store Connect API key.** Secrets `APPLE_CERTIFICATE` (`.p12`, base64), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`; `APPLE_API_ISSUER`, `APPLE_API_KEY` and `APPLE_API_KEY_P8` (the `.p8` text). The script writes the `.p8` to `$RUNNER_TEMP` and exports `APPLE_API_KEY_PATH`; Tauri signs, notarises and staples. After the build, `codesign --verify --deep --strict`, `spctl -a -vvv -t install`, `xcrun stapler validate` and `spctl -t open` on the DMG run when signing is on.
3. **Windows: an IV (individual) or OV code signing certificate with a cloud key, SSL.com eSigner**, through `bundle.windows.signCommand`. The four secrets `ES_USERNAME`, `ES_PASSWORD`, `ES_CREDENTIAL_ID`, `ES_TOTP_SECRET` make the script write `tauri.windows-sign.conf.json` (signCommand `pwsh -File scripts/sign-windows.ps1 %1`) and pass it as an extra `--config`; a step downloads CodeSignTool. Tauri calls the command for the app exe, the NSIS installer and uninstaller and the MSI; eSigner timestamps the signature. `signtool verify /pa /v` checks the exe and the installers afterwards. Hardware tokens cannot sit in a GitHub runner, and since June 2023 a code signing key lives only in an HSM or a cloud service; eSigner is the cloud service that issues to private individuals outside the USA and Canada and has a CLI for CI.
4. **Auto-update with `tauri-plugin-updater` 2.14 and its own minisign key**, separate from code signing. `plugins.updater.pubkey` carries the public key (key id `D44EFA72AA062047`), the endpoint is `https://github.com/k0zl0v/VesselAssistant/releases/latest/download/latest.json` — the latest **published** release; `bundle.createUpdaterArtifacts: true` makes `tauri build` sign `.app.tar.gz`, `-setup.exe` and `.msi` with `TAURI_SIGNING_PRIVATE_KEY`/`_PASSWORD`. The Windows offline installer carries no update packages (`tauri.windows-offline.conf.json`); an offline install updates with the online NSIS installer, its WebView2 is already there. Windows installs in `passive` mode.
5. **`latest.json` is built once, in `publish`**, by `scripts/updater-manifest.mjs` from all assets of the draft: every `.sig` is verified against the public key of `tauri.conf.json` (Ed25519 over BLAKE2b-512, key id, trusted comment) before the manifest names it, and each platform needs exactly one signed bundle. Keys: `darwin-aarch64-app`/`darwin-aarch64`, `windows-x86_64-nsis`/`windows-x86_64`, `windows-x86_64-msi` — the plugin reads the installer-specific key first, so an MSI install stays per-machine and an NSIS install per-user. `tauri-action` builds with `uploadUpdaterJson: false`.
6. **`tauri-action` v1.0.0**, pinned by SHA; the input is `releaseAssetNamePattern`. A manual run with `dry-run-release` builds into a draft of a tag that does not exist (`dry-run-<run id>`), runs SHA256SUMS and the manifest, then deletes the draft.
7. **UI.** The start-up check (once per launch, after sign-in) shows a one-line notice only when a newer version is published. «О программе» → «Обновления» checks on request, shows the version, the installed version and the notes, installs with progress and restarts (`restart_app`; Windows: the installer restarts the app). No connection, a 404 of `latest.json` and a platform missing from it are calm states with the advice to install from a USB stick; only a real fault (a signature that does not verify) shows the error panel (`src/services/UpdateService.ts`).

## Альтернативы

1. **Buy the certificates now.** Excluded by the owner; the workflow is ready for them instead.
2. **SignPath Foundation or Certum Open Source.** Free or cheap, but only for OSI-licensed code; the licence is PolyForm Strict. Rejected while the licence stays.
3. **Microsoft Artifact Signing.** $9.99 a month, but individuals only in the USA and Canada. Rejected for this owner; it becomes the first choice for a company in the USA, Canada, the EU or the UK.
4. **A `.pfx` file in a secret and `certificateThumbprint`.** Public CAs no longer issue exportable code signing keys (June 2023). Rejected.
5. **A token-based certificate (Certum SimplySign desktop, a USB key).** Needs a person or the token at each signing; does not run in a hosted runner. Rejected for CI.
6. **`tauri-action` writes `latest.json` (`uploadUpdaterJson: true`).** Each of the parallel builds downloads, merges and re-uploads the file: two builds finishing together lose a platform; the offline build would compete for `windows-x86_64`. It also checks no signature. Rejected.
7. **Update checks without a dedicated key (code signature only).** Not offered by `tauri-plugin-updater`, and without a purchase there is no code signature. Rejected.
8. **A silent automatic install at start.** On a ship the operator decides when the app restarts; the database migration takes a snapshot first (P2-4). Rejected: the notice and the button install only on request.
9. **`tauri-plugin-process` for the restart.** A plugin and a capability for one call; `AppHandle::restart` in a one-line command does the same. Rejected.

## Последствия

- Losing the updater private key or its password ends updates for every installed copy: a new key needs a manual reinstall by every tester. The key lives in `~/.tauri/vesselassistant-updater.key` (mode 600) on the owner's Mac, the password in the macOS Keychain (`vesselassistant-updater` / `signing`), both in the GitHub secrets; a second copy outside GitHub is the owner's step (`docs/DISTRIBUTION.md`, «Ключ обновлений»).
- v0.2.0 has no updater: its testers install v0.3.0 by hand once; updates work from v0.3.0 on, and only after a release is **published** (a draft is not `releases/latest`).
- A local `npm run tauri build` now needs `TAURI_SIGNING_PRIVATE_KEY` (path or text) and its password, or `--config '{"bundle":{"createUpdaterArtifacts":false}}'`. CI's `windows-smoke` builds with `--no-bundle` and is unaffected.
- `scripts/updater-e2e.sh` (macOS) updates a local 0.0.1 build to 0.0.2 through `latest.json` on 127.0.0.1 and refuses a package whose signature does not verify. It uses a throwaway key, the identifier `…updatee2e` and the `update-selftest` Cargo feature (`src-tauri/src/update_selftest.rs`), which no workflow builds (`updater-config.test.ts`). Windows is not covered by it.
- Each eSigner signature counts against the eSigner plan: one Windows build signs four files (app exe, NSIS installer and uninstaller, MSI), the offline build two or three more.
