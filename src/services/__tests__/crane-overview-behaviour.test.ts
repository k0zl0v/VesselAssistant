import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CargoLotService } from '../CargoLotService';
import { CraneShiftService, workingOn, type CraneWorkingCoefficient } from '../CraneShiftService';
import { AppError } from '../errors';
import { listHoldLots } from '../HoldLotsView';
import { OgvService } from '../OgvService';
import { loadShipProfileCranes } from '../ShipProfileView';
import { loadVoyageOverview } from '../VoyageOverview';
import { VoyageService } from '../VoyageService';
import type { Db } from '../db';
import type { NodeDb } from '../db-node';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

/** Crane correction sheet, the voyage overview and the hold lot list (PROJ-0021/14 mutation hunt). */
async function rejects(p: Promise<unknown>, code: string, params?: Record<string, unknown>): Promise<void> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e, `expected ${code}`).toBeInstanceOf(AppError);
  expect((e as AppError).code).toBe(code);
  if (params) expect((e as AppError).params).toEqual(params);
}

describe('workingOn — the working coefficient in force on a date', () => {
  const w = (crane_id: string, mode: string, valid_from: string, coefficient: number) =>
    ({ id: `${crane_id}-${mode}-${valid_from}`, crane_id, mode, valid_from, coefficient, note: null }) as CraneWorkingCoefficient;

  it('given values of other cranes, modes and later dates, when asked for a date, then the latest own value up to that date wins', () => {
    const list = [
      w('C1', 'from_own', '2026-05-03', 1.03),
      w('C2', 'from_own', '2026-05-02', 2.0),
      w('C1', 'direct', '2026-05-02', 3.0),
      w('C1', 'from_own', '2026-05-10', 1.1),
      w('C1', 'from_own', '2026-05-01', 1.01),
    ];
    expect(workingOn(list, 'C1', 'from_own', '2026-05-05')?.coefficient).toBe(1.03);
    expect(workingOn(list, 'C1', 'from_own', '2026-05-03')?.coefficient).toBe(1.03);
    expect(workingOn(list, 'C1', 'from_own', '2026-05-02')?.coefficient).toBe(1.01);
    expect(workingOn(list, 'C1', 'direct', '2026-05-01')).toBeNull();
    expect(workingOn(list, 'C3', 'from_own', '2026-06-01')).toBeNull();
  });

  it('given the history oldest first, when asked for a date, then the latest value still wins', () => {
    const list = [w('C1', 'from_own', '2026-05-01', 1.01), w('C1', 'from_own', '2026-05-02', 1.02), w('C1', 'from_own', '2026-05-03', 1.03)];
    expect(workingOn(list, 'C1', 'from_own', '2026-05-02')?.coefficient).toBe(1.02);
    expect(workingOn(list, 'C1', 'from_own', '2026-06-01')?.coefficient).toBe(1.03);
  });
});

describe('crane sheet, overview and lot list on a voyage', () => {
  let db: NodeDb;
  let voyageId: string;
  let holds: string[];
  let cargoId: string;
  let craneId: string;
  let cranes: CraneShiftService;

  beforeEach(async () => {
    db = await openTestDb();
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1, 2], holdVolumeM3: 10_000 });
    holds = seed.holdIds;
    cargoId = seed.cargoId;
    craneId = crypto.randomUUID();
    await db.execute(`INSERT INTO cranes (id, name) VALUES (?, 'Crane 1')`, [craneId]);
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-01' })).id;
    cranes = new CraneShiftService(db);
  });
  afterEach(() => db.close());

  describe('CraneShiftService', () => {
    it('given bad values, when entered, then the error names the field and the value', async () => {
      await rejects(cranes.setWorkingCoefficient({ crane_id: craneId, mode: 'from_own', coefficient: 0, valid_from: '2026-05-01' }), 'crane.coefficient_invalid', { value: '0' });
      await rejects(cranes.setWorkingCoefficient({ crane_id: craneId, mode: 'from_own', coefficient: 1, valid_from: '2026-02-30' }), 'crane.date_invalid', {
        field: 'valid_from',
        value: '2026-02-30',
      });
      await rejects(cranes.recordShift({ voyage_id: voyageId, shift_date: '2026-13-01', entries: [] }), 'crane.date_invalid', {
        field: 'shift_date',
        value: '2026-13-01',
      });
      await rejects(
        cranes.recordShift({ voyage_id: voyageId, shift_date: '2026-05-01', entries: [{ crane_id: craneId, mode: 'from_own', scale_tons: 0 }] }),
        'crane.scale_invalid',
        { value: '0' },
      );
    });

    it('given a working value with a note and a measurement with a padded vessel name, when stored, then note and trimmed name are kept', async () => {
      const wv = await cranes.setWorkingCoefficient({ crane_id: craneId, mode: 'from_own', coefficient: 1.06, valid_from: '2026-05-01', note: 'survey' });
      expect(wv.note).toBe('survey');
      const m1 = await cranes.addMeasurement({ crane_id: craneId, mode: 'from_own', vessel_name: '  AAI  ', measured_on: '2026-05-01', coefficient: 1.05, note: 'draft' });
      const m2 = await cranes.addMeasurement({ crane_id: craneId, mode: 'from_own', vessel_name: '   ', measured_on: '2026-05-02', coefficient: 1.07 });
      expect([m1.vessel_name, m1.note, m2.vessel_name, m2.note]).toEqual(['AAI', 'draft', null, null]);
    });

    it('given two shifts on one date and lines on two dates, when recorded and listed, then each returns its own lines and the sheet is in date order', async () => {
      await cranes.setWorkingCoefficient({ crane_id: craneId, mode: 'from_own', coefficient: 1.25, valid_from: '2026-01-01' });
      const later = await cranes.recordShift({ voyage_id: voyageId, shift_date: '2026-05-03', entries: [{ crane_id: craneId, mode: 'from_own', scale_tons: 100 }] });
      const first = await cranes.recordShift({ voyage_id: voyageId, shift_date: '2026-05-02', entries: [{ crane_id: craneId, mode: 'from_own', scale_tons: 50 }] });
      const second = await cranes.recordShift({ voyage_id: voyageId, shift_date: '2026-05-02', entries: [{ crane_id: craneId, mode: 'from_own', scale_tons: 25 }] });
      expect(second.map((r) => r.scale_tons)).toEqual([25]);
      expect(first[0]!.corrected_tons).toBeCloseTo(40, 3);
      expect((await cranes.listShiftRecords(voyageId)).map((r) => r.shift_date)).toEqual(['2026-05-02', '2026-05-02', '2026-05-03']);
      expect(later[0]!.shift_date).toBe('2026-05-03');
      await expect(cranes.reverseShiftRecord('nope', { reason: 'r' })).rejects.toMatchObject({ code: 'crane.shift_not_found' });
      await cranes.reverseShiftRecord(later[0]!.id, { reason: 'r' });
      expect((await cranes.listShiftRecords(voyageId)).map((r) => r.scale_tons)).toEqual([50, 25]);
    });

    it('given lines of one date in several modes and cranes, when listed, then they come by mode, then crane name', async () => {
      const crane2 = crypto.randomUUID();
      await db.execute(`INSERT INTO cranes (id, name) VALUES (?, 'A crane')`, [crane2]);
      for (const c of [craneId, crane2]) {
        for (const mode of ['from_own', 'direct', 'into_own_port', 'into_own_starboard'] as const) {
          await cranes.setWorkingCoefficient({ crane_id: c, mode, coefficient: 1, valid_from: '2026-01-01' });
        }
      }
      const entry = (crane_id: string, mode: 'from_own' | 'direct' | 'into_own_port' | 'into_own_starboard', scale_tons: number) => ({ crane_id, mode, scale_tons });
      await cranes.recordShift({
        voyage_id: voyageId,
        shift_date: '2026-05-02',
        entries: [entry(craneId, 'into_own_starboard', 4), entry(craneId, 'into_own_port', 3), entry(craneId, 'direct', 2), entry(craneId, 'from_own', 1), entry(crane2, 'from_own', 0.5)],
      });
      expect((await cranes.listShiftRecords(voyageId)).map((r) => r.scale_tons)).toEqual([0.5, 1, 2, 3, 4]);
    });

    it('given discharges on two dates, when listed with and without a date, then the filter and the date order hold', async () => {
      const lots = new CargoLotService(db);
      for (const h of holds) {
        await lots.add({ voyage_id: voyageId, hold_id: h, cargo_id: cargoId, source_vessel: 'VELES', sf: 1.25, planned_tons: 1000, loaded_tons: 1000 });
      }
      const ogv = new OgvService(db);
      await ogv.discharge({ voyage_id: voyageId, hold_id: holds[1]!, tons: 30, event_date: '2026-05-03', time_from: '08:00' });
      await ogv.discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 20, event_date: '2026-05-02', time_from: '10:00' });
      await ogv.discharge({ voyage_id: voyageId, hold_id: holds[1]!, tons: 10, event_date: '2026-05-02', time_from: '09:00' });
      expect((await cranes.listDischargeOperations(voyageId)).map((o) => [o.event_date, o.hold_no, o.tons])).toEqual([
        ['2026-05-02', 2, 10],
        ['2026-05-02', 1, 20],
        ['2026-05-03', 2, 30],
      ]);
      expect((await cranes.listDischargeOperations(voyageId, '2026-05-03')).map((o) => o.tons)).toEqual([30]);
      expect(await cranes.dischargedTons(voyageId)).toBe(60);
      expect(await cranes.dischargedTons(voyageId, '2026-05-02')).toBe(30);

      expect((await listHoldLots(db, voyageId, holds[1]!)).map((l) => [l.source_vessel, l.cargo_name, l.loaded_tons, l.remaining_tons])).toEqual([
        ['VELES', 'Wheat', 1000, 960],
      ]);
      expect(await listHoldLots(db, 'nope', holds[1]!)).toEqual([]);
    });
  });

  describe('loadVoyageOverview', () => {
    it('given an empty voyage, when read, then counts are zero and dates null', async () => {
      const o = await loadVoyageOverview(db, voyageId);
      expect(o).toMatchObject({ lot_count: 0, source_vessel_count: 0, discharge_operation_count: 0, first_lot_at: null, last_activity_at: null, holds: {} });
    });

    it('given lots with repeats and an earlier discharge, when read, then names, grades and dates are distinct and ordered', async () => {
      const lots = new CargoLotService(db);
      const add = (hold: string, source_vessel: string, protein_percent: number | null, loaded_at: string) =>
        lots.add({ voyage_id: voyageId, hold_id: hold, cargo_id: cargoId, source_vessel, sf: 1.25, planned_tons: 100, loaded_tons: 100, protein_percent, loaded_at });
      await add(holds[0]!, 'DIANA MARIA', 12.5, '2026-05-03T08:00:00Z');
      await add(holds[0]!, 'VELES', null, '2026-05-01T08:00:00Z');
      await add(holds[0]!, 'VELES', 12.5, '2026-05-02T08:00:00Z');
      await add(holds[0]!, 'VOLGA', 13.5, '2026-05-02T09:00:00Z');
      let o = await loadVoyageOverview(db, voyageId);
      expect(o.holds[holds[0]!]).toEqual({ hold_id: holds[0]!, cargo_names: ['Wheat'], lot_count: 4, protein_percents: [12.5, 13.5] });
      expect(o).toMatchObject({ lot_count: 4, source_vessel_count: 3, cargo_names: ['Wheat'], first_lot_at: '2026-05-01T08:00:00Z', last_activity_at: '2026-05-03T08:00:00Z' });
      await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 10, event_date: '2026-05-02' });
      o = await loadVoyageOverview(db, voyageId);
      expect(o).toMatchObject({ discharge_operation_count: 1, discharged_hold_nos: [1], last_activity_at: '2026-05-03T08:00:00Z' });
      await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: holds[0]!, tons: 10, event_date: '2026-05-04' });
      o = await loadVoyageOverview(db, voyageId);
      expect(o).toMatchObject({ discharge_operation_count: 2, last_activity_at: '2026-05-04' });
    });
  });

  describe('loadShipProfileCranes', () => {
    it('given another service error while the coefficient is read, when the profile is read, then it is not hidden', async () => {
      const failing: Db = {
        execute: (s, p) => db.execute(s, p),
        transaction: (fn) => db.transaction(fn),
        executeBatch: (b) => db.executeBatch(b),
        select: async <T,>(sql: string, params?: Parameters<Db['select']>[1]) => {
          if (sql.includes('FROM crane_working_coefficients')) throw new AppError('crane.date_invalid', { field: 'date', value: 'x' });
          return db.select<T>(sql, params);
        },
      };
      await rejects(loadShipProfileCranes(failing, voyageId, [{ id: craneId, name: 'Crane 1' }], '2026-05-01'), 'crane.date_invalid');
    });

    it('given a crane with no working coefficient, when the profile is read, then its coefficient is empty', async () => {
      const view = await loadShipProfileCranes(db, voyageId, [{ id: craneId, name: 'Crane 1' }], '2026-05-01');
      expect(view.cranes[0]).toMatchObject({ crane_id: craneId, coefficient: null, last: null });
    });

    it('given a database failure while the coefficient is read, when the profile is read, then the failure is not hidden', async () => {
      const failing: Db = {
        execute: (s, p) => db.execute(s, p),
        transaction: (fn) => db.transaction(fn),
        executeBatch: (b) => db.executeBatch(b),
        select: async <T,>(sql: string, params?: Parameters<Db['select']>[1]) => {
          if (sql.includes('FROM crane_working_coefficients')) throw new Error('disk I/O error');
          return db.select<T>(sql, params);
        },
      };
      await expect(loadShipProfileCranes(failing, voyageId, [{ id: craneId, name: 'Crane 1' }], '2026-05-01')).rejects.toThrow('disk I/O error');
    });
  });
});
