import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuditLogService, type AuditEntry } from '../AuditLogService';
import { CalculationService } from '../CalculationService';
import { CargoLotService } from '../CargoLotService';
import { listDischargeHistory, listLayers } from '../DischargeHistory';
import { HoldParametersService } from '../HoldParametersService';
import { OgvService } from '../OgvService';
import { ReferenceService } from '../ReferenceService';
import type { OperatorRole } from '../SessionService';
import { VoyageService } from '../VoyageService';
import type { NodeDb } from '../db-node';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData, signInVerified } from './helpers';

/**
 * Task PROJ-0021/03: an input error is corrected by a reversal (storno) or an edit with a reason.
 * Hold 1 (10 000 m³): DIANA MARIA 1600 t (№ 1), VELES 1200 t (№ 2) on top. Hold 2: VELES 900 t.
 */
describe('storno and corrections with a reason (PROJ-0021/03)', () => {
  let db: NodeDb;
  let voyageId: string;
  let vesselId: string;
  let holds: string[];
  let cargoId: string;
  let diana: string;
  let veles: string;
  let lots: CargoLotService;
  let ogv: OgvService;

  const signIn = (role: OperatorRole) => signInVerified(db, { operator_name: 'Петров', operator_role: role });
  const remaining = async (lot_id: string): Promise<number> =>
    (await db.select<{ r: number }>(`SELECT remaining_tons AS r FROM cargo_layers WHERE cargo_lot_id = ?`, [lot_id]))[0]!.r;
  const audit = async (entity_type: string, entity_id?: string): Promise<AuditEntry[]> =>
    (await new AuditLogService(db).list({ entity_type, entity_id, limit: 1000 })).reverse();
  const last = <T,>(xs: T[]): T => xs[xs.length - 1]!;
  const count = async (sql: string, params: string[] = []): Promise<number> =>
    (await db.select<{ n: number }>(sql, params))[0]!.n;

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 10_000 });
    vesselId = seed.vesselId;
    holds = seed.holdIds;
    cargoId = seed.cargoId;
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: 'NS-01' })).id;
    lots = new CargoLotService(db);
    ogv = new OgvService(db);
    const add = (hold: string, source_vessel: string, tons: number) =>
      lots.add({ voyage_id: voyageId, hold_id: hold, cargo_id: cargoId, source_vessel, sf: 1.25, planned_tons: tons, loaded_tons: tons, protein_percent: 12.5 });
    diana = (await add(holds[0]!, 'DIANA MARIA', 1600)).id;
    veles = (await add(holds[0]!, 'VELES', 1200)).id;
    await add(holds[1]!, 'VELES', 900);
  });

  afterEach(() => db.close());

  describe('discharge storno', () => {
    it('restores the LIFO layers, removes the allocations, and the audit keeps old/new values with the reason', async () => {
      const { operation_id } = await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 1500, event_date: '2026-05-02' });
      expect(await remaining(veles)).toBe(0);
      expect(await remaining(diana)).toBe(1300);

      await ogv.reverse(operation_id, { reason: 'тоннаж введён дважды' });

      expect(await remaining(veles)).toBe(1200);
      expect(await remaining(diana)).toBe(1600);
      expect(await count(`SELECT COUNT(*) AS n FROM operations WHERE type = 'discharge'`)).toBe(0);
      expect(await count(`SELECT COUNT(*) AS n FROM discharge_allocations`)).toBe(0);
      const calc = await new CalculationService(db).calculate(voyageId);
      expect(calc.holds[0]!.remain_tons).toBe(2800);
      expect(calc.totals.total_discharged).toBe(0);

      const layerAudit = (await audit('cargo_layers')).filter((a) => a.action === 'update' && a.reason);
      expect(layerAudit).toHaveLength(2);
      const velesUpdate = layerAudit.find((a) => JSON.parse(a.new_value!).cargo_lot_id === veles)!;
      expect(JSON.parse(velesUpdate.old_value!).remaining_tons).toBe(0);
      expect(JSON.parse(velesUpdate.new_value!).remaining_tons).toBe(1200);
      expect(velesUpdate).toMatchObject({ user_id: 'test-operator', reason: 'тоннаж введён дважды' });
      const opDelete = (await audit('operations', operation_id)).find((a) => a.action === 'delete')!;
      expect(JSON.parse(opDelete.old_value!).tons).toBe(1500);
      expect(opDelete.reason).toBe('тоннаж введён дважды');
      // The reason never leaks into later mutations.
      expect((await db.select<{ r: string | null }>(`SELECT override_reason AS r FROM app_session`))[0]!.r).toBeNull();
    });

    it('a reason is mandatory: blank → correction.reason_required, nothing changes', async () => {
      const { operation_id } = await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 500, event_date: '2026-05-02' });
      await expect(ogv.reverse(operation_id, { reason: '   ' })).rejects.toMatchObject({ code: 'correction.reason_required' });
      expect(await remaining(veles)).toBe(700);
      expect(await count(`SELECT COUNT(*) AS n FROM operations WHERE type = 'discharge'`)).toBe(1);
    });

    it('only the last discharge of a hold is reversed: an earlier one → discharge.not_last until the later one is reversed', async () => {
      const first = await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 500, event_date: '2026-05-02' });
      const second = await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 900, event_date: '2026-05-02' });
      // A discharge from another hold does not block hold 1.
      await ogv.discharge({ voyage_id: voyageId, hold_id: holds[1]!, tons: 100, event_date: '2026-05-03' });

      await expect(ogv.reverse(first.operation_id, { reason: 'ошибка' })).rejects.toMatchObject({
        code: 'discharge.not_last',
        params: { hold_no: 1 },
      });
      expect(await remaining(diana)).toBe(1400);

      await ogv.reverse(second.operation_id, { reason: 'ошибка' });
      expect(await remaining(veles)).toBe(700);
      expect(await remaining(diana)).toBe(1600);
      await ogv.reverse(first.operation_id, { reason: 'ошибка' });
      expect(await remaining(veles)).toBe(1200);
    });

    it('the history marks only the last discharge of each hold as reversible', async () => {
      await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 500, event_date: '2026-05-02' });
      const last = await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 100, event_date: '2026-05-02' });
      const history = await listDischargeHistory(db, voyageId);
      expect(history.filter((h) => h.reversible).map((h) => h.operation_id)).toEqual([last.operation_id]);
    });

    it('removes the OGV receipt and the crane-sheet line of the reversed discharge with it', async () => {
      const ogvId = crypto.randomUUID();
      const ogvHold = crypto.randomUUID();
      const crane = crypto.randomUUID();
      await db.execute(`INSERT INTO ogv_vessels (id, voyage_id, name) VALUES (?, ?, 'AAI PRELUDE')`, [ogvId, voyageId]);
      await db.execute(`INSERT INTO ogv_holds (id, ogv_id, hold_no, planned_tons) VALUES (?, ?, 1, 5000)`, [ogvHold, ogvId]);
      await db.execute(`INSERT INTO cranes (id, name) VALUES (?, 'CRANE # 1')`, [crane]);
      await db.execute(
        `INSERT INTO crane_working_coefficients (id, crane_id, mode, coefficient, valid_from) VALUES (?, ?, 'from_own', 1.06, '2026-01-01')`,
        [crypto.randomUUID(), crane],
      );
      const { operation_id } = await ogv.discharge({
        voyage_id: voyageId, hold_id: holds[0]!, tons: 500, event_date: '2026-05-02', crane_id: crane, ogv_hold_id: ogvHold,
      });

      await ogv.reverse(operation_id, { reason: 'не тот трюм OGV' });

      expect(await count(`SELECT COUNT(*) AS n FROM ogv_receipts`)).toBe(0);
      expect(await count(`SELECT COUNT(*) AS n FROM crane_shift_records`)).toBe(0);
      expect(last(await audit('ogv_receipts'))).toMatchObject({ action: 'delete', reason: 'не тот трюм OGV' });
    });

    it('closed voyage: an operator is refused, a supervisor reverses with the reason', async () => {
      const { operation_id } = await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 500, event_date: '2026-05-02' });
      await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);

      await expect(ogv.reverse(operation_id, { reason: 'ошибка' })).rejects.toMatchObject({ code: 'voyage.closed' });
      await signIn('supervisor');
      await ogv.reverse(operation_id, { reason: 'ошибка после закрытия' });
      expect(await remaining(veles)).toBe(1200);
      const [voyage] = await db.select<{ status: string }>(`SELECT status FROM voyages WHERE id = ?`, [voyageId]);
      expect(voyage!.status).toBe('closed');
    });

    it('an unknown operation → operation.not_found', async () => {
      await expect(ogv.reverse('missing', { reason: 'x' })).rejects.toMatchObject({ code: 'operation.not_found' });
    });
  });

  describe('lot storno and correction', () => {
    it('reverses an untouched lot: the lot and its layer leave the stack, the audit keeps the deleted values and the reason', async () => {
      await lots.reverse(diana, { reason: 'партия не с этой баржи' });

      expect(await count(`SELECT COUNT(*) AS n FROM cargo_lots WHERE id = ?`, [diana])).toBe(0);
      expect((await listLayers(db, voyageId, holds[0])).map((l) => l.source_vessel)).toEqual(['VELES']);
      expect((await new CalculationService(db).calculate(voyageId)).holds[0]!.remain_tons).toBe(1200);
      const lotDelete = last(await audit('cargo_lots', diana))!;
      expect(lotDelete).toMatchObject({ action: 'delete', reason: 'партия не с этой баржи', user_id: 'test-operator' });
      expect(JSON.parse(lotDelete.old_value!)).toMatchObject({ source_vessel: 'DIANA MARIA', loaded_tons: 1600 });
    });

    it('a lot with discharges is refused (lot.has_discharges) until those discharges are reversed', async () => {
      const { operation_id } = await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 1500, event_date: '2026-05-02' });
      await expect(lots.reverse(diana, { reason: 'x' })).rejects.toMatchObject({ code: 'lot.has_discharges', params: { hold_no: 1, count: 1 } });
      await expect(lots.correct(veles, { loaded_tons: 1100 }, { reason: 'x' })).rejects.toMatchObject({ code: 'lot.has_discharges' });

      await ogv.reverse(operation_id, { reason: 'x' });
      await lots.reverse(diana, { reason: 'x' });
      expect(await count(`SELECT COUNT(*) AS n FROM cargo_lots WHERE hold_id = ?`, [holds[0]!])).toBe(1);
    });

    it('corrects the tonnage in place: the load sequence is kept, the layer follows, the audit has old and new', async () => {
      await lots.correct(diana, { loaded_tons: 1650, planned_tons: 1650 }, { reason: 'опечатка в тоннаже' });

      const layers = await listLayers(db, voyageId, holds[0]);
      expect(layers.map((l) => [l.source_vessel, l.load_sequence, l.loaded_tons, l.remaining_tons])).toEqual([
        ['VELES', 2, 1200, 1200],
        ['DIANA MARIA', 1, 1650, 1650],
      ]);
      const lotUpdate = last(await audit('cargo_lots', diana))!;
      expect(lotUpdate.action).toBe('update');
      expect(JSON.parse(lotUpdate.old_value!).loaded_tons).toBe(1600);
      expect(JSON.parse(lotUpdate.new_value!).loaded_tons).toBe(1650);
      expect(lotUpdate.reason).toBe('опечатка в тоннаже');
    });

    it('correcting the SF of the first lot of a cargo in the hold also fixes the hold SF it set', async () => {
      await lots.correct(diana, { sf: 1.44 }, { reason: 'SF из коносамента' });
      const [hp] = await db.select<{ sf: number }>(
        `SELECT sf FROM hold_cargo_parameters WHERE voyage_id = ? AND hold_id = ?`,
        [voyageId, holds[0]!],
      );
      expect(hp!.sf).toBe(1.44);
      // The upper lot's SF is its own; correcting it leaves the hold SF alone.
      await lots.correct(veles, { sf: 1.3 }, { reason: 'SF' });
      expect((await db.select<{ sf: number }>(`SELECT sf FROM hold_cargo_parameters WHERE hold_id = ?`, [holds[0]!]))[0]!.sf).toBe(1.44);
    });

    it('a correction that overloads the hold is refused (lot.overload) unless acknowledged', async () => {
      // 10 000 m³ / 1.25 × 0.98 = 7 840 t; 1200 on top + 7000 overshoots by 360.
      await expect(lots.correct(diana, { loaded_tons: 7000 }, { reason: 'x' })).rejects.toMatchObject({
        code: 'lot.overload',
        params: { hold_no: 1, overshoot_tons: 360 },
      });
      await lots.correct(diana, { loaded_tons: 7000 }, { reason: 'x', acknowledge_overload: true });
      expect(await remaining(diana)).toBe(7000);
    });

    it('validates the correction: reason, protein grade, positive tonnage', async () => {
      await expect(lots.correct(diana, { loaded_tons: 1 }, { reason: '' })).rejects.toMatchObject({ code: 'correction.reason_required' });
      await expect(lots.correct(diana, { protein_percent: 12 }, { reason: 'x' })).rejects.toMatchObject({ code: 'protein.invalid' });
      await expect(lots.correct(diana, { loaded_tons: 0 }, { reason: 'x' })).rejects.toMatchObject({ code: 'lot.tons_invalid' });
      await expect(lots.reverse('missing', { reason: 'x' })).rejects.toMatchObject({ code: 'lot.not_found' });
      expect(await remaining(diana)).toBe(1600);
    });

    it('closed voyage: an operator is refused, a supervisor corrects with the reason', async () => {
      await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
      await expect(lots.correct(diana, { loaded_tons: 1650 }, { reason: 'x' })).rejects.toMatchObject({ code: 'voyage.closed' });
      await expect(lots.reverse(diana, { reason: 'x' })).rejects.toMatchObject({ code: 'voyage.closed' });
      await signIn('supervisor');
      await lots.correct(diana, { loaded_tons: 1650 }, { reason: 'акт сверки' });
      expect(await remaining(diana)).toBe(1650);
    });
  });

  describe('reference data edited with a reason', () => {
    it('S-3: edits a hold volume; the capacity of the voyage is recalculated and the audit keeps old/new/reason', async () => {
      const ref = new ReferenceService(db);
      await ref.updateHold(holds[0]!, { volume_m3: 11_187.3 }, { reason: 'объём по судовым документам' });

      const calc = await new CalculationService(db).calculate(voyageId);
      expect(calc.holds[0]!.capacity_tons_98).toBeCloseTo((11_187.3 / 1.25) * 0.98, 6);
      const entry = last(await audit('holds', holds[0]!))!;
      expect(entry).toMatchObject({ action: 'update', reason: 'объём по судовым документам', user_id: 'test-operator' });
      expect(JSON.parse(entry.old_value!).volume_m3).toBe(10_000);
      expect(JSON.parse(entry.new_value!).volume_m3).toBe(11_187.3);
    });

    it('edits a vessel, a cargo and a crane with a reason', async () => {
      const ref = new ReferenceService(db);
      const crane = await ref.createCrane({ name: 'CRANE 1' });
      await ref.updateVessel(vesselId, { name: 'NORD STAR II', imo: '9123456' }, { reason: 'переименование' });
      await ref.updateCargo(cargoId, { name: 'WHEAT', default_protein: 12.5 }, { reason: 'единое имя' });
      await ref.updateCrane(crane.id, { name: 'CRANE # 1', notes: 'нос' }, { reason: 'как на борту' });

      expect((await ref.listVessels())[0]).toMatchObject({ name: 'NORD STAR II', imo: '9123456' });
      expect((await ref.listCargoes())[0]).toMatchObject({ name: 'WHEAT', default_protein: 12.5 });
      expect((await ref.listCranes())[0]).toMatchObject({ name: 'CRANE # 1', notes: 'нос' });
      for (const type of ['vessels', 'cargoes', 'cranes']) {
        expect(last(await audit(type))).toMatchObject({ action: 'update', user_id: 'test-operator' });
      }
      expect(last(await audit('vessels'))!.reason).toBe('переименование');
    });

    it('validates: reason, name, volume, a taken hold number, an unknown id', async () => {
      const ref = new ReferenceService(db);
      await expect(ref.updateHold(holds[0]!, { volume_m3: 1 }, { reason: ' ' })).rejects.toMatchObject({ code: 'correction.reason_required' });
      await expect(ref.updateHold(holds[0]!, { volume_m3: 0 }, { reason: 'x' })).rejects.toMatchObject({ code: 'hold.volume_invalid' });
      await expect(ref.updateHold(holds[0]!, { hold_no: 2 }, { reason: 'x' })).rejects.toMatchObject({ code: 'hold.no_taken', params: { no: 2 } });
      await expect(ref.updateVessel(vesselId, { name: '' }, { reason: 'x' })).rejects.toMatchObject({ code: 'reference.name_required' });
      await expect(ref.updateCrane('missing', { name: 'A' }, { reason: 'x' })).rejects.toMatchObject({ code: 'reference.not_found' });
    });

    it('data used by a closed voyage is edited only by a supervisor or an administrator', async () => {
      await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
      const ref = new ReferenceService(db);
      await expect(ref.updateHold(holds[0]!, { volume_m3: 12_000 }, { reason: 'x' })).rejects.toMatchObject({
        code: 'reference.used_by_closed',
        params: { voyage_no: 'NS-01' },
      });
      await expect(ref.updateCargo(cargoId, { name: 'X' }, { reason: 'x' })).rejects.toMatchObject({ code: 'reference.used_by_closed' });
      await signIn('admin');
      await ref.updateHold(holds[0]!, { volume_m3: 12_000 }, { reason: 'обмер' });
      expect((await ref.listHolds(vesselId))[0]!.volume_m3).toBe(12_000);
    });
  });

  describe('hold SF and cargo for the voyage (S-3, step 2)', () => {
    it('S-3: a hold defined before any lot carries its SF and cargo into the calculation', async () => {
      const ref = new ReferenceService(db);
      const hold3 = await ref.createHold({ vessel_id: vesselId, hold_no: 3, volume_m3: 10_749.8 });
      const params = new HoldParametersService(db);
      await params.set({ voyage_id: voyageId, hold_id: hold3.id, cargo_id: cargoId, sf: 1.44 });

      const calc = await new CalculationService(db).calculate(voyageId);
      const h3 = calc.holds.find((h) => h.hold_no === 3)!;
      expect(h3.sf).toBe(1.44);
      expect(h3.empty_space_98).toBeCloseTo((10_749.8 / 1.44) * 0.98, 6);
      // The first lot does not overwrite the SF the hold form set, but the cargo aboard is counted by its own SF.
      await lots.add({ voyage_id: voyageId, hold_id: hold3.id, cargo_id: cargoId, source_vessel: 'B', sf: 1.5, planned_tons: 4002, loaded_tons: 4002 });
      expect((await new CalculationService(db).calculate(voyageId)).holds.find((h) => h.hold_no === 3)!).toMatchObject({ planned_sf: 1.44, sf: 1.5 });
    });

    it('changing an SF already set needs a reason; the audit keeps old and new', async () => {
      const params = new HoldParametersService(db);
      await expect(params.set({ voyage_id: voyageId, hold_id: holds[0]!, cargo_id: cargoId, sf: 1.3 })).rejects.toMatchObject({
        code: 'correction.reason_required',
      });
      await params.set({ voyage_id: voyageId, hold_id: holds[0]!, cargo_id: cargoId, sf: 1.3 }, { reason: 'SF по замеру' });
      const entry = last(await audit('hold_cargo_parameters'))!;
      expect(entry).toMatchObject({ action: 'update', reason: 'SF по замеру' });
      expect([JSON.parse(entry.old_value!).sf, JSON.parse(entry.new_value!).sf]).toEqual([1.25, 1.3]);
      await expect(params.set({ voyage_id: voyageId, hold_id: holds[0]!, cargo_id: cargoId, sf: 0 }, { reason: 'x' })).rejects.toMatchObject({
        code: 'sf.invalid',
      });
    });

    it('the cargo of a hold that already has lots is not switched (hold.cargo_has_lots)', async () => {
      const other = await new ReferenceService(db).createCargo({ name: 'SFM' });
      await expect(
        new HoldParametersService(db).set({ voyage_id: voyageId, hold_id: holds[0]!, cargo_id: other.id, sf: 1.44 }, { reason: 'x' }),
      ).rejects.toMatchObject({ code: 'hold.cargo_has_lots', params: { hold_no: 1 } });
    });

    it('S-13: on a closed voyage the hold parameters are refused for an operator', async () => {
      await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
      await expect(
        new HoldParametersService(db).set({ voyage_id: voyageId, hold_id: holds[0]!, cargo_id: cargoId, sf: 1.3 }, { reason: 'x' }),
      ).rejects.toMatchObject({ code: 'voyage.closed' });
    });
  });
});
