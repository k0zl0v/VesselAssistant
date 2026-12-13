pub mod batch;
mod commands;
pub mod premigrate;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // NFR-8: max_file_size is 100x the plugin's 40_000-byte default and rotation keeps
    // every file — a single-operator desktop app can afford unbounded growth more than
    // it can afford losing an error record.
    let log_plugin = tauri_plugin_log::Builder::new()
        .targets([
            Target::new(TargetKind::LogDir {
                file_name: Some("vessel-assistant".into()),
            }),
            Target::new(TargetKind::Stdout),
        ])
        .level(log::LevelFilter::Info)
        .level_for("sqlx", log::LevelFilter::Warn)
        .max_file_size(5_000_000)
        .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepAll)
        .build();

    let builder = tauri::Builder::default()
        .plugin(log_plugin)
        // Before tauri_plugin_sql: copies the database file while it is still at its old version.
        .plugin(premigrate::plugin())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:vessel_assistant.db", migrations())
                .build(),
        )
        .invoke_handler(tauri::generate_handler![commands::execute_batch]);

    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}");
        default_hook(info);
    }));

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
