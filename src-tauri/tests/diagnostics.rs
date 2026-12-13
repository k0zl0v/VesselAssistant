//! The diagnostics archive of the About screen and the log limits (PROJ-0021/08).

mod common;

use std::fs;
use std::io::{Cursor, Read};

use common::fresh_db;
use vessel_assistant_lib::diagnostics::{integrity_report, migrations_report, write_archive};

#[tokio::test]
async fn the_archive_holds_summary_migrations_integrity_check_and_every_log_file() {
    let mut conn = fresh_db().await;
    let migrations = migrations_report(&mut conn).await;
    let integrity = integrity_report(&mut conn).await;
    let latest = vessel_assistant_lib::premigrate::latest_version();
    assert_eq!(integrity, "ok\n");
    assert_eq!(migrations.lines().count() as i64, latest + 1, "header + one line per migration:\n{migrations}");
    assert!(migrations.lines().nth(1).unwrap().starts_with("1\tinitial_schema\t"), "{migrations}");

    let logs = std::env::temp_dir().join(format!("va-diag-{}", std::process::id()));
    let _ = fs::remove_dir_all(&logs);
    fs::create_dir_all(logs.join("from-com.vesselassistant.app")).unwrap();
    fs::write(logs.join("vessel-assistant.log"), "current\n").unwrap();
    fs::write(logs.join("from-com.vesselassistant.app/vessel-assistant.log"), "legacy\n").unwrap();

    let mut buf = Cursor::new(Vec::new());
    let count = write_archive(&mut buf, "VesselAssistant 0.2.0", &migrations, &integrity, &logs).unwrap();
    fs::remove_dir_all(&logs).unwrap();
    assert_eq!(count, 2);

    let mut zip = zip::ZipArchive::new(Cursor::new(buf.into_inner())).unwrap();
    let mut names: Vec<String> = (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().unwrap().into_owned()).collect();
    names.sort();
    assert_eq!(
        names,
        vec![
            "integrity_check.txt",
            "logs/from-com.vesselassistant.app/vessel-assistant.log",
            "logs/vessel-assistant.log",
            "migrations.txt",
            "summary.txt",
        ]
    );
    let mut text = String::new();
    zip.by_name("summary.txt").unwrap().read_to_string(&mut text).unwrap();
    assert_eq!(text, "VesselAssistant 0.2.0");
    text.clear();
    zip.by_name("integrity_check.txt").unwrap().read_to_string(&mut text).unwrap();
    assert_eq!(text, "ok\n");
}

#[test]
fn logs_rotate_at_5_mb_and_keep_at_most_10_files() {
    // KeepSome(n) keeps n dated files plus the active one (tauri-plugin-log 2.9 `remove_old_files`).
    assert_eq!(vessel_assistant_lib::LOG_MAX_FILE_BYTES, 5_000_000);
    match vessel_assistant_lib::log_rotation() {
        tauri_plugin_log::RotationStrategy::KeepSome(n) => assert_eq!(n + 1, 10),
        _ => panic!("rotation must bound the number of log files (was KeepAll)"),
    }
}
