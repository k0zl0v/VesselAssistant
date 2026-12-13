//! The downgrade guard (PROJ-0021/09, ADR-0017).
//!
//! `tauri-plugin-sql` migrates at the first `Database.load` from the webview. A database that a
//! newer build has migrated carries `_sqlx_migrations` rows this build does not know; sqlx then
//! fails with «migration N was previously applied but is missing», which the operator sees as an
//! unexpected error. The webview asks `db_schema_check` before `Database.load` and refuses the
//! file with a translated message instead: nothing is migrated, written or copied.

use std::path::Path;
use std::str::FromStr;

use serde::Serialize;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection, Row};
use tauri::{AppHandle, Manager, Runtime};

use crate::diagnostics::DEMO_DB_FILE;
use crate::premigrate::{latest_version, DB_FILE};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SchemaState {
    /// No database file yet: the first start creates it.
    Missing,
    /// Applied version at or below what this build knows: the plugin migrates it (or not at all).
    Known,
    /// Applied version above what this build knows: written by a newer build, refused.
    Newer,
}

/// Reply of `db_schema_check`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct SchemaCheck {
    pub state: SchemaState,
    /// Highest successful version in `_sqlx_migrations`; 0 without the table or the file.
    pub applied: i64,
    /// Highest version of this build's `migrations()`.
    pub known: i64,
}

/// The file name behind one of the two `sqlite:` URLs the app loads; any other URL is refused.
pub fn db_file_for_url(url: &str) -> Option<&'static str> {
    match url.strip_prefix("sqlite:")? {
        DB_FILE => Some(DB_FILE),
        DEMO_DB_FILE => Some(DEMO_DB_FILE),
        _ => None,
    }
}

/// Reads the applied schema version of `db` without changing it: the connection is read-only,
/// sets no pragma and runs two `SELECT`s.
///
/// A read-only connection to a WAL database creates `-wal` and `-shm` when they are missing and
/// cannot remove them again. Without a `-wal` file every committed page is in the main file, so
/// the file is read as immutable: no lock, no side file. With a `-wal` (the app did not close
/// cleanly) its pages may hold the newest migration rows, so the WAL is read as SQLite reads it.
pub async fn inspect(db: &Path, known: i64) -> Result<SchemaCheck, sqlx::Error> {
    if !db.exists() {
        return Ok(SchemaCheck { state: SchemaState::Missing, applied: 0, known });
    }
    let mut wal = db.as_os_str().to_owned();
    wal.push("-wal");
    let immutable = !Path::new(&wal).exists();
    let mut conn = SqliteConnectOptions::from_str("sqlite:")?
        .filename(db)
        .read_only(true)
        .immutable(immutable)
        .create_if_missing(false)
        .connect()
        .await?;
    let has_log: i64 = sqlx::query(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
    )
    .fetch_one(&mut conn)
    .await?
    .get(0);
    let applied: i64 = if has_log == 0 {
        0
    } else {
        sqlx::query("SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations WHERE success = 1")
            .fetch_one(&mut conn)
            .await?
            .get(0)
    };
    conn.close().await?;
    let state = if applied > known { SchemaState::Newer } else { SchemaState::Known };
    Ok(SchemaCheck { state, applied, known })
}

/// Called by `TauriDb.open` before `Database.load(db)`.
#[tauri::command]
pub async fn db_schema_check<R: Runtime>(app: AppHandle<R>, db: String) -> Result<SchemaCheck, String> {
    let file = db_file_for_url(&db).ok_or_else(|| format!("unknown database {db}"))?;
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join(file);
    let check = inspect(&path, latest_version()).await.map_err(|e| e.to_string())?;
    if check.state == SchemaState::Newer {
        log::error!(
            "{} has schema version {}, this build knows up to {}: not opened",
            path.display(),
            check.applied,
            check.known
        );
    }
    Ok(check)
}
