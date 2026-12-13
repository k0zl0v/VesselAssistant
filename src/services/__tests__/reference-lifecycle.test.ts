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

  it('given records used by voyages, lots, measurements and ports, when they are deleted, then reference.in_use with the count of uses', async () => {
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

  it('given a deactivated vessel, when its backup is restored, then it stays deactivated; when a v7 snapshot is restored, then every record is active', async () => {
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

  it('given a session, when the reason is blank, the id unknown or the role a viewer, then deactivation and deletion are refused', async () => {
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
