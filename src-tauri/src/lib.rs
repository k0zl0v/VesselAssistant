pub mod batch;
mod commands;
pub mod diagnostics;
pub mod legacy;
pub mod premigrate;
pub mod schema_guard;
#[cfg(feature = "update-selftest")]
mod update_selftest;

use tauri_plugin_log::{Target, TargetKind};
use tauri_plugin_sql::{Migration, MigrationKind};

pub fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "initial_schema",
            sql: include_str!("../migrations/0001_initial_schema.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "audit_triggers",
            sql: include_str!("../migrations/0002_audit_triggers.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "operator_context",
            sql: include_str!("../migrations/0003_operator_context.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "immutability_guards",
            sql: include_str!("../migrations/0004_immutability_guards.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "protein_percent_guard",
            sql: include_str!("../migrations/0005_protein_percent_guard.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "crane_model",
            sql: include_str!("../migrations/0006_crane_model.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "ogv_vessel",
            sql: include_str!("../migrations/0007_ogv_vessel.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "document_revisions",
            sql: include_str!("../migrations/0008_document_revisions.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "sof_time_sheet",
            sql: include_str!("../migrations/0009_sof_time_sheet.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "drop_crane_coefficients",
            sql: include_str!("../migrations/0010_drop_crane_coefficients.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "reference_audit",
            sql: include_str!("../migrations/0011_reference_audit.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "cargo_wheat_flag",
            sql: include_str!("../migrations/0012_cargo_wheat_flag.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 13,
            description: "port_time_zone",
            sql: include_str!("../migrations/0013_port_time_zone.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 14,
            description: "sof_event_types",
            sql: include_str!("../migrations/0014_sof_event_types.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 15,
            description: "operations_loading_shifting",
            sql: include_str!("../migrations/0015_operations_loading_shifting.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 16,
            description: "role_pins",
            sql: include_str!("../migrations/0016_role_pins.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 17,
            description: "reference_active",
            sql: include_str!("../migrations/0017_reference_active.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

/// Size at which the log file rotates (NFR-8): 125x the plugin's 40_000-byte default.
pub const LOG_MAX_FILE_BYTES: u128 = 5_000_000;
/// Rotated log files kept beside the active one: at most 10 files of 5 MB on disk (PROJ-0021/08).
/// `KeepSome(n)` keeps `n` dated files and never counts the active `vessel-assistant.log`.
pub const LOG_ROTATED_FILES_KEPT: usize = 9;

pub fn log_rotation() -> tauri_plugin_log::RotationStrategy {
    tauri_plugin_log::RotationStrategy::KeepSome(LOG_ROTATED_FILES_KEPT)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let log_plugin = tauri_plugin_log::Builder::new()
        .targets([
            Target::new(TargetKind::LogDir {
                file_name: Some("vessel-assistant".into()),
            }),
            Target::new(TargetKind::Stdout),
        ])
        .level(log::LevelFilter::Info)
        .level_for("sqlx", log::LevelFilter::Warn)
        .max_file_size(LOG_MAX_FILE_BYTES)
        .rotation_strategy(log_rotation())
        .build();

    let builder = tauri::Builder::default()
        .plugin(log_plugin)
        // Before premigrate and tauri_plugin_sql: an install under the old identifier is copied
        // into the new folders first, then snapshotted and migrated there.
        .plugin(legacy::plugin())
        // Before tauri_plugin_sql: copies the database file while it is still at its old version.
        .plugin(premigrate::plugin())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // latest.json of the latest GitHub release, minisign key in tauri.conf.json (ADR-0016).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:vessel_assistant.db", migrations())
                // The demo sandbox: its own file, same schema, never the working database.
                .add_migrations("sqlite:vessel_assistant_demo.db", migrations())
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            commands::execute_batch,
            commands::restart_app,
            diagnostics::app_info,
            diagnostics::collect_diagnostics,
            schema_guard::db_schema_check
        ]);

    // scripts/updater-e2e.sh only: never in a release build (ADR-0016).
    #[cfg(feature = "update-selftest")]
    let builder = builder.setup(update_selftest::setup);

    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}");
        default_hook(info);
    }));

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
