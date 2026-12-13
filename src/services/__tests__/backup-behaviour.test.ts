import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackupService, type BackupEnvelope, type VoyageEnvelope } from '../BackupService';
import { CargoLotService } from '../CargoLotService';
import { RolePinService } from '../RolePinService';
import { SessionService } from '../SessionService';
import type { SqlValue } from '../db';
import { AppError } from '../errors';
import type { NodeDb } from '../db-node';
import { SofEventTypeService } from '../SofEventTypeService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

/**
 * Behaviour of BackupService the mutation run of PROJ-0021/14 found unasserted: old snapshot
 * formats (legacy crane rows, the wheat flag, the typical SOF events), refusals of a bad file,
 * the order and ids of the restored audit log, and what a voyage file carries and matches.
 */

type Row = Record<string, SqlValue>;
const backup = (db: NodeDb) => new BackupService(db, NOOP_AUTO_BACKUP);

async function envelopeOf(db: NodeDb): Promise<BackupEnvelope> {
  return JSON.parse(await backup(db).exportToJson()) as BackupEnvelope;
}

let source: NodeDb;
let target: NodeDb;
beforeEach(async () => {
  source = await openTestDb();
  target = await openTestDb();
});
afterEach(() => {
  source.close();
  target.close();
});

describe('restore of a snapshot older than migration 0006 (legacy crane coefficients)', () => {
  async function legacySnapshot(schema_version: number, extra: Partial<Record<string, Row[]>> = {}): Promise<string> {
    await source.execute(`INSERT INTO cranes (id, name) VALUES ('cr-1', 'Кран 1')`);
    const env = await envelopeOf(source);
    env.schema_version = schema_version;
    env.exported_at = '2026-05-10T07:08:09.123Z';
    env.tables.crane_measurements = extra.crane_measurements ?? [];
    env.tables.crane_working_coefficients = extra.crane_working_coefficients ?? [];
    env.tables.crane_coefficients = [
      { id: 'lc-1', crane_id: 'cr-1', operation_type: 'discharging', side: null, vessel_name: 'PRIMA', valid_from: '2026-05-01', coefficient: 1.05 },
      { id: 'lc-2', crane_id: 'cr-1', operation_type: 'discharging', side: null, vessel_name: null, valid_from: '2026-05-02', coefficient: 1.1 },
      { id: 'lc-3', crane_id: 'cr-1', operation_type: 'discharging', side: null, vessel_name: null, valid_from: '2026-05-02', coefficient: 1.9 },
      { id: 'lc-4', crane_id: 'cr-1', operation_type: 'loading', side: 'STARBOARD', vessel_name: null, valid_from: '2026-05-03', coefficient: 1.2 },
      { id: 'lc-5', crane_id: 'cr-1', operation_type: 'loading', side: 'PORT', vessel_name: null, valid_from: '2026-05-03', coefficient: 1.3 },
      { id: 'lc-6', crane_id: 'cr-1', operation_type: 'shifting', side: null, vessel_name: null, valid_from: '2026-05-04', coefficient: 1.4 },
    ];
    return JSON.stringify(env);
  }

  it('given a v2 snapshot, when restored, then a vessel-specific row becomes a measurement stamped with the export time', async () => {
    await backup(target).importFromJson(await legacySnapshot(2));
    expect(await target.select(`SELECT id, crane_id, mode, vessel_name, measured_on, coefficient, excluded, note, created_at FROM crane_measurements`)).toEqual([
      { id: 'lc-1', crane_id: 'cr-1', mode: 'from_own', vessel_name: 'PRIMA', measured_on: '2026-05-01', coefficient: 1.05, excluded: 0, note: null, created_at: '2026-05-10 07:08:09' },
    ]);
  });

  it('given a v2 snapshot, when restored, then vessel-agnostic rows become working values: first per crane, mode and date wins, sides map to modes, shifting is dropped', async () => {
    await backup(target).importFromJson(await legacySnapshot(2));
    expect(await target.select(`SELECT id, mode, coefficient, valid_from, created_at FROM crane_working_coefficients ORDER BY id`)).toEqual([
      { id: 'lc-2', mode: 'from_own', coefficient: 1.1, valid_from: '2026-05-02', created_at: '2026-05-10 07:08:09' },
      { id: 'lc-4', mode: 'into_own_starboard', coefficient: 1.2, valid_from: '2026-05-03', created_at: '2026-05-10 07:08:09' },
      { id: 'lc-5', mode: 'into_own_port', coefficient: 1.3, valid_from: '2026-05-03', created_at: '2026-05-10 07:08:09' },
    ]);
  });

  it('given a v2 snapshot that already holds a working value for the key, when restored, then the legacy row for that key is not added', async () => {
    const own = { id: 'w-own', crane_id: 'cr-1', mode: 'from_own', coefficient: 1.01, valid_from: '2026-05-02', note: null, created_at: '2026-05-02 00:00:00' };
    await backup(target).importFromJson(await legacySnapshot(2, { crane_working_coefficients: [own] }));
    expect(await target.select(`SELECT id FROM crane_working_coefficients WHERE valid_from = '2026-05-02'`)).toEqual([{ id: 'w-own' }]);
  });

  it('given a v2 snapshot with measurements of its own, when restored, then they stay beside the carried legacy rows', async () => {
    const own = { id: 'm-own', crane_id: 'cr-1', mode: 'direct', vessel_name: 'OTHER', measured_on: '2026-04-30', coefficient: 1.02, excluded: 1, note: 'n', created_at: '2026-04-30 00:00:00' };
    await backup(target).importFromJson(await legacySnapshot(2, { crane_measurements: [own] }));
    expect(await target.select(`SELECT id FROM crane_measurements ORDER BY id`)).toEqual([{ id: 'lc-1' }, { id: 'm-own' }]);
  });

  it('given a legacy row without a vessel_name key, when restored, then it is a working value, not a measurement', async () => {
    await source.execute(`INSERT INTO cranes (id, name) VALUES ('cr-1', 'Кран 1')`);
    const env = await envelopeOf(source);
    env.schema_version = 1;
    env.tables.crane_coefficients = [{ id: 'lc-9', crane_id: 'cr-1', operation_type: 'discharging', valid_from: '2026-05-09', coefficient: 1.07 }];
    await backup(target).importFromJson(JSON.stringify(env));
    expect(await target.select(`SELECT id FROM crane_working_coefficients`)).toEqual([{ id: 'lc-9' }]);
    expect(await target.select(`SELECT id FROM crane_measurements`)).toEqual([]);
  });

  it('given a v3 snapshot with a leftover legacy table, when restored, then the legacy rows are ignored as 0010 drops them', async () => {
    await backup(target).importFromJson(await legacySnapshot(3));
    expect(await target.select(`SELECT COUNT(*) AS n FROM crane_measurements`)).toEqual([{ n: 0 }]);
    expect(await target.select(`SELECT COUNT(*) AS n FROM crane_working_coefficients`)).toEqual([{ n: 0 }]);
  });
});

describe('restore of the wheat flag and of the typical SOF events', () => {
  it('given a v4 snapshot, when restored, then cargoes are flagged wheat by name; a v5 snapshot keeps its own flag', async () => {
    await source.execute(`INSERT INTO cargoes (id, name, is_wheat) VALUES ('c-w', 'WHEAT', 0), ('c-s', 'SFM', 0)`);
    const env = await envelopeOf(source);
    env.schema_version = 4;
    await backup(target).importFromJson(JSON.stringify(env));
    expect(await target.select(`SELECT id, is_wheat FROM cargoes ORDER BY id`)).toEqual([
      { id: 'c-s', is_wheat: 0 },
      { id: 'c-w', is_wheat: 1 },
    ]);
    env.schema_version = 5;
    await backup(target).importFromJson(JSON.stringify(env));
    expect(await target.select(`SELECT id, is_wheat FROM cargoes ORDER BY id`)).toEqual([
      { id: 'c-s', is_wheat: 0 },
      { id: 'c-w', is_wheat: 0 },
    ]);
  });

  it('given a snapshot with no typical SOF events at all, when restored, then the seeded types stay', async () => {
    const seeded = await target.select(`SELECT key FROM sof_event_types ORDER BY key`);
    const env = await envelopeOf(source);
    delete env.tables.sof_event_types;
    await backup(target).importFromJson(JSON.stringify(env));
    expect(await target.select(`SELECT key FROM sof_event_types ORDER BY key`)).toEqual(seeded);
    expect(seeded.length).toBeGreaterThan(0);
  });

  it('given a snapshot with its own typical events, when restored, then the target has exactly the snapshot types', async () => {
    const own = await new SofEventTypeService(source).create({ name: 'Hatch cleaning' });
    await new SofEventTypeService(target).create({ name: 'Only on target' });
    const env = await envelopeOf(source);
    await backup(target).importFromJson(JSON.stringify(env));
    const keys = (await target.select<{ key: string }>(`SELECT key FROM sof_event_types ORDER BY key`)).map((r) => r.key);
    expect(keys).toEqual(env.tables.sof_event_types!.map((r) => String(r.key)).sort());
    expect(keys).toContain(own.key);
  });

  it('given wipeFirst false, when restored, then a typical event only the target has stays', async () => {
    const mine = await new SofEventTypeService(target).create({ name: 'Only on target' });
    await backup(target).importFromJson(JSON.stringify(await envelopeOf(source)), { wipeFirst: false });
    expect(await target.select(`SELECT key FROM sof_event_types WHERE key = ?`, [mine.key])).toEqual([{ key: mine.key }]);
  });

  it('given a snapshot that misses a whole table or a column, when restored, then the table stays empty and the column is NULL', async () => {
    await source.execute(`INSERT INTO ports (id, name, code, time_zone) VALUES ('p-1', 'KAVKAZ', 'RUKZP', 'Europe/Moscow')`);
    const env = await envelopeOf(source);
    delete env.tables.shift_allocations;
    delete env.tables.ports![0]!.code;
    await backup(target).importFromJson(JSON.stringify(env));
    expect(await target.select(`SELECT id, name, code FROM ports`)).toEqual([{ id: 'p-1', name: 'KAVKAZ', code: null }]);
  });
});

describe('a restore refuses a bad file before any write', () => {
  async function refuses(mutate: (env: BackupEnvelope & Record<string, unknown>) => void) {
    await source.execute(`INSERT OR IGNORE INTO cargoes (id, name) VALUES ('c-keep', 'KEEP')`);
    await target.execute(`INSERT OR IGNORE INTO cargoes (id, name) VALUES ('c-target', 'TARGET')`);
    const env = (await envelopeOf(source)) as BackupEnvelope & Record<string, unknown>;
    mutate(env);
    const outcome = backup(target).importFromJson(JSON.stringify(env));
    await expect(outcome).rejects.toThrow();
    expect(await target.select(`SELECT id FROM cargoes`)).toEqual([{ id: 'c-target' }]);
    return outcome.catch((e: unknown) => e);
  }

  it('given an unknown schema version, when restored, then the message names the accepted versions and the version found', async () => {
    const e = await refuses((env) => {
      env.schema_version = 99;
    });
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: 'backup.schema_unsupported', params: { got: '99', expected: '1, 2, 3, 4, 5, 6, 7, 8' } });
  });

  it('given no tables object, or tables that are not an object, when restored, then it is refused', async () => {
    const missing = await refuses((env) => {
      delete (env as Partial<BackupEnvelope>).tables;
    });
    expect(missing).toMatchObject({ code: 'backup.invalid', params: {} });
    const text = await refuses((env) => {
      (env as unknown as { tables: string }).tables = 'tables';
    });
    expect(text).toMatchObject({ code: 'backup.invalid', params: {} });
  });

  it('given a protein outside FR-19 in hold parameters or lots, when restored, then protein.invalid names the value', async () => {
    const hcp = {
      id: 'h', voyage_id: 'v', vessel_id: 'x', hold_id: 'y', cargo_id: 'c-keep', protein_percent: 11, sf: 1.2, fill_percent: 0.98,
    };
    const inParams = await refuses((env) => {
      env.tables.hold_cargo_parameters = [hcp];
    });
    expect(inParams).toMatchObject({ code: 'protein.invalid', params: { value: 11 } });
    const asText = await refuses((env) => {
      env.tables.cargo_lots = [{ id: 'l', protein_percent: true as unknown as SqlValue }];
    });
    expect(asText).toMatchObject({ code: 'protein.invalid', params: { value: 'true' } });
  });

  it('given lot rows of an old snapshot without a protein_percent key, when restored, then the restore goes through', async () => {
    const seed = await seedReferenceData(source, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'SFM' });
    const voyage = await new VoyageService(source, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-2' });
    await new CargoLotService(source).add({
      voyage_id: voyage.id, source_vessel: 'VELES', cargo_id: seed.cargoId, hold_id: seed.holdIds[0]!,
      protein_percent: null, sf: 1.25, planned_tons: 100, loaded_tons: 100, loaded_at: '2026-05-01T08:00:00.000Z',
    });
    const env = await envelopeOf(source);
    for (const t of ['cargo_lots', 'hold_cargo_parameters']) for (const r of env.tables[t]!) delete r.protein_percent;
    await backup(target).importFromJson(JSON.stringify(env));
    expect(await target.select(`SELECT source_vessel, protein_percent FROM cargo_lots`)).toEqual([{ source_vessel: 'VELES', protein_percent: null }]);
  });

  it('given a lot with no protein, when restored, then the restore goes through', async () => {
    const seed = await seedReferenceData(source, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'SFM' });
    const voyage = await new VoyageService(source, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' });
    await new CargoLotService(source).add({
      voyage_id: voyage.id, source_vessel: 'VELES', cargo_id: seed.cargoId, hold_id: seed.holdIds[0]!,
      protein_percent: null, sf: 1.25, planned_tons: 100, loaded_tons: 100, loaded_at: '2026-05-01T08:00:00.000Z',
    });
    await backup(target).importFromJson(await backup(source).exportToJson());
    expect(await target.select(`SELECT source_vessel, protein_percent FROM cargo_lots`)).toEqual([{ source_vessel: 'VELES', protein_percent: null }]);
  });
});

describe('the restored audit log keeps the snapshot ids and order', () => {
  async function snapshotWithAudit(): Promise<BackupEnvelope> {
    await source.execute(`INSERT INTO cranes (id, name) VALUES ('cr-a', 'A')`);
    await source.execute(`INSERT INTO cranes (id, name) VALUES ('cr-b', 'B')`);
    await source.execute(`INSERT INTO cranes (id, name) VALUES ('cr-c', 'C')`);
    const env = await envelopeOf(source);
    const log = env.tables.audit_log!.filter((r) => r.entity_type === 'cranes');
    expect(log.map((r) => r.entity_id)).toEqual(['cr-a', 'cr-b', 'cr-c']);
    // Ids with a gap, rows in reverse order: what a restore must not depend on.
    env.tables.audit_log = log.map((r, i) => ({ ...r, id: 100 + i * 10 })).reverse();
    return env;
  }

  it('given a fresh target (seeded SOF event types only), when restored, then every snapshot row keeps its id', async () => {
    const env = await snapshotWithAudit();
    await backup(target).importFromJson(JSON.stringify(env));
    expect(await target.select(`SELECT id, entity_id FROM audit_log WHERE entity_type = 'cranes' ORDER BY id`)).toEqual([
      { id: 100, entity_id: 'cr-a' },
      { id: 110, entity_id: 'cr-b' },
      { id: 120, entity_id: 'cr-c' },
    ]);
  });

  it('given a target with a log of its own, when restored, then the snapshot rows follow it in the snapshot id order', async () => {
    await target.execute(`INSERT INTO cranes (id, name) VALUES ('cr-t', 'T')`);
    const env = await snapshotWithAudit();
    await backup(target).importFromJson(JSON.stringify(env));
    const rows = await target.select<{ entity_id: string }>(`SELECT entity_id FROM audit_log WHERE entity_type = 'cranes' AND action = 'insert' ORDER BY id`);
    expect(rows.map((r) => r.entity_id)).toEqual(['cr-t', 'cr-a', 'cr-b', 'cr-c']);
  });
});

describe('voyage file (FR-15): refusals', () => {
  async function voyageFile(): Promise<VoyageEnvelope> {
    const seed = await seedReferenceData(source, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
    const voyage = await new VoyageService(source, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-7' });
    return JSON.parse(await backup(source).exportVoyageToJson(voyage.id)) as VoyageEnvelope;
  }
  const invalid = (json: string) => expect(backup(target).importVoyageFromJson(json)).rejects.toMatchObject({ code: 'project.invalid' });

  it('given text that is not JSON, or JSON null, when imported, then project.invalid', async () => {
    await invalid('{ not json');
    await invalid('null');
    await invalid('{}');
  });

  it('given a voyage file with any one envelope field wrong, when imported, then project.invalid', async () => {
    const good = await voyageFile();
    const variants: ((e: VoyageEnvelope) => void)[] = [
      (e) => { (e as { kind: string }).kind = 'vessel-assistant/backup'; },
      (e) => { e.schema_version = 99; },
      (e) => { (e.tables as Record<string, unknown>).voyages = 'x'; },
      (e) => { e.tables.voyages = [...e.tables.voyages!, { ...e.tables.voyages![0]!, id: 'other' }]; },
      (e) => { e.voyage = { ...e.voyage, id: 'other' }; },
      (e) => { delete (e as Partial<VoyageEnvelope>).voyage; },
      (e) => { delete e.tables.vessels; },
      (e) => { e.tables.vessels = [...e.tables.vessels!, { ...e.tables.vessels![0]!, id: 'v2' }]; },
    ];
    for (const change of variants) {
      const env = structuredClone(good);
      change(env);
      await invalid(JSON.stringify(env));
    }
    await expect(backup(target).importVoyageFromJson(JSON.stringify(good))).resolves.toMatchObject({ voyage_id: good.voyage.id });
  });

  it('given a hand-made voyage file with only the voyage and its vessel, when imported, then the voyage comes in alone', async () => {
    const env = await voyageFile();
    for (const key of Object.keys(env.tables)) if (key !== 'voyages' && key !== 'vessels') delete env.tables[key];
    await expect(backup(target).importVoyageFromJson(JSON.stringify(env))).resolves.toMatchObject({ voyage_id: env.voyage.id });
    expect(await target.select(`SELECT voyage_no FROM voyages`)).toEqual([{ voyage_no: 'NS-7' }]);
    expect(await target.select(`SELECT COUNT(*) AS n FROM holds`)).toEqual([{ n: 0 }]);
  });

  it('given an unknown voyage id, when exported, then voyage.not_found names it', async () => {
    await expect(backup(source).exportVoyageToJson('no-such')).rejects.toMatchObject({ code: 'voyage.not_found', params: { voyage_id: 'no-such' } });
  });
});

describe('voyage file (FR-15): what it carries and how the import matches it', () => {
  async function seedVoyage() {
    const seed = await seedReferenceData(source, { vesselName: 'NORD STAR', holdNos: [1, 2], cargoName: 'WHEAT' });
    const voyage = await new VoyageService(source, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-9' });
    // Reference rows the voyage points to only through one table each.
    await source.execute(`INSERT INTO cargoes (id, name) VALUES ('c-param', 'BARLEY'), ('c-ogv', 'CORN'), ('c-none', 'UNUSED')`);
    await source.execute(`INSERT INTO cranes (id, name) VALUES ('cr-op', 'OPS'), ('cr-sheet', 'SHEET'), ('cr-none', 'UNUSED')`);
    await source.execute(
      `INSERT INTO hold_cargo_parameters (id, voyage_id, vessel_id, hold_id, cargo_id, protein_percent, sf, fill_percent)
       VALUES ('hcp-1', ?, ?, ?, 'c-param', NULL, 1.4, 0.98)`,
      [voyage.id, seed.vesselId, seed.holdIds[1]!],
    );
    await source.execute(`INSERT INTO operations (id, voyage_id, type, event_date, crane_id) VALUES ('op-1', ?, 'discharge', '2026-05-03', 'cr-op')`, [voyage.id]);
    await source.execute(
      `INSERT INTO crane_shift_records (id, voyage_id, shift_date, crane_id, mode, scale_tons, coefficient, corrected_tons)
       VALUES ('cs-1', ?, '2026-05-03', 'cr-sheet', 'from_own', 100, 1.1, 90.909)`,
      [voyage.id],
    );
    await source.execute(`INSERT INTO ogv_vessels (id, voyage_id, name) VALUES ('ogv-1', ?, 'PRELUDE')`, [voyage.id]);
    await source.execute(`INSERT INTO ogv_holds (id, ogv_id, hold_no, planned_tons) VALUES ('oh-1', 'ogv-1', 1, 1000)`);
    await source.execute(
      `INSERT INTO ogv_receipts (id, ogv_id, ogv_hold_id, source_kind, source_name, cargo_id, tons) VALUES ('or-1', 'ogv-1', 'oh-1', 'barge', 'VOLGA', 'c-ogv', 50)`,
    );
    return { ...seed, voyageId: voyage.id };
  }

  it('given a voyage whose cargoes and cranes are reached through hold parameters, OGV receipts, operations and the crane sheet, when exported, then exactly those reference rows go in', async () => {
    const { voyageId } = await seedVoyage();
    const env = JSON.parse(await backup(source).exportVoyageToJson(voyageId)) as VoyageEnvelope;
    expect(env.tables.cargoes!.map((r) => r.id).sort()).toEqual(['c-ogv', 'c-param']);
    expect(env.tables.cranes!.map((r) => r.id).sort()).toEqual(['cr-op', 'cr-sheet']);
    expect(env.voyage).toEqual({ id: voyageId, voyage_no: 'NS-9', vessel_name: 'NORD STAR' });
  });

  it('given a target whose cargo has the file id under another name, when imported, then the cargo is matched by id and not inserted again', async () => {
    const { voyageId } = await seedVoyage();
    const json = await backup(source).exportVoyageToJson(voyageId);
    await target.execute(`INSERT INTO cargoes (id, name) VALUES ('c-param', 'BARLEY (renamed)')`);
    await backup(target).importVoyageFromJson(json);
    expect(await target.select(`SELECT id, name FROM cargoes WHERE id = 'c-param'`)).toEqual([{ id: 'c-param', name: 'BARLEY (renamed)' }]);
  });

  it('given a target that has the cargo under another id with the same name, when imported, then the voyage points to the local cargo and no duplicate is added', async () => {
    const { voyageId } = await seedVoyage();
    const json = await backup(source).exportVoyageToJson(voyageId);
    await target.execute(`INSERT INTO cargoes (id, name) VALUES ('local-barley', 'barley')`);
    await backup(target).importVoyageFromJson(json);
    expect(await target.select(`SELECT id FROM cargoes WHERE LOWER(name) = 'barley'`)).toEqual([{ id: 'local-barley' }]);
    expect(await target.select(`SELECT cargo_id FROM hold_cargo_parameters WHERE id = 'hcp-1'`)).toEqual([{ cargo_id: 'local-barley' }]);
  });

  it('given a target that already has the vessel under the file id, when imported, then the vessel is not inserted twice', async () => {
    const { voyageId, vesselId } = await seedVoyage();
    const json = await backup(source).exportVoyageToJson(voyageId);
    await target.execute(`INSERT INTO vessels (id, name) VALUES (?, 'NORD STAR II')`, [vesselId]);
    await backup(target).importVoyageFromJson(json);
    expect(await target.select(`SELECT id, name FROM vessels`)).toEqual([{ id: vesselId, name: 'NORD STAR II' }]);
  });

  it('given a hold this database has with another volume, when imported, then project.hold_conflict names the local vessel name', async () => {
    const { voyageId } = await seedVoyage();
    const json = await backup(source).exportVoyageToJson(voyageId);
    const local = await seedReferenceData(target, { vesselName: 'Nord Star', holdNos: [1], holdVolumeM3: 900 });
    await expect(backup(target).importVoyageFromJson(json)).rejects.toMatchObject({
      code: 'project.hold_conflict',
      params: { vessel: 'Nord Star', hold_no: 1, local_m3: 900, file_m3: 100_000 },
    });
    expect(await target.select(`SELECT id FROM vessels`)).toEqual([{ id: local.vesselId }]);
  });

  it('given two holds in conflict listed out of order, when imported, then the lower hold number is reported', async () => {
    const { voyageId } = await seedVoyage();
    const env = JSON.parse(await backup(source).exportVoyageToJson(voyageId)) as VoyageEnvelope;
    env.tables.holds = [...env.tables.holds!].sort((a, b) => Number(b.hold_no) - Number(a.hold_no));
    await seedReferenceData(target, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 900 });
    await expect(backup(target).importVoyageFromJson(JSON.stringify(env))).rejects.toMatchObject({
      code: 'project.hold_conflict', params: { hold_no: 1 },
    });
  });

  it('given a voyage file whose audit rows come in reverse and miss a column, when imported, then they follow in id order with NULL for the missing column', async () => {
    const { voyageId } = await seedVoyage();
    const env = JSON.parse(await backup(source).exportVoyageToJson(voyageId)) as VoyageEnvelope;
    const own = env.tables.audit_log!.filter((r) => r.entity_type === 'operations' || r.entity_type === 'ogv_vessels');
    expect(own.length).toBeGreaterThanOrEqual(2);
    env.tables.audit_log = own.map(({ reason: _r, ...r }) => r).reverse();
    await backup(target).importVoyageFromJson(JSON.stringify(env));
    const rows = await target.select<{ entity_id: string; reason: string | null }>(
      `SELECT entity_id, reason FROM audit_log WHERE entity_type IN ('operations', 'ogv_vessels') ORDER BY id`,
    );
    expect(rows.map((r) => r.entity_id)).toEqual(own.map((r) => r.entity_id));
    expect(rows.every((r) => r.reason === null)).toBe(true);
  });

  it('given a voyage row that misses a column, when imported, then the column is NULL', async () => {
    const { voyageId } = await seedVoyage();
    const env = JSON.parse(await backup(source).exportVoyageToJson(voyageId)) as VoyageEnvelope;
    delete env.tables.ogv_receipts![0]!.note;
    await backup(target).importVoyageFromJson(JSON.stringify(env));
    expect(await target.select(`SELECT id, note FROM ogv_receipts`)).toEqual([{ id: 'or-1', note: null }]);
  });
});

describe('role PINs in a restore (ADR-0012)', () => {
  const FAST = { iterations: 1_000 };
  const pinsOf = (db: NodeDb) => db.select(`SELECT person_name, role FROM role_pins ORDER BY role, person_name`);

  async function snapshot(keep: (r: Row) => boolean): Promise<string> {
    const db = await openTestDb({ session: null });
    try {
      await new SessionService(db, FAST).start({ operator_name: 'Капитан', operator_role: 'admin', pin: '4826' });
      await new RolePinService(db, FAST).set('Петров', 'supervisor', '1357');
      const env = await envelopeOf(db);
      env.tables.role_pins = env.tables.role_pins!.filter(keep);
      return JSON.stringify(env);
    } finally {
      db.close();
    }
  }

  it('given a snapshot whose only PIN is a supervisor’s, when restored on a new computer, then no PIN comes in', async () => {
    await backup(target).importFromJson(await snapshot((r) => r.role === 'supervisor'));
    expect(await pinsOf(target)).toEqual([]);
  });

  it('given a snapshot whose only PIN is the administrator’s, when restored on a new computer, then it comes in', async () => {
    await backup(target).importFromJson(await snapshot((r) => r.role === 'admin'));
    expect(await pinsOf(target)).toEqual([{ person_name: 'Капитан', role: 'admin' }]);
  });

  it('given local PINs and a verified supervisor, when a snapshot with PINs is restored, then the local PINs stay', async () => {
    const json = await snapshot(() => true);
    const local = await openTestDb({ session: null });
    try {
      await new SessionService(local, FAST).start({ operator_name: 'Боцман', operator_role: 'admin', pin: '1111' });
      await new RolePinService(local, FAST).set('Сидоров', 'supervisor', '2222');
      await new SessionService(local, FAST).start({ operator_name: 'Сидоров', operator_role: 'supervisor', pin: '2222' });
      await backup(local).importFromJson(json);
      expect(await pinsOf(local)).toEqual([
        { person_name: 'Боцман', role: 'admin' },
        { person_name: 'Сидоров', role: 'supervisor' },
      ]);
    } finally {
      local.close();
    }
  });
});
