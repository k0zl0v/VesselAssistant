//! Mutation-driven (PROJ-0021/14): `copy_dir_files` counts the files of nested folders too.

use std::fs;
use std::path::PathBuf;

use vessel_assistant_lib::legacy::{copy_legacy_install, AppDirs};
use vessel_assistant_lib::premigrate::DB_FILE;

fn scratch() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("va-legacy-nested-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn given_backups_in_nested_folders_when_the_old_install_is_copied_then_every_file_is_counted() {
    let root = scratch();
    let dirs = |id: &str| {
        let support = root.join("Application Support").join(id);
        AppDirs { config: support.clone(), data: support, logs: root.join("Logs").join(id) }
    };
    let (old, new) = (dirs("old.id"), dirs("new.id"));
    fs::create_dir_all(&old.config).unwrap();
    fs::write(old.config.join(DB_FILE), b"database bytes").unwrap();
    fs::create_dir_all(old.data.join("backups/2026/12")).unwrap();
    fs::write(old.data.join("backups/top.json"), "{}").unwrap();
    fs::write(old.data.join("backups/2026/a.json"), "{}").unwrap();
    fs::write(old.data.join("backups/2026/12/b.json"), "{}").unwrap();
    fs::write(old.data.join("backups/2026/12/c.json"), "{}").unwrap();

    let report = copy_legacy_install(&old, &new).unwrap().expect("an old install is copied");

    assert_eq!(report.backups, 4, "1 top-level + 1 in 2026/ + 2 in 2026/12/");
    assert!(new.data.join("backups/2026/12/c.json").is_file());
    let _ = fs::remove_dir_all(&root);
}
