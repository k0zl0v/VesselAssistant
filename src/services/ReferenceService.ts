import type { BatchStatement, Db, SqlValue } from './db';
import { AppError } from './errors';
import { HoldParametersService } from './HoldParametersService';
import { assertCanEditShared, assertCanWrite, requireReason, withReason, withVoyageGuard } from './voyageGuard';

/** Every edit of reference data carries a reason; the audit triggers of 0010 store it. */
export interface ReferenceEditOptions {
  reason: string;
}

export type VesselPatch = Partial<Pick<Vessel, 'name' | 'flag' | 'owner' | 'imo'>>;
export type HoldPatch = Partial<Pick<Hold, 'hold_no' | 'volume_m3' | 'notes'>>;
export type CargoPatch = Partial<Pick<Cargo, 'name' | 'default_protein'>> & { is_wheat?: boolean };
export type CranePatch = Partial<Pick<Crane, 'name' | 'notes'>>;

/** SF and cargo of the hold on one voyage, saved together with the hold itself (one batch). */
export interface HoldVoyageParameters {
  voyage_id: string;
  cargo_id: string;
  sf: number;
}

/** The reference tables with an `active` flag (FR-02): deactivated rows leave the pickers, not the history. */
export type ReferenceTable = 'vessels' | 'holds' | 'cargoes' | 'cranes' | 'ports';

/**
 * How many rows use a reference row; a used row is deactivated, never deleted. A hold counts as
 * used once its vessel has a voyage: every voyage of the vessel shows it on the Load Plan.
 */
const USAGE: Record<ReferenceTable, string> = {
  // `k` holds the one bound id, so each count reads it without a numbered parameter.
  vessels: `SELECT (SELECT COUNT(*) FROM voyages WHERE vessel_id = (SELECT id FROM k)) AS n`,
  holds: `SELECT (SELECT COUNT(*) FROM voyages v JOIN holds h ON h.vessel_id = v.vessel_id WHERE h.id = (SELECT id FROM k))
               + (SELECT COUNT(*) FROM cargo_lots WHERE hold_id = (SELECT id FROM k))
               + (SELECT COUNT(*) FROM hold_cargo_parameters WHERE hold_id = (SELECT id FROM k)) AS n`,
  cargoes: `SELECT (SELECT COUNT(*) FROM cargo_lots WHERE cargo_id = (SELECT id FROM k))
                 + (SELECT COUNT(*) FROM hold_cargo_parameters WHERE cargo_id = (SELECT id FROM k))
                 + (SELECT COUNT(*) FROM ogv_receipts WHERE cargo_id = (SELECT id FROM k)) AS n`,
  cranes: `SELECT (SELECT COUNT(*) FROM operations WHERE crane_id = (SELECT id FROM k))
                + (SELECT COUNT(*) FROM crane_shift_records WHERE crane_id = (SELECT id FROM k))
                + (SELECT COUNT(*) FROM crane_measurements WHERE crane_id = (SELECT id FROM k))
                + (SELECT COUNT(*) FROM crane_working_coefficients WHERE crane_id = (SELECT id FROM k)) AS n`,
  ports: `SELECT (SELECT COUNT(*) FROM voyages WHERE loading_port_id = (SELECT id FROM k) OR discharging_port_id = (SELECT id FROM k)) AS n`,
};

/** «… FROM voyages v WHERE v.status = 'closed' AND <cond>» — the first closed voyage that uses the row. */
const CLOSED_USERS = {
  vessels: `SELECT v.voyage_no FROM voyages v WHERE v.status = 'closed' AND v.vessel_id = ?`,
  // A hold's volume feeds the capacity of every voyage of its vessel.
  holds: `SELECT v.voyage_no FROM voyages v JOIN holds h ON h.vessel_id = v.vessel_id
           WHERE v.status = 'closed' AND h.id = ?`,
  cargoes: `SELECT v.voyage_no FROM voyages v WHERE v.status = 'closed' AND (
              EXISTS (SELECT 1 FROM cargo_lots l WHERE l.voyage_id = v.id AND l.cargo_id = ?)
              OR EXISTS (SELECT 1 FROM hold_cargo_parameters p WHERE p.voyage_id = v.id AND p.cargo_id = ?))`,
  cranes: `SELECT v.voyage_no FROM voyages v WHERE v.status = 'closed' AND (
             EXISTS (SELECT 1 FROM operations o WHERE o.voyage_id = v.id AND o.crane_id = ?)
             OR EXISTS (SELECT 1 FROM crane_shift_records r WHERE r.voyage_id = v.id AND r.crane_id = ?))`,
} as const;

export interface Vessel {
  id: string;
  name: string;
  flag: string | null;
  owner: string | null;
  imo: string | null;
  default_fill_percent: number;
  /** 0 → deactivated (FR-02): hidden from the pickers of new input, kept in history and exports. */
  active: number;
}

export interface Cargo {
  id: string;
  name: string;
  default_protein: number | null;
  unit: string;
  density: number | null;
  active: number;
  /** 1 → wheat: every lot of it carries a protein grade (FR-19). Set in the reference data, never guessed from the name (0012). */
  is_wheat: number;
}

export interface Hold {
  id: string;
  vessel_id: string;
  hold_no: number;
  volume_m3: number;
  notes: string | null;
  /** 0 → deactivated (FR-02): no new lot or shifting goes into it. */
  active: number;
}

export interface Crane {
  id: string;
  name: string;
  notes: string | null;
  active: number;
}

/** Rows a picker of new input offers: the active ones (FR-02). */
export function activeOnly<T extends { active: number }>(rows: readonly T[]): T[] {
  return rows.filter((r) => r.active !== 0);
}

export class ReferenceService {
  constructor(private readonly db: Db) {}

  /**
   * The UPDATE of a reference row with a reason, checked but not run. Data a closed voyage uses is
   * edited only by a role that may correct a closed voyage (`reference.used_by_closed`), the rest by
   * any writing role. Null when there is nothing to change.
   */
  private async prepareEdit(
    table: keyof typeof CLOSED_USERS,
    id: string,
    columns: Record<string, SqlValue>,
  ): Promise<BatchStatement | null> {
    const [row] = await this.db.select<{ id: string }>(`SELECT id FROM ${table} WHERE id = ?`, [id]);
    if (!row) throw new AppError('reference.not_found', { id });
    const sql = CLOSED_USERS[table];
    const [closed] = await this.db.select<{ voyage_no: string }>(`${sql} LIMIT 1`, sql.split('?').slice(1).map(() => id));
    await assertCanEditShared(this.db, closed?.voyage_no ?? null);
    const names = Object.keys(columns);
    if (names.length === 0) return null;
    return {
      sql: `UPDATE ${table} SET ${names.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
      params: [...Object.values(columns), id],
      expectRowsAffected: 1,
    };
  }

  /** One UPDATE of a reference row with a reason (`prepareEdit`), then the row as it is now. */
  private async edit<T>(
    table: keyof typeof CLOSED_USERS,
    id: string,
    reason: string,
    columns: Record<string, SqlValue>,
  ): Promise<T> {
    const why = requireReason(reason);
    const statement = await this.prepareEdit(table, id, columns);
    if (statement) await this.db.executeBatch(withReason(why, [statement]));
    return (await this.db.select<T>(`SELECT * FROM ${table} WHERE id = ?`, [id]))[0]!;
  }

  async updateVessel(id: string, patch: VesselPatch, opts: ReferenceEditOptions): Promise<Vessel> {
    if (patch.name !== undefined && !patch.name.trim()) throw new AppError('reference.name_required');
    const columns: Record<string, SqlValue> = {};
    if (patch.name !== undefined) columns.name = patch.name.trim();
    if (patch.flag !== undefined) columns.flag = patch.flag?.trim() || null;
    if (patch.owner !== undefined) columns.owner = patch.owner?.trim() || null;
    if (patch.imo !== undefined) columns.imo = patch.imo?.trim() || null;
    // Same text form as the column default `datetime('now')`.
    if (Object.keys(columns).length > 0) columns.updated_at = new Date().toISOString().replace('T', ' ').slice(0, 19);
    return this.edit<Vessel>('vessels', id, opts.reason, columns);
  }

  /**
   * Edits a hold with a reason. With `voyage_parameters` the SF and cargo of the hold on that voyage
   * change in the same batch (`HoldParametersService.prepare`): both or neither, never a hold saved
   * without the SF the form showed (PROJ-0021/13). The voyage guard applies to the parameters.
   */
  async updateHold(
    id: string,
    patch: HoldPatch,
    opts: ReferenceEditOptions & { voyage_parameters?: HoldVoyageParameters },
  ): Promise<Hold> {
    const why = requireReason(opts.reason);
    if (patch.volume_m3 !== undefined && !(patch.volume_m3 > 0)) throw new AppError('hold.volume_invalid');
    if (patch.hold_no !== undefined) {
      if (!Number.isInteger(patch.hold_no) || patch.hold_no < 1) throw new AppError('hold.no_invalid');
      const [taken] = await this.db.select<{ id: string }>(
        `SELECT other.id FROM holds other JOIN holds me ON me.vessel_id = other.vessel_id
          WHERE me.id = ? AND other.id <> me.id AND other.hold_no = ?`,
        [id, patch.hold_no],
      );
      if (taken) throw new AppError('hold.no_taken', { no: patch.hold_no });
    }
    const columns: Record<string, SqlValue> = {};
    if (patch.hold_no !== undefined) columns.hold_no = patch.hold_no;
    if (patch.volume_m3 !== undefined) columns.volume_m3 = patch.volume_m3;
    if (patch.notes !== undefined) columns.notes = patch.notes?.trim() || null;
    const params = opts.voyage_parameters;
    if (!params) return this.edit<Hold>('holds', id, why, columns);

    const plan = await new HoldParametersService(this.db).prepare({ ...params, hold_id: id }, { reason: why });
    await withVoyageGuard(this.db, params.voyage_id, { closed_voyage_reason: why }, async (db) => {
      const hold = await this.prepareEdit('holds', id, columns);
      const statements = [...(plan.statement ? [plan.statement] : []), ...(hold ? [hold] : [])];
      if (statements.length > 0) await db.executeBatch(withReason(why, statements));
    });
    return (await this.db.select<Hold>(`SELECT * FROM holds WHERE id = ?`, [id]))[0]!;
  }

  async updateCargo(id: string, patch: CargoPatch, opts: ReferenceEditOptions): Promise<Cargo> {
    if (patch.name !== undefined && !patch.name.trim()) throw new AppError('reference.name_required');
    const columns: Record<string, SqlValue> = {};
    if (patch.name !== undefined) columns.name = patch.name.trim();
    if (patch.default_protein !== undefined) columns.default_protein = patch.default_protein;
    if (patch.is_wheat !== undefined) columns.is_wheat = patch.is_wheat ? 1 : 0;
    return this.edit<Cargo>('cargoes', id, opts.reason, columns);
  }

  async updateCrane(id: string, patch: CranePatch, opts: ReferenceEditOptions): Promise<Crane> {
    if (patch.name !== undefined && !patch.name.trim()) throw new AppError('reference.name_required');
    const columns: Record<string, SqlValue> = {};
    if (patch.name !== undefined) columns.name = patch.name.trim();
    if (patch.notes !== undefined) columns.notes = patch.notes?.trim() || null;
    return this.edit<Crane>('cranes', id, opts.reason, columns);
  }

  async listVessels(): Promise<Vessel[]> {
    return await this.db.select<Vessel>(
      `SELECT * FROM vessels ORDER BY name`,
    );
  }

  async createVessel(input: {
    name: string;
    flag?: string | null;
    owner?: string | null;
    imo?: string | null;
  }): Promise<Vessel> {
    await assertCanWrite(this.db);
    const id = crypto.randomUUID();
    await this.db.execute(
      `INSERT INTO vessels (id, name, flag, owner, imo) VALUES (?, ?, ?, ?, ?)`,
      [id, input.name, input.flag ?? null, input.owner ?? null, input.imo ?? null],
    );
    const rows = await this.db.select<Vessel>(`SELECT * FROM vessels WHERE id = ?`, [id]);
    return rows[0]!;
  }

  async listCargoes(): Promise<Cargo[]> {
    return await this.db.select<Cargo>(
      `SELECT * FROM cargoes ORDER BY name`,
    );
  }

  async createCargo(input: { name: string; default_protein?: number | null; is_wheat?: boolean }): Promise<Cargo> {
    await assertCanWrite(this.db);
    const id = crypto.randomUUID();
    await this.db.execute(
      `INSERT INTO cargoes (id, name, default_protein, is_wheat) VALUES (?, ?, ?, ?)`,
      [id, input.name, input.default_protein ?? null, input.is_wheat ? 1 : 0],
    );
    const rows = await this.db.select<Cargo>(`SELECT * FROM cargoes WHERE id = ?`, [id]);
    return rows[0]!;
  }

  async listHolds(vessel_id: string): Promise<Hold[]> {
    return await this.db.select<Hold>(
      `SELECT * FROM holds WHERE vessel_id = ? ORDER BY hold_no`,
      [vessel_id],
    );
  }

  /**
   * Adds a hold to a vessel. With `voyage_parameters` its SF and cargo on that voyage go into the
   * same batch, under the voyage guard: both or neither (PROJ-0021/13).
   */
  async createHold(input: {
    vessel_id: string;
    hold_no: number;
    volume_m3: number;
    notes?: string | null;
    voyage_parameters?: HoldVoyageParameters;
  }): Promise<Hold> {
    await assertCanWrite(this.db);
    const id = crypto.randomUUID();
    const insert: BatchStatement = {
      sql: `INSERT INTO holds (id, vessel_id, hold_no, volume_m3, notes) VALUES (?, ?, ?, ?, ?)`,
      params: [id, input.vessel_id, input.hold_no, input.volume_m3, input.notes ?? null],
    };
    const params = input.voyage_parameters;
    if (!params) {
      await this.db.executeBatch([insert]);
    } else {
      if (!(params.sf > 0)) throw new AppError('sf.invalid');
      await withVoyageGuard(this.db, params.voyage_id, undefined, async (db) => {
        await db.executeBatch([
          insert,
          {
            sql: `INSERT INTO hold_cargo_parameters (id, voyage_id, vessel_id, hold_id, cargo_id, sf, fill_percent)
                  SELECT ?, v.id, v.vessel_id, ?, ?, ?, 0.98 FROM voyages v WHERE v.id = ?`,
            params: [crypto.randomUUID(), id, params.cargo_id, params.sf, params.voyage_id],
            expectRowsAffected: 1,
          },
        ]);
      });
    }
    const rows = await this.db.select<Hold>(`SELECT * FROM holds WHERE id = ?`, [id]);
    return rows[0]!;
  }

  async listCranes(): Promise<Crane[]> {
    return await this.db.select<Crane>(`SELECT * FROM cranes ORDER BY name`);
  }

  async createCrane(input: { name: string; notes?: string | null }): Promise<Crane> {
    await assertCanWrite(this.db);
    const id = crypto.randomUUID();
    await this.db.execute(
      `INSERT INTO cranes (id, name, notes) VALUES (?, ?, ?)`,
      [id, input.name, input.notes ?? null],
    );
    const rows = await this.db.select<Crane>(`SELECT * FROM cranes WHERE id = ?`, [id]);
    return rows[0]!;
  }
  /** How many rows use the reference row (`USAGE`); 0 → it can be deleted. */
  async usage(table: ReferenceTable, id: string): Promise<number> {
    const [row] = await this.db.select<{ n: number }>(`WITH k(id) AS (SELECT ?) ${USAGE[table]}`, [id]);
    return Number(row?.n ?? 0);
  }

  /**
   * Deactivates a reference row, or activates it again, with a reason (FR-02). A deactivated row
   * leaves the pickers of new input (`activeOnly`) and stays everywhere it is already used: the
   * documents, the audit log, the backups and the voyage files.
   */
  async setActive(table: ReferenceTable, id: string, active: boolean, opts: ReferenceEditOptions): Promise<void> {
    const why = requireReason(opts.reason);
    const [row] = await this.db.select<{ active: number }>(`SELECT active FROM ${table} WHERE id = ?`, [id]);
    if (!row) throw new AppError('reference.not_found', { id });
    await assertCanWrite(this.db);
    if ((row.active !== 0) === active) return;
    await this.db.executeBatch(
      withReason(why, [{ sql: `UPDATE ${table} SET active = ? WHERE id = ?`, params: [active ? 1 : 0, id], expectRowsAffected: 1 }]),
    );
  }

  /**
   * Deletes a reference row nothing uses, with a reason; a used one is refused (`reference.in_use`)
   * and can only be deactivated. A vessel without voyages takes its holds with it: nothing uses them.
   * The audit log keeps every deleted value with the reason.
   */
  async remove(table: ReferenceTable, id: string, opts: ReferenceEditOptions): Promise<void> {
    const why = requireReason(opts.reason);
    const [row] = await this.db.select<{ id: string }>(`SELECT id FROM ${table} WHERE id = ?`, [id]);
    if (!row) throw new AppError('reference.not_found', { id });
    await assertCanWrite(this.db);
    const count = await this.usage(table, id);
    if (count > 0) throw new AppError('reference.in_use', { count });
    const statements: BatchStatement[] = [];
    if (table === 'vessels') statements.push({ sql: `DELETE FROM holds WHERE vessel_id = ?`, params: [id] });
    statements.push({ sql: `DELETE FROM ${table} WHERE id = ?`, params: [id], expectRowsAffected: 1 });
    await this.db.executeBatch(withReason(why, statements));
  }
}
