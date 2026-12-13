//! The install under the old identifier `com.vesselassistant.app` is copied, never moved, into
//! the folders of `io.github.k0zl0v.vesselassistant` (PROJ-0021/08, `src/legacy.rs`).

mod common;

use std::fs;
use std::path::{Path, PathBuf};
use std::str::FromStr;

use common::{exec, migrator, select_json};
use serde_json::json;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::ConnectOptions;
use vessel_assistant_lib::legacy::{copy_legacy_install, legacy_path, AppDirs, LEGACY_IDENTIFIER, LEGACY_LOG_SUBDIR};

const NEW_ID: &str = "io.github.k0zl0v.vesselassistant";

struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("va-legacy-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Scratch(dir)
    }

    /// macOS layout: config and data share `Application Support/<id>`, logs are `Logs/<id>`.
    fn dirs(&self, id: &str) -> AppDirs {
        let support = self.0.join("Application Support").join(id);
        AppDirs { config: support.clone(), data: support, logs: self.0.join("Logs").join(id) }
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A real database file at `path`: every migration, one vessel.
async fn write_db(path: &Path) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut conn = SqliteConnectOptions::from_str("sqlite:")
        .unwrap()
        .filename(path)
        .create_if_missing(true)
        .connect()
        .await
        .unwrap();
    migrator(i64::MAX).run(&mut conn).await.unwrap();
    exec(&mut conn, "INSERT INTO vessels (id, name) VALUES ('v1', 'OLD INSTALL VESSEL')").await.unwrap();
}

async fn vessel_names(path: &Path) -> Vec<serde_json::Value> {
    let mut conn = SqliteConnectOptions::from_str("sqlite:")
        .unwrap()
        .filename(path)
        .create_if_missing(false)
        .connect()
        .await
        .unwrap();
    select_json(&mut conn, "SELECT name FROM vessels ORDER BY name").await
}

fn files_under(dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = fs::read_dir(dir)
        .map(|it| it.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect())
        .unwrap_or_default();
    out.sort();
    out
}

#[test]
fn legacy_path_swaps_the_identifier_component_of_every_directory_kind() {
    let mac_logs = PathBuf::from("/Users/a/Library/Logs").join(NEW_ID);
    assert_eq!(
        legacy_path(&mac_logs, NEW_ID, LEGACY_IDENTIFIER),
        Some(PathBuf::from("/Users/a/Library/Logs").join(LEGACY_IDENTIFIER))
    );
    // Windows logs: %LOCALAPPDATA%\<id>\logs — the identifier is not the last component.
    let win_logs = PathBuf::from("/C/Users/a/AppData/Local").join(NEW_ID).join("logs");
    assert_eq!(
        legacy_path(&win_logs, NEW_ID, LEGACY_IDENTIFIER),
        Some(PathBuf::from("/C/Users/a/AppData/Local").join(LEGACY_IDENTIFIER).join("logs"))
    );
    assert_eq!(legacy_path(Path::new("/tmp/other"), NEW_ID, LEGACY_IDENTIFIER), None);
}

#[tokio::test]
async fn given_an_old_install_when_the_new_build_starts_then_db_backups_and_logs_are_copied_and_the_old_install_is_untouched() {
    let s = Scratch::new("copy");
    let old = s.dirs(LEGACY_IDENTIFIER);
    let new = s.dirs(NEW_ID);
    let old_db = old.config.join("vessel_assistant.db");
    write_db(&old_db).await;
    fs::create_dir_all(old.data.join("backups")).unwrap();
    fs::write(old.data.join("backups/auto-20261201.json"), "{\"a\":1}").unwrap();
    fs::write(old.data.join("backups/pre-migrate-2-16-20261212T000000Z.sqlite"), "snapshot").unwrap();
    fs::create_dir_all(&old.logs).unwrap();
    fs::write(old.logs.join("vessel-assistant.log"), "old log line\n").unwrap();
    let old_db_bytes = fs::read(&old_db).unwrap();

    let report = copy_legacy_install(&old, &new).unwrap().expect("a copy");

    assert_eq!(report.db, new.config.join("vessel_assistant.db"));
    assert_eq!(report.backups, 2);
    assert_eq!(report.logs, 1);
    assert_eq!(vessel_names(&report.db).await, vec![json!({ "name": "OLD INSTALL VESSEL" })]);
    assert_eq!(
        files_under(&new.data.join("backups")),
        vec!["auto-20261201.json", "pre-migrate-2-16-20261212T000000Z.sqlite"]
    );
    // The new build's own log file has the same name: the old ones go into a sub-folder.
    assert_eq!(
        fs::read_to_string(new.logs.join(LEGACY_LOG_SUBDIR).join("vessel-assistant.log")).unwrap(),
        "old log line\n"
    );
    assert!(!new.config.join("vessel_assistant.db.partial").exists());
    // Copy, never move: the old install is byte for byte what it was.
    assert_eq!(fs::read(&old_db).unwrap(), old_db_bytes);
    assert_eq!(files_under(&old.data.join("backups")).len(), 2);
    assert!(old.logs.join("vessel-assistant.log").exists());
}

#[tokio::test]
async fn given_a_database_in_the_new_folder_when_the_new_build_starts_then_nothing_is_copied() {
    let s = Scratch::new("new-has-db");
    let old = s.dirs(LEGACY_IDENTIFIER);
    let new = s.dirs(NEW_ID);
    write_db(&old.config.join("vessel_assistant.db")).await;
    fs::create_dir_all(&new.config).unwrap();
    fs::write(new.config.join("vessel_assistant.db"), "the new install").unwrap();

    assert_eq!(copy_legacy_install(&old, &new).unwrap(), None);
    assert_eq!(fs::read_to_string(new.config.join("vessel_assistant.db")).unwrap(), "the new install");
}

#[test]
fn given_no_old_install_when_the_new_build_starts_then_nothing_is_created() {
    let s = Scratch::new("no-old");
    let old = s.dirs(LEGACY_IDENTIFIER);
    let new = s.dirs(NEW_ID);

    assert_eq!(copy_legacy_install(&old, &new).unwrap(), None);
    assert!(!new.config.exists());
}

#[test]
fn the_shipped_identifier_is_the_new_one_and_the_upgrade_code_is_fixed() {
    let conf: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json parses");
    assert_eq!(conf["identifier"], NEW_ID);
    assert_ne!(conf["identifier"], LEGACY_IDENTIFIER);
    let code = conf["bundle"]["windows"]["wix"]["upgradeCode"].as_str().expect("a fixed wix.upgradeCode");
    assert_eq!(code.len(), 36, "{code} is a UUID");
}
