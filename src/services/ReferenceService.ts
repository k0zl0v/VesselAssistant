import type { Db, SqlValue } from './db';
import { AppError } from './errors';
import { assertCanEditShared, assertCanWrite, requireReason, withReason } from './voyageGuard';

/** Every edit of reference data carries a reason; the audit triggers of 0010 store it. */
export interface ReferenceEditOptions {
  reason: string;
}

export type VesselPatch = Partial<Pick<Vessel, 'name' | 'flag' | 'owner' | 'imo'>>;
export type HoldPatch = Partial<Pick<Hold, 'hold_no' | 'volume_m3' | 'notes'>>;
export type CargoPatch = Partial<Pick<Cargo, 'name' | 'default_protein'>> & { is_wheat?: boolean };
export type CranePatch = Partial<Pick<Crane, 'name' | 'notes'>>;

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
}

export interface Crane {
  id: string;
  name: string;
  notes: string | null;
}

export class ReferenceService {
  constructor(private readonly db: Db) {}

  /**
   * One UPDATE of a reference row with a reason. Data a closed voyage uses is edited only by a role
   * that may correct a closed voyage (`reference.used_by_closed`), the rest by any writing role.
   */
  private async edit<T>(
    table: keyof typeof CLOSED_USERS,
    id: string,
    reason: string,
    columns: Record<string, SqlValue>,
  ): Promise<T> {
    const why = requireReason(reason);
    const [row] = await this.db.select<T>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!row) throw new AppError('reference.not_found', { id });
    const sql = CLOSED_USERS[table];
    const [closed] = await this.db.select<{ voyage_no: string }>(`${sql} LIMIT 1`, sql.split('?').slice(1).map(() => id));
    await assertCanEditShared(this.db, closed?.voyage_no ?? null);
    const names = Object.keys(columns);
    if (names.length > 0) {
      await this.db.executeBatch(
        withReason(why, [
          {
            sql: `UPDATE ${table} SET ${names.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
            params: [...Object.values(columns), id],
            expectRowsAffected: 1,
          },
        ]),
      );
    }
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

  async updateHold(id: string, patch: HoldPatch, opts: ReferenceEditOptions): Promise<Hold> {
    requireReason(opts.reason);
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
    return this.edit<Hold>('holds', id, opts.reason, columns);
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
      `SELECT * FROM cargoes WHERE active = 1 ORDER BY name`,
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

  async createHold(input: {
    vessel_id: string;
    hold_no: number;
    volume_m3: number;
    notes?: string | null;
  }): Promise<Hold> {
    await assertCanWrite(this.db);
    const id = crypto.randomUUID();
    await this.db.execute(
      `INSERT INTO holds (id, vessel_id, hold_no, volume_m3, notes) VALUES (?, ?, ?, ?, ?)`,
      [id, input.vessel_id, input.hold_no, input.volume_m3, input.notes ?? null],
    );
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
}
