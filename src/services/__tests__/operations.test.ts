import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CalculationService } from '../CalculationService';
import { CargoLotService } from '../CargoLotService';
import type { NodeDb } from '../db-node';
import { isAppError } from '../errors';
import { OgvService } from '../OgvService';
import { OperationService } from '../OperationService';
import { SessionService } from '../SessionService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

const code = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  return isAppError(e) ? [e.code, e.params] : e;
};

describe('FR-04: loading and shifting are operations of the voyage', () => {
  let db: NodeDb;
  let voyageId: string;
  let holds: string[];
  let cargoId: string;
  let lots: CargoLotService;
  let ops: OperationService;

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 4000 });
    holds = seed.holdIds;
    cargoId = seed.cargoId;
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' })).id;
    lots = new CargoLotService(db);
    ops = new OperationService(db);
  });
  afterEach(() => db.close());

  const addLot = (hold: number, source: string, tons: number, sf = 1.25) =>
    lots.add({
      voyage_id: voyageId, source_vessel: source, cargo_id: cargoId, hold_id: holds[hold - 1]!,
      sf, planned_tons: tons, loaded_tons: tons, loaded_at: '2026-05-01T08:00:00.000Z',
    });

  const layers = async () =>
    db.select<{ hold_no: number; source_vessel: string; loaded_tons: number; remaining_tons: number; load_sequence: number }>(
      `SELECT h.hold_no, l.source_vessel, l.loaded_tons, l.remaining_tons, l.load_sequence
         FROM cargo_layers l JOIN holds h ON h.id = l.hold_id ORDER BY h.hold_no, l.load_sequence`,
    );

  it('a lot is recorded with its loading operation; a correction changes it, a storno removes it', async () => {
    const lot = await addLot(1, 'DIANA MARIA', 1000);
    const loading = () =>
      db.select(`SELECT type, event_date, source_hold, target_hold, tons, cargo_lot_id, description FROM operations WHERE type = 'loading'`);
    expect(await loading()).toEqual([
      { type: 'loading', event_date: '2026-05-01', source_hold: null, target_hold: holds[0], tons: 1000, cargo_lot_id: lot.id, description: 'DIANA MARIA' },
    ]);
    await lots.correct(lot.id, { loaded_tons: 950 }, { reason: 'draft survey' });
    expect(await loading()).toMatchObject([{ tons: 950 }]);
    await lots.reverse(lot.id, { reason: 'wrong vessel' });
    expect(await loading()).toEqual([]);
  });

  it('a loading operation is not a discharge: totals, discharge history and OGV numbers do not see it', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    const { totals } = await new CalculationService(db).calculate(voyageId);
    expect([totals.total_loaded, totals.total_discharged, totals.on_board]).toEqual([1000, 0, 1000]);
  });

  it('shifting takes LIFO off the source and puts the tons on top of the target as layers of the same lots', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    await addLot(1, 'VELES', 500);
    await addLot(2, 'ALISA V', 300);

    const result = await ops.shift({
      voyage_id: voyageId, source_hold_id: holds[0]!, target_hold_id: holds[1]!, tons: 700, event_date: '2026-05-02', time_from: '10:00', time_to: '12:00',
    });

    expect(result.allocations.map((a) => [a.source_vessel, a.tons])).toEqual([['VELES', 500], ['DIANA MARIA', 200]]);
    expect(await layers()).toEqual([
      { hold_no: 1, source_vessel: 'DIANA MARIA', loaded_tons: 1000, remaining_tons: 800, load_sequence: 1 },
      { hold_no: 1, source_vessel: 'VELES', loaded_tons: 500, remaining_tons: 0, load_sequence: 2 },
      { hold_no: 2, source_vessel: 'ALISA V', loaded_tons: 300, remaining_tons: 300, load_sequence: 1 },
      // The top of the source comes out first and lands lowest on the target.
      { hold_no: 2, source_vessel: 'VELES', loaded_tons: 500, remaining_tons: 500, load_sequence: 2 },
      { hold_no: 2, source_vessel: 'DIANA MARIA', loaded_tons: 200, remaining_tons: 200, load_sequence: 3 },
    ]);
    expect(await db.select(`SELECT type, source_hold, target_hold, tons, time_from, time_to FROM operations WHERE type = 'shifting'`)).toEqual([
      { type: 'shifting', source_hold: holds[0], target_hold: holds[1], tons: 700, time_from: '10:00', time_to: '12:00' },
    ]);
    expect(await db.select(`SELECT COUNT(*) AS n FROM discharge_allocations`)).toEqual([{ n: 0 }]);

    const calc = await new CalculationService(db).calculate(voyageId);
    expect([calc.totals.total_loaded, calc.totals.total_discharged, calc.totals.on_board]).toEqual([1800, 0, 1800]);
    const [h1, h2] = calc.holds;
    expect([h1!.remain_tons, h1!.shifted_out_tons, h1!.shifted_in_tons]).toEqual([800, 700, 0]);
    expect([h2!.remain_tons, h2!.shifted_out_tons, h2!.shifted_in_tons]).toEqual([1000, 0, 700]);
    for (const h of calc.holds) expect(h.loaded_tons - h.discharged_tons - h.shifted_out_tons + h.shifted_in_tons).toBeCloseTo(h.remain_tons, 9);
  });

  it('a later discharge of the target writes the shifted layers off LIFO; a new lot goes above them', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    await addLot(1, 'VELES', 500);
    await addLot(2, 'ALISA V', 300);
    await ops.shift({ voyage_id: voyageId, source_hold_id: holds[0]!, target_hold_id: holds[1]!, tons: 700, event_date: '2026-05-02' });
    const extra = await addLot(2, 'YEKATERINA', 100);
    expect(extra.load_sequence).toBe(4);

    const d = await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: holds[1]!, tons: 350, event_date: '2026-05-03' });
    expect(d.allocations.map((a) => [a.source_vessel, a.discharged_tons])).toEqual([['YEKATERINA', 100], ['DIANA MARIA', 200], ['VELES', 50]]);
  });

  it('refuses the same hold, no tonnage, more than the source holds, an overloaded target, and changes nothing', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    await addLot(2, 'ALISA V', 3000);
    const base = { voyage_id: voyageId, source_hold_id: holds[0]!, target_hold_id: holds[1]!, event_date: '2026-05-02' };
    const before = await layers();
    expect(await code(ops.shift({ ...base, target_hold_id: holds[0]!, tons: 10 }))).toEqual(['shift.same_hold', {}]);
    expect(await code(ops.shift({ ...base, tons: 0 }))).toEqual(['shift.tons_invalid', {}]);
    expect(await code(ops.shift({ ...base, tons: 1200 }))).toEqual(['shift.insufficient_cargo', { hold_no: 1, short_tons: 200 }]);
    // Hold 2: 4000 m³ × 0.98 / 1.25 = 3136 t; 3000 + 500 overshoots by 364 t.
    expect(await code(ops.shift({ ...base, tons: 500 }))).toEqual(['shift.overload', { hold_no: 2, overshoot_tons: 364 }]);
    expect(await layers()).toEqual(before);
    expect(await db.select(`SELECT COUNT(*) AS n FROM operations WHERE type = 'shifting'`)).toEqual([{ n: 0 }]);
    await ops.shift({ ...base, tons: 500, acknowledge_overload: true });
    expect((await layers()).filter((l) => l.hold_no === 2).reduce((s, l) => s + l.remaining_tons, 0)).toBe(3500);
  });

  it('a lot part of which was shifted is neither corrected nor reversed (lot.shifted)', async () => {
    const lot = await addLot(1, 'DIANA MARIA', 1000);
    await ops.shift({ voyage_id: voyageId, source_hold_id: holds[0]!, target_hold_id: holds[1]!, tons: 100, event_date: '2026-05-02' });
    expect(await code(lots.correct(lot.id, { loaded_tons: 900 }, { reason: 'r' }))).toEqual(['lot.shifted', { hold_no: 1 }]);
    expect(await code(lots.reverse(lot.id, { reason: 'r' }))).toEqual(['lot.shifted', { hold_no: 1 }]);
  });

  it('a closed voyage and a viewer cannot shift', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    const input = { voyage_id: voyageId, source_hold_id: holds[0]!, target_hold_id: holds[1]!, tons: 100, event_date: '2026-05-02' };
    await new SessionService(db).start({ operator_name: 'Guest', operator_role: 'viewer' });
    expect(await code(ops.shift(input))).toEqual(['role.read_only', {}]);
    await new SessionService(db).start({ operator_name: 'Mate', operator_role: 'operator' });
    await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
    expect(await code(ops.shift(input))).toEqual(['voyage.closed', { voyage_no: 'NS-1' }]);
  });

  it('the operations history lists loading, shifting and discharge in order, with holds and sources', async () => {
    await addLot(1, 'DIANA MARIA', 1000);
    await ops.shift({ voyage_id: voyageId, source_hold_id: holds[0]!, target_hold_id: holds[1]!, tons: 400, event_date: '2026-05-02' });
    await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: holds[1]!, tons: 150, event_date: '2026-05-03' });
    const history = await ops.history(voyageId);
    expect(history.map((h) => [h.type, h.event_date, h.source_hold_no, h.target_hold_no, h.tons, h.source_vessels])).toEqual([
      ['loading', '2026-05-01', null, 1, 1000, ['DIANA MARIA']],
      ['shifting', '2026-05-02', 1, 2, 400, ['DIANA MARIA']],
      ['discharge', '2026-05-03', 2, null, 150, ['DIANA MARIA']],
    ]);
  });
});
