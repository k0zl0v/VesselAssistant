import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuditLogService } from '../AuditLogService';
import { AutoBackupService } from '../AutoBackupService';
import { BackupService, dumpAllTables, type VoyageEnvelope } from '../BackupService';
import { MemoryBackupStore } from '../BackupStore';
import { CalculationService } from '../CalculationService';
import { CargoLotService } from '../CargoLotService';
import type { SqlValue } from '../db';
import type { NodeDb } from '../db-node';
import { isAppError } from '../errors';
import { OgvService } from '../OgvService';
import { OperationService } from '../OperationService';
import { PortService } from '../PortService';
import { SessionService } from '../SessionService';
import { SofEventTypeService } from '../SofEventTypeService';
import { SofService } from '../SofService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

const AT = new Date('2026-05-10T00:00:00Z');

/** PC A at the end of S-5 plus the S-7 SOF events, a shifting, ports and an own SOF event type. */
async function seedVoyageOnA(db: NodeDb) {
  const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2], cargoName: 'WHEAT' });
  const ports = new PortService(db);
  const loading = await ports.create({ name: 'KAVKAZ', time_zone: 'Europe/Moscow' });
  const discharging = await ports.create({ name: 'ALEXANDRIA', time_zone: 'Africa/Cairo' });
  const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({
    vessel_id: seed.vesselId, voyage_no: 'NS-S5', loading_port_id: loading.id, discharging_port_id: discharging.id,
  });
  const lots = new CargoLotService(db);
  for (const [source_vessel, tons] of [['DIANA MARIA', 1600], ['VELES', 1200]] as const) {
    await lots.add({
      voyage_id: voyage.id, source_vessel, cargo_id: seed.cargoId, hold_id: seed.holdIds[0]!,
      protein_percent: 12.5, sf: 1.25, planned_tons: tons, loaded_tons: tons, loaded_at: '2026-05-01T08:00:00.000Z',
    });
  }
  const ogv = new OgvService(db);
  await ogv.discharge({ voyage_id: voyage.id, hold_id: seed.holdIds[0]!, tons: 500, event_date: '2026-05-03' });
  await ogv.discharge({ voyage_id: voyage.id, hold_id: seed.holdIds[0]!, tons: 900, event_date: '2026-05-04' });
  await new OperationService(db).shift({ voyage_id: voyage.id, source_hold_id: seed.holdIds[0]!, target_hold_id: seed.holdIds[1]!, tons: 200, event_date: '2026-05-05' });
  const own = await new SofEventTypeService(db).create({ name: 'Hatch cleaning' });
  const sof = new SofService(db);
  await sof.create({ voyage_id: voyage.id, event_date: '2026-05-01', time_from: '22:00', time_to: '24:00', category: 'loading_commenced', description: 'Loading operations commenced' });
  await sof.create({ voyage_id: voyage.id, event_date: '2026-05-02', time_from: '00:00', time_to: '04:00', category: own.key, description: 'Holds swept' });
  return { ...seed, voyageId: voyage.id, ownTypeKey: own.key };
}

const VOYAGE_TABLES = [
  'voyages', 'hold_cargo_parameters', 'cargo_lots', 'cargo_layers', 'operations', 'discharge_allocations',
  'shift_allocations', 'sof_events', 'crane_shift_records', 'ogv_vessels', 'documents',
] as const;

async function voyageRows(db: NodeDb, voyageId: string): Promise<Record<string, Record<string, SqlValue>[]>> {
  const out: Record<string, Record<string, SqlValue>[]> = {};
  for (const table of VOYAGE_TABLES) {
    const where = table === 'voyages' ? 'id = ?'
      : table === 'discharge_allocations' || table === 'shift_allocations'
        ? 'operation_id IN (SELECT id FROM operations WHERE voyage_id = ?)'
        : 'voyage_id = ?';
    out[table] = await db.select(`SELECT * FROM ${table} WHERE ${where} ORDER BY id`, [voyageId]);
  }
  return out;
}

const code = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  return isAppError(e) ? [e.code, e.params] : e;
};

describe('FR-15, S-10: the project file of one voyage', () => {
  let dbA: NodeDb;
  let dbB: NodeDb;
  let a: Awaited<ReturnType<typeof seedVoyageOnA>>;

  beforeEach(async () => {
    dbA = await openTestDb();
    a = await seedVoyageOnA(dbA);
    dbB = await openTestDb({ session: { operator_name: 'office', operator_role: 'operator' } });
    // PC B has data of its own: another vessel with a voyage and a lot.
    const other = await seedReferenceData(dbB, { vesselName: 'OTHER SHIP', holdNos: [1], cargoName: 'Corn' });
    const v = await new VoyageService(dbB, NOOP_AUTO_BACKUP).create({ vessel_id: other.vesselId, voyage_no: 'OTHER-1' });
    await new CargoLotService(dbB).add({ voyage_id: v.id, source_vessel: 'LOCAL BARGE', cargo_id: other.cargoId, hold_id: other.holdIds[0]!, sf: 1.3, planned_tons: 100, loaded_tons: 100 });
  });
  afterEach(() => {
    dbA.close();
    dbB.close();
  });

  it('S-10: the file holds one voyage; PC B takes an auto-copy, adds the voyage and keeps its own data', async () => {
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT);
    const envelope = JSON.parse(json) as VoyageEnvelope;
    expect([envelope.kind, envelope.voyage.voyage_no, envelope.voyage.vessel_name]).toEqual(['vessel-assistant/voyage', 'NS-S5', 'NORD STAR']);
    expect(envelope.tables.voyages).toHaveLength(1);

    const ownBefore = await voyageRows(dbB, (await dbB.select<{ id: string }>(`SELECT id FROM voyages`))[0]!.id);
    const store = new MemoryBackupStore();
    const formerB = await dumpAllTables(dbB, AT);

    const result = await new BackupService(dbB, new AutoBackupService(dbB, store)).importVoyageFromJson(json);

    expect(result.voyage_id).toBe(a.voyageId);
    const names = (await store.list()).map((f) => f.name);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^auto-.+-import_project\.json$/);
    expect(JSON.parse(store.files.get(names[0]!)!).tables).toEqual(JSON.parse(formerB).tables);
    expect((await dbB.select<{ voyage_no: string }>(`SELECT voyage_no FROM voyages ORDER BY voyage_no`)).map((v) => v.voyage_no)).toEqual(['NS-S5', 'OTHER-1']);
    expect(await voyageRows(dbB, ownBefore.voyages![0]!.id as string)).toEqual(ownBefore);
  });

  it('S-10: lots, layers, allocations, shifting, SOF events and the audit trail of the voyage on PC B equal PC A field for field', async () => {
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT);
    await new BackupService(dbB, NOOP_AUTO_BACKUP).importVoyageFromJson(json);

    expect(await voyageRows(dbB, a.voyageId)).toEqual(await voyageRows(dbA, a.voyageId));
    const layers = await dbB.select<{ source_vessel: string; remaining_tons: number }>(
      `SELECT source_vessel, remaining_tons FROM cargo_layers WHERE voyage_id = ? ORDER BY hold_id = ?, load_sequence`, [a.voyageId, a.holdIds[1]!],
    );
    expect(layers.map((l) => [l.source_vessel, l.remaining_tons])).toEqual([['DIANA MARIA', 1200], ['VELES', 0], ['DIANA MARIA', 200]]);
    const withoutId = <T extends { id: number }>(rows: T[]) => rows.map(({ id: _id, ...rest }) => rest);
    // PC B's trail is PC A's, in order; besides it only PC B's own inserts of the reference rows the
    // file brought (the voyage export carries reference edits since PROJ-0021/13).
    const fromA = withoutId(await new AuditLogService(dbA).listForVoyage(a.voyageId));
    const onB = withoutId(await new AuditLogService(dbB).listForVoyage(a.voyageId));
    const key = (r: object) => JSON.stringify(r);
    const known = new Set(fromA.map(key));
    const added = onB.filter((r) => !known.has(key(r)));
    expect(onB.filter((r) => known.has(key(r)))).toEqual(fromA);
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((r) => ['vessels', 'holds', 'cargoes', 'ports', 'cranes'].includes(r.entity_type) && r.action === 'insert')).toBe(true);
    expect(await new CalculationService(dbB).calculate(a.voyageId)).toEqual(await new CalculationService(dbA).calculate(a.voyageId));
    // The reference rows the voyage needs came along: vessel, holds, cargo, ports with their zones, the own SOF type.
    expect(await dbB.select(`SELECT name, time_zone FROM ports ORDER BY name`)).toEqual([
      { name: 'ALEXANDRIA', time_zone: 'Africa/Cairo' }, { name: 'KAVKAZ', time_zone: 'Europe/Moscow' },
    ]);
    expect(await dbB.select(`SELECT name FROM sof_event_types WHERE key = ?`, [a.ownTypeKey])).toEqual([{ name: 'Hatch cleaning' }]);
  });

  it('S-10 rejection: a file with a WHEAT lot of protein 14.0 is refused whole; B does not change and takes no copy', async () => {
    const envelope = JSON.parse(await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT)) as VoyageEnvelope;
    envelope.tables.cargo_lots![0]!.protein_percent = 14.0;
    const before = await dumpAllTables(dbB, AT);
    const store = new MemoryBackupStore();
    expect(await code(new BackupService(dbB, new AutoBackupService(dbB, store)).importVoyageFromJson(JSON.stringify(envelope)))).toEqual(['protein.invalid', { value: 14 }]);
    expect(await dumpAllTables(dbB, AT)).toBe(before);
    expect(await store.list()).toEqual([]);
  });

  it('FR-15: the same vessel and voyage number already in B → refused whole, nothing merged or overwritten', async () => {
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT);
    await new BackupService(dbB, NOOP_AUTO_BACKUP).importVoyageFromJson(json);
    const before = await dumpAllTables(dbB, AT);
    expect(await code(new BackupService(dbB, NOOP_AUTO_BACKUP).importVoyageFromJson(json))).toEqual(['project.voyage_exists', { vessel: 'NORD STAR', voyage_no: 'NS-S5' }]);
    expect(await dumpAllTables(dbB, AT)).toBe(before);
  });

  it('FR-15: a vessel B already knows under another id is reused, its holds matched by number; the voyage is linked to them', async () => {
    const local = await seedReferenceData(dbB, { vesselName: 'nord star', holdNos: [1, 2], cargoName: 'wheat' });
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT);
    await new BackupService(dbB, NOOP_AUTO_BACKUP).importVoyageFromJson(json);
    expect(await dbB.select(`SELECT vessel_id FROM voyages WHERE id = ?`, [a.voyageId])).toEqual([{ vessel_id: local.vesselId }]);
    expect(await dbB.select(`SELECT COUNT(*) AS n FROM vessels WHERE LOWER(name) = 'nord star'`)).toEqual([{ n: 1 }]);
    expect(await dbB.select(`SELECT DISTINCT cargo_id, hold_id FROM cargo_lots WHERE voyage_id = ?`, [a.voyageId])).toEqual([{ cargo_id: local.cargoId, hold_id: local.holdIds[0] }]);
    const calc = await new CalculationService(dbB).calculate(a.voyageId);
    expect(calc.totals).toEqual((await new CalculationService(dbA).calculate(a.voyageId)).totals);
    const voyageNo = await code(new BackupService(dbB, NOOP_AUTO_BACKUP).importVoyageFromJson(json));
    expect(voyageNo).toEqual(['project.voyage_exists', { vessel: 'nord star', voyage_no: 'NS-S5' }]);
  });

  it('FR-15: a matched hold of another volume refuses the file whole', async () => {
    await seedReferenceData(dbB, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 5000 });
    const before = await dumpAllTables(dbB, AT);
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT);
    expect(await code(new BackupService(dbB, NOOP_AUTO_BACKUP).importVoyageFromJson(json))).toEqual([
      'project.hold_conflict', { vessel: 'NORD STAR', hold_no: 1, local_m3: 5000, file_m3: 100000 },
    ]);
    expect(await dumpAllTables(dbB, AT)).toBe(before);
  });

  it.each([
    ['a full database backup', async () => new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson()],
    ['text that is not JSON', async () => 'Load Plan NS-S5'],
    ['a voyage file without its voyage', async () => {
      const e = JSON.parse(await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT)) as VoyageEnvelope;
      e.tables.voyages = [];
      return JSON.stringify(e);
    }],
  ])('%s is not a voyage file → project.invalid, B unchanged', async (_name, make) => {
    const before = await dumpAllTables(dbB, AT);
    expect(await code(new BackupService(dbB, NOOP_AUTO_BACKUP).importVoyageFromJson(await make()))).toEqual(['project.invalid', {}]);
    expect(await dumpAllTables(dbB, AT)).toBe(before);
  });

  it('a viewer cannot import a voyage file; any role can export one', async () => {
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT);
    await new SessionService(dbB).start({ operator_name: 'Guest', operator_role: 'viewer' });
    expect(await code(new BackupService(dbB, NOOP_AUTO_BACKUP).importVoyageFromJson(json))).toEqual(['role.read_only', {}]);
    await new SessionService(dbA).start({ operator_name: 'Guest', operator_role: 'viewer' });
    expect((await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT)).length).toBeGreaterThan(0);
  });

  it('a failure in the batch leaves B as it was', async () => {
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT);
    const before = await dumpAllTables(dbB, AT);
    const real = dbB.executeBatch.bind(dbB);
    dbB.executeBatch = async (b) => real(b.map((s, i) => (i === b.length - 2 ? { ...s, expectRowsAffected: 999 } : s)));
    await expect(new BackupService(dbB, NOOP_AUTO_BACKUP).importVoyageFromJson(json)).rejects.toMatchObject({ code: 'batch.stale' });
    dbB.executeBatch = real;
    expect(await dumpAllTables(dbB, AT)).toBe(before);
  });
});

describe('a voyage file is never restored as a database backup', () => {
  it('importFromJson refuses it and the database keeps every voyage', async () => {
    const dbA = await openTestDb();
    const dbB = await openTestDb();
    try {
      const a = await seedVoyageOnA(dbA);
      const other = await seedReferenceData(dbB, { vesselName: 'OTHER SHIP', holdNos: [1] });
      await new VoyageService(dbB, NOOP_AUTO_BACKUP).create({ vessel_id: other.vesselId, voyage_no: 'OTHER-1' });
      const before = await dumpAllTables(dbB, AT);
      const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportVoyageToJson(a.voyageId, AT);
      await expect(new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(json)).rejects.toMatchObject({ code: 'backup.voyage_file' });
      expect(await dumpAllTables(dbB, AT)).toBe(before);
    } finally {
      dbA.close();
      dbB.close();
    }
  });
});
