import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CalculationService } from '../CalculationService';
import { CargoLotService } from '../CargoLotService';
import { OgvService } from '../OgvService';
import { loadVoyageOverview } from '../VoyageOverview';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb } from './helpers';
import type { NodeDb } from '../db-node';

/**
 * Seed a vessel with one or more holds with explicit volumes,
 * one or more cargoes, and a voyage. Returns ids for downstream use.
 */
async function setupVoyage(
  db: NodeDb,
  spec: {
    vesselName: string;
    voyageNo: string;
    holds: { hold_no: number; volume_m3: number }[];
    cargoes: string[];
  },
): Promise<{
  vesselId: string;
  voyageId: string;
  holdIds: string[];
  cargoIds: Record<string, string>;
}> {
  const vesselId = crypto.randomUUID();
  await db.execute(
    `INSERT INTO vessels (id, name) VALUES (?, ?)`,
    [vesselId, spec.vesselName],
  );

  const cargoIds: Record<string, string> = {};
  for (const cargoName of spec.cargoes) {
    const id = crypto.randomUUID();
    cargoIds[cargoName] = id;
    await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, ?)`, [id, cargoName]);
  }

  const holdIds: string[] = [];
  for (const h of spec.holds) {
    const id = crypto.randomUUID();
    holdIds.push(id);
    await db.execute(
      `INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, ?, ?)`,
      [id, vesselId, h.hold_no, h.volume_m3],
    );
  }

  const voyages = new VoyageService(db, NOOP_AUTO_BACKUP);
  const voyage = await voyages.create({
    vessel_id: vesselId,
    voyage_no: spec.voyageNo,
  });

  return { vesselId, voyageId: voyage.id, holdIds, cargoIds };
}

async function setHoldParams(
  db: NodeDb,
  opts: {
    voyage_id: string;
    vessel_id: string;
    hold_id: string;
    cargo_id: string;
    sf: number;
    fill_percent?: number;
    protein_percent?: number | null;
  },
): Promise<void> {
  await db.execute(
    `INSERT INTO hold_cargo_parameters
       (id, voyage_id, vessel_id, hold_id, cargo_id, protein_percent, sf, fill_percent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      opts.voyage_id,
      opts.vessel_id,
      opts.hold_id,
      opts.cargo_id,
      opts.protein_percent ?? null,
      opts.sf,
      opts.fill_percent ?? 0.98,
    ],
  );
}

describe('CalculationService — basic per-hold view', () => {
  let db: NodeDb;
  let calc: CalculationService;

  beforeEach(async () => {
    db = await openTestDb();
    calc = new CalculationService(db);
  });

  afterEach(() => {
    db.close();
  });

  it('returns one row per hold even when no lots loaded', async () => {
    const { voyageId } = await setupVoyage(db, {
      vesselName: 'NORD STAR',
      voyageNo: 'V-1',
      holds: [
        { hold_no: 1, volume_m3: 1000 },
        { hold_no: 2, volume_m3: 1500 },
      ],
      cargoes: [],
    });

    const result = await calc.calculate(voyageId);
    expect(result.holds).toHaveLength(2);
    expect(result.holds.map((h) => h.hold_no)).toEqual([1, 2]);
    expect(result.holds.every((h) => h.loaded_tons === 0)).toBe(true);
    expect(result.totals).toEqual({
      on_board: 0,
      total_loaded: 0,
      total_remain_to_load: 0,
      total_discharged: 0,
      total_empty_100: 0,
      total_empty_98: 0, mixed_free_100_m3: null, mixed_free_98_m3: null,
    });
  });

  it('leaves capacity null when SF is not configured for a hold', async () => {
    const { voyageId } = await setupVoyage(db, {
      vesselName: 'NORD STAR',
      voyageNo: 'V-2',
      holds: [{ hold_no: 1, volume_m3: 1000 }],
      cargoes: [],
    });

    const result = await calc.calculate(voyageId);
    expect(result.holds[0]).toMatchObject({
      sf: null,
      filled_volume_percent: 0,
      free_volume_m3: 1000,
      capacity_tons_100: null,
      capacity_tons_98: null,
      empty_space_100: null,
      empty_space_98: null,
    });
  });

  it('AT-11: per-hold SF for the same cargo gives different empty space', async () => {
    const { voyageId, vesselId, holdIds, cargoIds } = await setupVoyage(db, {
      vesselName: 'NORD STAR',
      voyageNo: 'V-3',
      holds: [
        { hold_no: 1, volume_m3: 10000 },
        { hold_no: 2, volume_m3: 10000 },
      ],
      cargoes: ['WHEAT'],
    });
    await setHoldParams(db, {
      voyage_id: voyageId, vessel_id: vesselId,
      hold_id: holdIds[0]!, cargo_id: cargoIds['WHEAT']!,
      sf: 1.226,
    });
    await setHoldParams(db, {
      voyage_id: voyageId, vessel_id: vesselId,
      hold_id: holdIds[1]!, cargo_id: cargoIds['WHEAT']!,
      sf: 1.30,
    });

    const result = await calc.calculate(voyageId);
    // Hold 1: 10000 * 0.98 / 1.226 = 7993.4747...
    expect(result.holds[0]!.capacity_tons_98).toBeCloseTo(7993.4747, 3);
    // Hold 2: 10000 * 0.98 / 1.30  = 7538.4615...
    expect(result.holds[1]!.capacity_tons_98).toBeCloseTo(7538.4615, 3);
    expect(result.holds[0]!.capacity_tons_98).not.toBe(
      result.holds[1]!.capacity_tons_98,
    );
  });

  it('S-2: after the acknowledged lot B (285 t over lot A 500 t) hold 1 reads RemainHold 785.000, EmptySpace98 −1.000 and enters TotalEmpty98 as zero', async () => {
    const { voyageId, holdIds, cargoIds } = await setupVoyage(db, {
      vesselName: 'TIGHT BARGE',
      voyageNo: 'VY-AT05',
      holds: [{ hold_no: 1, volume_m3: 1000 }],
      cargoes: ['SFM'],
    });
    const lots = new CargoLotService(db);
    const lot = { voyage_id: voyageId, hold_id: holdIds[0]!, cargo_id: cargoIds['SFM']!, sf: 1.25 };
    await lots.add({ ...lot, source_vessel: 'A', planned_tons: 500, loaded_tons: 500 });
    await lots.add({ ...lot, source_vessel: 'B', planned_tons: 285, loaded_tons: 285, acknowledge_overload: true });

    const result = await calc.calculate(voyageId);

    const hold1 = result.holds.find((h) => h.hold_no === 1)!;
    expect(hold1.capacity_tons_98).toBeCloseTo(784, 3);
    expect(hold1.remain_tons).toBeCloseTo(785, 3);
    expect(hold1.empty_space_98).toBeCloseTo(-1, 3);
    // Hold 1 is the only hold: the total is 0.000, not −1.000 — the overloaded hold adds nothing.
    expect(result.totals.total_empty_98).toBeCloseTo(0, 3);
    expect(result.totals.total_empty_98).toBeGreaterThanOrEqual(0);
    expect(result.totals.on_board).toBeCloseTo(785, 3);
  });
});

describe('CalculationService — Appendix C regression baseline (KAVKAZ IV)', async () => {
  // Lazy import so test files in this dir share the fixture nicely.
  const { KAVKAZ_IV_HOLDS, KAVKAZ_IV_TOTALS } = await import('../../fixtures/kavkaz-iv');

  let db: NodeDb;
  let calc: CalculationService;
  let result: Awaited<ReturnType<CalculationService['calculate']>>;

  beforeEach(async () => {
    db = await openTestDb();
    const setup = await setupVoyage(db, {
      vesselName: 'KAVKAZ IV',
      voyageNo: 'BASELINE',
      holds: KAVKAZ_IV_HOLDS.map((h) => ({
        hold_no: h.hold_no,
        volume_m3: h.volume_m3,
      })),
      cargoes: ['SFM', 'WHEAT'],
    });

    const lots = new CargoLotService(db);
    const ogv = new OgvService(db);

    for (let i = 0; i < KAVKAZ_IV_HOLDS.length; i++) {
      const h = KAVKAZ_IV_HOLDS[i]!;
      const holdId = setup.holdIds[i]!;
      await setHoldParams(db, {
        voyage_id: setup.voyageId,
        vessel_id: setup.vesselId,
        hold_id: holdId,
        cargo_id: setup.cargoIds[h.cargo]!,
        sf: h.sf,
      });

      // Single aggregated lot per hold — the per-source breakdown
      // doesn't affect aggregate totals; LIFO is tested elsewhere.
      await lots.add({
        voyage_id: setup.voyageId,
        source_vessel: 'BASELINE-AGG',
        cargo_id: setup.cargoIds[h.cargo]!,
        hold_id: holdId,
        sf: h.sf,
        planned_tons: h.loaded_tons,
        loaded_tons: h.loaded_tons,
      });

      if (h.discharged_tons > 0) {
        await ogv.discharge({
          voyage_id: setup.voyageId,
          hold_id: holdId,
          tons: h.discharged_tons,
          event_date: '2026-05-01',
        });
      }
    }

    calc = new CalculationService(db);
    result = await calc.calculate(setup.voyageId);
  });

  afterEach(() => {
    db.close();
  });

  /** `toBeCloseTo` takes decimal digits, not a tolerance: 3 digits = |diff| < 0.0005, inside the 0.001 allowance. */
  const DIGITS = 3;

  it('On Board = 23683.955', () => {
    expect(result.totals.on_board).toBeCloseTo(KAVKAZ_IV_TOTALS.on_board, 3);
  });

  it('Total Loaded = 25684.955', () => {
    expect(result.totals.total_loaded).toBeCloseTo(KAVKAZ_IV_TOTALS.total_loaded, 3);
  });

  it('Total Discharged = 2001', () => {
    expect(result.totals.total_discharged).toBeCloseTo(KAVKAZ_IV_TOTALS.total_discharged, 3);
  });

  it('Total Empty Space 100% ≈ 16689.390', () => {
    expect(result.totals.total_empty_100).toBeCloseTo(KAVKAZ_IV_TOTALS.total_empty_100, 3);
  });

  it('Total Empty Space 98% = 15881.924 (rounded)', () => {
    expect(result.totals.total_empty_98).toBeCloseTo(KAVKAZ_IV_TOTALS.total_empty_98, 3);
  });

  it('S-19: given the Appendix C voyage of the working file, when the load plan is calculated, then the free volume of holds 1–5 is 4462.420, 2515.802, 6681.800, 3383.810, 5959.105 m³ as in the working file', () => {
    const expected: Record<number, number> = { 1: 4462.42, 2: 2515.802, 3: 6681.8, 4: 3383.81, 5: 5959.105 };
    for (const h of result.holds) {
      expect(h.free_volume_m3!, `hold ${h.hold_no}`).toBeCloseTo(expected[h.hold_no]!, 3);
      expect(h.free_volume_m3!).toBeCloseTo(h.volume_m3 - h.used_volume_m3, 9);
    }
  });

  it('S-19: given the Appendix C voyage of the working file, when the load plan is calculated, then hold №5 is filled by volume 44.7 % = 100 − empty volume %', () => {
    const h5 = result.holds.find((h) => h.hold_no === 5)!;
    expect(Math.round(h5.filled_volume_percent! * 10) / 10).toBe(44.7);
    expect(h5.filled_volume_percent! + h5.empty_volume_percent!).toBeCloseTo(100, 9);
  });

  it('matches per-hold remain / capacity / empty-space from the original Excel', () => {
    for (const expected of KAVKAZ_IV_HOLDS) {
      const actual = result.holds.find((h) => h.hold_no === expected.hold_no)!;
      expect(actual, `hold ${expected.hold_no}`).toBeTruthy();
      expect(actual.remain_tons).toBeCloseTo(expected.expected.remain_tons, 3);
      expect(actual.capacity_tons_100!).toBeCloseTo(expected.expected.capacity_tons_100, DIGITS);
      expect(actual.capacity_tons_98!).toBeCloseTo(expected.expected.capacity_tons_98, DIGITS);
      expect(actual.empty_space_100!).toBeCloseTo(expected.expected.empty_space_100, DIGITS);
      expect(actual.empty_space_98!).toBeCloseTo(expected.expected.empty_space_98, DIGITS);
    }
  });
});

describe('CalculationService — layers with different SF in one hold (FR-05, FR-20)', () => {
  let db: NodeDb;
  let ids: Awaited<ReturnType<typeof setupVoyage>>;
  const calculate = () => new CalculationService(db).calculate(ids.voyageId);
  const load = (cargo: string, sf: number, tons: number, planned = tons) =>
    new CargoLotService(db).add({
      voyage_id: ids.voyageId, hold_id: ids.holdIds[0]!, cargo_id: ids.cargoIds[cargo]!, source_vessel: 'BARGE',
      sf, planned_tons: planned, loaded_tons: tons,
    });

  beforeEach(async () => {
    db = await openTestDb();
    ids = await setupVoyage(db, {
      vesselName: 'NORD STAR', voyageNo: 'MIX', holds: [{ hold_no: 1, volume_m3: 10_000 }], cargoes: ['WHEAT', 'CORN'],
    });
  });
  afterEach(() => db.close());

  it('given 1000 t of SF 1.25 and 1000 t of another cargo of SF 1.6, when calculated, then hold 1 is one row and every tonne counts once', async () => {
    await load('WHEAT', 1.25, 1000);
    await load('CORN', 1.6, 1000);
    const r = await calculate();
    expect(r.holds).toHaveLength(1);
    const h = r.holds[0]!;
    expect(h.remain_tons).toBe(2000);
    expect(h.used_volume_m3).toBeCloseTo(2850, 6);
    expect(h.filled_volume_percent).toBeCloseTo(28.5, 6);
    expect(h.sfs).toEqual([1.25, 1.6]);
    expect(h.capacity_tons_98).toBeNull();
    // (9800 − 2850) m³ at the mean SF of the cargo aboard.
    expect(h.free_volume_98_m3).toBeCloseTo(6950, 6);
    expect(r.totals).toMatchObject({ on_board: 2000, total_loaded: 2000, total_discharged: 0 });
  });

  it('given one cargo in layers of SF 1.3 and 1.5, when calculated, then the hold has both SF and its free volume, and no tons of capacity', async () => {
    await load('WHEAT', 1.3, 1000);
    await load('WHEAT', 1.5, 1000);
    const h = (await calculate()).holds[0]!;
    expect(h.used_volume_m3).toBeCloseTo(2800, 6);
    expect(h).toMatchObject({ sf: null, sfs: [1.3, 1.5], capacity_tons_100: null, capacity_tons_98: null, empty_space_100: null, empty_space_98: null });
    expect(h.free_volume_98_m3).toBeCloseTo(7000, 6);
    expect(h.empty_volume_percent).toBeCloseTo(72, 9);
  });

  it('given a mixed hold and one with a single SF, when calculated, then the total has the tons of the second and the free volume of the first', async () => {
    await load('WHEAT', 1.3, 1000);
    expect((await calculate()).totals).toMatchObject({ mixed_free_98_m3: null, mixed_free_100_m3: null });
    const single = (await calculate()).totals.total_empty_98;
    await load('WHEAT', 1.5, 1000);
    const { totals } = await calculate();
    expect(totals.total_empty_98).toBeCloseTo(single - (9800 / 1.3 - 1000), 6);
    expect(totals.mixed_free_98_m3).toBeCloseTo(7000, 6);
    expect(totals.mixed_free_100_m3).toBeCloseTo(7200, 6);
  });

  it('given the upper layer discharged, when calculated, then the SF is of the layer left, and of the hold parameters once it is empty', async () => {
    await load('WHEAT', 1.3, 1000);
    await load('CORN', 1.5, 1000);
    const ogv = new OgvService(db);
    await ogv.discharge({ voyage_id: ids.voyageId, hold_id: ids.holdIds[0]!, tons: 1000, event_date: '2026-05-01' });
    expect((await calculate()).holds[0]!.sf).toBe(1.3);
    await ogv.discharge({ voyage_id: ids.voyageId, hold_id: ids.holdIds[0]!, tons: 1000, event_date: '2026-05-02' });
    const r = await calculate();
    expect(r.holds).toHaveLength(1);
    expect(r.holds[0]).toMatchObject({ sf: 1.3, planned_sf: 1.3, remain_tons: 0, discharged_tons: 2000 });
  });

  it('AT-05: given 4000 t of SF 1.3 aboard, when a lot of SF 1.5 is added, then the free volume decides: 3066 t fit, 3067 t do not', async () => {
    await load('WHEAT', 1.3, 4000);
    await expect(load('CORN', 1.5, 3067)).rejects.toMatchObject({ code: 'lot.add_overload', params: { overshoot_tons: 0.333 } });
    await load('CORN', 1.5, 3066);
    expect((await calculate()).holds[0]!.free_volume_98_m3).toBeCloseTo(1, 6);
  });

  it('given a lot, a discharge and a reversed discharge, when the overview is read, then the daily totals follow the operations that stand', async () => {
    await load('WHEAT', 1.3, 1200);
    const ogv = new OgvService(db);
    const [day] = (await loadVoyageOverview(db, ids.voyageId)).daily;
    const date = day!.date;
    await ogv.discharge({ voyage_id: ids.voyageId, hold_id: ids.holdIds[0]!, tons: 500, event_date: date });
    const wrong = await ogv.discharge({ voyage_id: ids.voyageId, hold_id: ids.holdIds[0]!, tons: 100, event_date: '2099-01-01' });
    await ogv.reverse(wrong.operation_id, { reason: 'mistake' });
    expect((await loadVoyageOverview(db, ids.voyageId)).daily).toEqual([
      { date, loaded_tons: 1200, discharged_tons: 500, net_tons: 700 },
    ]);
  });

  it('given 1500 t planned and 1200 t loaded, when calculated, then 300 t are left to load in the hold and in the voyage', async () => {
    await load('WHEAT', 1.3, 1200, 1500);
    await load('CORN', 1.5, 100);
    const r = await calculate();
    expect(r.holds[0]).toMatchObject({ planned_tons: 1600, remain_to_load_tons: 300 });
    expect(r.totals.total_remain_to_load).toBe(300);
  });
});
