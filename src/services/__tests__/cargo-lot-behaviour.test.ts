import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CalculationService } from '../CalculationService';
import { CargoLotService } from '../CargoLotService';
import { AppError } from '../errors';
import { HoldParametersService } from '../HoldParametersService';
import { VoyageService } from '../VoyageService';
import type { NodeDb } from '../db-node';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData, signInVerified } from './helpers';

/**
 * Lot corrections, hold SF and the hold calculation: rules the PROJ-0021/14 mutation run found unpinned.
 * Hold 1 (10 000 m³): DIANA MARIA 1600 t (№ 1), VELES 1200 t (№ 2), SF 1.25, protein 12.5. Hold 2 empty.
 */
async function rejects(p: Promise<unknown>, code: string, params?: Record<string, unknown>): Promise<void> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e, `expected ${code}`).toBeInstanceOf(AppError);
  expect((e as AppError).code).toBe(code);
  if (params) expect((e as AppError).params).toEqual(params);
}

describe('cargo lots, hold SF and the calculation', () => {
  let db: NodeDb;
  let voyageId: string;
  let holds: string[];
  let cargoId: string;
  let otherCargo: string;
  let diana: string;
  let veles: string;
  let lots: CargoLotService;
  let params: HoldParametersService;

  const lotRow = async (id: string) =>
    (await db.select<{ source_vessel: string; sf: number; protein_percent: number | null; bl_no: string | null; planned_tons: number }>(
      `SELECT source_vessel, sf, protein_percent, bl_no, planned_tons FROM cargo_lots WHERE id = ?`,
      [id],
    ))[0]!;
  const holdParams = async (hold: string) =>
    (await db.select<{ sf: number; protein_percent: number | null; cargo_id: string }>(
      `SELECT sf, protein_percent, cargo_id FROM hold_cargo_parameters WHERE voyage_id = ? AND hold_id = ?`,
      [voyageId, hold],
    ))[0];
  const close = async () => {
    await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
    await signInVerified(db, { operator_name: 'Петров', operator_role: 'supervisor' });
  };

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 10_000 });
    holds = seed.holdIds;
    cargoId = seed.cargoId;
    otherCargo = crypto.randomUUID();
    await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, 'Barley')`, [otherCargo]);
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-01' })).id;
    lots = new CargoLotService(db);
    params = new HoldParametersService(db);
    const add = (source_vessel: string, tons: number) =>
      lots.add({
        voyage_id: voyageId, hold_id: holds[0]!, cargo_id: cargoId, source_vessel, sf: 1.25,
        planned_tons: tons, loaded_tons: tons, protein_percent: 12.5, bl_no: `BL-${source_vessel}`,
      });
    diana = (await add('DIANA MARIA', 1600)).id;
    veles = (await add('VELES', 1200)).id;
  });
  afterEach(() => db.close());

  describe('CargoLotService.correct', () => {
    it('given a patch with only the vessel name, when corrected, then the name is trimmed and protein and B/L stay', async () => {
      await lots.correct(veles, { source_vessel: '  VELES 2  ' }, { reason: 'typo' });
      expect(await lotRow(veles)).toMatchObject({ source_vessel: 'VELES 2', protein_percent: 12.5, bl_no: 'BL-VELES' });
    });

    it('given a new B/L and a cleared protein, when corrected, then both are stored', async () => {
      await lots.correct(veles, { bl_no: 'BL-77', protein_percent: null }, { reason: 'paper' });
      expect(await lotRow(veles)).toMatchObject({ bl_no: 'BL-77', protein_percent: null });
      await lots.correct(veles, { bl_no: null }, { reason: 'paper' });
      expect((await lotRow(veles)).bl_no).toBeNull();
    });

    it('given planned 0 t, when corrected, then it is accepted; negative planned, zero loaded or a bad SF are refused', async () => {
      await lots.correct(veles, { planned_tons: 0 }, { reason: 'unplanned barge' });
      expect((await lotRow(veles)).planned_tons).toBe(0);
      await rejects(lots.correct(veles, { planned_tons: -1 }, { reason: 'r' }), 'lot.tons_invalid');
      await rejects(lots.correct(veles, { loaded_tons: 0 }, { reason: 'r' }), 'lot.tons_invalid');
      await rejects(lots.correct(veles, { sf: 0 }, { reason: 'r' }), 'sf.invalid');
      await rejects(lots.correct(veles, { sf: -1.2 }, { reason: 'r' }), 'sf.invalid');
      await rejects(lots.correct(veles, { protein_percent: 11 }, { reason: 'r' }), 'protein.invalid', { value: 11 });
      await rejects(lots.correct('nope', { sf: 1 }, { reason: 'r' }), 'lot.not_found', { lot_id: 'nope' });
    });

    it('given the first lot of the cargo, when its SF or protein is corrected, then the hold SF and protein follow it', async () => {
      await lots.correct(veles, { sf: 1.4 }, { reason: 'r' });
      expect(await holdParams(holds[0]!)).toMatchObject({ sf: 1.25, protein_percent: 12.5 });
      await lots.correct(veles, { protein_percent: 13.5 }, { reason: 'r' });
      expect(await holdParams(holds[0]!)).toMatchObject({ sf: 1.25, protein_percent: 12.5 });
      await lots.reverse(veles, { reason: 'r' });
      await lots.correct(diana, { protein_percent: 13.5 }, { reason: 'r' });
      expect(await holdParams(holds[0]!)).toMatchObject({ sf: 1.25, protein_percent: 13.5 });
      await lots.correct(diana, { sf: 1.3 }, { reason: 'r' });
      expect(await holdParams(holds[0]!)).toMatchObject({ sf: 1.3, protein_percent: 13.5 });
    });

    it('given a closed voyage, when a supervisor reverses a lot with a reason, then it is gone', async () => {
      await close();
      await lots.reverse(veles, { reason: 'entered twice' });
      expect(await db.select(`SELECT id FROM cargo_lots WHERE id = ?`, [veles])).toEqual([]);
    });

    it('given a voyage, when its lots are listed, then they come by hold and load sequence', async () => {
      const third = await lots.add({
        voyage_id: voyageId, hold_id: holds[1]!, cargo_id: cargoId, source_vessel: 'VOLGA', sf: 1.25,
        planned_tons: 100, loaded_tons: 100,
      });
      const listed = (await lots.listByVoyage(voyageId)).map((l) => l.id);
      const byHold = [...holds].sort();
      const expected = byHold[0] === holds[0] ? [diana, veles, third.id] : [third.id, diana, veles];
      expect(listed).toEqual(expected);
      expect(await lots.listByVoyage('nope')).toEqual([]);
    });
  });

  describe('HoldParametersService.set', () => {
    const reasonOf = async (hold: string) =>
      (await db.select<{ reason: string | null }>(
        `SELECT reason FROM audit_log WHERE entity_type = 'hold_cargo_parameters' AND entity_id =
           (SELECT id FROM hold_cargo_parameters WHERE voyage_id = ? AND hold_id = ?) ORDER BY id DESC LIMIT 1`,
        [voyageId, hold],
      ))[0]?.reason ?? null;

    it('given an empty hold, when its SF is set first without a reason, then it is stored with no reason', async () => {
      const p = await params.set({ voyage_id: voyageId, hold_id: holds[1]!, cargo_id: cargoId, sf: 1.44 });
      expect(p.sf).toBe(1.44);
      expect(await reasonOf(holds[1]!)).toBeNull();
    });

    it('given a blank reason on the first SF, when set, then no reason is stored; a real one is trimmed', async () => {
      await params.set({ voyage_id: voyageId, hold_id: holds[1]!, cargo_id: cargoId, sf: 1.44 }, { reason: '   ' });
      expect(await reasonOf(holds[1]!)).toBeNull();
      const before = await db.select(`SELECT COUNT(*) AS n FROM app_session WHERE override_reason IS NOT NULL`);
      expect(before).toEqual([{ n: 0 }]);
    });

    it('given a first SF with a reason, when set, then the audit keeps the reason trimmed', async () => {
      await params.set({ voyage_id: voyageId, hold_id: holds[1]!, cargo_id: cargoId, sf: 1.44 }, { reason: '  survey  ' });
      expect(await reasonOf(holds[1]!)).toBe('survey');
    });

    it('given a hold with lots, when its cargo is changed, then hold.cargo_has_lots names the hold; an empty hold may change cargo', async () => {
      await rejects(
        params.set({ voyage_id: voyageId, hold_id: holds[0]!, cargo_id: otherCargo, sf: 1.25 }, { reason: 'r' }),
        'hold.cargo_has_lots',
        { hold_no: 1 },
      );
      await params.set({ voyage_id: voyageId, hold_id: holds[1]!, cargo_id: cargoId, sf: 1.44 });
      const p = await params.set({ voyage_id: voyageId, hold_id: holds[1]!, cargo_id: otherCargo, sf: 1.5 }, { reason: 'r' });
      expect(p).toMatchObject({ cargo_id: otherCargo, sf: 1.5 });
    });

    it('given a closed voyage, when a supervisor corrects the SF with a reason, then it changes', async () => {
      await close();
      const p = await params.set({ voyage_id: voyageId, hold_id: holds[0]!, cargo_id: cargoId, sf: 1.3 }, { reason: 'survey' });
      expect(p.sf).toBe(1.3);
      expect(await reasonOf(holds[0]!)).toBe('survey');
    });
  });

  describe('CalculationService.calculate', () => {
    it('given a hold with no SF, when calculated, then its capacity and empty space are not calculated', async () => {
      const r = await new CalculationService(db).calculate(voyageId);
      const h2 = r.holds.find((h) => h.hold_no === 2)!;
      expect(h2).toMatchObject({ sf: null, capacity_tons_100: null, capacity_tons_98: null, empty_space_100: null, empty_space_98: null });
      expect(h2.free_volume_m3).toBe(10_000);
    });

    it('given a fill percent of 0.9 on the hold, when calculated, then the 98 % figures use 0.9', async () => {
      await db.execute(`UPDATE hold_cargo_parameters SET fill_percent = 0.9 WHERE voyage_id = ? AND hold_id = ?`, [voyageId, holds[0]!]);
      const h1 = (await new CalculationService(db).calculate(voyageId)).holds.find((h) => h.hold_no === 1)!;
      expect(h1.fill_percent).toBe(0.9);
      expect(h1.capacity_tons_98!).toBeCloseTo((10_000 / 1.25) * 0.9, 3);
      expect(h1.empty_space_98!).toBeCloseTo(7200 - 2800, 3);
    });
  });
});
