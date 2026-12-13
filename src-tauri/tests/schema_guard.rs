//! The downgrade guard (PROJ-0021/09, ADR-0017): an older app that finds a database whose schema is
//! newer than its own `migrations()` refuses to open it and changes nothing in the file.

mod common;

use std::path::{Path, PathBuf};
use std::str::FromStr;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
use sqlx::{ConnectOptions, Connection, SqliteConnection};
use vessel_assistant_lib::premigrate::latest_version;
use vessel_assistant_lib::schema_guard::{db_file_for_url, inspect, SchemaCheck, SchemaState};

struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("va-schema-guard-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn create(path: &Path, journal: SqliteJournalMode) -> SqliteConnection {
    SqliteConnectOptions::from_str("sqlite:")
        .unwrap()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(journal)
        .connect()
        .await
        .expect("create sqlite file")
}

/// A database migrated by this build up to `upto`, closed again.
async fn migrated(path: &Path, upto: i64, journal: SqliteJournalMode) {
    let mut conn = create(path, journal).await;
    common::migrator(upto).run(&mut conn).await.expect("migrate");
    conn.close().await.expect("close");
}

/// What a newer app leaves behind: every migration of this build plus one this build does not have.
async fn written_by_a_newer_app(path: &Path, journal: SqliteJournalMode) -> i64 {
    let newer = latest_version() + 1;
    let mut conn = create(path, journal).await;
    common::migrator(i64::MAX).run(&mut conn).await.expect("migrate");
    common::exec(&mut conn, "CREATE TABLE from_the_future (id TEXT PRIMARY KEY)").await.expect("table");
    common::exec(
        &mut conn,
        &format!(
            "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
             VALUES ({newer}, 'from_the_future', 1, x'00', 0)"
        ),
    )
    .await
    .expect("future migration row");
    conn.close().await.expect("close");
    newer
}

/// Every file of the database (main, `-wal`, `-shm`) with its bytes.
fn snapshot(dir: &Path) -> Vec<(String, Vec<u8>)> {
    let mut files: Vec<_> = std::fs::read_dir(dir)
        .expect("read dir")
        .map(|e| e.expect("entry").path())
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), std::fs::read(&p).expect("read")))
        .collect();
    files.sort();
    files
}

#[tokio::test]
async fn given_no_database_file_when_inspected_then_missing_and_no_file_is_created() {
    let tmp = TempDir::new("missing");
    let db = tmp.0.join("vessel_assistant.db");
    let check = inspect(&db, latest_version()).await.expect("inspect");
    assert_eq!(check, SchemaCheck { state: SchemaState::Missing, applied: 0, known: latest_version() });
    assert!(snapshot(&tmp.0).is_empty(), "inspect created a file");
}

#[tokio::test]
async fn given_a_database_at_this_builds_schema_when_inspected_then_known() {
    let tmp = TempDir::new("current");
    let db = tmp.0.join("vessel_assistant.db");
    migrated(&db, i64::MAX, SqliteJournalMode::Delete).await;
    let check = inspect(&db, latest_version()).await.expect("inspect");
    assert_eq!(check, SchemaCheck { state: SchemaState::Known, applied: latest_version(), known: latest_version() });
}

#[tokio::test]
async fn given_an_older_database_when_inspected_then_known_so_that_it_upgrades() {
    let tmp = TempDir::new("older");
    let db = tmp.0.join("vessel_assistant.db");
    migrated(&db, 5, SqliteJournalMode::Delete).await;
    let check = inspect(&db, latest_version()).await.expect("inspect");
    assert_eq!(check, SchemaCheck { state: SchemaState::Known, applied: 5, known: latest_version() });
}

#[tokio::test]
async fn given_tables_without_a_migration_log_when_inspected_then_known_at_version_0() {
    let tmp = TempDir::new("no-log");
    let db = tmp.0.join("vessel_assistant.db");
    let mut conn = create(&db, SqliteJournalMode::Delete).await;
    common::exec(&mut conn, "CREATE TABLE t (id INTEGER)").await.expect("table");
    conn.close().await.expect("close");
    let check = inspect(&db, latest_version()).await.expect("inspect");
    assert_eq!(check, SchemaCheck { state: SchemaState::Known, applied: 0, known: latest_version() });
}

#[tokio::test]
async fn given_a_failed_newer_migration_row_when_inspected_then_only_successful_rows_count() {
    let tmp = TempDir::new("failed-row");
    let db = tmp.0.join("vessel_assistant.db");
    migrated(&db, i64::MAX, SqliteJournalMode::Delete).await;
    let mut conn = create(&db, SqliteJournalMode::Delete).await;
    common::exec(
        &mut conn,
        &format!(
            "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
             VALUES ({}, 'failed', 0, x'00', 0)",
            latest_version() + 1
        ),
    )
    .await
    .expect("failed row");
    conn.close().await.expect("close");
    let check = inspect(&db, latest_version()).await.expect("inspect");
    assert_eq!(check.state, SchemaState::Known);
    assert_eq!(check.applied, latest_version());
}

#[tokio::test]
async fn given_a_database_written_by_a_newer_app_when_inspected_then_newer_and_the_file_is_untouched() {
    for (name, journal) in [("delete", SqliteJournalMode::Delete), ("wal", SqliteJournalMode::Wal)] {
        let tmp = TempDir::new(&format!("newer-{name}"));
        let db = tmp.0.join("vessel_assistant.db");
        let newer = written_by_a_newer_app(&db, journal).await;
        let before = snapshot(&tmp.0);

        let check = inspect(&db, latest_version()).await.expect("inspect");

        assert_eq!(
            check,
            SchemaCheck { state: SchemaState::Newer, applied: newer, known: latest_version() },
            "{name}"
        );
        assert_eq!(snapshot(&tmp.0), before, "{name}: inspect changed the database files");
    }
}

#[tokio::test]
async fn given_a_newer_migration_still_in_the_wal_when_inspected_then_newer() {
    let tmp = TempDir::new("newer-in-wal");
    let db = tmp.0.join("vessel_assistant.db");
    migrated(&db, i64::MAX, SqliteJournalMode::Wal).await;
    // A writer that has not checkpointed: the newer row lives only in `-wal`, as after a crash.
    let mut writer = create(&db, SqliteJournalMode::Wal).await;
    common::exec(&mut writer, "PRAGMA wal_autocheckpoint = 0").await.expect("no checkpoint");
    common::exec(
        &mut writer,
        &format!(
            "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
             VALUES ({}, 'from_the_future', 1, x'00', 0)",
            latest_version() + 1
        ),
    )
    .await
    .expect("future row");
    let main_before = std::fs::read(&db).expect("main file");

    let check = inspect(&db, latest_version()).await.expect("inspect");

    assert_eq!(check.state, SchemaState::Newer);
    assert_eq!(check.applied, latest_version() + 1);
    assert_eq!(std::fs::read(&db).expect("main file"), main_before, "inspect changed the main file");
    drop(writer);
}

#[test]
fn given_the_url_of_a_known_database_then_its_file_name_otherwise_none() {
    assert_eq!(db_file_for_url("sqlite:vessel_assistant.db"), Some("vessel_assistant.db"));
    assert_eq!(db_file_for_url("sqlite:vessel_assistant_demo.db"), Some("vessel_assistant_demo.db"));
    assert_eq!(db_file_for_url("sqlite:../elsewhere.db"), None);
    assert_eq!(db_file_for_url("vessel_assistant.db"), None);
}

#[test]
fn the_check_serialises_as_the_webview_reads_it() {
    let check = SchemaCheck { state: SchemaState::Newer, applied: 18, known: 17 };
    assert_eq!(
        serde_json::to_value(&check).unwrap(),
        serde_json::json!({ "state": "newer", "applied": 18, "known": 17 })
    );
}
