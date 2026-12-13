import type { Db, SqlValue } from './db';

export interface AuditEntry {
  id: number;
  entity_type: string;
  entity_id: string;
  action: 'insert' | 'update' | 'delete';
  /** JSON text — leave parsing to caller. */
  old_value: string | null;
  new_value: string | null;
  /** Operator name from `app_session` at write time. */
  user_id: string | null;
  user_role: string | null;
  /** Set only for a correction of a closed voyage. */
  reason: string | null;
  created_at: string;
}

export interface AuditFilter {
  entity_type?: string;
  entity_id?: string;
  /** Inclusive ISO YYYY-MM-DD lower bound on created_at. */
  since?: string;
  /** Cap on rows returned. Default 200. */
  limit?: number;
}

/**
 * Read-only access to the audit_log table (TZ §8 / FR-10).
 *
 * Writes are produced exclusively by SQLite triggers (see
 * `0002_audit_triggers.sql`; `0003` stamps them with `app_session`) so every
 * mutation source — services, raw SQL, future imports — is captured
 * uniformly. This service only reads.
 */
export class AuditLogService {
  constructor(private readonly db: Db) {}

  async list(filter: AuditFilter = {}): Promise<AuditEntry[]> {
    const where: string[] = [];
    const params: SqlValue[] = [];

    if (filter.entity_type) {
      where.push('entity_type = ?');
      params.push(filter.entity_type);
    }
    if (filter.entity_id) {
      where.push('entity_id = ?');
      params.push(filter.entity_id);
    }
    if (filter.since) {
      where.push('created_at >= ?');
      params.push(filter.since);
    }

    const limit = filter.limit ?? 200;
    const sql =
      `SELECT id, entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason, created_at
         FROM audit_log` +
      (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
      ` ORDER BY created_at DESC, id DESC
         LIMIT ?`;
    params.push(limit);

    return await this.db.select<AuditEntry>(sql, params);
  }

  /**
   * The audit trail of one voyage, oldest first (FR-10 export). Allocations and OGV children are
   * matched through the operation / OGV ids the log itself recorded for the voyage, so rows survive
   * a deleted parent (a backup restore). The edits of the reference rows the voyage uses are in it
   * too (PROJ-0021/13): its vessel, the holds of that vessel, its ports, the cargoes of its lots, hold
   * parameters and OGV receipts, the cranes of its operations and crane sheet — a hold volume
   * corrected after the voyage closed changes its Load Plan. Crane measurements and working
   * coefficients stay out: they belong to the crane, not to one voyage.
   */
  async listForVoyage(voyage_id: string, opts: { limit?: number } = {}): Promise<AuditEntry[]> {
    const params: SqlValue[] = Array<SqlValue>(14).fill(voyage_id);
    let sql = `WITH voyage_ops(id) AS (
         SELECT id FROM operations WHERE voyage_id = ?
         UNION
         SELECT entity_id FROM audit_log
          WHERE entity_type = 'operations'
            AND ? IN (json_extract(old_value, '$.voyage_id'), json_extract(new_value, '$.voyage_id'))
       ),
       voyage_ogv(id) AS (
         SELECT id FROM ogv_vessels WHERE voyage_id = ?
         UNION
         SELECT entity_id FROM audit_log
          WHERE entity_type = 'ogv_vessels'
            AND ? IN (json_extract(old_value, '$.voyage_id'), json_extract(new_value, '$.voyage_id'))
       ),
       voyage_refs(entity_type, id) AS (
         SELECT 'vessels', vessel_id FROM voyages WHERE id = ?
         UNION SELECT 'ports', loading_port_id FROM voyages WHERE id = ? AND loading_port_id IS NOT NULL
         UNION SELECT 'ports', discharging_port_id FROM voyages WHERE id = ? AND discharging_port_id IS NOT NULL
         UNION SELECT 'cargoes', cargo_id FROM cargo_lots WHERE voyage_id = ?
         UNION SELECT 'cargoes', cargo_id FROM hold_cargo_parameters WHERE voyage_id = ?
         UNION SELECT 'cargoes', r.cargo_id FROM ogv_receipts r WHERE r.cargo_id IS NOT NULL AND r.ogv_id IN (SELECT id FROM voyage_ogv)
         UNION SELECT 'cranes', crane_id FROM operations WHERE voyage_id = ? AND crane_id IS NOT NULL
         UNION SELECT 'cranes', crane_id FROM crane_shift_records WHERE voyage_id = ?
       )
       SELECT id, entity_type, entity_id, action, old_value, new_value, user_id, user_role, reason, created_at
         FROM audit_log
        WHERE (entity_type = 'voyages' AND entity_id = ?)
           OR (entity_type IN ('cargo_lots', 'cargo_layers', 'operations', 'sof_events', 'hold_cargo_parameters',
                               'crane_shift_records', 'ogv_vessels', 'sof_time_sheets', 'documents')
               AND ? IN (json_extract(old_value, '$.voyage_id'), json_extract(new_value, '$.voyage_id')))
           OR (entity_type IN ('discharge_allocations', 'shift_allocations')
               AND (json_extract(old_value, '$.operation_id') IN (SELECT id FROM voyage_ops)
                    OR json_extract(new_value, '$.operation_id') IN (SELECT id FROM voyage_ops)))
           OR ((entity_type, entity_id) IN (SELECT entity_type, id FROM voyage_refs))
           OR (entity_type = 'holds'
               AND (SELECT vessel_id FROM voyages WHERE id = ?)
                   IN (json_extract(old_value, '$.vessel_id'), json_extract(new_value, '$.vessel_id')))
           OR (entity_type IN ('ogv_holds', 'ogv_receipts', 'ogv_sequence_steps')
               AND (json_extract(old_value, '$.ogv_id') IN (SELECT id FROM voyage_ogv)
                    OR json_extract(new_value, '$.ogv_id') IN (SELECT id FROM voyage_ogv)))
        ORDER BY created_at, id`;
    if (opts.limit !== undefined) {
      sql += ` LIMIT ?`;
      params.push(opts.limit);
    }
    return await this.db.select<AuditEntry>(sql, params);
  }

  /** Distinct entity_type values currently present in the log. */
  async listEntityTypes(): Promise<string[]> {
    const rows = await this.db.select<{ entity_type: string }>(
      `SELECT DISTINCT entity_type FROM audit_log ORDER BY entity_type`,
    );
    return rows.map((r) => r.entity_type);
  }
}
