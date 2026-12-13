import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuditLogService } from '../AuditLogService';
import { BackupService, dumpAllTables } from '../BackupService';
import { CargoLotService } from '../CargoLotService';
import { CraneShiftService } from '../CraneShiftService';
import type { NodeDb } from '../db-node';
import { AppError, isAppError } from '../errors';
import { HoldParametersService } from '../HoldParametersService';
import { OgvService } from '../OgvService';
import { PortService } from '../PortService';
import { activeOnly, ReferenceService, type ReferenceTable } from '../ReferenceService';
import { SessionService } from '../SessionService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData, signInVerified } from './helpers';

// PROJ-0021/13 items 3, 4 and 5: FR-02 deactivation and deletion of reference records, reference
// edits in the voyage audit export, and the hold edit with its voyage SF as one batch.

const code = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  return isAppError(e) ? [e.code, e.params] : e;
};

describe('FR-02: reference records are deactivated while used, deleted while unused', () => {
  let db: NodeDb;
  let ref: ReferenceService;
  let seed: Awaited<ReturnType<typeof seedReferenceData>>;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    ref = new ReferenceService(db);
    seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2] });
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' })).id;
  });
  afterEach(() => db.close());

  it('given an unused vessel, cargo, crane and port, when each is deleted with a reason, then the row is gone and the audit log keeps the delete with the reason', async () => {
    const spare = await ref.createVessel({ name: 'SPARE' });
    const spareHold = await ref.createHold({ vessel_id: spare.id, hold_no: 1, volume_m3: 100 });
    const cargo = await ref.createCargo({ name: 'BARLEY' });
    const crane = await ref.createCrane({ name: 'CRANE 9' });
    const port = await new PortService(db).create({ name: 'TUAPSE', time_zone: 'UTC' });
    const cases: [ReferenceTable, string][] = [['cargoes', cargo.id], ['cranes', crane.id], ['ports', port.id], ['vessels', spare.id]];

    for (const [table, id] of cases) {
      expect(await ref.usage(table, id)).toBe(0);
      await ref.remove(table, id, { reason: 'entered twice' });
      expect(await db.select(`SELECT id FROM ${table} WHERE id = ?`, [id])).toEqual([]);
      const [row] = await db.select<{ action: string; reason: string }>(
        `SELECT action, reason FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY id DESC LIMIT 1`,
        [table, id],
      );
      expect(row).toEqual({ action: 'delete', reason: 'entered twice' });
    }
    // The vessel took its unused hold with it.
    expect(await db.select(`SELECT id FROM holds WHERE id = ?`, [spareHold.id])).toEqual([]);
    expect(await db.select(`SELECT override_reason FROM app_session`)).toEqual([{ override_reason: null }]);
  });

  it('S-22: given «в справочниках есть груз SFM, по которому заведены партии закрытого рейса, и кран CRANE # 9, нигде не использованный», when SFM is asked to be deleted, deactivated with a reason, CRANE # 9 deleted with a reason and SFM enabled again, then «документы и итоги рейсов не изменились; журнал аудита хранит отключение, удаление и включение с причиной и именем»', async () => {
    const sfm = await ref.createCargo({ name: 'SFM' });
    await new CargoLotService(db).add({
      voyage_id: voyageId, source_vessel: 'DIANA MARIA', cargo_id: sfm.id, hold_id: seed.holdIds[0]!, sf: 1.44, planned_tons: 1600, loaded_tons: 1600,
    });
    await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
    const crane9 = await ref.createCrane({ name: 'CRANE # 9' });
    const calc = new (await import('../CalculationService')).CalculationService(db);
    const totalsBefore = await calc.calculate(voyageId);
    const loadPlanCells = async () => {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      const bytes = await new (await import('../DocumentEngine')).DocumentEngine(db).generateLoadPlan(voyageId);
      await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      const cells: unknown[] = [];
      wb.worksheets[0]!.eachRow((row) => row.eachCell((c) => cells.push(c.value)));
      return cells;
    };
    const cellsBefore = await loadPlanCells();
    expect(cellsBefore).toContain('SFM');

    // Step 1: «Удалить» у SFM → the number of references, and «Отключить» instead.
    expect(await ref.usage('cargoes', sfm.id)).toBe(2);
    expect(await code(ref.remove('cargoes', sfm.id, { reason: 'no longer shipped' }))).toEqual(['reference.in_use', { count: 2 }]);

    // Step 2: deactivated with a reason → gone from the pickers of new input.
    await ref.setActive('cargoes', sfm.id, false, { reason: 'no longer shipped' });
    expect(activeOnly(await ref.listCargoes()).map((c) => c.name)).not.toContain('SFM');

    // Step 3: the closed voyage, its documents, its audit export and the copy keep SFM.
    expect(await calc.calculate(voyageId)).toEqual(totalsBefore);
    expect(await loadPlanCells()).toEqual(cellsBefore);
    const [lot] = await db.select<{ cargo_id: string }>(`SELECT cargo_id FROM cargo_lots WHERE voyage_id = ?`, [voyageId]);
    expect(lot!.cargo_id).toBe(sfm.id);
    const voyageAudit = await new AuditLogService(db).listForVoyage(voyageId);
    expect(voyageAudit.filter((r) => r.entity_id === sfm.id).map((r) => [r.action, r.reason])).toEqual([
      ['insert', null],
      ['update', 'no longer shipped'],
    ]);
    const backup = JSON.parse(await dumpAllTables(db));
    expect(backup.tables.cargoes.find((c: { id: string }) => c.id === sfm.id)).toMatchObject({ name: 'SFM', active: 0 });

    // Step 4: CRANE # 9 deleted with a reason → gone, the audit log keeps the reason and the old values.
    await ref.remove('cranes', crane9.id, { reason: 'entered by mistake' });
    expect((await ref.listCranes()).map((c) => c.name)).not.toContain('CRANE # 9');

    // Step 5: SFM enabled again → available for input.
    await ref.setActive('cargoes', sfm.id, true, { reason: 'shipped again' });
    expect(activeOnly(await ref.listCargoes()).map((c) => c.name)).toContain('SFM');

    expect(await calc.calculate(voyageId)).toEqual(totalsBefore);
    const log = await db.select<{ entity_id: string; action: string; old_value: string | null; new_value: string | null; user_id: string; reason: string }>(
      `SELECT entity_id, action, old_value, new_value, user_id, reason FROM audit_log
        WHERE (entity_type = 'cargoes' AND entity_id = ? AND action = 'update') OR (entity_type = 'cranes' AND entity_id = ? AND action = 'delete')
        ORDER BY id`,
      [sfm.id, crane9.id],
    );
    expect(
      log.map((r) => [r.entity_id, r.action, r.user_id, r.reason, r.old_value && JSON.parse(r.old_value).active, r.new_value && JSON.parse(r.new_value).active]),
    ).toEqual([
      [sfm.id, 'update', 'test-operator', 'no longer shipped', 1, 0],
      [crane9.id, 'delete', 'test-operator', 'entered by mistake', 1, null],
      [sfm.id, 'update', 'test-operator', 'shipped again', 0, 1],
    ]);
    expect(JSON.parse(log[1]!.old_value!)).toMatchObject({ id: crane9.id, name: 'CRANE # 9' });
  });

  it('S-22: given records used by voyages, lots, measurements and ports, when «удаление используемой записи», then «отказ „запись используется“ с числом ссылок» (reference.in_use)', async () => {
    const lot = await new CargoLotService(db).add({
      voyage_id: voyageId, source_vessel: 'DIANA MARIA', cargo_id: seed.cargoId, hold_id: seed.holdIds[0]!, sf: 1.25, planned_tons: 100, loaded_tons: 100,
    });
    const crane = await ref.createCrane({ name: 'CRANE 1' });
    await new CraneShiftService(db).addMeasurement({ crane_id: crane.id, mode: 'from_own', measured_on: '2026-05-01', coefficient: 1.01 });
    const port = await new PortService(db).create({ name: 'KAVKAZ', time_zone: 'UTC' });
    await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-2', loading_port_id: port.id });

    expect(await code(ref.remove('vessels', seed.vesselId, { reason: 'r' }))).toEqual(['reference.in_use', { count: 2 }]);
    // Hold 2 has no lot, but the voyages of its vessel show it on their Load Plan.
    expect(await code(ref.remove('holds', seed.holdIds[1]!, { reason: 'r' }))).toEqual(['reference.in_use', { count: 2 }]);
    expect(await code(ref.remove('cargoes', seed.cargoId, { reason: 'r' }))).toEqual(['reference.in_use', { count: 2 }]);
    expect(await code(ref.remove('cranes', crane.id, { reason: 'r' }))).toEqual(['reference.in_use', { count: 1 }]);
    expect(await code(ref.remove('ports', port.id, { reason: 'r' }))).toEqual(['reference.in_use', { count: 1 }]);
    expect(lot.cargo_id).toBe(seed.cargoId);
    expect((await ref.listCranes()).map((c) => c.id)).toContain(crane.id);
  });

  it('given a used cargo and hold, when they are deactivated, then activeOnly drops them while the voyage, the backup and the audit log keep them', async () => {
    await new CargoLotService(db).add({
      voyage_id: voyageId, source_vessel: 'DIANA MARIA', cargo_id: seed.cargoId, hold_id: seed.holdIds[0]!, sf: 1.25, planned_tons: 100, loaded_tons: 100,
    });
    await ref.setActive('cargoes', seed.cargoId, false, { reason: 'no longer shipped' });
    await ref.setActive('holds', seed.holdIds[1]!, false, { reason: 'hold sealed' });

    const cargoes = await ref.listCargoes();
    expect(cargoes.map((c) => [c.id, c.active])).toEqual([[seed.cargoId, 0]]);
    expect(activeOnly(cargoes)).toEqual([]);
    expect(activeOnly(await ref.listHolds(seed.vesselId)).map((h) => h.hold_no)).toEqual([1]);
    // The voyage still shows both holds and the cargo by name.
    const plan = await new (await import('../CalculationService')).CalculationService(db).calculate(voyageId);
    expect(plan.holds.map((h) => h.hold_no)).toEqual([1, 2]);
    const backup = JSON.parse(await dumpAllTables(db));
    expect(backup.tables.cargoes).toMatchObject([{ id: seed.cargoId, active: 0 }]);
    expect(backup.tables.holds.map((h: { active: number }) => h.active).sort()).toEqual([0, 1]);

    const audit = await db.select<{ old_value: string; new_value: string; reason: string }>(
      `SELECT old_value, new_value, reason FROM audit_log WHERE entity_type = 'holds' AND entity_id = ? AND action = 'update'`,
      [seed.holdIds[1]!],
    );
    expect(audit.map((a) => [JSON.parse(a.old_value).active, JSON.parse(a.new_value).active, a.reason])).toEqual([[1, 0, 'hold sealed']]);

    await ref.setActive('holds', seed.holdIds[1]!, true, { reason: 'hold reopened' });
    expect(activeOnly(await ref.listHolds(seed.vesselId)).map((h) => h.hold_no)).toEqual([1, 2]);
  });

  it('S-22: given a deactivated vessel, when its backup is restored, then it stays deactivated; when «восстановление копии формата 7 и старше», then «все записи восстанавливаются активными»', async () => {
    await ref.setActive('vessels', seed.vesselId, false, { reason: 'sold' });
    const snapshot = await new BackupService(db, NOOP_AUTO_BACKUP).exportToJson();
    const other = await openTestDb();
    try {
      await new BackupService(other, NOOP_AUTO_BACKUP).importFromJson(snapshot);
      expect(await other.select(`SELECT active FROM vessels`)).toEqual([{ active: 0 }]);

      const old = JSON.parse(snapshot);
      old.schema_version = 7;
      for (const table of ['vessels', 'holds', 'ports', 'cranes']) for (const row of old.tables[table]) delete row.active;
      await new BackupService(other, NOOP_AUTO_BACKUP).importFromJson(JSON.stringify(old));
      expect(await other.select(`SELECT active FROM vessels`)).toEqual([{ active: 1 }]);
      expect(await other.select(`SELECT DISTINCT active FROM holds`)).toEqual([{ active: 1 }]);
    } finally {
      other.close();
    }
  });

  it('S-22: given a session, when «действие без причины», an unknown id or «наблюдатель», then deactivation and deletion are refused', async () => {
    expect(await code(ref.setActive('cargoes', seed.cargoId, false, { reason: ' ' }))).toEqual(['correction.reason_required', {}]);
    expect(await code(ref.remove('cargoes', 'nope', { reason: 'r' }))).toEqual(['reference.not_found', { id: 'nope' }]);
    await new SessionService(db).start({ operator_name: 'guest', operator_role: 'viewer' });
    expect(await code(ref.setActive('cargoes', seed.cargoId, false, { reason: 'r' }))).toEqual(['role.read_only', {}]);
    const spare = (await db.select<{ id: string }>(`SELECT id FROM cargoes`))[0]!;
    expect(await code(ref.remove('cargoes', spare.id, { reason: 'r' }))).toEqual(['role.read_only', {}]);
  });
});

describe('FR-10: reference edits appear in the audit export of the voyages that use the record', () => {
  let db: NodeDb;
  let ref: ReferenceService;

  beforeEach(async () => {
    db = await openTestDb();
    ref = new ReferenceService(db);
  });
  afterEach(() => db.close());

  it('given a closed voyage, when its hold, cargo, crane and port are edited, then the voyage audit export has the edits and not those of another vessel', async () => {
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    const otherShip = await seedReferenceData(db, { vesselName: 'OTHER SHIP', holdNos: [1], cargoName: 'Barley' });
    const port = await new PortService(db).create({ name: 'KAVKAZ', time_zone: 'UTC' });
    const crane = await ref.createCrane({ name: 'CRANE 1' });
    await new CraneShiftService(db).setWorkingCoefficient({ crane_id: crane.id, mode: 'from_own', coefficient: 1.01, valid_from: '2026-01-01' });
    const voyages = new VoyageService(db, NOOP_AUTO_BACKUP);
    const voyageId = (await voyages.create({ vessel_id: seed.vesselId, voyage_no: 'NS-1', loading_port_id: port.id })).id;
    await new CargoLotService(db).add({
      voyage_id: voyageId, source_vessel: 'DIANA MARIA', cargo_id: seed.cargoId, hold_id: seed.holdIds[0]!, sf: 1.25, planned_tons: 100, loaded_tons: 100,
    });
    await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: seed.holdIds[0]!, tons: 10, event_date: '2026-05-01', crane_id: crane.id });
    await voyages.close(voyageId);

    await signInVerified(db, { operator_name: 'chief-mate', operator_role: 'supervisor' });
    await ref.updateHold(seed.holdIds[0]!, { volume_m3: 99_000 }, { reason: 'calibration table' });
    await ref.updateCargo(seed.cargoId, { name: 'Milling wheat' }, { reason: 'contract name' });
    await ref.updateCrane(crane.id, { notes: 'serviced' }, { reason: 'maintenance' });
    await new PortService(db).update(port.id, { code: 'RUKZK' }, { reason: 'UN/LOCODE' });
    await ref.updateHold(otherShip.holdIds[0]!, { notes: 'not ours' }, { reason: 'other vessel' });
    await ref.updateCargo(otherShip.cargoId, { name: 'Feed barley' }, { reason: 'other cargo' });

    const rows = await new AuditLogService(db).listForVoyage(voyageId);
    const reasons = rows.filter((r) => r.action === 'update' && r.reason).map((r) => [r.entity_type, r.reason]);
    expect(reasons).toEqual([
      ['holds', 'calibration table'],
      ['cargoes', 'contract name'],
      ['cranes', 'maintenance'],
      ['ports', 'UN/LOCODE'],
    ]);
    expect(rows.some((r) => r.entity_type === 'crane_working_coefficients')).toBe(false);
    expect(rows.some((r) => r.entity_id === otherShip.vesselId || r.entity_id === otherShip.holdIds[0])).toBe(false);
  });
});

describe('a hold edit with its voyage SF is one batch (PROJ-0021/13 item 5)', () => {
  let db: NodeDb;
  let ref: ReferenceService;
  let seed: Awaited<ReturnType<typeof seedReferenceData>>;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    ref = new ReferenceService(db);
    seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2] });
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' })).id;
    await new HoldParametersService(db).set({ voyage_id: voyageId, hold_id: seed.holdIds[0]!, cargo_id: seed.cargoId, sf: 1.25 });
  });
  afterEach(() => db.close());

  it('S-3: given a hold with an SF on the voyage, when the volume and the SF are edited, then both change in one batch under one reason', async () => {
    const before = (await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log`))[0]!.n;
    await ref.updateHold(seed.holdIds[0]!, { volume_m3: 5000 }, {
      reason: 'calibration table', voyage_parameters: { voyage_id: voyageId, cargo_id: seed.cargoId, sf: 1.3 },
    });
    expect(await new HoldParametersService(db).get(voyageId, seed.holdIds[0]!)).toMatchObject({ sf: 1.3 });
    expect(await db.select(`SELECT volume_m3 FROM holds WHERE id = ?`, [seed.holdIds[0]!])).toEqual([{ volume_m3: 5000 }]);
    const rows = await db.select<{ entity_type: string; reason: string }>(`SELECT entity_type, reason FROM audit_log WHERE id > ?`, [before]);
    expect(rows).toEqual([
      { entity_type: 'hold_cargo_parameters', reason: 'calibration table' },
      { entity_type: 'holds', reason: 'calibration table' },
    ]);
  });

  it('S-3: given a hold edit that fails inside the batch, when it is saved with a new SF, then the SF stays as it was', async () => {
    // The hold UPDATE fails inside the batch, after the SF statement: the batch rolls back whole.
    await db.execute(`CREATE TRIGGER fail_hold_update BEFORE UPDATE ON holds BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    const e = await ref
      .updateHold(seed.holdIds[0]!, { notes: 'x' }, { reason: 'r', voyage_parameters: { voyage_id: voyageId, cargo_id: seed.cargoId, sf: 1.4 } })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(AppError);
    expect(await new HoldParametersService(db).get(voyageId, seed.holdIds[0]!)).toMatchObject({ sf: 1.25 });
  });

  it('S-3: given a new hold with an SF, when it is created, then hold and SF go in together; when the voyage is closed, then no hold is left behind', async () => {
    const hold = await ref.createHold({
      vessel_id: seed.vesselId, hold_no: 3, volume_m3: 900, voyage_parameters: { voyage_id: voyageId, cargo_id: seed.cargoId, sf: 1.44 },
    });
    expect(await new HoldParametersService(db).get(voyageId, hold.id)).toMatchObject({ sf: 1.44, cargo_id: seed.cargoId });

    await new VoyageService(db, NOOP_AUTO_BACKUP).close(voyageId);
    expect(
      await code(ref.createHold({ vessel_id: seed.vesselId, hold_no: 4, volume_m3: 900, voyage_parameters: { voyage_id: voyageId, cargo_id: seed.cargoId, sf: 1.44 } })),
    ).toEqual(['voyage.closed', { voyage_no: 'NS-1' }]);
    expect(await db.select(`SELECT id FROM holds WHERE hold_no = 4`)).toEqual([]);
  });
});
