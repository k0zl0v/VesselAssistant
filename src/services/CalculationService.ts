import {
  capacityTons,
  emptySpace,
  emptyVolumePercent,
  layerSfs,
  totalEmpty,
} from '../calc/capacity';
import type { Db } from './db';

export interface VoyageHoldCalc {
  hold_id: string;
  hold_no: number;
  volume_m3: number;
  /** SF of the layers aboard; of the hold parameters while the hold is empty; none when that is not set either. */
  sfs: number[];
  /**
   * The only SF of `sfs`. Null when there is none, and when layers differ: such a hold has no capacity in
   * tons before the next cargo is known, so its room is `free_volume_98_m3`.
   */
  sf: number | null;
  /** SF set for the hold on this voyage: by the hold form or the first lot. */
  planned_sf: number | null;
  fill_percent: number;
  /** Planned tonnage of the lots of the hold. */
  planned_tons: number;
  loaded_tons: number;
  /** `planned − loaded` (FR-05 RemainToLoadByHold); negative when more was loaded than planned. */
  remain_to_load_tons: number;
  discharged_tons: number;
  /** Shifted to another hold of the vessel (FR-04): not a discharge, so `total_discharged` does not count it. */
  shifted_out_tons: number;
  /** Shifted in from another hold; `remain = loaded − discharged − shifted_out + shifted_in`. */
  shifted_in_tons: number;
  remain_tons: number;
  used_volume_m3: number;
  capacity_tons_100: number | null;
  capacity_tons_98: number | null;
  empty_space_100: number | null;
  empty_space_98: number | null;
  empty_volume_percent: number | null;
  /** Fill by volume, `100 − empty_volume_percent` — the `V = %` the operator reads. */
  filled_volume_percent: number | null;
  /** `volume_m3 − used_volume_m3`: room left, whatever the cargo's SF. */
  free_volume_m3: number | null;
  /** Room left up to the fill limit (98 %); negative when over it. */
  free_volume_98_m3: number;
}

export interface VoyageCalcTotals {
  on_board: number;
  total_loaded: number;
  total_remain_to_load: number;
  total_discharged: number;
  /** Tons, over the holds with one SF. */
  total_empty_100: number;
  total_empty_98: number;
  /** Room in m³ in the holds whose layers differ in SF; null without such holds. */
  mixed_free_100_m3: number | null;
  mixed_free_98_m3: number | null;
}

export interface VoyageCalcResult {
  voyage_id: string;
  holds: VoyageHoldCalc[];
  totals: VoyageCalcTotals;
}

interface HoldRow {
  hold_id: string;
  hold_no: number;
  volume_m3: number;
  planned_sf: number | null;
  fill_percent: number | null;
  planned_tons: number;
  loaded_tons: number;
  discharged_tons: number;
  shifted_out_tons: number;
  shifted_in_tons: number;
  remain_tons: number;
  used_volume_m3: number;
}

const DEFAULT_FILL_PERCENT = 0.98;

/**
 * Aggregates a voyage into a per-hold calc + totals view-model.
 * The capacity uses the SF of the cargo aboard (FR-20). An empty hold uses
 * the first row of `hold_cargo_parameters`: the table has a row per cargo, a
 * hold is always one row here. With no SF, or with layers of different SF,
 * capacity / empty space in tons are null and excluded from totals.
 *
 * `remain_tons` is read from the denormalized `cargo_layers` field
 * (TZ — see db-migrations skill); `used_volume_m3` is computed
 * across each lot's own SF.
 */
export class CalculationService {
  constructor(private readonly db: Db) {}

  async calculate(voyage_id: string): Promise<VoyageCalcResult> {
    const layers = await this.db.select<{ hold_id: string; tons: number; sf: number }>(
      `SELECT cl.hold_id AS hold_id, cl.remaining_tons AS tons, lot.sf AS sf
         FROM cargo_layers cl JOIN cargo_lots lot ON lot.id = cl.cargo_lot_id
        WHERE cl.voyage_id = ?`,
      [voyage_id],
    );
    const rows = await this.db.select<HoldRow>(
      `SELECT
         h.id          AS hold_id,
         h.hold_no     AS hold_no,
         h.volume_m3   AS volume_m3,
         hp.sf         AS planned_sf,
         hp.fill_percent AS fill_percent,
         COALESCE(loaded.planned_tons, 0)    AS planned_tons,
         COALESCE(loaded.loaded_tons, 0)     AS loaded_tons,
         COALESCE(disc.discharged_tons, 0)   AS discharged_tons,
         COALESCE(sout.tons, 0)              AS shifted_out_tons,
         COALESCE(sin.tons, 0)               AS shifted_in_tons,
         COALESCE(rem.remain_tons, 0)        AS remain_tons,
         COALESCE(used.used_volume_m3, 0)    AS used_volume_m3
       FROM holds h
       JOIN voyages v ON v.vessel_id = h.vessel_id
       LEFT JOIN hold_cargo_parameters hp
              ON hp.rowid = (SELECT MIN(p.rowid) FROM hold_cargo_parameters p
                              WHERE p.voyage_id = v.id AND p.hold_id = h.id)
       LEFT JOIN (
         SELECT hold_id, SUM(planned_tons) AS planned_tons, SUM(loaded_tons) AS loaded_tons
           FROM cargo_lots
          WHERE voyage_id = ?
          GROUP BY hold_id
       ) loaded ON loaded.hold_id = h.id
       LEFT JOIN (
         SELECT da.hold_id, SUM(da.discharged_tons) AS discharged_tons
           FROM discharge_allocations da
           JOIN operations op ON op.id = da.operation_id
          WHERE op.voyage_id = ?
          GROUP BY da.hold_id
       ) disc ON disc.hold_id = h.id
       LEFT JOIN (
         SELECT sa.source_hold_id AS hold_id, SUM(sa.tons) AS tons
           FROM shift_allocations sa JOIN operations op ON op.id = sa.operation_id
          WHERE op.voyage_id = ? GROUP BY sa.source_hold_id
       ) sout ON sout.hold_id = h.id
       LEFT JOIN (
         SELECT sa.target_hold_id AS hold_id, SUM(sa.tons) AS tons
           FROM shift_allocations sa JOIN operations op ON op.id = sa.operation_id
          WHERE op.voyage_id = ? GROUP BY sa.target_hold_id
       ) sin ON sin.hold_id = h.id
       LEFT JOIN (
         SELECT hold_id, SUM(remaining_tons) AS remain_tons
           FROM cargo_layers
          WHERE voyage_id = ?
          GROUP BY hold_id
       ) rem ON rem.hold_id = h.id
       LEFT JOIN (
         SELECT cl.hold_id, SUM(cl.remaining_tons * lot.sf) AS used_volume_m3
           FROM cargo_layers cl
           JOIN cargo_lots lot ON lot.id = cl.cargo_lot_id
          WHERE cl.voyage_id = ?
          GROUP BY cl.hold_id
       ) used ON used.hold_id = h.id
       WHERE v.id = ?
       ORDER BY h.hold_no`,
      [voyage_id, voyage_id, voyage_id, voyage_id, voyage_id, voyage_id, voyage_id],
    );

    const holds: VoyageHoldCalc[] = rows.map((r) => {
      const fill = r.fill_percent ?? DEFAULT_FILL_PERCENT;
      const aboard = layerSfs(layers.filter((l) => l.hold_id === r.hold_id));
      const sfs = aboard.length > 0 || r.planned_sf === null ? aboard : [r.planned_sf];
      const sf = sfs.length === 1 ? sfs[0]! : null;

      let cap100: number | null = null;
      let cap98: number | null = null;
      let empty100: number | null = null;
      let empty98: number | null = null;

      if (sf !== null && sf > 0) {
        cap100 = capacityTons({
          hold_volume_m3: r.volume_m3,
          sf,
          fill_percent: 1,
        });
        cap98 = capacityTons({
          hold_volume_m3: r.volume_m3,
          sf,
          fill_percent: fill,
        });
        empty100 = emptySpace(cap100, r.remain_tons);
        empty98 = emptySpace(cap98, r.remain_tons);
      }

      const evp =
        r.volume_m3 > 0
          ? emptyVolumePercent(r.used_volume_m3, r.volume_m3)
          : null;

      return {
        hold_id: r.hold_id,
        hold_no: r.hold_no,
        volume_m3: r.volume_m3,
        sfs,
        sf,
        planned_sf: r.planned_sf,
        fill_percent: fill,
        planned_tons: r.planned_tons,
        loaded_tons: r.loaded_tons,
        remain_to_load_tons: r.planned_tons - r.loaded_tons,
        discharged_tons: r.discharged_tons,
        shifted_out_tons: r.shifted_out_tons,
        shifted_in_tons: r.shifted_in_tons,
        remain_tons: r.remain_tons,
        used_volume_m3: r.used_volume_m3,
        capacity_tons_100: cap100,
        capacity_tons_98: cap98,
        empty_space_100: empty100,
        empty_space_98: empty98,
        empty_volume_percent: evp,
        filled_volume_percent: evp === null ? null : 100 - evp,
        free_volume_m3: r.volume_m3 > 0 ? r.volume_m3 - r.used_volume_m3 : null,
        free_volume_98_m3: r.volume_m3 * fill - r.used_volume_m3,
      };
    });

    const mixed = holds.filter((h) => h.sfs.length > 1);
    const totals: VoyageCalcTotals = {
      on_board: holds.reduce((s, h) => s + h.remain_tons, 0),
      total_loaded: holds.reduce((s, h) => s + h.loaded_tons, 0),
      total_remain_to_load: holds.reduce((s, h) => s + h.remain_to_load_tons, 0),
      total_discharged: holds.reduce((s, h) => s + h.discharged_tons, 0),
      total_empty_100: totalEmpty(holds.map((h) => h.empty_space_100 ?? 0)),
      total_empty_98: totalEmpty(holds.map((h) => h.empty_space_98 ?? 0)),
      mixed_free_100_m3: mixed.length > 0 ? totalEmpty(mixed.map((h) => h.volume_m3 - h.used_volume_m3)) : null,
      mixed_free_98_m3: mixed.length > 0 ? totalEmpty(mixed.map((h) => h.free_volume_98_m3)) : null,
    };

    return { voyage_id, holds, totals };
  }
}
