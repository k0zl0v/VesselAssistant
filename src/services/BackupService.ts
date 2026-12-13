import { AuditLogService } from './AuditLogService';
import type { AutoBackupHook } from './AutoBackupService';
import type { BatchStatement, Db, SqlValue } from './db';
import { AppError } from './errors';
import { SOF_EVENT_TYPE_SEED } from './sofCategories';
import { PROTEIN_ALLOWED } from './types';
import { SessionService } from './SessionService';
import { isVerified } from './sessionTrust';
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
      'active',
    ],
  },
  {
    name: 'cargoes',
    columns: ['id', 'name', 'default_protein', 'unit', 'density', 'active', 'is_wheat'],
  },
  {
    name: 'ports',
    columns: ['id', 'name', 'code', 'time_zone', 'active'],
  },
  {
    name: 'cranes',
    columns: ['id', 'name', 'notes', 'active'],
  },
  {
    name: 'sof_event_types',
    columns: ['id', 'key', 'name', 'default_description', 'active', 'sort_order'],
  },
  {
    name: 'holds',
    columns: ['id', 'vessel_id', 'hold_no', 'volume_m3', 'notes', 'active'],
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

export const SCHEMA_VERSION = 8;

/**
 * v1 predates `audit_log.user_role`/`reason`, v2 the crane/OGV/time-sheet tables and the
 * extra `documents` columns (0006–0009), v3 the drop of `crane_coefficients` (0010), v4
 * `cargoes.is_wheat` (0012, filled by `withCargoWheatFlag`), v5 the port time zone, the typical
 * SOF events and shifting (0013–0015); other missing tables and columns import as empty/NULL,
 * except `sof_event_types`: a snapshot without it keeps the seeded types (`withDefaults`); v6
 * predates `role_pins` (0016): a snapshot without them leaves the local PINs (`restorePinInserts`);
 * v7 predates the `active` flag of vessels, holds, ports and cranes (0017): their rows import active.
 */
const ACCEPTED_SCHEMA_VERSIONS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 6, 7, SCHEMA_VERSION]);

/**
 * The value a row of a snapshot or a voyage file gives a column; a column the file predates is NULL,
 * except a NOT NULL column with a default the file cannot have known: `active` (0017) → active.
 */
function cell(row: Row, column: string): SqlValue {
  const v = row[column];
  if (v !== undefined) return v as SqlValue;
  return column === 'active' ? 1 : null;
}

/**
 * The role PINs travel with a backup as hashes (ADR-0012): a database restored on a new computer
 * keeps its administrators. The wrong-attempt counter and the lockout stay behind; `role_pins` is
 * therefore outside `TABLES` and its wipe-and-insert (`restorePinInserts`).
 */
const ROLE_PIN_COLUMNS: readonly string[] = ['id', 'person_name', 'role', 'salt', 'hash', 'iterations', 'updated_at'];

type Row = Record<string, SqlValue>;

/**
 * Configuration a restore replaces whole, without auditing the swap: the typical SOF events. Every
 * database is seeded with them (0014), so auditing their wipe would write seventeen rows into the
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

/** A snapshot older than 0014 has no typical SOF events; the restored database keeps the seeded ones. */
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

  const pinCols = ROLE_PIN_COLUMNS.map((c) => `"${c}"`).join(', ');
  tables.role_pins = await db.select<Record<string, SqlValue>>(`SELECT ${pinCols} FROM role_pins ORDER BY "id"`);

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

/** `kind` of a voyage project file (FR-15); a full backup has none. */
export const VOYAGE_FILE_KIND = 'vessel-assistant/voyage';

/** One voyage with everything it needs to open on another computer (FR-15, S-10). */
export interface VoyageEnvelope extends BackupEnvelope {
  kind: typeof VOYAGE_FILE_KIND;
  voyage: { id: string; voyage_no: string; vessel_name: string };
}

/** Reference tables a voyage file carries and the import matches to rows the target already has. */
const REFERENCE_TABLES = ['vessels', 'cargoes', 'ports', 'cranes', 'holds'] as const;
type ReferenceTable = (typeof REFERENCE_TABLES)[number];

/** Which reference table each foreign-key column of the voyage rows points into. */
const REFERENCE_COLUMNS: Readonly<Record<string, ReferenceTable>> = {
  vessel_id: 'vessels',
  cargo_id: 'cargoes',
  loading_port_id: 'ports',
  discharging_port_id: 'ports',
  crane_id: 'cranes',
  hold_id: 'holds',
  source_hold: 'holds',
  target_hold: 'holds',
  source_hold_id: 'holds',
  target_hold_id: 'holds',
};

/** The rows of the voyage itself, in FK order; `where` selects them by the voyage id. */
const VOYAGE_ROWS: readonly { table: string; where: string }[] = [
  { table: 'voyages', where: 'id = ?' },
  { table: 'hold_cargo_parameters', where: 'voyage_id = ?' },
  { table: 'cargo_lots', where: 'voyage_id = ?' },
  { table: 'cargo_layers', where: 'voyage_id = ?' },
  { table: 'operations', where: 'voyage_id = ?' },
  { table: 'discharge_allocations', where: 'operation_id IN (SELECT id FROM operations WHERE voyage_id = ?)' },
  { table: 'shift_allocations', where: 'operation_id IN (SELECT id FROM operations WHERE voyage_id = ?)' },
  { table: 'crane_shift_records', where: 'voyage_id = ?' },
  { table: 'ogv_vessels', where: 'voyage_id = ?' },
  { table: 'ogv_holds', where: 'ogv_id IN (SELECT id FROM ogv_vessels WHERE voyage_id = ?)' },
  { table: 'ogv_receipts', where: 'ogv_id IN (SELECT id FROM ogv_vessels WHERE voyage_id = ?)' },
  { table: 'ogv_sequence_steps', where: 'ogv_id IN (SELECT id FROM ogv_vessels WHERE voyage_id = ?)' },
  { table: 'sof_time_sheets', where: 'voyage_id = ?' },
  { table: 'sof_events', where: 'voyage_id = ?' },
  { table: 'documents', where: 'voyage_id = ?' },
];

const columnsOf = (table: string): readonly string[] => TABLES.find((t) => t.name === table)!.columns;
const quoted = (cols: readonly string[]) => cols.map((c) => `"${c}"`).join(', ');

function parseVoyageEnvelope(json: string): VoyageEnvelope {
  let envelope: VoyageEnvelope;
  try {
    envelope = JSON.parse(json) as VoyageEnvelope;
  } catch {
    throw new AppError('project.invalid');
  }
  const voyages = envelope?.tables?.voyages;
  if (
    envelope?.kind !== VOYAGE_FILE_KIND ||
    !ACCEPTED_SCHEMA_VERSIONS.has(envelope.schema_version) ||
    !Array.isArray(voyages) ||
    voyages.length !== 1 ||
    voyages[0]!.id !== envelope.voyage?.id ||
    (envelope.tables.vessels ?? []).length !== 1
  ) {
    throw new AppError('project.invalid');
  }
  return envelope;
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
      throw new AppError('backup.schema_unsupported', {
        got: String(envelope.schema_version ?? '—'),
        expected: [...ACCEPTED_SCHEMA_VERSIONS].join(', '),
      });
    }
    if (!envelope.tables || typeof envelope.tables !== 'object') {
      throw new AppError('backup.invalid');
    }
    if ((envelope as Partial<VoyageEnvelope>).kind !== undefined) {
      // A voyage file holds one voyage: restoring it would wipe every other one (FR-15 imports it instead).
      throw new AppError('backup.voyage_file');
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
    const pinInserts = await this.restorePinInserts(envelope);
    // The local PINs go while the audit triggers are still there, so their removal is audited.
    if (pinInserts.length > 0) batch.push({ sql: `DELETE FROM role_pins`, params: [] });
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
        const params: SqlValue[] = columns.map((c) => cell(row, c));
        batch.push({ sql, params });
      }
    }
    batch.push(...pinInserts);
    for (const tr of auditTriggers) batch.push({ sql: tr.sql, params: [] });
    if (batch.length > 0) await this.db.executeBatch(batch);
  }

  /**
   * FR-15: one voyage in one file — the voyage rows (lots, layers, operations and their allocations,
   * crane sheet, OGV, SOF and its time sheet, documents), the reference rows they point to (vessel
   * with its holds, cargoes, ports, cranes, the SOF event types its events use) and the voyage's audit
   * trail (`AuditLogService.listForVoyage`). Crane measurements and working coefficients are shared
   * reference data and stay out, as in the voyage audit export. Open to every role, like any export.
   */
  async exportVoyageToJson(voyage_id: string, exportedAt: Date = new Date()): Promise<string> {
    const [voyage] = await this.db.select<{ id: string; voyage_no: string; vessel_id: string; loading_port_id: string | null; discharging_port_id: string | null }>(
      `SELECT id, voyage_no, vessel_id, loading_port_id, discharging_port_id FROM voyages WHERE id = ?`,
      [voyage_id],
    );
    if (!voyage) throw new AppError('voyage.not_found', { voyage_id });
    const tables: Record<string, Row[]> = {};
    for (const { table, where } of VOYAGE_ROWS) {
      tables[table] = await this.db.select<Row>(`SELECT ${quoted(columnsOf(table))} FROM ${table} WHERE ${where} ORDER BY "id"`, [voyage_id]);
    }
    const ids = (table: string, column: string) =>
      [...new Set((tables[table] ?? []).map((r) => r[column]).filter((v): v is string => typeof v === 'string'))];
    const byIds = async (table: string, list: string[]) =>
      list.length === 0
        ? []
        : await this.db.select<Row>(
            `SELECT ${quoted(columnsOf(table))} FROM ${table} WHERE id IN (${list.map(() => '?').join(', ')}) ORDER BY "id"`,
            list,
          );
    tables.vessels = await byIds('vessels', [voyage.vessel_id]);
    tables.holds = await this.db.select<Row>(`SELECT ${quoted(columnsOf('holds'))} FROM holds WHERE vessel_id = ? ORDER BY "id"`, [voyage.vessel_id]);
    tables.cargoes = await byIds('cargoes', [
      ...new Set([...ids('hold_cargo_parameters', 'cargo_id'), ...ids('cargo_lots', 'cargo_id'), ...ids('ogv_receipts', 'cargo_id')]),
    ]);
    tables.ports = await byIds('ports', [voyage.loading_port_id, voyage.discharging_port_id].filter((p): p is string => p !== null));
    tables.cranes = await byIds('cranes', [...new Set([...ids('operations', 'crane_id'), ...ids('crane_shift_records', 'crane_id')])]);
    const keys = ids('sof_events', 'category');
    tables.sof_event_types =
      keys.length === 0
        ? []
        : await this.db.select<Row>(
            `SELECT ${quoted(columnsOf('sof_event_types'))} FROM sof_event_types WHERE key IN (${keys.map(() => '?').join(', ')}) ORDER BY "id"`,
            keys,
          );
    tables.audit_log = (await new AuditLogService(this.db).listForVoyage(voyage_id)) as unknown as Row[];

    const [vessel] = tables.vessels;
    const envelope: VoyageEnvelope = {
      kind: VOYAGE_FILE_KIND,
      schema_version: SCHEMA_VERSION,
      exported_at: exportedAt.toISOString(),
      voyage: { id: voyage.id, voyage_no: voyage.voyage_no, vessel_name: String(vessel?.name ?? '') },
      tables,
    };
    return JSON.stringify(envelope, null, 2);
  }

  /**
   * FR-15: adds the voyage of a project file to this database, all or nothing, and leaves every
   * other row as it was. Refused whole, before the auto-copy and before any write: a file that is
   * not a voyage file (`project.invalid`), a protein outside FR-19 (`protein.invalid`), a voyage whose
   * vessel and number this database already has (`project.voyage_exists`, owner decision: reject,
   * never merge or overwrite), a hold this database knows with another volume (`project.hold_conflict`).
   *
   * Reference rows are matched to the target's own: the same id, else the same name (a hold by its
   * vessel and number); only what is missing is inserted, and audited as the target's operator. The
   * voyage rows keep their ids, their reference columns point to the matched rows. They and the
   * voyage's audit trail go in with the audit triggers dropped and recreated in the same batch, as in
   * a restore (ADR-0006), so the trail of PC A follows field for field after the target's own rows.
   */
  async importVoyageFromJson(json: string): Promise<{ voyage_id: string }> {
    const envelope = parseVoyageEnvelope(json);
    assertProteinAllowed(envelope);
    await assertCanWrite(this.db);
    const t = envelope.tables;
    const voyage = t.voyages![0]!;
    const fileVessel = t.vessels![0]!;

    const batch: BatchStatement[] = [];
    const map: Record<ReferenceTable, Map<string, string>> = {
      vessels: new Map(), cargoes: new Map(), ports: new Map(), cranes: new Map(), holds: new Map(),
    };
    const queue = (table: string, row: Row) => {
      const cols = columnsOf(table);
      batch.push({
        sql: `INSERT INTO ${table} (${quoted(cols)}) VALUES (${cols.map(() => '?').join(', ')})`,
        params: cols.map((c) => cell(row, c)),
      });
    };
    const local = async (table: string, id: string, byName: string | null, name: SqlValue | undefined) => {
      const [same] = await this.db.select<{ id: string }>(`SELECT id FROM ${table} WHERE id = ?`, [id]);
      if (same) return same.id;
      if (byName === null || typeof name !== 'string') return null;
      const [named] = await this.db.select<{ id: string }>(`SELECT id FROM ${table} WHERE ${byName} LIMIT 1`, [name]);
      return named?.id ?? null;
    };

    // The vessel first: it decides whether the voyage is already here.
    const vesselId = (await local('vessels', String(fileVessel.id), 'LOWER(name) = LOWER(?)', fileVessel.name)) ?? String(fileVessel.id);
    map.vessels.set(String(fileVessel.id), vesselId);
    const [existing] = await this.db.select<{ voyage_no: string; vessel: string }>(
      `SELECT v.voyage_no, s.name AS vessel FROM voyages v JOIN vessels s ON s.id = v.vessel_id
        WHERE v.id = ? OR (v.vessel_id = ? AND v.voyage_no = ?) LIMIT 1`,
      [String(voyage.id), vesselId, String(voyage.voyage_no)],
    );
    if (existing) throw new AppError('project.voyage_exists', { vessel: existing.vessel, voyage_no: existing.voyage_no });
    if (vesselId === String(fileVessel.id)) {
      const [taken] = await this.db.select<{ id: string }>(`SELECT id FROM vessels WHERE id = ?`, [vesselId]);
      if (!taken) queue('vessels', fileVessel);
    }

    for (const hold of [...(t.holds ?? [])].sort((x, y) => Number(x.hold_no) - Number(y.hold_no))) {
      const [mine] = await this.db.select<{ id: string; volume_m3: number }>(
        `SELECT id, volume_m3 FROM holds WHERE id = ? OR (vessel_id = ? AND hold_no = ?) ORDER BY id = ? DESC LIMIT 1`,
        [String(hold.id), vesselId, Number(hold.hold_no), String(hold.id)],
      );
      if (mine && mine.volume_m3 !== hold.volume_m3) {
        const [v] = await this.db.select<{ name: string }>(`SELECT name FROM vessels WHERE id = ?`, [vesselId]);
        throw new AppError('project.hold_conflict', {
          vessel: v?.name ?? String(fileVessel.name), hold_no: Number(hold.hold_no), local_m3: mine.volume_m3, file_m3: Number(hold.volume_m3),
        });
      }
      map.holds.set(String(hold.id), mine?.id ?? String(hold.id));
      if (!mine) queue('holds', { ...hold, vessel_id: vesselId });
    }
    for (const table of ['cargoes', 'ports', 'cranes'] as const) {
      for (const row of t[table] ?? []) {
        const id = await local(table, String(row.id), 'LOWER(name) = LOWER(?)', row.name);
        map[table].set(String(row.id), id ?? String(row.id));
        if (!id) queue(table, row);
      }
    }
    for (const type of t.sof_event_types ?? []) {
      const [known] = await this.db.select<{ id: string }>(`SELECT id FROM sof_event_types WHERE key = ? OR id = ?`, [String(type.key), String(type.id)]);
      if (!known) queue('sof_event_types', type);
    }

    await this.autoBackup.snapshot('import_project');

    const auditTriggers = await this.db.select<{ name: string; sql: string }>(
      `SELECT name, sql FROM sqlite_master
        WHERE type = 'trigger' AND tbl_name <> 'audit_log' AND name LIKE 'audit\\_%' ESCAPE '\\'
        ORDER BY name`,
    );
    for (const tr of auditTriggers) batch.push({ sql: `DROP TRIGGER "${tr.name}"`, params: [] });
    const remap = (row: Row): Row => {
      const out: Row = { ...row };
      for (const [col, table] of Object.entries(REFERENCE_COLUMNS)) {
        const v = out[col];
        if (typeof v === 'string') out[col] = map[table].get(v) ?? v;
      }
      return out;
    };
    for (const { table } of VOYAGE_ROWS) for (const row of t[table] ?? []) queue(table, remap(row));
    const auditCols = columnsOf('audit_log').filter((c) => c !== 'id');
    for (const row of [...(t.audit_log ?? [])].sort((x, y) => Number(x.id) - Number(y.id))) {
      batch.push({
        sql: `INSERT INTO audit_log (${quoted(auditCols)}) VALUES (${auditCols.map(() => '?').join(', ')})`,
        params: auditCols.map((c) => (row[c] === undefined ? null : (row[c] as SqlValue))),
      });
    }
    for (const tr of auditTriggers) batch.push({ sql: tr.sql, params: [] });
    await this.db.executeBatch(batch);
    return { voyage_id: String(voyage.id) };
  }

  /**
   * The PINs of the snapshot replace the local ones only when the snapshot has an administrator
   * PIN and either this computer has no PIN yet (a new computer) or a PIN-verified administrator
   * restores. Otherwise the local PINs stay: an operator cannot bring in PINs of their own making,
   * and a snapshot without an administrator cannot leave the database without one. Like every
   * snapshot row, the inserts write no audit rows of their own.
   */
  private async restorePinInserts(envelope: BackupEnvelope): Promise<BatchStatement[]> {
    const rows = envelope.tables.role_pins ?? [];
    if (!rows.some((r) => r.role === 'admin')) return [];
    const [local] = await this.db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM role_pins`);
    if ((local?.n ?? 0) > 0) {
      const session = await new SessionService(this.db).current();
      if (!session || session.operator_role !== 'admin' || !isVerified(this.db, session)) return [];
    }
    const colList = ROLE_PIN_COLUMNS.map((c) => `"${c}"`).join(', ');
    const placeholders = ROLE_PIN_COLUMNS.map(() => '?').join(', ');
    return rows.map((row) => ({
      sql: `INSERT INTO role_pins (${colList}) VALUES (${placeholders})`,
      params: ROLE_PIN_COLUMNS.map((c) => (row[c] === undefined ? null : (row[c] as SqlValue))),
    }));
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
