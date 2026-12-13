import { wouldOverload } from '../calc/capacity';
import { dischargeFromHold } from '../calc/discharge';
import { InsufficientCargoError } from '../calc/errors';
import type { Layer } from '../calc/types';
import type { BatchStatement, Db } from './db';
import { AppError } from './errors';
import type { CargoLayerRow } from './types';
import { requireReason, withReason, withVoyageGuard, type MutationOptions } from './voyageGuard';

export type OperationType = 'loading' | 'discharge' | 'shifting';

/** A shifting between two holds of the main vessel (FR-04, FR-17). */
export interface ShiftInput {
  voyage_id: string;
  source_hold_id: string;
  target_hold_id: string;
  /** Ship's scale weight moved, tons. */
  tons: number;
  event_date: string;
  time_from?: string | null;
  time_to?: string | null;
  crane_id?: string | null;
  description?: string | null;
  /** The operator saw that the target goes over 98 % and confirmed (AT-05). */
  acknowledge_overload?: boolean;
}

export interface ShiftResult {
  operation_id: string;
  /** The source layers written off, top of the stack first, and the target layer each one became. */
  allocations: { cargo_lot_id: string; from_layer_id: string; to_layer_id: string; source_vessel: string; tons: number }[];
}

/** One line of the operations journal of a voyage. */
export interface OperationView {
  id: string;
  type: OperationType;
  event_date: string;
  time_from: string | null;
  time_to: string | null;
  source_hold_no: number | null;
  target_hold_no: number | null;
  tons: number;
  crane_name: string | null;
  description: string | null;
  /** Source vessels of the cargo moved: the lot of a loading, the layers of a discharge or a shifting. */
  source_vessels: string[];
}

const UPDATE_LAYER_IF_UNCHANGED = `UPDATE cargo_layers SET remaining_tons = ?, layer_status = ?
  WHERE id = ? AND remaining_tons = ?`;

/**
 * Operations of a voyage besides the OGV discharge (`OgvService.discharge`): the journal of all
 * three types and the shifting of cargo between two holds of the main vessel. A loading operation
 * is written with its lot by `CargoLotService.add`.
 */
export class OperationService {
  constructor(private readonly db: Db) {}

  /**
   * Moves `tons` from one hold to another as one `executeBatch`: LIFO off the source stack
   * (`dischargeFromHold`, the top layer first), each part a new layer of the same lot on top of the
   * target. Not a discharge — it writes `shift_allocations`, never `discharge_allocations`, so the
   * voyage totals stay; the hold calculation shows it as shifted out / in. The target is checked
   * against 98 % with its SF (or the moved lot's when it has none yet) like `CargoLotService.add`.
   */
  async shift(input: ShiftInput, opts?: MutationOptions): Promise<ShiftResult> {
    if (input.source_hold_id === input.target_hold_id) throw new AppError('shift.same_hold');
    if (!(input.tons > 0)) throw new AppError('shift.tons_invalid');

    return withVoyageGuard(this.db, input.voyage_id, opts, async (db) => {
      const holds = await this.db.select<{ id: string; hold_no: number; volume_m3: number }>(
        `SELECT h.id, h.hold_no, h.volume_m3 FROM holds h JOIN voyages v ON v.vessel_id = h.vessel_id
          WHERE v.id = ? AND h.id IN (?, ?)`,
        [input.voyage_id, input.source_hold_id, input.target_hold_id],
      );
      const source = holds.find((h) => h.id === input.source_hold_id);
      const target = holds.find((h) => h.id === input.target_hold_id);
      if (!source) throw new AppError('hold.not_found', { hold_id: input.source_hold_id });
      if (!target) throw new AppError('hold.not_found', { hold_id: input.target_hold_id });

      const before = await this.db.select<CargoLayerRow & { sf: number; cargo_id: string; protein_percent: number | null }>(
        `SELECT cl.*, lot.sf, lot.cargo_id, lot.protein_percent FROM cargo_layers cl
           JOIN cargo_lots lot ON lot.id = cl.cargo_lot_id
          WHERE cl.voyage_id = ? AND cl.hold_id = ? AND cl.remaining_tons > 0
          ORDER BY cl.load_sequence DESC`,
        [input.voyage_id, source.id],
      );
      const layers: Layer[] = before.map((r) => ({ ...r }));
      const operation_id = crypto.randomUUID();
      let allocations: ReturnType<typeof dischargeFromHold>;
      try {
        allocations = dischargeFromHold(operation_id, source.id, input.tons, layers);
      } catch (e) {
        if (!(e instanceof InsufficientCargoError)) throw e;
        throw new AppError('shift.insufficient_cargo', { hold_no: source.hold_no, short_tons: e.short_tons });
      }
      const lotOf = (layerId: string) => before.find((b) => b.id === layerId)!;

      const [targetState] = await this.db.select<{ remain: number; next_seq: number }>(
        `SELECT
           (SELECT COALESCE(SUM(remaining_tons), 0) FROM cargo_layers WHERE voyage_id = ? AND hold_id = ?) AS remain,
           (SELECT COALESCE(MAX(seq), 0) + 1 FROM (
              SELECT load_sequence AS seq FROM cargo_lots WHERE voyage_id = ? AND hold_id = ?
              UNION ALL SELECT load_sequence FROM cargo_layers WHERE voyage_id = ? AND hold_id = ?)) AS next_seq`,
        [input.voyage_id, target.id, input.voyage_id, target.id, input.voyage_id, target.id],
      );
      const firstLot = lotOf(allocations[0]!.cargo_layer_id);
      const [targetParams] = await this.db.select<{ sf: number }>(
        `SELECT sf FROM hold_cargo_parameters WHERE voyage_id = ? AND hold_id = ? ORDER BY rowid LIMIT 1`,
        [input.voyage_id, target.id],
      );
      const overload = wouldOverload({
        hold_volume_m3: target.volume_m3,
        sf: targetParams?.sf ?? firstLot.sf,
        fill_percent: 0.98,
        current_remain_tons: Number(targetState?.remain ?? 0),
        added_tons: input.tons,
      });
      if (overload.overloads && !input.acknowledge_overload) {
        throw new AppError('shift.overload', { hold_no: target.hold_no, overshoot_tons: overload.overshoot_tons });
      }

      const [voyage] = await this.db.select<{ vessel_id: string }>(`SELECT vessel_id FROM voyages WHERE id = ?`, [input.voyage_id]);
      const batch: BatchStatement[] = [
        {
          sql: `INSERT INTO operations (id, voyage_id, type, event_date, time_from, time_to, source_hold, target_hold, crane_id, tons, description)
                VALUES (?, ?, 'shifting', ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            operation_id, input.voyage_id, input.event_date, input.time_from ?? null, input.time_to ?? null,
            source.id, target.id, input.crane_id ?? null, input.tons, input.description?.trim() || null,
          ],
        },
      ];
      const result: ShiftResult['allocations'] = [];
      allocations.forEach((a, i) => {
        const from = lotOf(a.cargo_layer_id);
        const moved = layers.find((l) => l.id === a.cargo_layer_id)!;
        const to_layer_id = crypto.randomUUID();
        batch.push(
          {
            sql: UPDATE_LAYER_IF_UNCHANGED,
            params: [moved.remaining_tons, moved.layer_status, moved.id, from.remaining_tons],
            expectRowsAffected: 1,
          },
          {
            sql: `INSERT INTO cargo_layers (id, cargo_lot_id, voyage_id, hold_id, source_vessel, loaded_tons, remaining_tons, load_sequence, layer_status)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
            params: [to_layer_id, a.cargo_lot_id, input.voyage_id, target.id, a.source_vessel, a.discharged_tons, a.discharged_tons, (targetState?.next_seq ?? 1) + i],
          },
          {
            sql: `INSERT INTO shift_allocations (id, operation_id, cargo_lot_id, from_layer_id, to_layer_id, source_hold_id, target_hold_id, source_vessel, tons)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            params: [crypto.randomUUID(), operation_id, a.cargo_lot_id, a.cargo_layer_id, to_layer_id, source.id, target.id, a.source_vessel, a.discharged_tons],
          },
          {
            // The target gets the SF of the cargo it receives when it has none for it yet (one SF per hold).
            sql: `INSERT INTO hold_cargo_parameters (id, voyage_id, vessel_id, hold_id, cargo_id, protein_percent, sf, fill_percent)
                  SELECT ?, ?, ?, ?, ?, ?, ?, 0.98
                   WHERE NOT EXISTS (SELECT 1 FROM hold_cargo_parameters WHERE voyage_id = ? AND hold_id = ? AND cargo_id = ?)`,
            params: [
              crypto.randomUUID(), input.voyage_id, voyage!.vessel_id, target.id, from.cargo_id, from.protein_percent, from.sf,
              input.voyage_id, target.id, from.cargo_id,
            ],
          },
        );
        result.push({ cargo_lot_id: a.cargo_lot_id, from_layer_id: a.cargo_layer_id, to_layer_id, source_vessel: a.source_vessel, tons: a.discharged_tons });
      });
      await db.executeBatch(batch);
      return { operation_id, allocations: result };
    });
  }

  /**
   * Storno of a shifting entered by mistake, with a reason — the same rule as the storno of a
   * discharge (ADR-0007): only the last shifting or discharge that touched either of its two holds,
   * in the order they were recorded (`shift.not_last`). One `executeBatch`: every source layer it
   * wrote off gets its tons back, the target layers it created leave the stack, then its
   * allocations and the operation. The target layers must still be whole (`batch.stale` otherwise).
   * The SF the shifting gave the target stays: it belongs to the hold (as after a lot storno).
   */
  async reverse(operation_id: string, opts: { reason: string }): Promise<void> {
    const reason = requireReason(opts.reason);
    const [op] = await this.db.select<{ voyage_id: string; source_hold: string; target_hold: string; seq: number }>(
      `SELECT voyage_id, source_hold, target_hold, rowid AS seq FROM operations WHERE id = ? AND type = 'shifting'`,
      [operation_id],
    );
    if (!op) throw new AppError('operation.not_found', { operation_id });

    await withVoyageGuard(this.db, op.voyage_id, { closed_voyage_reason: reason }, async (db) => {
      const [later] = await this.db.select<{ hold_no: number }>(
        `SELECT h.hold_no FROM operations o JOIN holds h ON h.id IN (o.source_hold, o.target_hold)
          WHERE o.voyage_id = ? AND o.type IN ('discharge', 'shifting') AND o.rowid > ?
            AND h.id IN (?, ?)
          ORDER BY o.rowid LIMIT 1`,
        [op.voyage_id, op.seq, op.source_hold, op.target_hold],
      );
      if (later) throw new AppError('shift.not_last', { hold_no: later.hold_no });

      const parts = await this.db.select<{
        from_layer_id: string; from_remaining: number; from_loaded: number;
        to_layer_id: string; to_remaining: number; to_loaded: number; tons: number;
      }>(
        `SELECT sa.from_layer_id, f.remaining_tons AS from_remaining, f.loaded_tons AS from_loaded,
                sa.to_layer_id, t.remaining_tons AS to_remaining, t.loaded_tons AS to_loaded, sa.tons
           FROM shift_allocations sa
           JOIN cargo_layers f ON f.id = sa.from_layer_id
           JOIN cargo_layers t ON t.id = sa.to_layer_id
          WHERE sa.operation_id = ?
          ORDER BY sa.rowid`,
        [operation_id],
      );
      // Several parts of one source layer are summed so the conditioned update reads one value.
      const back = new Map<string, { remaining: number; loaded: number; tons: number }>();
      for (const p of parts) {
        const cur = back.get(p.from_layer_id) ?? { remaining: p.from_remaining, loaded: p.from_loaded, tons: 0 };
        cur.tons += p.tons;
        back.set(p.from_layer_id, cur);
      }
      await db.executeBatch(
        withReason(reason, [
          ...[...back].map(([id, l]) => ({
            sql: UPDATE_LAYER_IF_UNCHANGED,
            params: [Math.min(l.loaded, l.remaining + l.tons), 'active', id, l.remaining],
            expectRowsAffected: 1,
          })),
          { sql: `DELETE FROM shift_allocations WHERE operation_id = ?`, params: [operation_id] },
          ...parts.map((p) => ({
            // Conditioned on the layer being whole as read: anything taken off it aborts the storno.
            sql: `DELETE FROM cargo_layers WHERE id = ? AND remaining_tons = ? AND loaded_tons = ? AND remaining_tons = loaded_tons`,
            params: [p.to_layer_id, p.to_remaining, p.to_loaded],
            expectRowsAffected: 1,
          })),
          { sql: `DELETE FROM operations WHERE id = ?`, params: [operation_id], expectRowsAffected: 1 },
        ]),
      );
    });
  }

  /** Every operation of the voyage — loading, discharge, shifting — in the order it happened. */
  async history(voyage_id: string): Promise<OperationView[]> {
    const rows = await this.db.select<Omit<OperationView, 'source_vessels'> & { sources: string | null }>(
      `SELECT op.id, op.type, op.event_date, op.time_from, op.time_to,
              hs.hold_no AS source_hold_no, ht.hold_no AS target_hold_no, op.tons,
              cr.name AS crane_name, op.description,
              CASE op.type
                WHEN 'loading' THEN (SELECT lot.source_vessel FROM cargo_lots lot WHERE lot.id = op.cargo_lot_id)
                WHEN 'shifting' THEN (SELECT group_concat(source_vessel, char(31)) FROM (
                  SELECT DISTINCT sa.source_vessel FROM shift_allocations sa WHERE sa.operation_id = op.id ORDER BY 1))
                ELSE (SELECT group_concat(source_vessel, char(31)) FROM (
                  SELECT DISTINCT da.source_vessel FROM discharge_allocations da WHERE da.operation_id = op.id ORDER BY 1))
              END AS sources
         FROM operations op
         LEFT JOIN holds hs ON hs.id = op.source_hold
         LEFT JOIN holds ht ON ht.id = op.target_hold
         LEFT JOIN cranes cr ON cr.id = op.crane_id
        WHERE op.voyage_id = ?
        ORDER BY op.event_date, COALESCE(op.time_from, ''), op.rowid`,
      [voyage_id],
    );
    return rows.map(({ sources, ...r }) => ({ ...r, source_vessels: sources ? sources.split('\u001f') : [] }));
  }
}
