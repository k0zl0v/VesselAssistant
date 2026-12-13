import type { AutoBackupHook } from './AutoBackupService';
import type { BatchStatement, Db, SqlValue } from './db';
import { AppError } from './errors';
import { SOF_EVENT_TYPE_SEED } from './sofCategories';
import { PROTEIN_ALLOWED } from './types';
import { assertCanWrite } from './voyageGuard';
import { nameSaysWheat } from './wheat';

/**
 * Tables in FK-dependency order for INSERT (parents before children).
 * Reverse this list for DELETE.
 *
 * The columns array is the canonical column list per table — derived
 * directly from the migrations in `src-tauri/migrations/` (TZ §9).
 * If the schema changes, bump SCHEMA_VERSION and update both ends here.
 */
interface TableSpec {
  readonly name: string;
  readonly columns: readonly string[];
}

const TABLES: readonly TableSpec[] = [
  {
    name: 'vessels',
    columns: [
      'id',
      'name',
      'flag',
      'owner',
      'imo',
      'default_fill_percent',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'cargoes',
    columns: ['id', 'name', 'default_protein', 'unit', 'density', 'active', 'is_wheat'],
  },
  {
    name: 'ports',
    columns: ['id', 'name', 'code', 'time_zone'],
  },
  {
    name: 'cranes',
    columns: ['id', 'name', 'notes'],
  },
  {
    name: 'sof_event_types',
    columns: ['id', 'key', 'name', 'default_description', 'active', 'sort_order'],
  },
  {
    name: 'holds',
    columns: ['id', 'vessel_id', 'hold_no', 'volume_m3', 'notes'],
  },
  {
    name: 'voyages',
    columns: [
      'id',
      'vessel_id',
      'voyage_no',
      'loading_port_id',
      'discharging_port_id',
      'status',
      'arrived_at',
      'nor_at',
      'berthed_at',
      'operations_started_at',
      'operations_ended_at',
      'departed_at',
      'created_at',
      'updated_at',
    ],
  },
  {
    name: 'hold_cargo_parameters',
    columns: [
      'id',
      'voyage_id',
      'vessel_id',
      'hold_id',
      'cargo_id',
      'protein_percent',
      'sf',
      'fill_percent',
    ],
  },
  {
    name: 'cargo_lots',
    columns: [
      'id',
      'voyage_id',
      'source_vessel',
      'cargo_id',
      'hold_id',
      'protein_percent',
      'sf',
      'planned_tons',
      'loaded_tons',
      'bl_no',
      'load_sequence',
      'loaded_at',
    ],
  },
  {
    name: 'cargo_layers',
    columns: [
      'id',
      'cargo_lot_id',
      'voyage_id',
      'hold_id',
      'source_vessel',
      'loaded_tons',
      'remaining_tons',
      'load_sequence',
      'layer_status',
    ],
  },
  {
    name: 'operations',
    columns: [
      'id',
      'voyage_id',
      'type',
      'event_date',
      'time_from',
      'time_to',
      'source_hold',
      'target_hold',
      'crane_id',
      'tons',
      'description',
      'cargo_lot_id',
      'created_at',
    ],
  },
  {
    name: 'discharge_allocations',
    columns: [
      'id',
      'operation_id',
      'cargo_layer_id',
      'cargo_lot_id',
      'hold_id',
      'source_vessel',
      'discharged_tons',
      'created_at',
    ],
  },
  {
    name: 'shift_allocations',
    columns: [
      'id',
      'operation_id',
      'cargo_lot_id',
      'from_layer_id',
      'to_layer_id',
      'source_hold_id',
      'target_hold_id',
      'source_vessel',
      'tons',
      'created_at',
    ],
  },
  {
    name: 'crane_measurements',
    columns: [
      'id',
      'crane_id',
      'mode',
      'vessel_name',
      'measured_on',
      'coefficient',
      'excluded',
      'note',
      'created_at',
    ],
  },
  {
    name: 'crane_working_coefficients',
    columns: [
      'id',
      'crane_id',
      'mode',
      'coefficient',
      'valid_from',
      'note',
      'created_at',
    ],
  },
  {
    name: 'crane_shift_records',
    columns: [
      'id',
      'voyage_id',
      'shift_date',
      'crane_id',
      'mode',
      'scale_tons',
      'coefficient',
      'corrected_tons',
      'operation_id',
      'note',
      'created_at',
    ],
  },
  {
    name: 'ogv_vessels',
    columns: [
      'id',
      'voyage_id',
      'name',
      'status',
      'created_at',
    ],
  },
  {
    name: 'ogv_holds',
    columns: [
      'id',
      'ogv_id',
      'hold_no',
      'planned_tons',
    ],
  },
  {
    name: 'ogv_receipts',
    columns: [
      'id',
      'ogv_id',
      'ogv_hold_id',
      'source_kind',
      'source_name',
      'cargo_id',
      'tons',
      'started_at',
      'completed_at',
      'operation_id',
      'note',
      'created_at',
    ],
  },
  {
    name: 'ogv_sequence_steps',
    columns: [
      'id',
      'ogv_id',
      'step_no',
      'ogv_hold_id',
      'planned_tons',
      'label',
    ],
  },
  {
    name: 'sof_time_sheets',
    columns: [
      'id',
      'voyage_id',
      'shipping_company',
      'cargo_description',
      'cargo_documents_on_board',
      'charter_party',
      'bill_weight_tons',
      'nor_accepted_note',
      'updated_at',
    ],
  },
  {
    name: 'sof_events',
    columns: [
      'id',
      'voyage_id',
      'event_date',
      'time_from',
      'time_to',
      'category',
      'description',
      'daily_qty',
      'total_qty',
    ],
  },
  {
    name: 'documents',
    columns: [
      'id',
      'voyage_id',
      'document_type',
      'revision',
      'generated_at',
      'local_file_path',
      'status',
      'file_name',
      'byte_size',
      'created_by',
      'note',
    ],
  },
  {
    name: 'audit_log',
    columns: [
      'id',
      'entity_type',
      'entity_id',
      'action',
      'old_value',
      'new_value',
      'user_id',
      'user_role',
      'reason',
      'created_at',
    ],
  },
];

/** The tables and columns a backup carries; `backup.test.ts` checks them against the migrated schema. */
export const BACKUP_TABLES: readonly TableSpec[] = TABLES;

export const SCHEMA_VERSION = 6;

/**
 * v1 predates `audit_log.user_role`/`reason`, v2 the crane/OGV/time-sheet tables and the
 * extra `documents` columns (0006–0009), v3 the drop of `crane_coefficients` (0010), v4
 * `cargoes.is_wheat` (0012, filled by `withCargoWheatFlag`), v5 the port time zone, the typical
 * SOF events and shifting (0013–0015); other missing tables and columns import as empty/NULL,
 * except `sof_event_types`: a snapshot without it keeps the seeded types (`withDefaults`).
 */
const ACCEPTED_SCHEMA_VERSIONS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, SCHEMA_VERSION]);

type Row = Record<string, SqlValue>;

/**
 * Configuration a restore replaces whole, without auditing the swap: the typical SOF events. Every
 * database is seeded with them (0012), so auditing their wipe would write seventeen rows into the
 * log of a fresh database and move the ids of the snapshot's own log (ADR-0006). Edits of a type are
 * audited as usual; the snapshot's rows replace the target's after the audit triggers are dropped.
 */
const REPLACED_UNAUDITED: ReadonlySet<string> = new Set(['sof_event_types']);

/** 0006's mapping of the old (operation_type, side) pair to a crane mode; null for shifting and the like. */
function legacyCraneMode(row: Row): string | null {
  if (row.operation_type === 'discharging') return 'from_own';
  if (row.operation_type !== 'loading') return null;
  return row.side === 'STARBOARD' ? 'into_own_starboard' : 'into_own_port';
}

/**
 * A v1/v2 snapshot predates 0006, so its `crane_coefficients` rows were never carried over:
 * do what 0006 did on upgrade (vessel-specific → measurement, vessel-agnostic → working value,
 * the first value per (crane, mode, date) wins). A v3 snapshot already holds the carried rows;
 * its legacy table is dropped like the database's own (0010).
 */
function withLegacyCraneRows(envelope: BackupEnvelope): Record<string, Row[]> {
  const { crane_coefficients: legacy = [], ...tables } = envelope.tables;
  if (envelope.schema_version >= 3 || legacy.length === 0) return tables;
  const measurements = [...(tables.crane_measurements ?? [])];
  const working = [...(tables.crane_working_coefficients ?? [])];
  const workingKeys = new Set(working.map((w) => `${w.crane_id}|${w.mode}|${w.valid_from}`));
  // NOT NULL created_at without a source value: the moment the snapshot was taken, in SQLite's format.
  const created_at = envelope.exported_at.replace('T', ' ').slice(0, 19);
  for (const row of legacy) {
    const mode = legacyCraneMode(row);
    if (mode === null) continue;
    if (row.vessel_name !== null && row.vessel_name !== undefined) {
      measurements.push({
        id: row.id!, crane_id: row.crane_id!, mode, vessel_name: row.vessel_name,
        measured_on: row.valid_from!, coefficient: row.coefficient!, excluded: 0, note: null, created_at,
      });
      continue;
    }
    const key = `${row.crane_id}|${mode}|${row.valid_from}`;
    if (workingKeys.has(key)) continue;
    workingKeys.add(key);
    working.push({
      id: row.id!, crane_id: row.crane_id!, mode, coefficient: row.coefficient!, valid_from: row.valid_from!, note: null, created_at,
    });
  }
  return { ...tables, crane_measurements: measurements, crane_working_coefficients: working };
}

/**
 * A snapshot older than v5 predates `cargoes.is_wheat`: flag its cargoes by the rule migration
 * 0012 applied to the database itself (the name says wheat or пшеница), so a restore keeps
 * asking for protein where the upgraded database would (FR-19).
 */
function withCargoWheatFlag(tables: Record<string, Row[]>, schema_version: number): Record<string, Row[]> {
  if (schema_version >= 5 || !tables.cargoes) return tables;
  const cargoes = tables.cargoes.map((c) => ({ ...c, is_wheat: nameSaysWheat(String(c.name ?? '')) ? 1 : 0 }));
  return { ...tables, cargoes };
}

/** A snapshot older than 0012 has no typical SOF events; the restored database keeps the seeded ones. */
function withDefaults(envelope: BackupEnvelope, tables: Record<string, Row[]>): Record<string, Row[]> {
  if (envelope.tables.sof_event_types !== undefined) return tables;
  return { ...tables, sof_event_types: SOF_EVENT_TYPE_SEED.map((r) => ({ ...r })) };
}

export interface BackupEnvelope {
  schema_version: number;
  exported_at: string;
  tables: Record<string, Record<string, SqlValue>[]>;
}

/**
 * Dump every TZ §9 table into a single JSON envelope. Order of rows
 * within a table is by primary key (`id`) when present, so output is
 * stable across runs and diff-friendly.
 */
export async function dumpAllTables(db: Db, exportedAt: Date = new Date()): Promise<string> {
  const tables: Record<string, Record<string, SqlValue>[]> = {};
  for (const spec of TABLES) {
    const cols = spec.columns.map((c) => `"${c}"`).join(', ');
    tables[spec.name] = await db.select<Record<string, SqlValue>>(
      `SELECT ${cols} FROM ${spec.name} ORDER BY "id"`,
    );
  }

  const envelope: BackupEnvelope = {
    schema_version: SCHEMA_VERSION,
    exported_at: exportedAt.toISOString(),
    tables,
  };
  return JSON.stringify(envelope, null, 2);
}

/** FR-19 over the whole envelope, so a bad file is refused before the auto-backup and the wipe. */
function assertProteinAllowed(envelope: BackupEnvelope): void {
  for (const table of ['hold_cargo_parameters', 'cargo_lots']) {
    for (const row of envelope.tables[table] ?? []) {
      const value = row.protein_percent;
      if (value === null || value === undefined) continue;
      if (typeof value !== 'number' || !PROTEIN_ALLOWED.includes(value)) {
        throw new AppError('protein.invalid', { value: typeof value === 'number' ? value : String(value) });
      }
    }
  }
}

export class BackupService {
  constructor(
    private readonly db: Db,
    private readonly autoBackup: AutoBackupHook,
  ) {}

  /** Dump every TZ §9 table into a single JSON envelope (see `dumpAllTables`). */
  async exportToJson(): Promise<string> {
    return dumpAllTables(this.db);
  }

  /**
   * Restore a backup envelope into the current DB. Wipe and inserts go as one
   * `executeBatch` (one connection, one BEGIN IMMEDIATE), so a malformed file
   * leaves the DB untouched.
   *
   * Default `wipeFirst: true` because mixing two voyages from different
   * sources via UUID collision is bug-prone — the explicit, safe default
   * is "this backup replaces the project state". Pass `wipeFirst: false`
   * only if you know the two datasets are disjoint.
   *
   * The audit log of the snapshot is carried over verbatim (FR-10, S-10/S-11,
   * `docs/adr/0006-restore-keeps-the-audit-log.md`): the wipe is audited under the
   * current operator, then the audit triggers of the business tables are dropped
   * for the inserts and recreated from their own `sqlite_master` text in the same
   * batch, so the inserts write no synthetic rows of their own. Snapshot rows keep
   * their ids when the target log is empty; otherwise they follow the target's own
   * rows in the snapshot's order — the target's history is immutable and stays.
   */
  async importFromJson(
    json: string,
    opts: { wipeFirst?: boolean } = {},
  ): Promise<void> {
    const envelope = JSON.parse(json) as BackupEnvelope;
    if (!ACCEPTED_SCHEMA_VERSIONS.has(envelope.schema_version)) {
      throw new Error(
        `backup schema_version mismatch: expected one of ${[...ACCEPTED_SCHEMA_VERSIONS].join(', ')}, got ${envelope.schema_version}`,
      );
    }
    if (!envelope.tables || typeof envelope.tables !== 'object') {
      throw new Error('backup envelope is missing `tables` object');
    }

    assertProteinAllowed(envelope);

    const wipeFirst = opts.wipeFirst ?? true;
    await assertCanWrite(this.db);
    await this.autoBackup.snapshot('restore');

    const auditTriggers = await this.db.select<{ name: string; sql: string; tbl_name: string }>(
      `SELECT name, sql, tbl_name FROM sqlite_master
        WHERE type = 'trigger' AND tbl_name <> 'audit_log' AND name LIKE 'audit\\_%' ESCAPE '\\'
        ORDER BY name`,
    );
    const keepAuditIds = await this.auditIsEmpty(
      auditTriggers.map((tr) => tr.tbl_name).filter((name) => !REPLACED_UNAUDITED.has(name)),
    );

    const batch: BatchStatement[] = [];
    if (wipeFirst) {
      // Reverse FK dependency order so children go first. audit_log is
      // append-only (0004 aborts DELETE); the deletes are audited as usual.
      for (let i = TABLES.length - 1; i >= 0; i--) {
        const name = TABLES[i]!.name;
        if (name === 'audit_log' || REPLACED_UNAUDITED.has(name)) continue;
        batch.push({ sql: `DELETE FROM ${name}`, params: [] });
      }
    }
    for (const tr of auditTriggers) batch.push({ sql: `DROP TRIGGER "${tr.name}"`, params: [] });
    if (wipeFirst) for (const name of REPLACED_UNAUDITED) batch.push({ sql: `DELETE FROM ${name}`, params: [] });

    const tables = withDefaults(envelope, withCargoWheatFlag(withLegacyCraneRows(envelope), envelope.schema_version));
    for (const spec of TABLES) {
      const rows = tables[spec.name];
      if (!rows || rows.length === 0) continue;

      const columns = spec.name === 'audit_log' && !keepAuditIds ? spec.columns.filter((c) => c !== 'id') : spec.columns;
      const colList = columns.map((c) => `"${c}"`).join(', ');
      const placeholders = columns.map(() => '?').join(', ');
      const verb = REPLACED_UNAUDITED.has(spec.name) ? 'INSERT OR REPLACE' : 'INSERT';
      const sql = `${verb} INTO ${spec.name} (${colList}) VALUES (${placeholders})`;

      const ordered = spec.name === 'audit_log' ? [...rows].sort((a, b) => Number(a.id) - Number(b.id)) : rows;
      for (const row of ordered) {
        const params: SqlValue[] = columns.map((c) => {
          const v = row[c];
          return v === undefined ? null : (v as SqlValue);
        });
        batch.push({ sql, params });
      }
    }
    for (const tr of auditTriggers) batch.push({ sql: tr.sql, params: [] });
    if (batch.length > 0) await this.db.executeBatch(batch);
  }

  /** True when the log has no row and no audited table has a row whose wipe would write one. */
  private async auditIsEmpty(auditedTables: readonly string[]): Promise<boolean> {
    const tables = [...new Set(auditedTables)];
    const probes = ['SELECT 1 FROM audit_log', ...tables.map((tbl) => `SELECT 1 FROM "${tbl}"`)];
    const rows = await this.db.select<{ any: number }>(
      `SELECT ${probes.map((q) => `EXISTS (${q})`).join(' OR ')} AS any`,
    );
    return !rows[0]?.any;
  }
}
