//! «О программе» (PROJ-0021/08): where the app keeps its files, and the diagnostics archive a
//! tester sends with feedback.
//!
//! The archive is built here, not in the webview: the logs live outside the fs scope of the
//! webview (ADR 0004), and the target path comes from the native save dialog opened by this
//! command, so the webview cannot name a path to write to.

use std::fs;
use std::io::{Seek, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use sqlx::{Row, SqliteConnection};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::DialogExt;
use zip::write::SimpleFileOptions;

use crate::premigrate::{BACKUP_DIR, DB_FILE};

/// File name of the demo sandbox database: same folder as the working one (PROJ-0021/08).
pub const DEMO_DB_FILE: &str = "vessel_assistant_demo.db";

/// What the About screen shows.
#[derive(Debug, Serialize)]
pub struct AppInfo {
    pub version: String,
    pub identifier: String,
    pub os: &'static str,
    pub arch: &'static str,
    pub db_path: PathBuf,
    pub demo_db_path: PathBuf,
    pub backups_dir: PathBuf,
    pub logs_dir: PathBuf,
}

#[tauri::command]
pub fn app_info<R: Runtime>(app: AppHandle<R>) -> Result<AppInfo, String> {
    let path = app.path();
    let config = path.app_config_dir().map_err(|e| e.to_string())?;
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        identifier: app.config().identifier.clone(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        db_path: config.join(DB_FILE),
        demo_db_path: config.join(DEMO_DB_FILE),
        backups_dir: path.app_data_dir().map_err(|e| e.to_string())?.join(BACKUP_DIR),
        logs_dir: path.app_log_dir().map_err(|e| e.to_string())?,
    })
}

/// `_sqlx_migrations` as text, one applied migration per line.
pub async fn migrations_report(conn: &mut SqliteConnection) -> String {
    let rows = sqlx::query(
        "SELECT version, description, installed_on, success, hex(checksum) AS checksum
           FROM _sqlx_migrations ORDER BY version",
    )
    .fetch_all(&mut *conn)
    .await;
    match rows {
        Ok(rows) => {
            let mut out = String::from("version\tdescription\tinstalled_on\tsuccess\tchecksum_sha384\n");
            for r in rows {
                out.push_str(&format!(
                    "{}\t{}\t{}\t{}\t{}\n",
                    r.get::<i64, _>("version"),
                    r.get::<String, _>("description"),
                    r.try_get::<String, _>("installed_on").unwrap_or_default(),
                    r.get::<bool, _>("success"),
                    r.get::<String, _>("checksum"),
                ));
            }
            out
        }
        Err(e) => format!("_sqlx_migrations not readable: {e}\n"),
    }
}

/// `PRAGMA integrity_check` rows, one per line (`ok` on a healthy file).
pub async fn integrity_report(conn: &mut SqliteConnection) -> String {
    match sqlx::query("PRAGMA integrity_check").fetch_all(&mut *conn).await {
        Ok(rows) => rows.iter().map(|r| format!("{}\n", r.get::<String, _>(0))).collect(),
        Err(e) => format!("integrity_check failed: {e}\n"),
    }
}

/// Writes the archive: `summary.txt`, `migrations.txt`, `integrity_check.txt` and every file
/// under `logs_dir` as `logs/<relative path>`. Returns how many log files went in.
pub fn write_archive<W: Write + Seek>(
    out: W,
    summary: &str,
    migrations: &str,
    integrity: &str,
    logs_dir: &Path,
) -> zip::result::ZipResult<usize> {
    let mut zip = zip::ZipWriter::new(out);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, text) in [
        ("summary.txt", summary),
        ("migrations.txt", migrations),
        ("integrity_check.txt", integrity),
    ] {
        zip.start_file(name, opts)?;
        zip.write_all(text.as_bytes())?;
    }
    let mut files = Vec::new();
    collect_files(logs_dir, logs_dir, &mut files);
    files.sort();
    let mut count = 0;
    for (rel, path) in files {
        let Ok(bytes) = fs::read(&path) else { continue };
        zip.start_file(format!("logs/{rel}"), opts)?;
        zip.write_all(&bytes)?;
        count += 1;
    }
    zip.finish()?;
    Ok(count)
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_files(root, &path, out);
        } else if let Ok(rel) = path.strip_prefix(root) {
            out.push((rel.to_string_lossy().replace('\\', "/"), path));
        }
    }
}

/// Opens the native save dialog and writes the archive there. `db` is the URL the webview loaded
/// (`sqlite:vessel_assistant.db` or the demo one), `summary` the text the About screen shows.
/// Returns the written path, or `None` when the operator cancelled the dialog.
#[tauri::command]
pub async fn collect_diagnostics<R: Runtime>(
    app: AppHandle<R>,
    db_instances: tauri::State<'_, tauri_plugin_sql::DbInstances>,
    db: String,
    summary: String,
    file_name: String,
) -> Result<Option<String>, String> {
    let (migrations, integrity) = {
        let instances = db_instances.0.read().await;
        match instances.get(&db) {
            Some(tauri_plugin_sql::DbPool::Sqlite(pool)) => {
                let mut conn = pool.acquire().await.map_err(|e| e.to_string())?;
                (migrations_report(&mut conn).await, integrity_report(&mut conn).await)
            }
            _ => return Err(format!("database {db} is not loaded")),
        }
    };
    let logs_dir = app.path().app_log_dir().map_err(|e| e.to_string())?;

    // The blocking dialog call waits on a blocking thread, not on a worker of the async runtime.
    let dialog_app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        dialog_app
            .dialog()
            .file()
            .set_file_name(&file_name)
            .add_filter("ZIP", &["zip"])
            .blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(picked) = picked else { return Ok(None) };
    let target = picked.into_path().map_err(|e| e.to_string())?;

    let file = fs::File::create(&target).map_err(|e| format!("{}: {e}", target.display()))?;
    let logs = write_archive(file, &summary, &migrations, &integrity, &logs_dir).map_err(|e| e.to_string())?;
    log::info!("diagnostics archive written: {} ({logs} log file(s))", target.display());
    Ok(Some(target.to_string_lossy().into_owned()))
}
