# 0017. An older build refuses a database a newer build has migrated

- Status: accepted
- Date: 2026-12-14
- Amends: [0014](./0014-demo-build.md) — one more host command before `Database.load`; it reads, never writes.

## Контекст

`tauri-plugin-sql` migrates at the first `Database.load` from the webview, with sqlx's `Migrator`. When an older build opens a database that a newer build has migrated, `_sqlx_migrations` holds versions the older `migrations()` does not carry, and sqlx fails with «migration N was previously applied but is missing». The operator would see «Непредвиденная ошибка» and could not tell that the data is fine and that only the version is old. With the updater (ADR-0016) and testers who reinstall an older installer by hand, this becomes a normal path, not a curiosity. Research/07, U4 (2).

## Решение

1. The host command `db_schema_check(db)` (`src-tauri/src/schema_guard.rs`) accepts only the two URLs the app loads (`sqlite:vessel_assistant.db`, `sqlite:vessel_assistant_demo.db`), opens the file **read-only** and reads the highest successful version of `_sqlx_migrations`. Without a `-wal` file the file is opened as immutable — a read-only connection would otherwise create `-wal` and `-shm` and could not remove them; with a `-wal` (the app did not close cleanly) the WAL is read, so a migration row still in it counts. Reply: `missing` (no file), `known` (at or below this build), `newer` (above it), with `applied` and `known`.
2. `TauriDb.open` calls it before `Database.load` and throws `AppError('db.schema_newer', { db_version, app_version })` on `newer` (`src/services/schemaGuard.ts`). `SessionGate` shows the translated refusal instead of the sign-in form: the database is not migrated, written, copied or snapshotted (`premigrate` copies only an older database), and the app cannot be used on it.

## Альтернативы

1. **Leave it to sqlx's error.** Already refuses and changes nothing, but the text is a programmer's message and `describeError` turns it into «Непредвиденная ошибка». Rejected.
2. **`set_ignore_missing(true)` on the migrator.** The old build would run on a schema it does not know — triggers and constraints of the newer migrations would reject or corrupt its writes. Rejected.
3. **Refuse in the `premigrate` plugin and stop the start.** Before any window exists: the operator sees a crash, not a message. Rejected.
4. **Forbid the downgrade in the installers (`wix.allowDowngrades: false`, an NSIS version check).** Covers only MSI, not a copied `.app` or a portable start, and blocks reinstalling an older build to read an older backup. Not taken now; the guard covers every way an older build reaches the file.

## Последствия

- A tester who installs an older version over a newer one sees «База принадлежит более новой версии» with both schema numbers and installs the newer version again; nothing is lost.
- The demo sandbox is checked the same way.
- The bridge of the e2e tests answers `db_schema_check` (`known` with the number of migration files); a spec sets `schemaCheck` to play a newer database.
