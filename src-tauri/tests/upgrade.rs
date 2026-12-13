//! Upgrade of a database written by v0.1.0 (migrations 0001–0002, git tag `v0.1.0`) to the
//! current schema, the way the installed app does it: the pre-migration snapshot first
//! (`premigrate::snapshot_before_migrations`), then the plugin's sqlx `Migrator` on the file.

mod common;

use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use common::{exec, migrator, select_json};
use serde_json::json;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, SqliteConnection};
use vessel_assistant_lib::premigrate::{latest_version, snapshot_before_migrations};

/// The last migration v0.1.0 shipped.
const V0_1_0: i64 = 2;
const AT: u64 = 1_797_180_153; // 2026-12-13T16:42:33Z

/// A voyage as v0.1.0 could hold it: two lots in one hold, a LIFO discharge, SOF, a document,
/// and the old flat crane coefficients — a measurement, a working value and a shifting row.
const V0_1_0_DATA: &str = "
    INSERT INTO vessels (id, name, flag) VALUES ('v-1', 'NORD STAR', 'PANAMA');
    INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES ('h-1', 'v-1', 1, 10340.5);
    INSERT INTO cargoes (id, name) VALUES ('c-1', 'WHEAT');
    INSERT INTO ports (id, name) VALUES ('p-1', 'KAVKAZ'), ('p-2', 'ALEXANDRIA');
    INSERT INTO cranes (id, name) VALUES ('cr-1', 'CRANE # 1');
    INSERT INTO voyages (id, vessel_id, voyage_no, loading_port_id, discharging_port_id)
         VALUES ('voy-1', 'v-1', 'V-010', 'p-1', 'p-2');
    INSERT INTO hold_cargo_parameters (id, voyage_id, vessel_id, hold_id, cargo_id, protein_percent, sf)
         VALUES ('hcp-1', 'voy-1', 'v-1', 'h-1', 'c-1', 12.5, 1.226);
    INSERT INTO cargo_lots (id, voyage_id, source_vessel, cargo_id, hold_id, protein_percent, sf,
                            planned_tons, loaded_tons, load_sequence, loaded_at)
         VALUES ('lot-1', 'voy-1', 'ALISA V', 'c-1', 'h-1', 12.5, 1.226, 2160, 2160, 1, '2026-05-01T08:00:00Z'),
                ('lot-2', 'voy-1', 'VLADIMIR', 'c-1', 'h-1', 12.5, 1.226, 1922, 1922, 2, '2026-05-01T12:00:00Z');
    INSERT INTO cargo_layers (id, cargo_lot_id, voyage_id, hold_id, source_vessel, loaded_tons,
                              remaining_tons, load_sequence)
         VALUES ('lay-1', 'lot-1', 'voy-1', 'h-1', 'ALISA V', 2160, 2160, 1),
                ('lay-2', 'lot-2', 'voy-1', 'h-1', 'VLADIMIR', 1922, 1000, 2);
    INSERT INTO operations (id, voyage_id, type, event_date, source_hold, tons)
         VALUES ('op-1', 'voy-1', 'discharge', '2026-05-02', 'h-1', 922);
    INSERT INTO discharge_allocations (id, operation_id, cargo_layer_id, cargo_lot_id, hold_id,
                                       source_vessel, discharged_tons)
         VALUES ('da-1', 'op-1', 'lay-2', 'lot-2', 'h-1', 'VLADIMIR', 922);
    INSERT INTO crane_coefficients (id, crane_id, operation_type, side, vessel_name, valid_from, coefficient)
         VALUES ('k-m', 'cr-1', 'discharging', NULL, 'BETA', '2025-08-06', 1.06),
                ('k-w', 'cr-1', 'loading', 'STARBOARD', NULL, '2025-09-03', 0.98),
                ('k-s', 'cr-1', 'shifting', NULL, NULL, '2025-09-03', 1.5);
    INSERT INTO sof_events (id, voyage_id, event_date, time_from, time_to, category, description)
         VALUES ('sof-1', 'voy-1', '2026-05-01', '22:00', '24:00', 'loading_commenced', 'Loading commenced');
    INSERT INTO documents (id, voyage_id, document_type, revision, generated_at, local_file_path, status)
         VALUES ('doc-1', 'voy-1', 'load_plan', 1, '2026-05-02T10:00:00Z', '/exports/lp.xlsx', 'generated');
";

/// Business tables of v0.1.0 whose rows the upgrade must carry unchanged.
const KEPT: [&str; 13] = [
    "vessels",
    "holds",
    "cargoes",
    "ports",
    "cranes",
    "voyages",
    "hold_cargo_parameters",
    "cargo_lots",
    "cargo_layers",
    "operations",
    "discharge_allocations",
    "sof_events",
    "audit_log",
];

/// Columns of a v0.1.0 table, so that rows read after the upgrade compare like for like.
const V0_1_0_COLUMNS: [(&str, &str); 4] = [
    // 0012 added `is_wheat`; its back-fill is asserted on its own below.
    ("cargoes", "id, name, default_protein, unit, density, active"),
    ("audit_log", "id, entity_type, entity_id, action, old_value, new_value, user_id, created_at"),
    ("documents", "id, voyage_id, document_type, revision, generated_at, local_file_path, status"),
    ("_sqlx_migrations", "version, description, success, hex(checksum) AS checksum"),
];

struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("va-upgrade-{}-{name}", std::process::id()));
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

async fn open(path: &Path, create: bool) -> SqliteConnection {
    SqliteConnectOptions::from_str("sqlite:")
        .unwrap()
        .filename(path)
        .create_if_missing(create)
        .connect()
        .await
        .expect("open sqlite file")
}

/// A file database at v0.1.0 with `V0_1_0_DATA`, closed again, as the old app leaves it on disk.
async fn v0_1_0_database(path: &Path) {
    let mut conn = open(path, true).await;
    migrator(V0_1_0).run(&mut conn).await.expect("apply 0001-0002");
    exec(&mut conn, V0_1_0_DATA).await.expect("v0.1.0 data");
    sqlx::Connection::close(conn).await.unwrap();
}

async fn rows(conn: &mut SqliteConnection, table: &str) -> Vec<serde_json::Value> {
    let columns = V0_1_0_COLUMNS.iter().find(|(t, _)| *t == table).map_or("*", |(_, c)| *c);
    select_json(conn, &format!("SELECT {columns} FROM {table} ORDER BY 1")).await
}

fn at() -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(AT)
}

#[tokio::test]
async fn the_snapshot_of_a_v0_1_0_database_is_the_database_as_it_was() {
    let tmp = TempDir::new("snapshot");
    let db = tmp.0.join("vessel_assistant.db");
    v0_1_0_database(&db).await;
    let mut before = open(&db, false).await;
    let mut expected = Vec::new();
    for table in KEPT.iter().chain(["crane_coefficients", "documents", "_sqlx_migrations"].iter()) {
        expected.push(rows(&mut before, table).await);
    }
    sqlx::Connection::close(before).await.unwrap();

    let backups = tmp.0.join("backups");
    let copy = snapshot_before_migrations(&db, &backups, latest_version(), at())
        .await
        .expect("snapshot")
        .expect("a v0.1.0 database needs a snapshot");

    assert_eq!(
        copy.file_name().unwrap().to_str().unwrap(),
        format!("pre-migrate-2-{}-20261213T164233Z.sqlite", latest_version())
    );
    let mut snapshot = open(&copy, false).await;
    let mut got = Vec::new();
    for table in KEPT.iter().chain(["crane_coefficients", "documents", "_sqlx_migrations"].iter()) {
        got.push(rows(&mut snapshot, table).await);
    }
    assert_eq!(got, expected);
}

#[tokio::test]
async fn a_v0_1_0_database_upgrades_with_its_data_and_audit_log_intact() {
    let tmp = TempDir::new("upgrade");
    let db = tmp.0.join("vessel_assistant.db");
    v0_1_0_database(&db).await;

    let mut old = open(&db, false).await;
    let mut before = Vec::new();
    for table in KEPT.iter().chain(["documents"].iter()) {
        before.push(rows(&mut old, table).await);
    }
    let audit_rows = before[KEPT.len() - 1].len();
    // v0.1.0 audits voyages, hold_cargo_parameters, lots, layers, operations, allocations, crane rows, SOF.
    assert_eq!(audit_rows, 12, "v0.1.0 triggers audited the seed");
    sqlx::Connection::close(old).await.unwrap();

    snapshot_before_migrations(&db, &tmp.0.join("backups"), latest_version(), at())
        .await
        .expect("snapshot")
        .expect("snapshot written");
    let mut conn = open(&db, false).await;
    migrator(i64::MAX).run(&mut conn).await.expect("upgrade to the current schema");

    let versions = select_json(&mut conn, "SELECT version FROM _sqlx_migrations ORDER BY version").await;
    let versions: Vec<i64> = versions.iter().map(|r| r["version"].as_i64().unwrap()).collect();
    assert_eq!(versions, (1..=latest_version()).collect::<Vec<_>>());

    let mut after = Vec::new();
    for table in KEPT.iter().chain(["documents"].iter()) {
        after.push(rows(&mut conn, table).await);
    }
    // Columns added after v0.1.0 (0013: ports.time_zone, 0015: operations.cargo_lot_id) come up NULL,
    // 0017's `active` of vessels/holds/cranes/ports comes up 1 (NOT NULL DEFAULT 1); every column v0.1.0
    // had keeps its value.
    for (table_after, table_before) in after.iter_mut().zip(before.iter()) {
        for (row_after, row_before) in table_after.iter_mut().zip(table_before.iter()) {
            let (Some(a), Some(b)) = (row_after.as_object_mut(), row_before.as_object()) else { continue };
            let added: Vec<String> = a.keys().filter(|k| !b.contains_key(*k)).cloned().collect();
            for k in added {
                let expected = if k == "active" { json!(1) } else { serde_json::Value::Null };
                assert_eq!(a.remove(&k), Some(expected), "new column {k} on old rows");
            }
        }
    }
    assert_eq!(after, before, "tables of v0.1.0, column for column");
    let actors = select_json(&mut conn, "SELECT DISTINCT user_role, reason FROM audit_log").await;
    assert_eq!(actors, [json!({ "user_role": null, "reason": null })]);

    // 0012 flagged the cargo named WHEAT as wheat, so its lots keep asking for protein.
    assert_eq!(
        select_json(&mut conn, "SELECT id, is_wheat FROM cargoes").await,
        [json!({ "id": "c-1", "is_wheat": 1 })]
    );

    // 0006 carried the crane rows over, 0010 dropped the old table.
    assert_eq!(
        select_json(&mut conn, "SELECT id, mode, vessel_name, measured_on, coefficient FROM crane_measurements").await,
        [json!({ "id": "k-m", "mode": "from_own", "vessel_name": "BETA", "measured_on": "2025-08-06", "coefficient": 1.06 })]
    );
    assert_eq!(
        select_json(&mut conn, "SELECT id, mode, coefficient, valid_from FROM crane_working_coefficients").await,
        [json!({ "id": "k-w", "mode": "into_own_starboard", "coefficient": 0.98, "valid_from": "2025-09-03" })]
    );
    let old_table = select_json(&mut conn, "SELECT name FROM sqlite_master WHERE name LIKE '%crane_coefficients%'").await;
    assert_eq!(old_table, Vec::<serde_json::Value>::new());

    // The upgraded database works: a new lot is audited with the operator of app_session.
    exec(
        &mut conn,
        "INSERT INTO app_session (id, operator_name, operator_role) VALUES (1, 'SHIP-OP', 'operator');
         INSERT INTO cargo_lots (id, voyage_id, source_vessel, cargo_id, hold_id, protein_percent, sf,
                                 planned_tons, loaded_tons, load_sequence, loaded_at)
              VALUES ('lot-3', 'voy-1', 'YEKATERINA', 'c-1', 'h-1', 12.5, 1.226, 500, 500, 3, '2026-05-03T08:00:00Z');",
    )
    .await
    .expect("write after the upgrade");
    let audited = select_json(&mut conn, "SELECT user_id FROM audit_log WHERE entity_id = 'lot-3'").await;
    assert_eq!(audited, [json!({ "user_id": "SHIP-OP" })]);
}

#[tokio::test]
async fn no_snapshot_on_first_launch_nor_on_a_current_database() {
    let tmp = TempDir::new("none");
    let db = tmp.0.join("vessel_assistant.db");
    let backups = tmp.0.join("backups");

    assert_eq!(snapshot_before_migrations(&db, &backups, latest_version(), at()).await.unwrap(), None);
    assert!(!db.exists(), "the probe must not create the database file");

    let mut conn = open(&db, true).await;
    migrator(i64::MAX).run(&mut conn).await.unwrap();
    sqlx::Connection::close(conn).await.unwrap();
    assert_eq!(snapshot_before_migrations(&db, &backups, latest_version(), at()).await.unwrap(), None);
    assert!(!backups.exists());
}

// Files written by the stack v0.1.0 shipped with (sqlx 0.8.6 / tauri-plugin-sql 2.4.0), kept as
// bytes in `tests/fixtures/`: the upgraded stack has to accept what is already on users' disks.
// `v0.1.0.sqlite` is `V0_1_0_DATA` at migration 2, `v11.sqlite` the empty schema at 11, and
// `migration-checksums.txt` the `_sqlx_migrations.checksum` sqlx 0.8.6 wrote for 1..=11.
// The checksum is SHA-384 of the SQL bytes `include_str!` compiled in, so a checkout with CRLF
// line endings (git `core.autocrlf` on a Windows host) builds other checksums: the `-crlf`
// files are the same fixtures written by such a build.
const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");

/// The line endings this build compiled the migration files with.
fn crlf_build() -> bool {
    let crlf = vessel_assistant_lib::migrations()[0].sql.contains("\r\n");
    eprintln!("migrations compiled with {} line endings", if crlf { "CRLF" } else { "LF" });
    crlf
}

fn fixture_name(base: &str, ext: &str) -> String {
    if crlf_build() { format!("{base}-crlf.{ext}") } else { format!("{base}.{ext}") }
}

fn fixture_copy(tmp: &TempDir, base: &str) -> PathBuf {
    let db = tmp.0.join("vessel_assistant.db");
    std::fs::copy(Path::new(FIXTURES).join(fixture_name(base, "sqlite")), &db).expect("copy fixture");
    db
}

fn golden_checksums() -> Vec<(i64, String)> {
    std::fs::read_to_string(Path::new(FIXTURES).join(fixture_name("migration-checksums", "txt")))
        .expect("migration-checksums.txt")
        .lines()
        .map(|line| {
            let (version, hex) = line.split_once(' ').expect("<version> <hex>");
            (version.parse().expect("version"), hex.to_string())
        })
        .collect()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn migration_checksums_are_the_ones_sqlx_0_8_wrote() {
    let golden = golden_checksums();
    assert_eq!(golden.len(), 11, "the fixture covers migrations 1..=11");
    let current = migrator(i64::MAX);
    for (version, expected) in golden {
        let migration = current.iter().find(|m| m.version == version).expect("migration still registered");
        assert_eq!(hex(&migration.checksum), expected, "checksum of migration {version}");
    }
}

#[tokio::test]
async fn a_v0_1_0_file_from_the_old_stack_upgrades_on_the_current_one() {
    let tmp = TempDir::new("fixture-v010");
    let db = fixture_copy(&tmp, "v0.1.0");

    let copy = snapshot_before_migrations(&db, &tmp.0.join("backups"), latest_version(), at())
        .await
        .expect("snapshot")
        .expect("a v0.1.0 database needs a snapshot");
    assert!(copy.starts_with(tmp.0.join("backups")));

    let mut conn = open(&db, false).await;
    // sqlx refuses an applied migration whose stored checksum differs (VersionMismatch).
    migrator(i64::MAX).run(&mut conn).await.expect("upgrade a file written by sqlx 0.8");
    let versions = select_json(&mut conn, "SELECT version FROM _sqlx_migrations ORDER BY version").await;
    let versions: Vec<i64> = versions.iter().map(|r| r["version"].as_i64().unwrap()).collect();
    assert_eq!(versions, (1..=latest_version()).collect::<Vec<_>>());
    let old_rows = select_json(&mut conn, "SELECT lower(hex(checksum)) AS c FROM _sqlx_migrations WHERE version <= 2 ORDER BY version").await;
    let golden = golden_checksums();
    assert_eq!(old_rows, [json!({ "c": golden[0].1 }), json!({ "c": golden[1].1 })]);
    let audit = select_json(&mut conn, "SELECT COUNT(*) AS n FROM audit_log").await;
    assert_eq!(audit, [json!({ "n": 12 })], "v0.1.0 audit rows carried over");
    let lots = select_json(&mut conn, "SELECT id, loaded_tons FROM cargo_lots ORDER BY id").await;
    assert_eq!(lots, [json!({ "id": "lot-1", "loaded_tons": 2160.0 }), json!({ "id": "lot-2", "loaded_tons": 1922.0 })]);
}

#[tokio::test]
async fn a_current_file_from_the_old_stack_opens_on_the_current_one() {
    let tmp = TempDir::new("fixture-v11");
    let db = fixture_copy(&tmp, "v11");

    let mut conn = open(&db, false).await;
    migrator(i64::MAX).run(&mut conn).await.expect("a file at 11 written by sqlx 0.8 validates");
    let stored = select_json(&mut conn, "SELECT version, lower(hex(checksum)) AS c FROM _sqlx_migrations WHERE version <= 11 ORDER BY version").await;
    let golden: Vec<serde_json::Value> =
        golden_checksums().into_iter().map(|(v, c)| json!({ "version": v, "c": c })).collect();
    assert_eq!(stored, golden, "no applied checksum was rewritten");
}
