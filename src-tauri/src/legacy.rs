//! Data of an install under the old identifier `com.vesselassistant.app` (PROJ-0021/08).
//!
//! The identifier names the directories of the database, the automatic copies and the logs, so
//! the change to `io.github.k0zl0v.vesselassistant` would start an existing install on an empty
//! database. On a start whose new directories hold no database while the old one exists, this
//! module **copies** the database (with its `-wal` file), the `backups/` folder and the logs into
//! the new directories. The old directories are never changed or removed: a downgrade to the old
//! build still finds its data. Runs before `premigrate` and `tauri-plugin-sql` (see `lib.rs`).

use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime};

use crate::premigrate::{BACKUP_DIR, DB_FILE};

/// The identifier of every build up to and including v0.1.0.
pub const LEGACY_IDENTIFIER: &str = "com.vesselassistant.app";
/// Sub-folder of the new log directory that receives the old log files: the active log of the
/// new build has the same file name as the old one.
pub const LEGACY_LOG_SUBDIR: &str = "from-com.vesselassistant.app";

/// The three directories an install writes to.
#[derive(Debug, Clone)]
pub struct AppDirs {
    /// `app_config_dir`: `tauri-plugin-sql` resolves the database file here.
    pub config: PathBuf,
    /// `app_data_dir`: `backups/` lives here.
    pub data: PathBuf,
    /// `app_log_dir`.
    pub logs: PathBuf,
}

/// What a copy brought over.
#[derive(Debug, PartialEq, Eq)]
pub struct CopyReport {
    pub db: PathBuf,
    pub backups: usize,
    pub logs: usize,
}

#[derive(Debug, thiserror::Error)]
pub enum LegacyError {
    #[error("copy of the database {from} to {to}: {source}")]
    Db { from: PathBuf, to: PathBuf, source: io::Error },
}

/// `path` with the path component equal to `identifier` replaced by `legacy`, or `None` when no
/// component matches. Works for every directory kind: macOS logs are `~/Library/Logs/<id>`,
/// Windows logs `%LOCALAPPDATA%\<id>\logs`.
pub fn legacy_path(path: &Path, identifier: &str, legacy: &str) -> Option<PathBuf> {
    let mut found = false;
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::Normal(name) if !found && name == OsStr::new(identifier) => {
                found = true;
                out.push(legacy);
            }
            other => out.push(other.as_os_str()),
        }
    }
    found.then_some(out)
}

/// Copies the old install into `new` when `new` has no database and `old` has one.
///
/// Returns `Ok(None)` and touches nothing otherwise. The database is copied to a `.partial` name
/// and renamed at the end, so an interrupted copy leaves no database behind and the next start
/// tries again. A failed copy of the database is an error (the start stops: an empty database in
/// the new place would hide the old one for good); a failed copy of one backup or log file is
/// logged and skipped.
pub fn copy_legacy_install(old: &AppDirs, new: &AppDirs) -> Result<Option<CopyReport>, LegacyError> {
    let new_db = new.config.join(DB_FILE);
    let old_db = old.config.join(DB_FILE);
    if new_db.exists() || !old_db.is_file() {
        return Ok(None);
    }
    let db_err = |source| LegacyError::Db { from: old_db.clone(), to: new_db.clone(), source };

    fs::create_dir_all(&new.config).map_err(db_err)?;
    let partial = new.config.join(format!("{DB_FILE}.partial"));
    let wal_name = format!("{DB_FILE}-wal");
    let old_wal = old.config.join(&wal_name);
    let partial_wal = new.config.join(format!("{DB_FILE}.partial-wal"));
    fs::copy(&old_db, &partial).map_err(db_err)?;
    if old_wal.is_file() {
        fs::copy(&old_wal, &partial_wal).map_err(db_err)?;
        fs::rename(&partial_wal, new.config.join(&wal_name)).map_err(db_err)?;
    }
    fs::rename(&partial, &new_db).map_err(db_err)?;

    let backups = copy_dir_files(&old.data.join(BACKUP_DIR), &new.data.join(BACKUP_DIR));
    let logs = if old.logs == new.logs {
        0
    } else {
        copy_dir_files(&old.logs, &new.logs.join(LEGACY_LOG_SUBDIR))
    };
    Ok(Some(CopyReport { db: new_db, backups, logs }))
}

/// Copies the files of `from` (recursively) into `to`, keeping a file that already exists there.
/// Returns how many files were copied; a missing `from` copies nothing.
fn copy_dir_files(from: &Path, to: &Path) -> usize {
    let Ok(entries) = fs::read_dir(from) else { return 0 };
    let mut copied = 0;
    for entry in entries.flatten() {
        let src = entry.path();
        let dst = to.join(entry.file_name());
        if src.is_dir() {
            copied += copy_dir_files(&src, &dst);
            continue;
        }
        if dst.exists() {
            continue;
        }
        let result = fs::create_dir_all(to).and_then(|_| fs::copy(&src, &dst));
        match result {
            Ok(_) => copied += 1,
            Err(e) => log::warn!("legacy install: {} not copied: {e}", src.display()),
        }
    }
    copied
}

/// Host plugin: register it after the log plugin and before `premigrate` and `tauri-plugin-sql`.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("legacy-identifier")
        .setup(|app, _api| {
            let identifier = app.config().identifier.clone();
            if identifier == LEGACY_IDENTIFIER {
                return Ok(());
            }
            let path = app.path();
            let new = AppDirs {
                config: path.app_config_dir()?,
                data: path.app_data_dir()?,
                logs: path.app_log_dir()?,
            };
            let old_of = |p: &Path| legacy_path(p, &identifier, LEGACY_IDENTIFIER);
            let (Some(config), Some(data), Some(logs)) = (old_of(&new.config), old_of(&new.data), old_of(&new.logs))
            else {
                return Ok(());
            };
            let old = AppDirs { config, data, logs };
            match copy_legacy_install(&old, &new) {
                Ok(Some(report)) => log::info!(
                    "copied the install of {LEGACY_IDENTIFIER} from {}: database {}, {} backup file(s), {} log file(s); the old folders are left as they were",
                    old.config.display(),
                    report.db.display(),
                    report.backups,
                    report.logs
                ),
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
