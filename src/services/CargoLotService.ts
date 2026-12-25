import { wouldOverload } from '../calc/capacity';
import type { BatchStatement, Db } from './db';
import { AppError } from './errors';
import { PROTEIN_ALLOWED, type AddLotInput, type CargoLot } from './types';
import { requireReason, withReason, withVoyageGuard, type MutationOptions } from './voyageGuard';

/** Fields of a lot an input error can be corrected in; cargo and hold change only by storno + a new lot. */
export interface LotCorrection {
  source_vessel?: string;
  sf?: number;
  planned_tons?: number;
  loaded_tons?: number;
  protein_percent?: number | null;
  bl_no?: string | null;
}

export interface CorrectionOptions {
  /** Mandatory; stored in `audit_log.reason` of every row the correction writes. */
  reason: string;
  /** The operator saw the overload panel and confirmed (AT-05), as in `add`. */
  acknowledge_overload?: boolean;
}

interface LotState extends CargoLot {
  hold_no: number;
  hold_volume_m3: number;
  layer_id: string;
  layer_loaded_tons: number;
  layer_remaining_tons: number;
  discharges: number;
  shifts: number;
}

/** A lot is corrected or reversed only while it is whole: no discharge and no shifting has moved any of it. */
function assertUntouched(lot: LotState): void {
  if (lot.discharges > 0) throw new AppError('lot.has_discharges', { hold_no: lot.hold_no, count: lot.discharges });
  if (lot.shifts > 0) throw new AppError('lot.shifted', { hold_no: lot.hold_no });
}

/** Tons left in a hold and the volume they take, every layer by the SF of its lot (FR-20). */
export async function holdAboard(db: Db, voyage_id: string, hold_id: string): Promise<{ tons: number; volume_m3: number }> {
  const [row] = await db.select<{ tons: number; volume_m3: number }>(
    `SELECT COALESCE(SUM(cl.remaining_tons), 0) AS tons, COALESCE(SUM(cl.remaining_tons * lot.sf), 0) AS volume_m3
       FROM cargo_layers cl JOIN cargo_lots lot ON lot.id = cl.cargo_lot_id
      WHERE cl.voyage_id = ? AND cl.hold_id = ?`,
    [voyage_id, hold_id],
  );
  return row!;
}

export class CargoLotService {
  constructor(private readonly db: Db) {}

  /**
   * Adds a lot AND its corresponding cargo_layers row as one `executeBatch` — all or nothing.
   * `load_sequence` is the next free integer for (voyage_id, hold_id).
   * Layer's `remaining_tons` starts equal to lot's `loaded_tons` (TZ §3, §5).
   *
   * When this is the first lot in a hold for the given cargo (no row in
   * `hold_cargo_parameters` for the (voyage, hold, cargo) triple), the
   * lot's SF is also written there so CalculationService has an SF to
   * compute the capacity of the hold once it is empty again. Subsequent lots
   * leave the row untouched; the cargo aboard is counted by the SF of its lots.
   *
   * Reads and the overload check run before the batch; a JS-level `db.transaction`
   * is not atomic on TauriDb (BEGIN/INSERT/COMMIT may land on different pool connections).
   */
  async add(input: AddLotInput, opts?: MutationOptions): Promise<CargoLot> {
    if (!(input.sf > 0)) throw new AppError('sf.invalid');
    if (!(input.loaded_tons > 0)) throw new AppError('lot.tons_invalid');
    const protein = input.protein_percent;
    if (protein != null && !PROTEIN_ALLOWED.includes(protein)) {
      throw new AppError('protein.invalid', { value: protein });
    }
    return withVoyageGuard(this.db, input.voyage_id, opts, async (db) => {
      const vesselRows = await this.db.select<{ vessel_id: string }>(
        `SELECT vessel_id FROM voyages WHERE id = ?`,
        [input.voyage_id],
      );
      const vesselId = vesselRows[0]?.vessel_id;
      if (!vesselId) throw new AppError('voyage.not_found', { voyage_id: input.voyage_id });

      // Overload guard (TZ §8 rule 2, AT-05). We check BEFORE inserting so a
      // refused lot doesn't pollute the layer table. The cargo aboard takes its
      // volume by its own SF, this lot by the SF recorded on it.
      const holdRows = await this.db.select<{ volume_m3: number; hold_no: number }>(
        `SELECT volume_m3, hold_no FROM holds WHERE id = ?`,
        [input.hold_id],
      );
      const hold_volume_m3 = holdRows[0]?.volume_m3;
      if (hold_volume_m3 == null) {
        throw new AppError('hold.not_found', { hold_id: input.hold_id });
      }
      const aboard = await holdAboard(this.db, input.voyage_id, input.hold_id);
      const overload = wouldOverload({
        hold_volume_m3,
        sf: input.sf,
        fill_percent: 0.98,
        current_remain_tons: aboard.tons,
        current_volume_m3: aboard.volume_m3,
        added_tons: input.loaded_tons,
      });
      if (overload.overloads && !input.acknowledge_overload) {
        // `AddLotForm` fills its overload panel from these params; the text is `error.lot.add_overload`.
        throw new AppError('lot.add_overload', {
          hold_id: input.hold_id,
          hold_no: holdRows[0]!.hold_no,
          capacity_tons: overload.capacity_tons,
          projected_remain_tons: overload.projected_remain_tons,
          overshoot_tons: overload.overshoot_tons,
        });
      }

      // Layers shifted in from another hold sit in the stack too: the new lot goes above them.
      const seqRows = await this.db.select<{ next_seq: number }>(
        `SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM (
           SELECT load_sequence AS seq FROM cargo_lots WHERE voyage_id = ? AND hold_id = ?
           UNION ALL
           SELECT load_sequence FROM cargo_layers WHERE voyage_id = ? AND hold_id = ?)`,
        [input.voyage_id, input.hold_id, input.voyage_id, input.hold_id],
      );
      const load_sequence = seqRows[0]!.next_seq;

      const lotId = crypto.randomUUID();
      const layerId = crypto.randomUUID();
      const loadedAt = input.loaded_at ?? new Date().toISOString();

      const batch: BatchStatement[] = [
        {
          sql: `INSERT INTO cargo_lots (
             id, voyage_id, source_vessel, cargo_id, hold_id,
             protein_percent, sf, planned_tons, loaded_tons,
             bl_no, load_sequence, loaded_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            lotId,
            input.voyage_id,
            input.source_vessel,
            input.cargo_id,
            input.hold_id,
            input.protein_percent ?? null,
            input.sf,
            input.planned_tons,
            input.loaded_tons,
            input.bl_no ?? null,
            load_sequence,
            loadedAt,
          ],
        },
        {
          sql: `INSERT INTO cargo_layers (
             id, cargo_lot_id, voyage_id, hold_id, source_vessel,
             loaded_tons, remaining_tons, load_sequence, layer_status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
          params: [
            layerId,
            lotId,
            input.voyage_id,
            input.hold_id,
            input.source_vessel,
            input.loaded_tons,
            input.loaded_tons,
            load_sequence,
          ],
        },
        {
          // First lot of this cargo in the hold fixes the hold's SF; later lots leave it untouched.
          sql: `INSERT INTO hold_cargo_parameters
             (id, voyage_id, vessel_id, hold_id, cargo_id, protein_percent, sf, fill_percent)
           SELECT ?, ?, ?, ?, ?, ?, ?, 0.98
            WHERE NOT EXISTS (
              SELECT 1 FROM hold_cargo_parameters
               WHERE voyage_id = ? AND hold_id = ? AND cargo_id = ?)`,
          params: [
            crypto.randomUUID(),
            input.voyage_id,
            vesselId,
            input.hold_id,
            input.cargo_id,
            input.protein_percent ?? null,
            input.sf,
            input.voyage_id,
            input.hold_id,
            input.cargo_id,
          ],
        },
        {
          // FR-04: the loading itself is an operation of the voyage, tied to its lot.
          sql: `INSERT INTO operations (id, voyage_id, type, event_date, target_hold, tons, description, cargo_lot_id)
                VALUES (?, ?, 'loading', ?, ?, ?, ?, ?)`,
          params: [
            crypto.randomUUID(),
            input.voyage_id,
            input.event_date ?? loadedAt.slice(0, 10),
            input.hold_id,
            input.loaded_tons,
            input.source_vessel,
            lotId,
          ],
        },
      ];
      await db.executeBatch(batch);

      const rows = await this.db.select<CargoLot>(
        `SELECT * FROM cargo_lots WHERE id = ?`,
        [lotId],
      );
      return rows[0]!;
    });
  }

  /**
   * Corrects an input error of a lot in place, with a reason (TZ §11 `updateCargoLot`, §8.11):
   * the load sequence — its place in the LIFO stack — is kept, the layer follows the new tonnage.
   * Only a lot nothing was discharged from yet: a written-off part is already in the OGV and crane
   * sheets, so those discharges are reversed first (`lot.has_discharges`). When the lot is the first
   * of its cargo in the hold, the hold SF and protein it set in `hold_cargo_parameters` follow it.
   */
  async correct(lot_id: string, patch: LotCorrection, opts: CorrectionOptions): Promise<CargoLot> {
    const reason = requireReason(opts.reason);
    const lot = await this.state(lot_id);
    const next = {
      source_vessel: patch.source_vessel?.trim() || lot.source_vessel,
      sf: patch.sf ?? lot.sf,
      planned_tons: patch.planned_tons ?? lot.planned_tons,
      loaded_tons: patch.loaded_tons ?? lot.loaded_tons,
      protein_percent: patch.protein_percent === undefined ? lot.protein_percent : patch.protein_percent,
      bl_no: patch.bl_no === undefined ? lot.bl_no : patch.bl_no,
    };
    if (next.protein_percent != null && !PROTEIN_ALLOWED.includes(next.protein_percent)) {
      throw new AppError('protein.invalid', { value: next.protein_percent });
    }
    if (!(next.loaded_tons > 0) || !(next.planned_tons >= 0)) throw new AppError('lot.tons_invalid');
    if (!(next.sf > 0)) throw new AppError('sf.invalid');

    return withVoyageGuard(this.db, lot.voyage_id, { closed_voyage_reason: reason }, async (db) => {
      assertUntouched(lot);
      const aboard = await holdAboard(this.db, lot.voyage_id, lot.hold_id);
      const overload = wouldOverload({
        hold_volume_m3: lot.hold_volume_m3,
        sf: next.sf,
        fill_percent: 0.98,
        current_remain_tons: aboard.tons - lot.layer_remaining_tons,
        current_volume_m3: aboard.volume_m3 - lot.layer_remaining_tons * lot.sf,
        added_tons: next.loaded_tons,
      });
      if (overload.overloads && !opts.acknowledge_overload) {
        throw new AppError('lot.overload', { hold_no: lot.hold_no, overshoot_tons: overload.overshoot_tons });
      }
      const [first] = await this.db.select<{ id: string }>(
        `SELECT id FROM cargo_lots WHERE voyage_id = ? AND hold_id = ? AND cargo_id = ?
          ORDER BY load_sequence LIMIT 1`,
        [lot.voyage_id, lot.hold_id, lot.cargo_id],
      );

      const batch: BatchStatement[] = [
        {
          sql: `UPDATE cargo_lots
                   SET source_vessel = ?, sf = ?, planned_tons = ?, loaded_tons = ?, protein_percent = ?, bl_no = ?
                 WHERE id = ?`,
          params: [next.source_vessel, next.sf, next.planned_tons, next.loaded_tons, next.protein_percent, next.bl_no, lot.id],
          expectRowsAffected: 1,
        },
        {
          // Conditioned on the layer as read: a discharge in between aborts the batch (`batch.stale`).
          sql: `UPDATE cargo_layers SET loaded_tons = ?, remaining_tons = ?, source_vessel = ?
                 WHERE id = ? AND remaining_tons = ? AND loaded_tons = ?`,
          params: [next.loaded_tons, next.loaded_tons, next.source_vessel, lot.layer_id, lot.layer_remaining_tons, lot.layer_loaded_tons],
          expectRowsAffected: 1,
        },
        {
          sql: `UPDATE operations SET tons = ?, description = ? WHERE cargo_lot_id = ? AND type = 'loading'`,
          params: [next.loaded_tons, next.source_vessel, lot.id],
        },
      ];
      if (first?.id === lot.id && (next.sf !== lot.sf || next.protein_percent !== lot.protein_percent)) {
        batch.push({
          sql: `UPDATE hold_cargo_parameters SET sf = ?, protein_percent = ?
                 WHERE voyage_id = ? AND hold_id = ? AND cargo_id = ? AND sf = ?`,
          params: [next.sf, next.protein_percent, lot.voyage_id, lot.hold_id, lot.cargo_id, lot.sf],
        });
      }
      await db.executeBatch(withReason(reason, batch));
      const rows = await this.db.select<CargoLot>(`SELECT * FROM cargo_lots WHERE id = ?`, [lot.id]);
      return rows[0]!;
    });
  }

  /**
   * Storno of a lot entered by mistake, with a reason: the lot and its layer leave the LIFO stack;
   * the audit log keeps every deleted value with the reason and the operator (it is immutable, 0004).
   * A lot something was discharged from is refused (`lot.has_discharges`) — reverse those discharges
   * first, last one first (`OgvService.reverse`). The hold SF stays: it belongs to the hold and is
   * edited on the hold itself.
   */
  async reverse(lot_id: string, opts: { reason: string }): Promise<void> {
    const reason = requireReason(opts.reason);
    const lot = await this.state(lot_id);
    await withVoyageGuard(this.db, lot.voyage_id, { closed_voyage_reason: reason }, async (db) => {
      assertUntouched(lot);
      await db.executeBatch(
        withReason(reason, [
          { sql: `DELETE FROM operations WHERE cargo_lot_id = ? AND type = 'loading'`, params: [lot.id] },
          {
            sql: `DELETE FROM cargo_layers WHERE id = ? AND remaining_tons = ? AND loaded_tons = ?`,
            params: [lot.layer_id, lot.layer_remaining_tons, lot.layer_loaded_tons],
            expectRowsAffected: 1,
          },
          { sql: `DELETE FROM cargo_lots WHERE id = ?`, params: [lot.id], expectRowsAffected: 1 },
        ]),
      );
    });
  }

  /** The lot with its hold, its layer and how many discharges wrote it off. */
  private async state(lot_id: string): Promise<LotState> {
    const [lot] = await this.db.select<LotState>(
      `SELECT lot.*, h.hold_no AS hold_no, h.volume_m3 AS hold_volume_m3,
              cl.id AS layer_id, cl.loaded_tons AS layer_loaded_tons, cl.remaining_tons AS layer_remaining_tons,
              (SELECT COUNT(DISTINCT da.operation_id) FROM discharge_allocations da WHERE da.cargo_lot_id = lot.id) AS discharges,
              (SELECT COUNT(*) FROM shift_allocations sa WHERE sa.cargo_lot_id = lot.id) AS shifts
         FROM cargo_lots lot
         JOIN holds h ON h.id = lot.hold_id
         JOIN cargo_layers cl ON cl.cargo_lot_id = lot.id AND cl.hold_id = lot.hold_id
        WHERE lot.id = ?`,
      [lot_id],
    );
    if (!lot) throw new AppError('lot.not_found', { lot_id });
    return lot;
  }

  async listByVoyage(voyage_id: string): Promise<CargoLot[]> {
    return await this.db.select<CargoLot>(
      `SELECT * FROM cargo_lots
        WHERE voyage_id = ?
        ORDER BY hold_id, load_sequence`,
      [voyage_id],
    );
  }

  async listByHold(voyage_id: string, hold_id: string): Promise<CargoLot[]> {
    return await this.db.select<CargoLot>(
      `SELECT * FROM cargo_lots
        WHERE voyage_id = ? AND hold_id = ?
        ORDER BY load_sequence`,
      [voyage_id, hold_id],
    );
  }
}
