# 0014. The demo build: identifier, demo sandbox, LF migrations, diagnostics

- Status: accepted
- Date: 2026-12-13
- Amends: [0008](./0008-stack-upgrade-keeps-user-databases.md) — its consequence «`.gitattributes` for `*.sql` is not set; `eol=lf` would need its own ADR and a checksum migration» is replaced by the decision below. [0004](./0004-webview-security-surface.md) — two host commands are added; neither gives the webview a path to write to.

## Контекст

The first build goes to an outside tester (PROJ-0021/08, Research/07 of the vault project). Four things had to be settled before the first install, because each is expensive to change after it:

1. The identifier `com.vesselassistant.app` names the folders of the database, the automatic copies and the logs. The domain is not ours, and `.app` clashes with the macOS bundle suffix. The owner's own Mac may hold a database under the old folders.
2. The «KAVKAZ IV demo data» button wrote the demo vessel, voyage, lots and their audit rows into the working database: a tester trying the app would mix the demo with real data and could not remove it.
3. The checksum of an applied migration is SHA-384 of the SQL bytes compiled into the binary (ADR-0008). The Windows runner checks out with `core.autocrlf=true`: the MSI of the v0.1.0 draft (built on `windows-latest` from `884599f`) holds the migration SQL with CRLF — measured 13.12.2026 in the extracted `VesselAssistant.exe`: 50 `\r\nCREATE`, 1 `\nCREATE`. A database created by such a build would not open in a macOS build and vice versa.
4. A tester's report without the version, the commit and the logs cannot be tied to a build.

## Решение

1. **Identifier `io.github.k0zl0v.vesselassistant`**, `bundle.windows.wix.upgradeCode` fixed to `de70f15b-2992-4217-bf0a-a0cff574656c`. The host plugin `legacy-identifier` (`src-tauri/src/legacy.rs`) runs after the log plugin and before `premigrate` and `tauri-plugin-sql`. When the new config folder has no `vessel_assistant.db` and the old one has it, it **copies** the database (and its `-wal`) through a `.partial` name, the `backups/` folder, and the old logs into `<logs>/from-com.vesselassistant.app/`, and logs what it copied. The old folders are never changed: a downgrade still finds its data. A failed database copy stops the start (an empty database in the new place would hide the old one for good); a failed backup or log file is logged and skipped. `premigrate` then snapshots the copied database before migrating it.
2. **Demo sandbox.** `tauri-plugin-sql` registers the same migrations for a second file, `vessel_assistant_demo.db`, beside the working one. The mode (`work`/`demo`) is kept per machine in `localStorage` (`src/appMode.ts`); switching it reloads the window, so `getDb`, the session, the auto-backup timer and `execute_batch` all start on the other file (`TauriDb.url`). Automatic copies of the sandbox go to `backups/demo`. From the working database the demo button opens the sandbox; inside the sandbox a banner is always visible and leads back. An empty working database offers the first-run wizard (vessel → holds → cargoes → voyage, `OnboardingService.setUp`, one batch); the language is chosen on the sign-in screen.
3. **Migrations are LF on every checkout**: `.gitattributes` `*.sql text eol=lf`. This changes the checksums only for databases written by a CRLF build, and no CRLF build was ever distributed: the only release, v0.1.0, stayed a draft and was deleted. The release workflow fails on a CRLF migration before building, and `tests/migrations.rs::migrations_are_compiled_with_lf_line_endings` fails a CRLF build in `cargo test`.
4. **About screen and diagnostics.** The host command `app_info` returns the version, the identifier, the platform and the four paths. `collect_diagnostics` opens the native save dialog **in the host** and writes a ZIP there: the summary text from the webview, `_sqlx_migrations`, `PRAGMA integrity_check` run on the plugin's pool, and every file of the log folder. The commit comes from `VITE_GIT_SHA` at build time. «Сообщить о проблеме» copies the summary and shows the address of the `feedback` issue form as text. Logs rotate at 5 MB and keep at most 10 files (`KeepSome(9)` + the active one).

## Альтернативы

1. **Keep `com.vesselassistant.app`.** Free now, but a domain we do not hold and the `.app` suffix stay in every install forever; changing it later means migrating many testers' folders instead of one Mac. Rejected.
2. **Move (rename) the old folders instead of copying.** Saves disk space, but a failure half-way or a downgrade to v0.1.0 loses data. Rejected.
3. **Demo voyage in the working database, deletable later.** Needs a delete path through the immutable audit log (ADR-0007) and still mixes demo rows into backups and exports. Rejected.
4. **Demo sandbox as an in-memory database.** Loses the demo after each restart and cannot be exercised with the real host. Rejected.
5. **Keep CRLF on Windows and ship both checksum sets** (as the upgrade fixtures do). Databases would still not move between Windows and macOS builds — the very thing a backup-free transfer needs. Rejected.
6. **Build the ZIP in the webview with a JS zip library.** The logs live outside the webview fs scope; widening it, or letting the webview name an arbitrary target path for a host write, breaks ADR-0004. Rejected.
7. **Clipboard plugin for «Сообщить о проблеме».** A new plugin and capability for one copy; `navigator.clipboard` plus a selectable text field on refusal is enough. Rejected.

## Последствия

- The first start of v0.2.0 on a machine with a v0.1.0 database copies it; the old folder can be deleted by hand once v0.2.0 works.
- `src/appMode.ts` is the only place that knows the two database URLs and backup folders; a third database would go there.
- A new e2e spec starts with the wizard marked done by the bridge (`vessel-assistant.onboarding`); `e2e/specs/demo-build.spec.ts` removes the mark to test it.
- The `-crlf` upgrade fixtures of ADR-0008 stay as a test of old-stack files; a current build selects the LF ones.
