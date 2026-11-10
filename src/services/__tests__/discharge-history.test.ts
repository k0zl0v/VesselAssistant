import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedKavkazDemo } from '../../seedDemo';
import { CalculationService } from '../CalculationService';
import { CargoLotService } from '../CargoLotService';
import { listDischargeHistory, listLayers } from '../DischargeHistory';
import type { NodeDb } from '../db-node';
import { OgvService } from '../OgvService';
import { VoyageService } from '../VoyageService';
import { loadVoyageOverview } from '../VoyageOverview';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

describe('read models for the layers / OGV / Load Plan screens (Appendix C demo voyage)', () => {
  let db: NodeDb;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    voyageId = (await seedKavkazDemo(db)).voyage_id;
  });

  afterEach(() => {
    db.close();
  });

  it('listLayers orders each hold top of stack first and sums to On Board', async () => {
    const layers = await listLayers(db, voyageId);
    const remain = layers.reduce((s, l) => s + l.remaining_tons, 0);
    expect(Math.round(remain * 1000) / 1000).toBe(23683.955);
    for (let i = 1; i < layers.length; i++) {
      const [a, b] = [layers[i - 1]!, layers[i]!];
      if (a.hold_no === b.hold_no) expect(a.load_sequence).toBeGreaterThan(b.load_sequence);
    }
    expect(layers.every((l) => l.cargo_name === 'SFM' || l.cargo_name === 'WHEAT')).toBe(true);
  });

  it('listDischargeHistory returns the two demo discharges with their allocations', async () => {
    const ops = await listDischargeHistory(db, voyageId);
    expect(ops.map((o) => [o.hold_no, o.tons]).sort()).toEqual([[3, 1177], [5, 824]]);
    for (const op of ops) {
      expect(op.allocations.reduce((s, a) => s + a.discharged_tons, 0)).toBeCloseTo(op.tons, 9);
    }
  });

  it('loadVoyageOverview counts lots, sources and discharged holds', async () => {
    const o = await loadVoyageOverview(db, voyageId);
    expect(o.cargo_names.sort()).toEqual(['SFM', 'WHEAT']);
    expect(o.discharged_hold_nos).toEqual([3, 5]);
    expect(o.discharge_operation_count).toBe(2);
    expect(o.lot_count).toBe(Object.values(o.holds).reduce((s, h) => s + h.lot_count, 0));
  });
});

describe('S-6: cargo origin for customs on the end-of-S-5 state', () => {
  let db: NodeDb;
  let voyageId: string;
  let holdId: string;

  /** End of S-5: DIANA MARIA 1600 t (№ 1), VELES 1200 t (№ 2) on top, then discharges of 500 t and 900 t. */
  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
    holdId = seed.holdIds[0]!;
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-S6' })).id;
    const lots = new CargoLotService(db);
    for (const [source_vessel, tons] of [['DIANA MARIA', 1600], ['VELES', 1200]] as const) {
      await lots.add({
        voyage_id: voyageId, hold_id: holdId, cargo_id: seed.cargoId, source_vessel,
        protein_percent: 12.5, sf: 1.25, planned_tons: tons, loaded_tons: tons,
      });
    }
    const ogv = new OgvService(db);
    await ogv.discharge({ voyage_id: voyageId, hold_id: holdId, tons: 500, event_date: '2026-05-01' });
    await ogv.discharge({ voyage_id: voyageId, hold_id: holdId, tons: 900, event_date: '2026-05-02' });
  });

  afterEach(() => {
    db.close();
  });

  it('S-6: write-offs per operation — operation 1: VELES 500.000; operation 2: VELES 700.000, DIANA MARIA 200.000', async () => {
    const ops = await listDischargeHistory(db, voyageId);

    // Newest first, so reverse into the order the operations were made.
    const chronological = [...ops].reverse().map((op) => ({
      event_date: op.event_date,
      hold_no: op.hold_no,
      tons: op.tons,
      allocations: op.allocations.map((a) => ({
        source_vessel: a.source_vessel,
        load_sequence: a.load_sequence,
        discharged_tons: a.discharged_tons,
      })),
    }));
    expect(chronological).toEqual([
      {
        event_date: '2026-05-01', hold_no: 1, tons: 500,
        allocations: [{ source_vessel: 'VELES', load_sequence: 2, discharged_tons: 500 }],
      },
      {
        event_date: '2026-05-02', hold_no: 1, tons: 900,
        allocations: [
          { source_vessel: 'VELES', load_sequence: 2, discharged_tons: 700 },
          { source_vessel: 'DIANA MARIA', load_sequence: 1, discharged_tons: 200 },
        ],
      },
    ]);
  });

  it('S-6: the hold has a single layer with a non-zero remainder — DIANA MARIA 1400.000', async () => {
    const layers = await listLayers(db, voyageId, holdId);

    expect(layers.map((l) => [l.source_vessel, l.load_sequence, l.remaining_tons])).toEqual([
      ['VELES', 2, 0],
      ['DIANA MARIA', 1, 1400],
    ]);
    expect(layers.filter((l) => l.remaining_tons !== 0).map((l) => [l.source_vessel, l.remaining_tons])).toEqual([
      ['DIANA MARIA', 1400],
    ]);
  });

  it('S-6: remainders by source add up to the hold remainder — 1400.000', async () => {
    const bySource = await new OgvService(db).availableBySource(voyageId);
    const calc = await new CalculationService(db).calculate(voyageId);
    const hold = calc.holds.find((h) => h.hold_id === holdId)!;

    expect(bySource).toEqual([{ source_vessel: 'DIANA MARIA', remaining_tons: 1400 }]);
    expect(hold.remain_tons).toBeCloseTo(1400, 3);
    expect(bySource.reduce((s, a) => s + a.remaining_tons, 0)).toBeCloseTo(hold.remain_tons, 3);
    expect(calc.totals.on_board).toBeCloseTo(1400, 3);
  });
});
