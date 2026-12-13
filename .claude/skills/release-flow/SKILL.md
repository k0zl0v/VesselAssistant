---
name: release-flow
description: Use when bumping the project version, tagging a release, working on .github/workflows/release.yml, src-tauri/tauri.conf.json bundle config, or distributing built binaries. Triggers on edits to package.json (version field), src-tauri/Cargo.toml, src-tauri/tauri.conf.json, or .github/workflows/**.
---

# Release flow

Production releases are produced by GitHub Actions on tag push. The workflow at `.github/workflows/release.yml` has three jobs: `create-release` checks that the tag equals the version in the three files and that `CHANGELOG.md` has a `## [X.Y.Z]` section, then creates a draft release; `build` runs `npm test`, `cargo test --manifest-path src-tauri/Cargo.toml` and `npm run typecheck` before `tauri build` on **macOS arm64** (`macos-15`), **Windows x64** (`windows-2022`) and **Windows x64 offline** (`windows-2022`, `--config src-tauri/tauri.windows-offline.conf.json --bundles nsis`), uploading into the draft; `publish` waits for every build, uploads `SHA256SUMS`, builds `latest.json` with `scripts/updater-manifest.mjs` (every update package's `.sig` verified against `plugins.updater.pubkey`), writes the notes (the CHANGELOG section + `docs/release-notes-tester.md`) and **publishes** the release. Before `tauri-action` (v1.0.0, pinned by SHA) each build runs `scripts/ci-signing.mjs`: code signing happens only when its secrets exist (ADR-0016). Each build first fails on a migration with CRLF (ADR-0014). The `cargo test` step is the only place the Rust layer (migrations, `execute_batch` atomicity — `src-tauri/tests/`) is checked on `macos-15`; it doesn't touch the macOS-webview gap (`docs/adr/0003-test-pyramid-and-ipc-bridge.md`), which stays a manual `npm run tauri dev` check before release.

## Versions live in three files — keep them aligned

| File | Field |
|---|---|
| `package.json` | `"version": "X.Y.Z"` |
| `src-tauri/Cargo.toml` | `version = "X.Y.Z"` (under `[package]`) |
| `src-tauri/tauri.conf.json` | `"version": "X.Y.Z"` |

Bump them together. Mismatch isn't fatal but produces confusing artifact filenames (Tauri uses tauri.conf.json's version for the `.dmg`/`.msi` filename, package.json drives `npm version`-aware tooling, Cargo.toml feeds `Cargo.lock`).

## Tag format — strictly `vX.Y.Z`

The workflow trigger filter is:

```yaml
on:
  push:
    tags:
      - 'v*.*.*'
```

A tag named `0.1.0` (no `v`) **silently does nothing** — there's no warning in the GitHub UI; Actions just stays empty. This was a real incident (commit `884599f` and tag-rename rescue). Always:

```bash
git tag v0.1.0
git push origin v0.1.0
```

If you accidentally pushed a tag without `v`:

```bash
git tag v0.1.0 0.1.0           # create v-prefixed on same commit
git push origin v0.1.0          # this triggers the workflow
git tag -d 0.1.0                # delete locally
git push origin :refs/tags/0.1.0  # delete on remote
```

## Full release procedure

```bash
# 1. Bump versions in 3 files.
# 2. Move the Unreleased notes of CHANGELOG.md into "## [X.Y.Z] - YYYY-MM-DD" (Keep a Changelog).
# 3. Commit, push main (after npm run verify), then tag the green commit:
git commit -am "chore: release v0.2.1"
git push origin HEAD:main
git tag v0.2.1
git push origin v0.2.1

# 4. Watch https://github.com/k0zl0v/VesselAssistant/actions — create-release, three builds, publish.
# 5. The release is published by the workflow. Download the assets and check them:
gh release download v0.2.1 -R k0zl0v/VesselAssistant -D /tmp/va && (cd /tmp/va && shasum -a 256 -c SHA256SUMS)
```

## What the workflow produces

Names come from `releaseAssetNamePattern` (tauri-action v1; it was `assetNamePattern` in v0.6): `[name]_[version]_[platform]_[arch][setup][ext]`. Each update package (`.app.tar.gz`, `-setup.exe`, `.msi`) comes with its `.sig`.

| Platform | Files |
|---|---|
| macOS arm64 (`macos-15`) | `VesselAssistant_X.Y.Z_darwin_aarch64.dmg`, `VesselAssistant_X.Y.Z_darwin_aarch64.app.tar.gz` |
| Windows x64 (`windows-2022`) | `VesselAssistant_X.Y.Z_windows_x64-setup.exe` (NSIS, `installMode: currentUser`, no admin), `VesselAssistant_X.Y.Z_windows_x64.msi` (per-machine) |
| Windows x64 offline (`windows-2022`) | `VesselAssistant_X.Y.Z_windows_x64-offline-setup.exe` (NSIS with the WebView2 runtime, ~300 MB) |
| `publish` | `SHA256SUMS`, `latest.json` |

`latest.json` keys: `darwin-aarch64(-app)`, `windows-x86_64(-nsis)` → `-setup.exe`, `windows-x86_64-msi` → `.msi`. The offline installer has no update packages (`createUpdaterArtifacts: false` in `tauri.windows-offline.conf.json`). The app reads `https://github.com/k0zl0v/VesselAssistant/releases/latest/download/latest.json` — a **published** release only.

## Codesigning — on when the secrets exist

`scripts/ci-signing.mjs` exports a signing variable to `$GITHUB_ENV` only when its whole set is present; without secrets the bundles are unsigned, exactly as v0.2.0; half a set fails the build (ADR-0016).

| Platform | Secrets | What runs |
|---|---|---|
| macOS | `APPLE_CERTIFICATE` (.p12 base64), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`; notarisation `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_P8` (.p8 text) | Tauri signs, notarises, staples; then `codesign --verify`, `spctl -a -t install`, `xcrun stapler validate` |
| Windows | `ES_USERNAME`, `ES_PASSWORD`, `ES_CREDENTIAL_ID`, `ES_TOTP_SECRET` (SSL.com eSigner, IV/OV cloud key) | CodeSignTool download; extra `--config` with `signCommand` → `scripts/sign-windows.ps1 %1`; then `signtool verify /pa /v` |
| updater | `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (set) | signs update packages; a tag or dry run without it fails |

None of these secrets exists yet except the updater pair: the owner buys the certificates (`docs/DISTRIBUTION.md`, «Подпись» — step by step). The license is PolyForm Strict 1.0.0 (not OSI), so SignPath Foundation and Certum Open Source signing are not available. The installers show `LICENSE` (`bundle.licenseFile`).

The updater key: `~/.tauri/vesselassistant-updater.key` on the owner's Mac, password in the Keychain (`vesselassistant-updater` / `signing`). Losing it ends updates for every installed copy.

## Cross-compilation: NOT possible from macOS to Windows

Tauri uses platform-native bundlers:
- macOS: `bundle_dmg.sh` + `codesign`
- Windows: WiX 3 (.msi) + NSIS (.exe)

These don't run on macOS. The only realistic path to a Windows build is:
1. **GitHub Actions** (current setup — recommended).
2. A Windows VM on Mac (UTM + Win 11 ARM, ~10 GB) running `npm run tauri build`.
3. A real Windows machine.

## Local build for development

`npm run tauri build` on the developer's Mac produces `.app` + `.dmg` for the local platform only. Since `createUpdaterArtifacts: true` it needs the updater key (`TAURI_SIGNING_PRIVATE_KEY=<path or text>` + `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) or `--config '{"bundle":{"createUpdaterArtifacts":false}}'`. On the owner's Mac (rustc 1.95, ld-27106) a release build fails in `sqlx-macros` with «mis-aligned LINKEDIT string pool» — `strip` breaks the proc-macro dylib; `CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_STRIP=false` fixes it. `bash scripts/updater-e2e.sh` checks a local update 0.0.1 → 0.0.2 end to end (macOS).

```
src-tauri/target/release/bundle/dmg/VesselAssistant_X.Y.Z_aarch64.dmg
src-tauri/target/release/bundle/macos/VesselAssistant.app
```

Useful for personal testing — just remember the user's Mac determines the architecture (Apple Silicon vs Intel).

## Manual workflow run

`workflow_dispatch` is enabled — go to **Actions → Release → Run workflow** in GitHub UI. This triggers a build but does NOT publish a release; artifacts appear in the workflow run's "Artifacts" section. Use this to smoke-test the workflow without bumping version. With **`dry-run-release`** checked the run creates a draft of a non-existent tag `dry-run-<run id>`, uploads every bundle, builds and verifies `latest.json`, then the `dry-run-cleanup` job deletes the draft — the full release path, signing included, with nothing published.

## WebView2 on Windows

`src-tauri/tauri.conf.json` has:

```json
"bundle": {
  "windows": {
    "webviewInstallMode": {
      "type": "downloadBootstrapper",
      "silent": true
    }
  }
}
```

`downloadBootstrapper` keeps the .msi small (~7 MB) and downloads WebView2 at install time on machines that don't have it (older Windows 10 builds). Windows 11 ships WebView2 by default. Alternatives:
- `embedBootstrapper` — same bootstrapper but embedded (+~1.8 MB). It still downloads the runtime, so it **needs internet** too.
- `offlineInstaller` — full WebView2 runtime embedded (+~127 MB), works on totally offline machines. Use it for ships and USB delivery. Every release carries it as `-offline-setup.exe`, built from `src-tauri/tauri.windows-offline.conf.json`.
- `skip` — assume present; will silently fail to start if not.

## Database migration on upgrade

When users install a newer .dmg/.msi over an older version, the SQLite DB at:
- macOS: `~/Library/Application Support/io.github.k0zl0v.vesselassistant/vessel_assistant.db`
- Windows: `%APPDATA%\io.github.k0zl0v.vesselassistant\vessel_assistant.db` (Roaming: `tauri-plugin-sql` uses `app_config_dir()`, `wrapper.rs:89-102` in 2.7.0, unchanged since 2.4.0 — ADR 0008)

The identifier was `com.vesselassistant.app` up to v0.1.0. `src-tauri/src/legacy.rs` copies an old install (database, `backups/`, logs) into the new folders on the first start when the new folder has no database; the old folders stay (ADR-0014). Never change `identifier` or `bundle.windows.wix.upgradeCode` again without the same kind of copy. The demo sandbox is `vessel_assistant_demo.db` in the same folder.

is **preserved**. The .app/.exe replace touches only the application bundle, not user data.

`tauri-plugin-sql` runs migrations idempotently: it checks `_sqlx_migrations` table and applies anything missing. It also compares each applied row's `checksum` with SHA-384 of the migration text and refuses to open the database on a mismatch — never edit an applied migration file, not even its line endings. A stack upgrade (Tauri / plugin-sql / sqlx) must keep `src-tauri/tests/upgrade.rs` green, which opens database files written by the old stack (`src-tauri/tests/fixtures/`). Adding a new migration is safe — existing data is preserved unless the migration explicitly drops/alters columns.

⚠ Encourage users to **Tools → Backup & restore → Export backup** before any major upgrade. JSON envelope is portable and trivially restorable via Import.

## Common pitfalls

- **Tag without `v` prefix** — workflow doesn't trigger. Re-tag with `v` and force-delete the old.
- **Tag ≠ versions or no CHANGELOG section** — `create-release` fails before any build; nothing is published.
- **A CRLF migration** — the build fails on it. `.gitattributes` keeps `*.sql` LF; never commit a migration with CRLF (checksums, ADR-0014).
- **Forgetting to bump all three version files** — produces artifacts named `0.1.0` while UI shows `0.1.1`.
- **Pushing main without the tag** — main lands on GitHub but the tag stays local. The workflow runs on tag push, not commit push to main.
- **Editing the workflow file then trying `workflow_dispatch` from main** — workflow_dispatch always uses the version on the chosen ref. If you need to test changes, push to a branch and run dispatch from that branch.
- **Wrong signing secrets** — a half-filled set fails `ci-signing.mjs` with the missing names; a wrong value fails inside `tauri-action` or the verify step. Always test new secrets with a `dry-run-release` run first, not with a tag push.
- **A draft is not an update** — testers' apps read `releases/latest`; a release left as draft announces nothing.
- **Cargo.lock changes** in PR — don't ignore them. Lock changes when dependencies updated; reviewing the diff catches accidental version bumps.
