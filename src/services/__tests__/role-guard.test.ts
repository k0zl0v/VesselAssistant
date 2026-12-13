import { OnboardingService } from '../OnboardingService';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedKavkazDemo } from '../../seedDemo';
import { BackupService, dumpAllTables } from '../BackupService';
import { CargoLotService } from '../CargoLotService';
import { CraneShiftService } from '../CraneShiftService';
import { DocumentEngine } from '../DocumentEngine';
import { DocumentRevisionService } from '../DocumentRevisionService';
import { HoldParametersService } from '../HoldParametersService';
import { ImportService } from '../ImportService';
import { OgvService } from '../OgvService';
import { OgvVesselService } from '../OgvVesselService';
import { OperationService } from '../OperationService';
import { PortService } from '../PortService';
import { ReferenceService } from '../ReferenceService';
import type { OperatorRole } from '../SessionService';
import { SofEventTypeService } from '../SofEventTypeService';
import { SofService } from '../SofService';
import { SofTimeSheetService } from '../SofTimeSheetService';
import { VoyageService } from '../VoyageService';
import type { NodeDb } from '../db-node';
import { NOOP_AUTO_BACKUP, openTestDb, signInVerified } from './helpers';

const here = dirname(fileURLToPath(import.meta.url));
const IMPORT_FIXTURE = resolve(here, 'fixtures/import/appendix-c-load-plan.xlsx');
const FIXED = new Date('2026-05-02T00:00:00Z');

interface Ids {
  voyage: string;
  vessel: string;
  hold: string;
  cargo: string;
  crane: string;
  ogvHold: string;
  ogvStep: string;
  ogvReceipt: string;
  sofEvent: string;
  measurement: string;
  shiftRecord: string;
  lot: string;
  operation: string;
  shifting: string;
}

/** Every mutating entry point of the service layer, with arguments that are valid for an operator. */
const MUTATIONS: readonly [string, (db: NodeDb, ids: Ids) => Promise<unknown>][] = [
  ['VoyageService.create', (db, i) => new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: i.vessel, voyage_no: 'RO-1' })],
  ['VoyageService.copy', (db, i) => new VoyageService(db, NOOP_AUTO_BACKUP).copy(i.voyage, 'RO-2')],
  ['VoyageService.close', (db, i) => new VoyageService(db, NOOP_AUTO_BACKUP).close(i.voyage)],
  ['ReferenceService.createVessel', (db) => new ReferenceService(db).createVessel({ name: 'RO VESSEL' })],
  ['ReferenceService.createCargo', (db) => new ReferenceService(db).createCargo({ name: 'RO CARGO' })],
  ['ReferenceService.createHold', (db, i) => new ReferenceService(db).createHold({ vessel_id: i.vessel, hold_no: 9, volume_m3: 100 })],
  ['ReferenceService.createCrane', (db) => new ReferenceService(db).createCrane({ name: 'RO CRANE' })],
  [
    'OnboardingService.setUp',
    (db) =>
      new OnboardingService(db).setUp({ vessel: { name: 'RO VESSEL' }, holds: [100], cargoes: [{ name: 'RO CARGO', is_wheat: false }], voyage_no: 'RO-0' }),
  ],
  ['PortService.create', (db) => new PortService(db).create({ name: 'RO PORT' })],
  [
    'PortService.update',
    async (db) => {
      const [port] = await db.select<{ id: string }>(`SELECT id FROM ports ORDER BY name LIMIT 1`);
      return new PortService(db).update(port!.id, { time_zone: 'UTC' }, { reason: 'RO' });
    },
  ],
  ['SofEventTypeService.create', (db) => new SofEventTypeService(db).create({ name: 'RO TYPE' })],
  ['SofEventTypeService.update', (db) => new SofEventTypeService(db).update('sof-type-weather', { active: false }, { reason: 'RO' })],
  ['SofEventTypeService.remove', (db) => new SofEventTypeService(db).remove('sof-type-bunkering', { reason: 'RO' })],
  [
    'OperationService.shift',
    async (db, i) => {
      const [h2] = await db.select<{ id: string }>(`SELECT id FROM holds WHERE vessel_id = ? AND hold_no = 2`, [i.vessel]);
      return new OperationService(db).shift({ voyage_id: i.voyage, source_hold_id: i.hold, target_hold_id: h2!.id, tons: 1, event_date: '2026-05-02', acknowledge_overload: true });
    },
  ],
  [
    'CargoLotService.add',
    (db, i) =>
      new CargoLotService(db).add({
        voyage_id: i.voyage,
        hold_id: i.hold,
        cargo_id: i.cargo,
        source_vessel: 'RO BARGE',
        sf: 1.44,
        planned_tons: 10,
        loaded_tons: 10,
      }),
  ],
  ['CargoLotService.correct', (db, i) => new CargoLotService(db).correct(i.lot, { bl_no: 'RO-BL' }, { reason: 'RO' })],
  ['CargoLotService.reverse', (db, i) => new CargoLotService(db).reverse(i.lot, { reason: 'RO' })],
  ['OgvService.reverse', (db, i) => new OgvService(db).reverse(i.operation, { reason: 'RO' })],
  ['ReferenceService.updateVessel', (db, i) => new ReferenceService(db).updateVessel(i.vessel, { owner: 'RO' }, { reason: 'RO' })],
  ['ReferenceService.updateHold', (db, i) => new ReferenceService(db).updateHold(i.hold, { notes: 'RO' }, { reason: 'RO' })],
  ['ReferenceService.updateCargo', (db, i) => new ReferenceService(db).updateCargo(i.cargo, { name: 'SFM' }, { reason: 'RO' })],
  ['ReferenceService.updateCrane', (db, i) => new ReferenceService(db).updateCrane(i.crane, { notes: 'RO' }, { reason: 'RO' })],
  ['ReferenceService.setActive', (db, i) => new ReferenceService(db).setActive('cranes', i.crane, false, { reason: 'RO' })],
  ['ReferenceService.remove', (db, i) => new ReferenceService(db).remove('cranes', i.crane, { reason: 'RO' })],
  ['OperationService.reverse', (db, i) => new OperationService(db).reverse(i.shifting, { reason: 'RO' })],
  [
    'HoldParametersService.set',
    (db, i) => new HoldParametersService(db).set({ voyage_id: i.voyage, hold_id: i.hold, cargo_id: i.cargo, sf: 1.44 }, { reason: 'RO' }),
  ],
  ['OgvService.discharge', (db, i) => new OgvService(db).discharge({ voyage_id: i.voyage, hold_id: i.hold, tons: 10, event_date: '2026-05-02' })],
  ['SofService.create', (db, i) => new SofService(db).create({ voyage_id: i.voyage, event_date: '2026-05-02', time_from: '10:00', time_to: '11:00' })],
  ['SofService.update', (db, i) => new SofService(db).update(i.sofEvent, { description: 'changed' })],
  ['SofService.delete', (db, i) => new SofService(db).delete(i.sofEvent)],
  [
    'SofTimeSheetService.upsert',
    (db, i) =>
      new SofTimeSheetService(db).upsert(i.voyage, {
        shipping_company: 'RO',
        cargo_description: null,
        cargo_documents_on_board: null,
        charter_party: null,
        bill_weight_tons: null,
        nor_accepted_note: null,
      }),
  ],
  [
    'CraneShiftService.setWorkingCoefficient',
    (db, i) => new CraneShiftService(db).setWorkingCoefficient({ crane_id: i.crane, mode: 'direct', coefficient: 1.2, valid_from: '2026-05-02' }),
  ],
  [
    'CraneShiftService.addMeasurement',
    (db, i) => new CraneShiftService(db).addMeasurement({ crane_id: i.crane, mode: 'direct', measured_on: '2026-05-02', coefficient: 1.2 }),
  ],
  ['CraneShiftService.setMeasurementExcluded', (db, i) => new CraneShiftService(db).setMeasurementExcluded(i.measurement, true)],
  [
    'CraneShiftService.recordShift',
    (db, i) =>
      new CraneShiftService(db).recordShift({
        voyage_id: i.voyage,
        shift_date: '2026-05-02',
        entries: [{ crane_id: i.crane, mode: 'direct', scale_tons: 100 }],
      }),
  ],
  ['CraneShiftService.reverseShiftRecord', (db, i) => new CraneShiftService(db).reverseShiftRecord(i.shiftRecord, { reason: 'r' })],
  ['OgvVesselService.create', (db, i) => new OgvVesselService(db).create({ voyage_id: i.voyage, name: 'RO OGV', holds: [{ hold_no: 1, planned_tons: 1 }] })],
  ['OgvVesselService.setStatus', (db, i) => new OgvVesselService(db).setStatus(i.voyage, 'completed')],
  ['OgvVesselService.setHoldPlan', (db, i) => new OgvVesselService(db).setHoldPlan(i.voyage, i.ogvHold, 100)],
  [
    'OgvVesselService.addBargeReceipt',
    (db, i) => new OgvVesselService(db).addBargeReceipt({ voyage_id: i.voyage, ogv_hold_id: i.ogvHold, source_name: 'RO BARGE', tons: 10 }),
  ],
  ['OgvVesselService.reverseBargeReceipt', (db, i) => new OgvVesselService(db).reverseBargeReceipt(i.ogvReceipt, { reason: 'r' })],
  ['OgvVesselService.addStep', (db, i) => new OgvVesselService(db).addStep(i.voyage, { ogv_hold_id: i.ogvHold, planned_tons: 10 })],
  ['OgvVesselService.updateStep', (db, i) => new OgvVesselService(db).updateStep(i.voyage, i.ogvStep, { ogv_hold_id: i.ogvHold, planned_tons: 10 })],
  ['OgvVesselService.deleteStep', (db, i) => new OgvVesselService(db).deleteStep(i.voyage, i.ogvStep)],
  [
    'BackupService.importFromJson',
    async (db) => {
      const backup = new BackupService(db, NOOP_AUTO_BACKUP);
      return backup.importFromJson(await backup.exportToJson());
    },
  ],
  [
    'ImportService.applyImport',
    async (db) => {
      const importer = new ImportService(db, NOOP_AUTO_BACKUP);
      return importer.applyImport(await importer.parseLoadPlan(new Uint8Array(readFileSync(IMPORT_FIXTURE))));
    },
  ],
];

describe('read-only role (NFR-10): a viewer changes nothing through the service layer', () => {
  let db: NodeDb;
  let ids: Ids;

  const one = async (sql: string, params: string[] = []): Promise<string> =>
    (await db.select<{ id: string }>(sql, params))[0]!.id;

  const signIn = (role: OperatorRole) => signInVerified(db, { operator_name: 'Гость', operator_role: role });

  beforeEach(async () => {
    db = await openTestDb();
    const { voyage_id, vessel_id } = await seedKavkazDemo(db);
    ids = {
      voyage: voyage_id,
      vessel: vessel_id,
      hold: await one(`SELECT id FROM holds WHERE vessel_id = ? AND hold_no = 1`, [vessel_id]),
      cargo: await one(`SELECT id FROM cargoes WHERE name = 'SFM'`),
      crane: await one(`SELECT id FROM cranes ORDER BY name LIMIT 1`),
      ogvHold: await one(`SELECT id FROM ogv_holds ORDER BY hold_no LIMIT 1`),
      ogvStep: await one(`SELECT id FROM ogv_sequence_steps ORDER BY step_no LIMIT 1`),
      ogvReceipt: await one(`SELECT id FROM ogv_receipts WHERE source_kind = 'barge' LIMIT 1`),
      sofEvent: await one(`SELECT id FROM sof_events WHERE voyage_id = ? LIMIT 1`, [voyage_id]),
      measurement: await one(`SELECT id FROM crane_measurements WHERE excluded = 0 LIMIT 1`),
      shiftRecord: await one(`SELECT id FROM crane_shift_records WHERE operation_id IS NULL LIMIT 1`),
      lot: await one(`SELECT id FROM cargo_lots WHERE voyage_id = ? ORDER BY load_sequence DESC LIMIT 1`, [voyage_id]),
      operation: await one(`SELECT id FROM operations WHERE voyage_id = ? AND type = 'discharge' ORDER BY rowid DESC LIMIT 1`, [voyage_id]),
      shifting: '',
    };
    const [h2] = await db.select<{ id: string }>(`SELECT id FROM holds WHERE vessel_id = ? AND hold_no = 2`, [vessel_id]);
    ids.shifting = (
      await new OperationService(db).shift({
        voyage_id, source_hold_id: ids.hold, target_hold_id: h2!.id, tons: 1, event_date: '2026-05-02', acknowledge_overload: true,
      })
    ).operation_id;
  });

  afterEach(() => {
    db.close();
  });

  it.each(MUTATIONS)('%s → role.read_only, the database is left as it was', async (_name, mutate) => {
    await signIn('viewer');
    const before = await dumpAllTables(db, FIXED);

    await expect(mutate(db, ids)).rejects.toMatchObject({ code: 'role.read_only' });

    expect(await dumpAllTables(db, FIXED)).toBe(before);
  });

  // Control: the same call gets past the role check for an operator (a business refusal,
  // e.g. `ogv.already_exists` on the demo voyage, is still past it).
  it.each(MUTATIONS)('%s → not refused by role for an operator', async (_name, mutate) => {
    await signIn('operator');

    const refusal: unknown = await mutate(db, ids).then(
      () => null,
      (e: unknown) => e,
    );

    expect((refusal as { code?: string } | null)?.code).not.toBe('role.read_only');
  });

  it('the demo seed is refused for a viewer before it writes anything', async () => {
    const empty = await openTestDb({ session: { operator_name: 'Гость', operator_role: 'viewer' } });
    try {
      const before = await dumpAllTables(empty, FIXED);
      await expect(seedKavkazDemo(empty)).rejects.toMatchObject({ code: 'role.read_only' });
      expect(await dumpAllTables(empty, FIXED)).toBe(before);
    } finally {
      empty.close();
    }
  });

  it('viewing and export stay available to a viewer: workbook, backup file, document revision', async () => {
    await signIn('viewer');

    const bytes = await new DocumentEngine(db).generateLoadPlan(ids.voyage);
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect((await new BackupService(db, NOOP_AUTO_BACKUP).exportToJson()).length).toBeGreaterThan(0);
    const revision = await new DocumentRevisionService(db).record({
      voyage_id: ids.voyage,
      document_type: 'load_plan',
      file_path: '/exports/viewer.xlsx',
      byte_size: bytes.byteLength,
    });
    expect(revision.revision).toBe(1);
  });

  it('a closed voyage still answers voyage.closed to a viewer', async () => {
    await new VoyageService(db, NOOP_AUTO_BACKUP).close(ids.voyage);
    await signIn('viewer');

    await expect(
      new SofService(db).create({ voyage_id: ids.voyage, event_date: '2026-05-02', time_from: '10:00', time_to: '11:00' }),
    ).rejects.toMatchObject({ code: 'voyage.closed' });
  });
});
