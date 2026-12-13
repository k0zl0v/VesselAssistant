import type { BatchStatement, Db } from './db';
import { AppError } from './errors';
import { requireReason, withReason, withVoyageGuard } from './voyageGuard';

export interface HoldParametersInput {
  voyage_id: string;
  hold_id: string;
  cargo_id: string;
  sf: number;
}

export interface HoldParameters {
  id: string;
  voyage_id: string;
  hold_id: string;
  cargo_id: string;
  sf: number;
  protein_percent: number | null;
  fill_percent: number;
}

/**
 * SF and cargo of a hold for one voyage (`hold_cargo_parameters`, FR-20, S-3 step 2). The hold form
 * sets them before the first lot; `CargoLotService.add` then leaves them as they are. Changing a value
 * already set is a correction and needs a reason, stored by the audit trigger with the old and new SF.
 */
export class HoldParametersService {
  constructor(private readonly db: Db) {}

  async get(voyage_id: string, hold_id: string): Promise<HoldParameters | null> {
    const rows = await this.db.select<HoldParameters>(
      `SELECT id, voyage_id, hold_id, cargo_id, sf, protein_percent, fill_percent
         FROM hold_cargo_parameters WHERE voyage_id = ? AND hold_id = ? ORDER BY rowid LIMIT 1`,
      [voyage_id, hold_id],
    );
    return rows[0] ?? null;
  }

  async set(input: HoldParametersInput, opts: { reason?: string } = {}): Promise<HoldParameters> {
    if (!(input.sf > 0)) throw new AppError('sf.invalid');
    const current = await this.get(input.voyage_id, input.hold_id);
    const reason = current ? requireReason(opts.reason) : opts.reason?.trim() || null;

    return withVoyageGuard(this.db, input.voyage_id, { closed_voyage_reason: reason ?? undefined }, async () => {
      let statement: BatchStatement;
      if (!current) {
        const [voyage] = await this.db.select<{ vessel_id: string }>(`SELECT vessel_id FROM voyages WHERE id = ?`, [input.voyage_id]);
        statement = {
          sql: `INSERT INTO hold_cargo_parameters (id, voyage_id, vessel_id, hold_id, cargo_id, sf, fill_percent)
                VALUES (?, ?, ?, ?, ?, ?, 0.98)`,
          params: [crypto.randomUUID(), input.voyage_id, voyage!.vessel_id, input.hold_id, input.cargo_id, input.sf],
        };
      } else {
        if (current.cargo_id !== input.cargo_id) {
          const [lots] = await this.db.select<{ n: number; hold_no: number }>(
            `SELECT COUNT(l.id) AS n, h.hold_no FROM holds h
               LEFT JOIN cargo_lots l ON l.hold_id = h.id AND l.voyage_id = ?
              WHERE h.id = ? GROUP BY h.id`,
            [input.voyage_id, input.hold_id],
          );
          if ((lots?.n ?? 0) > 0) throw new AppError('hold.cargo_has_lots', { hold_no: lots!.hold_no });
        }
        statement = {
          sql: `UPDATE hold_cargo_parameters SET cargo_id = ?, sf = ? WHERE id = ?`,
          params: [input.cargo_id, input.sf, current.id],
          expectRowsAffected: 1,
        };
      }
      await this.db.executeBatch(reason ? withReason(reason, [statement]) : [statement]);
      return (await this.get(input.voyage_id, input.hold_id))!;
    });
  }
}
