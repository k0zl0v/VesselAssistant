---
name: release-flow
description: Use when bumping the project version, tagging a release, working on .github/workflows/release.yml, src-tauri/tauri.conf.json bundle config, or distributing built binaries. Triggers on edits to package.json (version field), src-tauri/Cargo.toml, src-tauri/tauri.conf.json, or .github/workflows/**.
---

# Release flow

Production releases are produced by GitHub Actions on tag push. The workflow at `.github/workflows/release.yml` has three jobs: `create-release` checks that the tag equals the version in the three files and that `CHANGELOG.md` has a `## [X.Y.Z]` section, then creates a draft release; `build` runs `npm test`, `cargo test --manifest-path src-tauri/Cargo.toml` and `npm run typecheck` before `tauri build` on **macOS arm64** (`macos-15`), **Windows x64** (`windows-2022`) and **Windows x64 offline** (`windows-2022`, `--config src-tauri/tauri.windows-offline.conf.json --bundles nsis`), uploading into the draft; `publish` waits for every build, uploads `SHA256SUMS`, writes the notes (the CHANGELOG section + `docs/release-notes-tester.md`) and **publishes** the release. Each build first fails on a migration with CRLF (ADR-0014). The `cargo test` step is the only place the Rust layer (migrations, `execute_batch` atomicity — `src-tauri/tests/`) is checked on `macos-15`; it doesn't touch the macOS-webview gap (`docs/adr/0003-test-pyramid-and-ipc-bridge.md`), which stays a manual `npm run tauri dev` check before release.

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

Names come from `assetNamePattern` (tauri-action v0.6 input; `releaseAssetNamePattern` in v1): `[name]_[version]_[platform]_[arch][setup][ext]`.

| Platform | Files |
|---|---|
| macOS arm64 (`macos-15`) | `VesselAssistant_X.Y.Z_darwin_aarch64.dmg`, `VesselAssistant_X.Y.Z_darwin_aarch64.app.tar.gz` |
| Windows x64 (`windows-2022`) | `VesselAssistant_X.Y.Z_windows_x64-setup.exe` (NSIS, `installMode: currentUser`, no admin), `VesselAssistant_X.Y.Z_windows_x64.msi` (per-machine) |
| Windows x64 offline (`windows-2022`) | `VesselAssistant_X.Y.Z_windows_x64-offline-setup.exe` (NSIS with the WebView2 runtime, ~300 MB) |
| `publish` | `SHA256SUMS` |

`.app.tar.gz` is for future auto-update (Tauri updater consumes the signed .sig). Currently no signing — the .sig lives but isn't checked.

## Codesigning — currently OFF

Both macOS and Windows binaries are **unsigned**. Distribution implications:

- **macOS:** Gatekeeper prompts "unidentified developer" on first run. User does right-click → Open OR `xattr -dr com.apple.quarantine /Applications/VesselAssistant.app`. To fix properly: $99/year Apple Developer ID, set `APPLE_CERTIFICATE` / `APPLE_CERTIFICATE_PASSWORD` / `APPLE_SIGNING_IDENTITY` / `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` GitHub secrets and run `tauri-apps/tauri-action` with `includeRelease: true`.
- **Windows:** SmartScreen warns "Windows protected your PC". Click "More info" → "Run anyway". Authenticode signing requires a code-signing cert (~$100-400/year).

For internal/personal distribution, unsigned is fine. For wider distribution, sign both. The license is PolyForm Strict 1.0.0 (not OSI), so SignPath Foundation and Certum Open Source signing are not available — `docs/DISTRIBUTION.md`, «Подпись». The installers show `LICENSE` (`bundle.licenseFile`).

## Cross-compilation: NOT possible from macOS to Windows

Tauri uses platform-native bundlers:
- macOS: `bundle_dmg.sh` + `codesign`
- Windows: WiX 3 (.msi) + NSIS (.exe)

These don't run on macOS. The only realistic path to a Windows build is:
1. **GitHub Actions** (current setup — recommended).
2. A Windows VM on Mac (UTM + Win 11 ARM, ~10 GB) running `npm run tauri build`.
3. A real Windows machine.

## Local build for development

`npm run tauri build` on the developer's Mac produces `.app` + `.dmg` for the local platform only:

```
src-tauri/target/release/bundle/dmg/VesselAssistant_X.Y.Z_aarch64.dmg
src-tauri/target/release/bundle/macos/VesselAssistant.app
```

Useful for personal testing — just remember the user's Mac determines the architecture (Apple Silicon vs Intel).

## Manual workflow run

`workflow_dispatch` is enabled — go to **Actions → Release → Run workflow** in GitHub UI. This triggers a build but does NOT publish a release; artifacts appear in the workflow run's "Artifacts" section. Use this to smoke-test the workflow without bumping version.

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
- **Codesigning failure half-blocking the workflow** — currently we don't sign so this is moot, but if you add signing secrets and they're wrong, builds fail with cryptic errors. Always test secrets via `workflow_dispatch` first, not via tag push.
- **Cargo.lock changes** in PR — don't ignore them. Lock changes when dependencies updated; reviewing the diff catches accidental version bumps.
