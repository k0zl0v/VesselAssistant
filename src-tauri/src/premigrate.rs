//! A copy of the database file before `tauri-plugin-sql` migrates it (P2-4).
//!
//! The plugin applies the pending migrations at the first `Database.load` from the webview.
//! The host plugin below runs in `Builder::build`, before any window exists, so the copy is
//! always taken before the first migration of an upgrade. The copy is a `VACUUM INTO` of the
//! live file: one consistent SQLite file, WAL content included, the source untouched.

use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::{SystemTime, UNIX_EPOCH};

use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Row};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime};

/// Same file name as the `sqlite:` URL in `lib.rs`; the plugin resolves it under `app_config_dir`.
pub const DB_FILE: &str = "vessel_assistant.db";
/// Where `TauriBackupStore` keeps the automatic copies (`$APPDATA/backups`).
pub const BACKUP_DIR: &str = "backups";

#[derive(Debug, thiserror::Error)]
pub enum PreMigrateError {
    #[error("pre-migration snapshot of {db}: {source}")]
    Sql { db: PathBuf, source: sqlx::Error },
    #[error("pre-migration snapshot dir {dir}: {source}")]
    Io { dir: PathBuf, source: std::io::Error },
}

/// Highest version in `migrations()` — what the plugin migrates to.
pub fn latest_version() -> i64 {
    crate::migrations().iter().map(|m| m.version).max().unwrap_or(0)
}

/// `pre-migrate-<old>-<new>-<YYYYMMDDTHHMMSSZ>.sqlite`.
pub fn snapshot_name(old: i64, new: i64, at: SystemTime) -> String {
    format!("pre-migrate-{old}-{new}-{}.sqlite", utc_stamp(at))
}

/// Copies `db` into `backups_dir` when its applied version is below `latest`.
///
/// Returns `None` without touching anything when the file does not exist yet (first launch),
/// holds no table at all, or is already at `latest`. The applied version is the highest
/// successful row of `_sqlx_migrations`; a database with tables but no such row counts as 0.
pub async fn snapshot_before_migrations(
    db: &Path,
    backups_dir: &Path,
    latest: i64,
    at: SystemTime,
) -> Result<Option<PathBuf>, PreMigrateError> {
    if !db.exists() {
        return Ok(None);
    }
    let sql_err = |source| PreMigrateError::Sql { db: db.to_path_buf(), source };
    let mut conn = SqliteConnectOptions::from_str("sqlite:")
        .map_err(sql_err)?
        .filename(db)
        .create_if_missing(false)
        .connect()
        .await
        .map_err(sql_err)?;

    let tables: i64 = sqlx::query("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table'")
        .fetch_one(&mut conn)
        .await
        .map_err(sql_err)?
        .get(0);
    if tables == 0 {
        return Ok(None);
    }
    let has_log: i64 = sqlx::query(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
    )
    .fetch_one(&mut conn)
    .await
    .map_err(sql_err)?
    .get(0);
    let old: i64 = if has_log == 0 {
        0
    } else {
        sqlx::query("SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations WHERE success = 1")
            .fetch_one(&mut conn)
            .await
            .map_err(sql_err)?
            .get(0)
    };
    if old >= latest {
        return Ok(None);
    }

    std::fs::create_dir_all(backups_dir)
        .map_err(|source| PreMigrateError::Io { dir: backups_dir.to_path_buf(), source })?;
    let target = backups_dir.join(snapshot_name(old, latest, at));
    sqlx::query("VACUUM INTO ?")
        .bind(target.to_string_lossy().into_owned())
        .execute(&mut conn)
        .await
        .map_err(sql_err)?;
    Ok(Some(target))
}

/// Host plugin: register it before `tauri_plugin_sql`. A failed copy stops the start-up —
/// migrating a database that has no copy is the one thing this plugin exists to prevent.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("pre-migrate")
        .setup(|app, _api| {
            let db = app.path().app_config_dir()?.join(DB_FILE);
            let backups = app.path().app_data_dir()?.join(BACKUP_DIR);
            let result = tauri::async_runtime::block_on(snapshot_before_migrations(
                &db,
                &backups,
                latest_version(),
                SystemTime::now(),
            ));
            match result {
                Ok(Some(path)) => log::info!("pre-migration snapshot written: {}", path.display()),
                Ok(None) => {}
                Err(e) => {
                    log::error!("{e}");
                    return Err(Box::new(e));
                }
            }
            Ok(())
        })
        .build()
}

/// `20261213T164233Z` from a system time, UTC, without a date crate.
fn utc_stamp(at: SystemTime) -> String {
    let secs = at.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Days since 1970-01-01 to a civil date (H. Hinnant, `civil_from_days`).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}{month:02}{day:02}T{:02}{:02}{:02}Z",
        rem / 3_600,
        rem % 3_600 / 60,
        rem % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn stamp_is_utc_calendar_time() {
        let at = UNIX_EPOCH + Duration::from_secs(1_797_180_153); // 2026-12-13T16:42:33Z
        assert_eq!(utc_stamp(at), "20261213T164233Z");
        assert_eq!(utc_stamp(UNIX_EPOCH), "19700101T000000Z");
        assert_eq!(snapshot_name(2, 10, at), "pre-migrate-2-10-20261213T164233Z.sqlite");
    }

    /// Given leap days and century boundaries, when stamped, then the civil date is exact —
    /// the 4-, 100- and 400-year corrections of `civil_from_days` and the January/February branch.
    #[test]
    fn stamp_is_exact_on_leap_days_and_century_boundaries() {
        let stamp = |secs: u64| utc_stamp(UNIX_EPOCH + Duration::from_secs(secs));
        assert_eq!(stamp(951_868_799), "20000229T235959Z"); // leap day of a 400-year year
        assert_eq!(stamp(946_684_799), "19991231T235959Z");
        assert_eq!(stamp(1_768_457_228), "20260115T060708Z"); // January: mp = 10
        assert_eq!(stamp(4_107_542_400), "21000301T000000Z"); // 2100 is not a leap year
        assert_eq!(stamp(13_574_606_400), "24000229T120000Z"); // 2400 is
    }
}
