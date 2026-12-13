# Architecture Decision Records

MADR short form: every record carries exactly four sections — **Контекст**, **Решение**, **Альтернативы**, **Последствия**. Numbering `0001`, `0002`, ... — append-only, a superseded record keeps its number and gets a `superseded_by` pointer instead of being renumbered or deleted.

No ADR convention existed in this repository before `Plans/01` (У13). Records below cover the decisions taken while building the testing foundation (`feature/testing-foundation`); earlier MVP decisions are not backfilled.

| # | Title | Decides |
|---|---|---|
| [0001](./0001-operator-identity-app-session.md) | Operator identity via `app_session` | Why a single persistent row + SQL triggers, not a TEMP table, a per-call bind parameter, or full password/server auth |
| [0002](./0002-atomic-writes-execute-batch.md) | Atomic multi-table writes via `execute_batch` | Why a generic Rust batch primitive over the plugin's own connection pool, not a domain-specific Rust command or a second pool |
| [0003](./0003-test-pyramid-and-ipc-bridge.md) | Test pyramid and the hand-written IPC bridge | Why not `mockIPC`, why `tauri-driver` for Windows-smoke, why a real XLSX fixture, the macOS webview gap |
| [0004](./0004-webview-security-surface.md) | Webview security surface | Why a strict CSP, no static fs scope for user files (plugin-dialog grants the picked path), opener reduced to reveal-item-in-dir |
| [0005](./0005-display-theme-scale-print.md) | Display theme, UI scale and print | Why `data-theme`/`data-scale` + CSS `zoom` + `localStorage`, not native WebView zoom, scaled tokens or SQLite; print in the day palette via `@media screen` themes; the token contrast test |
| [0006](./0006-restore-keeps-the-audit-log.md) | Restore keeps the audit log of the snapshot | Why the restore batch drops and recreates the audit triggers, not an `app_session` flag, nor `audit_log` first |
| [0007](./0007-storno-and-corrections.md) | Storno and corrections with a reason | Why a storno removes rows in LIFO-stack order and lets the immutable audit log keep the old values, not a `reversed` status, a negative compensating discharge or a LIFO replay of later discharges |
| [0008](./0008-stack-upgrade-keeps-user-databases.md) | Upgrading Tauri, tauri-plugin-sql and sqlx keeps user databases | Why the RUSTSEC-2026-0459 fix goes through tauri 2.13 / plugin-sql 2.7 / sqlx 0.9, not a `[patch]` or system SQLite; the JS `~` minor pins; old-stack database fixtures as the compatibility gate |
| [0009](./0009-pdf-in-the-webview.md) | PDF in the webview, document language, local time | Why pdf-lib + fontkit with an embedded IBM Plex inside the strict CSP, not `window.print()`, jsPDF, Rust `printpdf` or a fetched font; one read model for XLSX and PDF; RU/EN at export; «Generated» in local time |
| [0010](./0010-safe-input-on-watch.md) | Safe input on watch | Why one text numeric/time field (`NumericInput`, `TimeInput`) instead of `type="number"`/`type="time"` or an input mask; the discard guard in `Dialog`; `cargoes.is_wheat` instead of the name; the watch handover from `audit_log` instead of a session table |
| [0011](./0011-operations-shifting-and-voyage-file.md) | Loading and shifting as operations; the voyage project file | Why a loading operation rides with each lot, why shifting writes `shift_allocations` and not a discharge, why the voyage file matches reference rows and refuses a voyage the database already has |
| [0012](./0012-role-pin.md) | Local PIN for the supervisor and administrator roles | Why one PBKDF2-hashed PIN per name and role in `role_pins`, trust kept in memory per run and checked in the service layer, a 5-attempt / 60 s lockout in the database, PIN hashes in backups; not a user table, a shared role PIN, a flag in `app_session` or a fast hash. Amends 0001 |
| [0013](./0013-reference-lifecycle-and-shifting-storno.md) | Deactivating reference records; storno of a shifting; the shifted Load Plan column | Why an `active` flag plus deletion only of unused rows, not soft delete or a cascade; why a shifting is reversed last-first; why the Load Plan gets a last «Shifted ±» column; reference edits in the voyage audit export; the hold and its SF in one batch. Amends 0011 |
| [0014](./0014-demo-build.md) | The demo build: identifier, demo sandbox, LF migrations, diagnostics | Why `io.github.k0zl0v.vesselassistant` with a copy (never a move) of the old install, a second SQLite file for the demo instead of demo rows in the working database, `*.sql eol=lf` instead of two checksum sets, and a host-side diagnostics ZIP with its own save dialog. Amends 0008 and 0004 |
| [0015](./0015-bdd-tdd-mutation-testing.md) | BDD naming, red-first TDD and mutation testing | Why Given/When/Then titles tied to the traceability table by a gate instead of Cucumber, StrykerJS and cargo-mutants with per-module floors instead of coverage or one global threshold, mutation of the pushed diff in CI. Amends 0003 |
| [0016](./0016-signing-and-auto-update.md) | Code signing on demand and the auto-updater | Why signing runs only on a complete set of secrets (unsigned otherwise), SSL.com eSigner IV/OV for Windows instead of Artifact Signing, SignPath, Certum or a `.pfx`; why `tauri-plugin-updater` with its own minisign key and a `latest.json` built once in `publish` with every signature verified, instead of tauri-action's racing manifest; install only on request. Amends 0004 |
| [0017](./0017-downgrade-guard.md) | An older build refuses a database a newer build has migrated | Why a read-only `db_schema_check` before `Database.load` and a translated refusal, not sqlx's raw error, `ignore_missing`, a stop in `premigrate` or an installer-only downgrade ban. Amends 0014 |

## Writing a new ADR

1. Next free number = highest existing + 1 (own series, not shared with `Tasks/`/`Research/` numbering in the vault).
2. Four sections, in this order, nothing else mandatory. Keep each section to what a future reader needs to not repeat the decision process — link to the code, not to a chat log.
3. Name every rejected alternative explicitly in **Альтернативы** — "we considered other options" without naming them is not an ADR.
4. A decision reversed later gets a **new** record with `superseded_by`/`supersedes` cross-links, not an edit of the old one.
