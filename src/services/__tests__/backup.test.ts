import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoBackupService } from '../AutoBackupService';
import { BACKUP_TABLES, BackupService, dumpAllTables, SCHEMA_VERSION, type BackupEnvelope } from '../BackupService';
import { MemoryBackupStore } from '../BackupStore';
import { isAppError } from '../errors';
import { CargoLotService } from '../CargoLotService';
import { OgvService } from '../OgvService';
import { RolePinService } from '../RolePinService';
import { SessionService, type OperatorRole } from '../SessionService';
import { SofService } from '../SofService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';
import type { NodeDb } from '../db-node';
import type { SqlValue } from '../db';

interface SeededIds {
  vesselId: string;
  cargoId: string;
  holdIds: string[];
  voyageId: string;
}

async function seedFullProject(db: NodeDb): Promise<SeededIds> {
  const seed = await seedReferenceData(db, {
    vesselName: 'NORD STAR',
    holdNos: [1, 2],
    cargoName: 'Wheat',
  });

  const voyages = new VoyageService(db, NOOP_AUTO_BACKUP);
  const voyage = await voyages.create({
    vessel_id: seed.vesselId,
    voyage_no: 'V-100',
  });

  const lots = new CargoLotService(db);
  // Two lots in hold #1 (LIFO stack), one lot in hold #2.
  await lots.add({
    voyage_id: voyage.id,
    source_vessel: 'DIANA MARIA',
    cargo_id: seed.cargoId,
    hold_id: seed.holdIds[0]!,
    sf: 1.25,
    planned_tons: 1600,
    loaded_tons: 1600,
  });
  await lots.add({
    voyage_id: voyage.id,
    source_vessel: 'VELES',
    cargo_id: seed.cargoId,
    hold_id: seed.holdIds[0]!,
    sf: 1.3,
    planned_tons: 1200,
    loaded_tons: 1200,
  });
  await lots.add({
    voyage_id: voyage.id,
    source_vessel: 'DIANA MARIA',
    cargo_id: seed.cargoId,
    hold_id: seed.holdIds[1]!,
    sf: 1.25,
    planned_tons: 800,
    loaded_tons: 800,
  });

  // One discharge that spans two layers, exercising operations +
  // discharge_allocations + cargo_layers updates.
  const ogv = new OgvService(db);
  await ogv.discharge({
    voyage_id: voyage.id,
    hold_id: seed.holdIds[0]!,
    tons: 1500,
    event_date: '2026-05-01',
  });

  return {
    vesselId: seed.vesselId,
    cargoId: seed.cargoId,
    holdIds: seed.holdIds,
    voyageId: voyage.id,
  };
}

/**
 * The S-10 / S-11 precondition: the end of S-5 — hold 1 carries DIANA MARIA 1600 t under
 * VELES 1200 t (WHEAT, protein 12.5), discharged by 500 t and then 900 t — plus the two
 * SOF events of S-7.
 */
async function seedEndOfS5WithSof(db: NodeDb): Promise<SeededIds> {
  const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
  const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-S5' });
  const holdId = seed.holdIds[0]!;

  const lots = new CargoLotService(db);
  for (const [source_vessel, tons] of [['DIANA MARIA', 1600], ['VELES', 1200]] as const) {
    await lots.add({
      voyage_id: voyage.id, source_vessel, cargo_id: seed.cargoId, hold_id: holdId,
      protein_percent: 12.5, sf: 1.25, planned_tons: tons, loaded_tons: tons,
    });
  }
  const ogv = new OgvService(db);
  await ogv.discharge({ voyage_id: voyage.id, hold_id: holdId, tons: 500, event_date: '2026-05-03' });
  await ogv.discharge({ voyage_id: voyage.id, hold_id: holdId, tons: 900, event_date: '2026-05-04' });

  const sof = new SofService(db);
  for (const [event_date, time_from, time_to] of [['2026-05-01', '22:00', '24:00'], ['2026-05-02', '00:00', '04:00']] as const) {
    await sof.create({
      voyage_id: voyage.id, event_date, time_from, time_to,
      category: 'loading_commenced', description: 'Loading operations commenced',
    });
  }
  return { vesselId: seed.vesselId, cargoId: seed.cargoId, holdIds: seed.holdIds, voyageId: voyage.id };
}

async function rowCount(db: NodeDb, table: string): Promise<number> {
  const rows = await db.select<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${table}`,
  );
  return rows[0]!.n;
}

const TABLES = [
  'vessels',
  'cargoes',
  'ports',
  'cranes',
  'holds',
  'voyages',
  'hold_cargo_parameters',
  'cargo_lots',
  'cargo_layers',
  'operations',
  'discharge_allocations',
  'crane_measurements',
  'crane_working_coefficients',
  'crane_shift_records',
  'ogv_vessels',
  'ogv_holds',
  'ogv_receipts',
  'ogv_sequence_steps',
  'sof_time_sheets',
  'sof_events',
  'documents',
  'audit_log',
] as const;

describe('BackupService — round-trip and modes', () => {
  let dbA: NodeDb;

  beforeEach(async () => {
    dbA = await openTestDb();
  });

  afterEach(() => {
    dbA.close();
  });

  it('round-trip: export from one DB, import into a fresh DB, all data preserved', async () => {
    const seeded = await seedFullProject(dbA);
    const backup = new BackupService(dbA, NOOP_AUTO_BACKUP);
    const json = await backup.exportToJson();

    // Capture row counts and key fact-shapes from the source DB.
    const beforeCounts: Record<string, number> = {};
    for (const t of TABLES) beforeCounts[t] = await rowCount(dbA, t);

    const lotsBefore = await dbA.select<{
      source_vessel: string;
      loaded_tons: number;
      hold_id: string;
    }>(
      `SELECT source_vessel, loaded_tons, hold_id FROM cargo_lots ORDER BY load_sequence, hold_id`,
    );
    const allocsBefore = await dbA.select<{
      source_vessel: string;
      discharged_tons: number;
    }>(
      `SELECT source_vessel, discharged_tons FROM discharge_allocations ORDER BY discharged_tons DESC`,
    );

    // Restore into a clean second DB.
    const dbB = await openTestDb();
    try {
      await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(json);

      for (const t of TABLES) {
        expect(await rowCount(dbB, t), `count(${t})`).toBe(beforeCounts[t]);
      }

      const lotsAfter = await dbB.select<{
        source_vessel: string;
        loaded_tons: number;
        hold_id: string;
      }>(
        `SELECT source_vessel, loaded_tons, hold_id FROM cargo_lots ORDER BY load_sequence, hold_id`,
      );
      expect(lotsAfter).toEqual(lotsBefore);

      const allocsAfter = await dbB.select<{
        source_vessel: string;
        discharged_tons: number;
      }>(
        `SELECT source_vessel, discharged_tons FROM discharge_allocations ORDER BY discharged_tons DESC`,
      );
      expect(allocsAfter).toEqual(allocsBefore);

      // The voyage record itself round-trips with the same id.
      const voyages = await dbB.select<{ id: string; voyage_no: string }>(
        `SELECT id, voyage_no FROM voyages`,
      );
      expect(voyages).toEqual([{ id: seeded.voyageId, voyage_no: 'V-100' }]);
    } finally {
      dbB.close();
    }
  });

  it('exportToJson produces a well-formed envelope with schema_version and tables', async () => {
    await seedFullProject(dbA);
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
    const parsed = JSON.parse(json);

    expect(parsed.schema_version).toBe(SCHEMA_VERSION);
    expect(parsed.tables.crane_coefficients).toBeUndefined();
    expect(typeof parsed.exported_at).toBe('string');
    expect(parsed.tables).toBeDefined();
    for (const t of TABLES) {
      expect(Array.isArray(parsed.tables[t]), `tables.${t} is array`).toBe(true);
    }
    expect(parsed.tables.cargo_lots.length).toBe(3);
    expect(parsed.tables.discharge_allocations.length).toBeGreaterThan(0);
  });

  it('throws when schema_version does not match', async () => {
    await seedFullProject(dbA);
    const dbB = await openTestDb();
    try {
      const bad = JSON.stringify({
        schema_version: 99,
        exported_at: '2026-05-01T00:00:00Z',
        tables: {},
      });
      await expect(
        new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(bad),
      ).rejects.toMatchObject({ code: 'backup.schema_unsupported', params: { got: '99' } });
    } finally {
      dbB.close();
    }
  });

  it('wipeFirst: true deletes pre-existing rows that are not in the import', async () => {
    // Source: full seeded project.
    await seedFullProject(dbA);
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();

    // Target: a SECOND seeded project with different ids. After import,
    // none of those original rows should remain.
    const dbB = await openTestDb();
    try {
      const otherSeed = await seedReferenceData(dbB, {
        vesselName: 'OTHER SHIP',
        holdNos: [1],
        cargoName: 'Corn',
      });
      const otherVoyages = new VoyageService(dbB, NOOP_AUTO_BACKUP);
      const otherVoyage = await otherVoyages.create({
        vessel_id: otherSeed.vesselId,
        voyage_no: 'OTHER-1',
      });

      // Sanity: pre-import OTHER SHIP exists.
      const preVessels = await dbB.select<{ name: string }>(
        `SELECT name FROM vessels`,
      );
      expect(preVessels.map((v) => v.name)).toContain('OTHER SHIP');

      await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(json, { wipeFirst: true });

      // OTHER SHIP and OTHER-1 voyage are gone.
      const postVessels = await dbB.select<{ name: string }>(
        `SELECT name FROM vessels ORDER BY name`,
      );
      expect(postVessels.map((v) => v.name)).toEqual(['NORD STAR']);

      const postVoyages = await dbB.select<{ id: string; voyage_no: string }>(
        `SELECT id, voyage_no FROM voyages`,
      );
      expect(postVoyages.find((v) => v.id === otherVoyage.id)).toBeUndefined();
      expect(postVoyages.map((v) => v.voyage_no)).toEqual(['V-100']);
    } finally {
      dbB.close();
    }
  });

  it('wipeFirst: false preserves existing rows and adds imported ones (disjoint ids)', async () => {
    // Source DB has its own seeded project.
    await seedFullProject(dbA);
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();

    // Target DB has a completely disjoint reference set: different
    // vessel/cargo/hold ids, different voyage, no discharges yet.
    const dbB = await openTestDb();
    try {
      await seedReferenceData(dbB, {
        vesselName: 'OTHER SHIP',
        holdNos: [1],
        cargoName: 'Corn',
      });

      const before = {
        vessels: await rowCount(dbB, 'vessels'),
        cargoes: await rowCount(dbB, 'cargoes'),
        holds: await rowCount(dbB, 'holds'),
      };

      await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(json, { wipeFirst: false });

      // Counts should be the sum of pre-existing plus imported.
      expect(await rowCount(dbB, 'vessels')).toBe(before.vessels + 1);
      expect(await rowCount(dbB, 'cargoes')).toBe(before.cargoes + 1);
      expect(await rowCount(dbB, 'holds')).toBe(before.holds + 2);

      // Both projects' voyages coexist.
      const voyageNos = (
        await dbB.select<{ voyage_no: string }>(
          `SELECT voyage_no FROM voyages ORDER BY voyage_no`,
        )
      ).map((r) => r.voyage_no);
      expect(voyageNos).toEqual(['V-100']);
      // Note: OTHER SHIP didn't have a voyage created, only reference data.

      // The imported lots are present.
      expect(await rowCount(dbB, 'cargo_lots')).toBe(3);
    } finally {
      dbB.close();
    }
  });

  it('importFromJson keeps the existing audit_log when the snapshot carries none (D3a)', async () => {
    await seedFullProject(dbA);
    const before = await dbA.select<Record<string, SqlValue>>(`SELECT * FROM audit_log ORDER BY id`);
    expect(before.length).toBeGreaterThan(0);

    const envelope = JSON.parse(await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson());
    envelope.tables.audit_log = [];
    await new BackupService(dbA, NOOP_AUTO_BACKUP).importFromJson(JSON.stringify(envelope));

    const after = await dbA.select<Record<string, SqlValue>>(`SELECT * FROM audit_log ORDER BY id`);
    expect(after.length).toBeGreaterThanOrEqual(before.length);
    expect(after.slice(0, before.length)).toEqual(before);
  });

  it('importFromJson accepts a schema_version 1 snapshot without the operator columns', async () => {
    await seedFullProject(dbA);
    const envelope = JSON.parse(await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson());
    envelope.schema_version = 1;
    for (const row of envelope.tables.audit_log as Record<string, SqlValue>[]) {
      delete row.user_role;
      delete row.reason;
    }

    const dbB = await openTestDb();
    try {
      await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(JSON.stringify(envelope));
      expect(await rowCount(dbB, 'cargo_lots')).toBe(3);
      expect(await rowCount(dbB, 'audit_log')).toBe(envelope.tables.audit_log.length);
    } finally {
      dbB.close();
    }
  });
});

describe('BackupService — legacy crane_coefficients in older snapshots (0010)', () => {
  const legacy = [
    { id: 'k-m', crane_id: 'cr-1', operation_type: 'discharging', side: null, vessel_name: 'BETA', valid_from: '2025-08-06', valid_to: null, coefficient: 1.06 },
    { id: 'k-p', crane_id: 'cr-1', operation_type: 'loading', side: 'PORT', vessel_name: 'LYDIA V', valid_from: '2025-09-03', valid_to: null, coefficient: 1.1 },
    { id: 'k-w', crane_id: 'cr-1', operation_type: 'loading', side: 'STARBOARD', vessel_name: null, valid_from: '2025-09-03', valid_to: null, coefficient: 0.98 },
    { id: 'k-s', crane_id: 'cr-1', operation_type: 'shifting', side: null, vessel_name: null, valid_from: '2025-09-03', valid_to: null, coefficient: 1.5 },
  ];

  async function restored(schema_version: number, extra: Record<string, unknown[]> = {}) {
    const db = await openTestDb();
    const envelope = {
      schema_version,
      exported_at: '2026-05-10T00:00:00.000Z',
      tables: { cranes: [{ id: 'cr-1', name: 'CRANE # 1', notes: null }], crane_coefficients: legacy, ...extra },
    };
    await new BackupService(db, NOOP_AUTO_BACKUP).importFromJson(JSON.stringify(envelope));
    const out = {
      measurements: await db.select(`SELECT id, mode, vessel_name, measured_on, coefficient FROM crane_measurements ORDER BY id`),
      working: await db.select(`SELECT id, mode, coefficient, valid_from FROM crane_working_coefficients ORDER BY id`),
    };
    db.close();
    return out;
  }

  it.each([1, 2])('a schema_version %i snapshot (before 0006) carries them over as 0006 did; shifting stays out', async (v) => {
    expect(await restored(v)).toEqual({
      measurements: [
        { id: 'k-m', mode: 'from_own', vessel_name: 'BETA', measured_on: '2025-08-06', coefficient: 1.06 },
        { id: 'k-p', mode: 'into_own_port', vessel_name: 'LYDIA V', measured_on: '2025-09-03', coefficient: 1.1 },
      ],
      working: [{ id: 'k-w', mode: 'into_own_starboard', coefficient: 0.98, valid_from: '2025-09-03' }],
    });
  });

  it('a schema_version 3 snapshot already holds the carried rows; the legacy ones are not added twice', async () => {
    const carried = {
      crane_measurements: [{ id: 'k-m', crane_id: 'cr-1', mode: 'from_own', vessel_name: 'BETA', measured_on: '2025-08-06', coefficient: 1.06, excluded: 0, note: null, created_at: '2026-01-01 00:00:00' }],
    };
    expect(await restored(3, carried)).toEqual({
      measurements: [{ id: 'k-m', mode: 'from_own', vessel_name: 'BETA', measured_on: '2025-08-06', coefficient: 1.06 }],
      working: [],
    });
  });
});

describe('BackupService — auto-backup before restore (FR-14)', () => {
  let dbA: NodeDb;
  let dbB: NodeDb;

  beforeEach(async () => {
    dbA = await openTestDb();
    dbB = await openTestDb();
  });

  afterEach(() => {
    dbA.close();
    dbB.close();
  });

  it('importFromJson snapshots restore while the target still holds its old data', async () => {
    await seedFullProject(dbA);
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
    await seedReferenceData(dbB, { vesselName: 'OTHER SHIP', holdNos: [1] });
    const vesselsAtSnapshot: string[][] = [];
    const hook = {
      snapshot: vi.fn(async () => {
        vesselsAtSnapshot.push((await dbB.select<{ name: string }>('SELECT name FROM vessels')).map((v) => v.name));
      }),
    };

    await new BackupService(dbB, hook).importFromJson(json);

    expect(hook.snapshot).toHaveBeenCalledTimes(1);
    expect(hook.snapshot).toHaveBeenCalledWith('restore');
    expect(vesselsAtSnapshot).toEqual([['OTHER SHIP']]);
    expect((await dbB.select<{ name: string }>('SELECT name FROM vessels')).map((v) => v.name)).toEqual(['NORD STAR']);
  });

  it('a throwing hook rejects importFromJson and leaves the target untouched', async () => {
    await seedFullProject(dbA);
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
    await seedReferenceData(dbB, { vesselName: 'OTHER SHIP', holdNos: [1] });
    const hook = { snapshot: vi.fn(async () => Promise.reject(new Error('disk full'))) };

    await expect(new BackupService(dbB, hook).importFromJson(json)).rejects.toThrow('disk full');
    expect((await dbB.select<{ name: string }>('SELECT name FROM vessels')).map((v) => v.name)).toEqual(['OTHER SHIP']);
  });

  it('S-10: a snapshot carrying protein 14.0 is rejected whole, before any auto-backup', async () => {
    await seedFullProject(dbA);
    const envelope = JSON.parse(await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson());
    (envelope.tables.cargo_lots as Record<string, SqlValue>[])[1]!.protein_percent = 14.0;
    await seedReferenceData(dbB, { vesselName: 'OTHER SHIP', holdNos: [1] });
    const hook = { snapshot: vi.fn(async () => undefined) };

    const err = await new BackupService(dbB, hook).importFromJson(JSON.stringify(envelope)).then(
      () => null,
      (e: unknown) => e,
    );

    expect(isAppError(err) && [err.code, err.params]).toEqual(['protein.invalid', { value: 14 }]);
    expect(hook.snapshot).not.toHaveBeenCalled();
    expect((await dbB.select<{ name: string }>('SELECT name FROM vessels')).map((v) => v.name)).toEqual(['OTHER SHIP']);
    expect(await rowCount(dbB, 'cargo_lots')).toBe(0);
  });

  it('S-11: restoring with a real AutoBackupService first writes auto-*-restore.json of the replaced state', async () => {
    await seedFullProject(dbA);
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
    await seedReferenceData(dbB, { vesselName: 'OTHER SHIP', holdNos: [1] });
    const store = new MemoryBackupStore();

    await new BackupService(dbB, new AutoBackupService(dbB, store)).importFromJson(json);

    const names = (await store.list()).map((f) => f.name);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^auto-.+-restore\.json$/);
    const saved = JSON.parse(store.files.get(names[0]!)!);
    expect(saved.tables.vessels.map((v: { name: string }) => v.name)).toEqual(['OTHER SHIP']);
    expect((await dbB.select<{ name: string }>('SELECT name FROM vessels')).map((v) => v.name)).toEqual(['NORD STAR']);
  });
});

describe('BackupService — S-10 / S-11 on the scenario state (end of S-5 plus the S-7 SOF events)', () => {
  const AT = new Date('2026-05-10T00:00:00Z');
  let dbA: NodeDb;
  let dbB: NodeDb;
  let seeded: SeededIds;

  const allRows = (db: NodeDb, table: string) => db.select<Record<string, SqlValue>>(`SELECT * FROM ${table} ORDER BY id`);
  const tablesOf = (json: string) => (JSON.parse(json) as BackupEnvelope).tables;
  const exceptAuditLog = (json: string) => Object.fromEntries(Object.entries(tablesOf(json)).filter(([name]) => name !== 'audit_log'));

  /** PC B with data of its own: another vessel, a voyage and a lot. */
  async function seedOwnDataOnB(): Promise<void> {
    const other = await seedReferenceData(dbB, { vesselName: 'OTHER SHIP', holdNos: [1], cargoName: 'Corn' });
    const voyage = await new VoyageService(dbB, NOOP_AUTO_BACKUP).create({ vessel_id: other.vesselId, voyage_no: 'OTHER-1' });
    await new CargoLotService(dbB).add({
      voyage_id: voyage.id, source_vessel: 'LOCAL BARGE', cargo_id: other.cargoId, hold_id: other.holdIds[0]!,
      sf: 1.3, planned_tons: 100, loaded_tons: 100,
    });
  }

  beforeEach(async () => {
    dbA = await openTestDb();
    seeded = await seedEndOfS5WithSof(dbA);
    // Another operator works on PC B.
    dbB = await openTestDb({ session: { operator_name: 'office', operator_role: 'operator' } });
  });

  afterEach(() => {
    dbA.close();
    dbB.close();
  });

  it('S-10: PC B takes an auto-backup of its own database before the import, then the voyage is in its list', async () => {
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
    expect(tablesOf(json).voyages!.map((v) => v.voyage_no)).toEqual(['NS-S5']);
    const store = new MemoryBackupStore();
    const beforeImport = await dumpAllTables(dbB, AT);
    expect(await new VoyageService(dbB, NOOP_AUTO_BACKUP).listByVessel(seeded.vesselId)).toEqual([]);

    await new BackupService(dbB, new AutoBackupService(dbB, store)).importFromJson(json);

    const names = (await store.list()).map((f) => f.name);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^auto-.+-restore\.json$/);
    expect(tablesOf(store.files.get(names[0]!)!)).toEqual(tablesOf(beforeImport));
    const listed = await new VoyageService(dbB, NOOP_AUTO_BACKUP).listByVessel(seeded.vesselId);
    expect(listed.map((v) => [v.id, v.voyage_no, v.status])).toEqual([[seeded.voyageId, 'NS-S5', 'open']]);
  });

  it('S-10: lots, layers (DIANA MARIA 1400.000, VELES 0.000), allocations (500 / 700 / 200) and SOF events on PC B match PC A field for field', async () => {
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
    await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(json);

    const expectedRows: Record<string, number> = {
      // Operations: the two loadings of the lots (FR-04) and the two discharges.
      cargo_lots: 2, cargo_layers: 2, hold_cargo_parameters: 1, operations: 4, discharge_allocations: 3, sof_events: 2,
    };
    for (const [table, n] of Object.entries(expectedRows)) {
      const onA = await allRows(dbA, table);
      expect(onA, table).toHaveLength(n);
      expect(await allRows(dbB, table), table).toEqual(onA);
    }

    expect(
      await dbB.select(
        `SELECT l.source_vessel, l.protein_percent, l.loaded_tons, l.load_sequence, y.remaining_tons
           FROM cargo_lots l JOIN cargo_layers y ON y.cargo_lot_id = l.id
          ORDER BY l.load_sequence`,
      ),
    ).toEqual([
      { source_vessel: 'DIANA MARIA', protein_percent: 12.5, loaded_tons: 1600, load_sequence: 1, remaining_tons: 1400 },
      { source_vessel: 'VELES', protein_percent: 12.5, loaded_tons: 1200, load_sequence: 2, remaining_tons: 0 },
    ]);
    expect(
      await dbB.select(
        `SELECT o.tons AS operation_tons, a.source_vessel, a.discharged_tons
           FROM discharge_allocations a JOIN operations o ON o.id = a.operation_id
          ORDER BY o.event_date, a.discharged_tons DESC`,
      ),
    ).toEqual([
      { operation_tons: 500, source_vessel: 'VELES', discharged_tons: 500 },
      { operation_tons: 900, source_vessel: 'VELES', discharged_tons: 700 },
      { operation_tons: 900, source_vessel: 'DIANA MARIA', discharged_tons: 200 },
    ]);
    expect(
      await dbB.select(`SELECT event_date, time_from, time_to, category, description FROM sof_events ORDER BY event_date, time_from`),
    ).toEqual([
      { event_date: '2026-05-01', time_from: '22:00', time_to: '24:00', category: 'loading_commenced', description: 'Loading operations commenced' },
      { event_date: '2026-05-02', time_from: '00:00', time_to: '04:00', category: 'loading_commenced', description: 'Loading operations commenced' },
    ]);
  });

  it('S-10: the audit log on PC B equals PC A field for field — id, entity, values, operator, role, reason, time', async () => {
    const auditOfA = await allRows(dbA, 'audit_log');
    expect(auditOfA.length).toBeGreaterThan(10);
    expect(new Set(auditOfA.map((r) => r.user_id))).toEqual(new Set(['test-operator']));
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();

    await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(json);

    expect(await allRows(dbB, 'audit_log')).toEqual(auditOfA);
  });

  it('S-11: after the restore B keeps its own audit history, records the wipe as office, and carries the log of A verbatim', async () => {
    await seedOwnDataOnB();
    const ownHistoryOfB = await allRows(dbB, 'audit_log');
    expect(ownHistoryOfB.length).toBeGreaterThan(0);
    const auditOfA = await allRows(dbA, 'audit_log');
    const backupOfA = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();

    await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(backupOfA, { wipeFirst: true });

    const after = await allRows(dbB, 'audit_log');
    // Immutable log (FR-10): the former rows of B stay as they were.
    expect(after.slice(0, ownHistoryOfB.length)).toEqual(ownHistoryOfB);
    // The wipe of B's own voyage is audited on B under B's operator.
    const wipe = after.slice(ownHistoryOfB.length, after.length - auditOfA.length);
    expect(wipe.length).toBeGreaterThan(0);
    expect(wipe.every((r) => r.action === 'delete' && r.user_id === 'office')).toBe(true);
    // The trail of A follows field for field; only the row numbers move past B's own.
    const withoutId = (rows: Record<string, SqlValue>[]) => rows.map(({ id: _id, ...rest }) => rest);
    expect(withoutId(after.slice(after.length - auditOfA.length))).toEqual(withoutId(auditOfA));
    expect(after.filter((r) => r.action === 'insert' && r.user_id === 'office').length).toBe(
      ownHistoryOfB.filter((r) => r.action === 'insert').length,
    );
  });

  it('S-11: the restore replaces a database with data of its own; the auto-copy holds the former B, every table of B but audit_log equals A by dump', async () => {
    await seedOwnDataOnB();
    const backupOfA = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
    const formerB = await dumpAllTables(dbB, AT);
    expect(tablesOf(formerB).voyages!.map((v) => v.voyage_no)).toEqual(['OTHER-1']);
    const store = new MemoryBackupStore();

    await new BackupService(dbB, new AutoBackupService(dbB, store)).importFromJson(backupOfA, { wipeFirst: true });

    const names = (await store.list()).map((f) => f.name);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^auto-.+-restore\.json$/);
    expect(tablesOf(store.files.get(names[0]!)!)).toEqual(tablesOf(formerB));

    const restoredB = await dumpAllTables(dbB, AT);
    expect(exceptAuditLog(restoredB)).toEqual(exceptAuditLog(await dumpAllTables(dbA, AT)));
    expect(exceptAuditLog(restoredB)).toEqual(exceptAuditLog(backupOfA));
    expect(tablesOf(restoredB).vessels!.map((v) => v.name)).toEqual(['NORD STAR']);
  });

  it.each<[string, (backup: string) => string, RegExp]>([
    ['text that is not JSON', () => 'Load Plan NORD STAR NS-S5', /JSON/],
    ['a backup file cut in the middle', (backup) => backup.slice(0, Math.floor(backup.length / 2)), /JSON/],
    ['JSON without tables', () => JSON.stringify({ schema_version: 3, exported_at: '2026-05-10T00:00:00.000Z' }), /backup\.invalid/],
    ['JSON that is not a backup', () => JSON.stringify({ hello: 1 }), /backup\.schema_unsupported/],
  ])('S-11: %s is rejected — no auto-copy is taken and B stays unchanged by dump', async (_name, corrupt, message) => {
    await seedOwnDataOnB();
    const input = corrupt(await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson());
    const before = await dumpAllTables(dbB, AT);
    const store = new MemoryBackupStore();

    await expect(new BackupService(dbB, new AutoBackupService(dbB, store)).importFromJson(input)).rejects.toThrow(message);

    expect(await store.list()).toEqual([]);
    expect(await dumpAllTables(dbB, AT)).toBe(before);
  });
});

describe('BackupService.importFromJson — atomic write (ADR-0002)', () => {
  let dbA: NodeDb;
  let dbB: NodeDb;

  beforeEach(async () => {
    dbA = await openTestDb();
    dbB = await openTestDb();
  });

  afterEach(() => {
    dbA.close();
    dbB.close();
  });

  it('wipe + inserts go as one executeBatch and never through db.transaction', async () => {
    await seedFullProject(dbA);
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
    const tx = vi.spyOn(dbB, 'transaction');
    const batch = vi.spyOn(dbB, 'executeBatch');
    await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(json);
    expect(tx).not.toHaveBeenCalled();
    expect(batch).toHaveBeenCalledOnce();
  });

  it('a failure on the last statement leaves the target exactly as before, wipe included', async () => {
    await seedFullProject(dbA);
    const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
    await seedReferenceData(dbB, { vesselName: 'NORD STAR', holdNos: [1] });
    const before = await dbB.select('SELECT id, name FROM vessels ORDER BY id');

    const realExecuteBatch = dbB.executeBatch.bind(dbB);
    const spy = vi.spyOn(dbB, 'executeBatch').mockImplementation(async (b) =>
      realExecuteBatch(b.map((stmt, i) => (i === b.length - 1 ? { ...stmt, expectRowsAffected: 999 } : stmt))),
    );
    await expect(new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(json)).rejects.toMatchObject({
      code: 'batch.stale',
    });
    spy.mockRestore();
    expect(await dbB.select('SELECT id, name FROM vessels ORDER BY id')).toEqual(before);
  });
});

describe('BackupService.importFromJson — audit triggers around the restore', () => {
  const triggers = (db: NodeDb) =>
    db.select<{ name: string; sql: string }>(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name`);

  it('every trigger is back with its exact text, and the next mutation is audited again', async () => {
    const dbA = await openTestDb();
    const dbB = await openTestDb();
    try {
      const seeded = await seedFullProject(dbA);
      const before = await triggers(dbB);
      await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson());
      expect(await triggers(dbB)).toEqual(before);

      const n = await rowCount(dbB, 'audit_log');
      await new SofService(dbB).create({ voyage_id: seeded.voyageId, event_date: '2026-05-02', category: 'other', description: 'after restore' });
      expect(await rowCount(dbB, 'audit_log')).toBe(n + 1);
    } finally {
      dbA.close();
      dbB.close();
    }
  });

  it('a failed restore leaves every trigger in place', async () => {
    const dbA = await openTestDb();
    const dbB = await openTestDb();
    try {
      await seedFullProject(dbA);
      const json = await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson();
      const before = await triggers(dbB);
      const realExecuteBatch = dbB.executeBatch.bind(dbB);
      vi.spyOn(dbB, 'executeBatch').mockImplementation(async (b) =>
        realExecuteBatch(b.map((stmt, i) => (i === b.length - 1 ? { ...stmt, sql: 'SELECT no_such_column FROM vessels' } : stmt))),
      );
      await expect(new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(json)).rejects.toThrow(/no_such_column/);
      expect(await triggers(dbB)).toEqual(before);
    } finally {
      dbA.close();
      dbB.close();
    }
  });
});

describe('BackupService — coverage of the schema', () => {
  it('every business table of the migrations is in the backup envelope', async () => {
    const db = await openTestDb();
    try {
      const json = await new BackupService(db, NOOP_AUTO_BACKUP).exportToJson();
      const dumped = Object.keys((JSON.parse(json) as { tables: Record<string, unknown> }).tables).sort();
      const inDb = (
        await db.select<{ name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'table'
             AND name NOT LIKE 'sqlite_%' AND name NOT IN ('_sqlx_migrations', 'app_session')`,
        )
      )
        .map((r) => r.name)
        .sort();
      expect(dumped).toEqual(inDb);
    } finally {
      db.close();
    }
  });

  it('every column of every backed-up table is in the envelope, and no column the schema lacks', async () => {
    const db = await openTestDb();
    try {
      for (const spec of BACKUP_TABLES) {
        const columns = (await db.select<{ name: string }>(`SELECT name FROM pragma_table_info(?)`, [spec.name])).map((c) => c.name);
        expect([...spec.columns].sort(), spec.name).toEqual(columns.sort());
      }
    } finally {
      db.close();
    }
  });
});

describe('BackupService — the wheat flag of a cargo (0012, PROJ-0021/04)', () => {
  async function cargoesOf(db: NodeDb) {
    return db.select<{ name: string; is_wheat: number }>(`SELECT name, is_wheat FROM cargoes ORDER BY name`);
  }

  it('a restore keeps the flag as the snapshot had it, also where the name says otherwise', async () => {
    const dbA = await openTestDb();
    const dbB = await openTestDb();
    try {
      await dbA.execute(`INSERT INTO cargoes (id, name, is_wheat) VALUES ('c1', 'ПШЕНИЦА', 1), ('c2', 'WHEAT BRAN', 0), ('c3', 'DURUM', 1)`);
      await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson());
      expect(await cargoesOf(dbB)).toEqual([
        { name: 'DURUM', is_wheat: 1 },
        { name: 'WHEAT BRAN', is_wheat: 0 },
        { name: 'ПШЕНИЦА', is_wheat: 1 },
      ]);
    } finally {
      dbA.close();
      dbB.close();
    }
  });

  it('a snapshot from before the flag (schema_version 4) gets it by the rule of migration 0012', async () => {
    const dbA = await openTestDb();
    const dbB = await openTestDb();
    try {
      await dbA.execute(`INSERT INTO cargoes (id, name) VALUES ('c1', 'ПШЕНИЦА'), ('c2', 'Milling wheat'), ('c3', 'SFM')`);
      const envelope = JSON.parse(await new BackupService(dbA, NOOP_AUTO_BACKUP).exportToJson());
      envelope.schema_version = 4;
      for (const row of envelope.tables.cargoes as Record<string, SqlValue>[]) delete row.is_wheat;
      await new BackupService(dbB, NOOP_AUTO_BACKUP).importFromJson(JSON.stringify(envelope));
      expect(await cargoesOf(dbB)).toEqual([
        { name: 'Milling wheat', is_wheat: 1 },
        { name: 'SFM', is_wheat: 0 },
        { name: 'ПШЕНИЦА', is_wheat: 1 },
      ]);
    } finally {
      dbA.close();
      dbB.close();
    }
  });
});

describe('BackupService — role PINs travel as hashes (0016, PROJ-0021/11, ADR-0012)', () => {
  const FAST = { iterations: 1_000 };
  const signIn = (db: NodeDb, name: string, role: OperatorRole, pin?: string) =>
    new SessionService(db, FAST).start({ operator_name: name, operator_role: role, pin });

  async function pinsOf(db: NodeDb) {
    return db.select<{ person_name: string; role: string }>(`SELECT person_name, role FROM role_pins ORDER BY role, person_name`);
  }

  /** A snapshot of a database whose administrator «Капитан» has PIN 4826 and supervisor «Петров» 1357. */
  async function snapshotWithPins(): Promise<string> {
    const source = await openTestDb({ session: null });
    try {
      await signIn(source, 'Капитан', 'admin', '4826');
      await new RolePinService(source, FAST).set('Петров', 'supervisor', '1357');
      return await new BackupService(source, NOOP_AUTO_BACKUP).exportToJson();
    } finally {
      source.close();
    }
  }

  it('the backup carries salt and hash, never the PIN, and no lockout state', async () => {
    const json = await snapshotWithPins();
    const pins = (JSON.parse(json) as BackupEnvelope).tables.role_pins!;
    expect(pins).toHaveLength(2);
    expect(Object.keys(pins[0]!).sort()).toEqual(['hash', 'id', 'iterations', 'person_name', 'role', 'salt', 'updated_at']);
    expect(json).not.toContain('4826');
    expect(json).not.toContain('1357');
  });

  it('restored on a new computer, the database keeps its administrator and supervisor PINs', async () => {
    const json = await snapshotWithPins();
    const fresh = await openTestDb();
    try {
      await new BackupService(fresh, NOOP_AUTO_BACKUP).importFromJson(json);
      expect(await pinsOf(fresh)).toEqual([
        { person_name: 'Капитан', role: 'admin' },
        { person_name: 'Петров', role: 'supervisor' },
      ]);
      expect(await signIn(fresh, 'Капитан', 'admin', '4826')).toMatchObject({ operator_role: 'admin' });
      expect(await signIn(fresh, 'Петров', 'supervisor', '1357')).toMatchObject({ operator_role: 'supervisor' });
      // No first-administrator set-up any more: an unknown name cannot make itself administrator.
      await expect(signIn(fresh, 'Чужой', 'admin', '0000')).rejects.toMatchObject({ code: 'pin.not_set' });
    } finally {
      fresh.close();
    }
  });

  it('an operator restore keeps the local PINs; a verified administrator restore takes the snapshot PINs', async () => {
    const json = await snapshotWithPins();
    const target = await openTestDb({ session: null });
    try {
      await signIn(target, 'Боцман', 'admin', '1111');
      await signIn(target, 'Анна', 'operator');
      await new BackupService(target, NOOP_AUTO_BACKUP).importFromJson(json);
      expect(await pinsOf(target)).toEqual([{ person_name: 'Боцман', role: 'admin' }]);

      await signIn(target, 'Боцман', 'admin', '1111');
      await new BackupService(target, NOOP_AUTO_BACKUP).importFromJson(json);
      expect(await pinsOf(target)).toEqual([
        { person_name: 'Капитан', role: 'admin' },
        { person_name: 'Петров', role: 'supervisor' },
      ]);
      const audit = await target.select<{ action: string; user_id: string; new_value: string | null; old_value: string | null }>(
        `SELECT action, user_id, old_value, new_value FROM audit_log WHERE entity_type = 'role_pins' AND action = 'delete'`,
      );
      expect(audit.map((a) => [a.action, a.user_id, JSON.parse(a.old_value!).person_name])).toContainEqual(['delete', 'Боцман', 'Боцман']);
    } finally {
      target.close();
    }
  });

  it('a snapshot without an administrator PIN (older than v7, or none set) leaves the local PINs alone', async () => {
    const target = await openTestDb({ session: null });
    const source = await openTestDb();
    try {
      await signIn(target, 'Боцман', 'admin', '1111');
      const old = JSON.parse(await new BackupService(source, NOOP_AUTO_BACKUP).exportToJson()) as BackupEnvelope;
      old.schema_version = 6;
      delete old.tables.role_pins;
      await new BackupService(target, NOOP_AUTO_BACKUP).importFromJson(JSON.stringify(old));
      expect(await pinsOf(target)).toEqual([{ person_name: 'Боцман', role: 'admin' }]);
    } finally {
      target.close();
      source.close();
    }
  });
});
