import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeDb } from '../db-node';
import { OnboardingService, type OnboardingInput } from '../OnboardingService';
import { dumpAllTables as dumpAt } from '../BackupService';
import { openTestDb } from './helpers';

const FIXED = new Date('2026-12-13T00:00:00Z');
const dumpAllTables = (db: NodeDb) => dumpAt(db, FIXED);

const INPUT: OnboardingInput = {
  vessel: { name: 'MV TEST STORAGE', imo: '9123456', flag: 'RU' },
  holds: [8000, 8500.5, 9000],
  cargoes: [
    { name: 'SFM', is_wheat: false },
    { name: 'WHEAT 12.5', is_wheat: true },
  ],
  voyage_no: 'V-001',
};

describe('OnboardingService — the first-run wizard writes vessel, holds, cargoes and voyage in one batch', () => {
  let db: NodeDb;
  beforeEach(async () => {
    db = await openTestDb();
  });
  afterEach(() => db.close());

  it('an empty database is offered the wizard, a database with a vessel is not', async () => {
    const service = new OnboardingService(db);
    expect(await service.isEmpty()).toBe(true);
    await db.execute(`INSERT INTO vessels (id, name) VALUES ('v', 'X')`);
    expect(await service.isEmpty()).toBe(false);
  });

  it('creates the vessel, holds 1..N with their volumes, the cargoes and an open voyage', async () => {
    const r = await new OnboardingService(db).setUp(INPUT);

    expect(await db.select(`SELECT name, imo, flag FROM vessels`)).toEqual([
      { name: 'MV TEST STORAGE', imo: '9123456', flag: 'RU' },
    ]);
    expect(await db.select(`SELECT hold_no, volume_m3 FROM holds WHERE vessel_id = ? ORDER BY hold_no`, [r.vessel_id])).toEqual([
      { hold_no: 1, volume_m3: 8000 },
      { hold_no: 2, volume_m3: 8500.5 },
      { hold_no: 3, volume_m3: 9000 },
    ]);
    expect(await db.select(`SELECT name, is_wheat FROM cargoes ORDER BY name`)).toEqual([
      { name: 'SFM', is_wheat: 0 },
      { name: 'WHEAT 12.5', is_wheat: 1 },
    ]);
    const ids = await db.select<{ id: string }>(`SELECT id FROM cargoes ORDER BY name`);
    expect(r.cargo_ids).toEqual(ids.map((c) => c.id));
    expect(await db.select(`SELECT id, vessel_id, voyage_no, status FROM voyages`)).toEqual([
      { id: r.voyage_id, vessel_id: r.vessel_id, voyage_no: 'V-001', status: 'open' },
    ]);
    // Audited like any reference edit: the operator of the session is the actor.
    const [audit] = await db.select<{ n: number }>(
      `SELECT COUNT(*) AS n FROM audit_log WHERE entity_type IN ('vessels', 'holds', 'cargoes', 'voyages') AND user_id = 'test-operator'`,
    );
    expect(audit!.n).toBe(1 + 3 + 2 + 1);
  });

  it.each([
    ['no vessel name', { ...INPUT, vessel: { name: '  ' } }, 'reference.name_required'],
    ['no holds', { ...INPUT, holds: [] }, 'onboarding.holds_required'],
    ['a hold without volume', { ...INPUT, holds: [8000, 0] }, 'hold.volume_invalid'],
    ['no cargo', { ...INPUT, cargoes: [{ name: ' ', is_wheat: false }] }, 'onboarding.cargo_required'],
    ['no voyage number', { ...INPUT, voyage_no: '' }, 'onboarding.voyage_no_required'],
  ] as const)('%s → %s, nothing written', async (_name, input, code) => {
    const before = await dumpAllTables(db);
    await expect(new OnboardingService(db).setUp(input as OnboardingInput)).rejects.toMatchObject({ code });
    expect(await dumpAllTables(db)).toBe(before);
  });

  it('given padded and empty optional fields, when set up, then names are trimmed and empty IMO and flag are stored as null', async () => {
    await new OnboardingService(db).setUp({ ...INPUT, vessel: { name: ' MV PAD ', imo: '  ', flag: ' RU ' }, voyage_no: '  V-9 ' });
    expect(await db.select(`SELECT name, imo, flag FROM vessels`)).toEqual([{ name: 'MV PAD', imo: null, flag: 'RU' }]);
    expect(await db.select(`SELECT voyage_no FROM voyages`)).toEqual([{ voyage_no: 'V-9' }]);
  });

  it('given a vessel without IMO and flag, when set up, then both are null', async () => {
    await new OnboardingService(db).setUp({ ...INPUT, vessel: { name: 'MV BARE' } });
    expect(await db.select(`SELECT imo, flag FROM vessels`)).toEqual([{ imo: null, flag: null }]);
  });

  it('given 20 holds, when set up, then all are created; given 21, then onboarding.holds_required with the limit', async () => {
    await expect(new OnboardingService(db).setUp({ ...INPUT, holds: Array(21).fill(100) })).rejects.toMatchObject({
      code: 'onboarding.holds_required',
      params: { max: 20 },
    });
    const r = await new OnboardingService(db).setUp({ ...INPUT, holds: Array(20).fill(100) });
    expect(r.hold_ids).toHaveLength(20);
  });

  it('given hold 2 without volume, when set up, then the error names hold 2', async () => {
    await expect(new OnboardingService(db).setUp({ ...INPUT, holds: [8000, Number.NaN] })).rejects.toMatchObject({
      code: 'hold.volume_invalid',
      params: { hold_no: 2 },
    });
  });

  it('given a cargo already in the reference data and a repeated name, when set up, then the cargo is reused and no duplicate is written', async () => {
    await db.execute(`INSERT INTO cargoes (id, name) VALUES ('c-old', 'Wheat 12.5')`);
    const r = await new OnboardingService(db).setUp({
      ...INPUT,
      cargoes: [
        { name: 'WHEAT 12.5', is_wheat: true },
        { name: 'wheat 12.5', is_wheat: true },
        { name: 'SFM', is_wheat: false },
        { name: 'sfm', is_wheat: false },
      ],
    });
    expect(r.cargo_ids[0]).toBe('c-old');
    expect(r.cargo_ids).toHaveLength(2);
    expect(await db.select(`SELECT name FROM cargoes ORDER BY name`)).toEqual([{ name: 'SFM' }, { name: 'Wheat 12.5' }]);
  });

  it('refuses a database that already has a voyage', async () => {
    await new OnboardingService(db).setUp(INPUT);
    await expect(new OnboardingService(db).setUp({ ...INPUT, voyage_no: 'V-002' })).rejects.toMatchObject({
      code: 'onboarding.not_empty',
    });
  });

  it('a failing statement rolls the whole set-up back (one batch)', async () => {
    // The last statement of the batch fails: vessel, holds and cargoes written before it must go too.
    await db.execute(`CREATE TRIGGER fail_voyage BEFORE INSERT ON voyages BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    const before = await dumpAllTables(db);
    await expect(new OnboardingService(db).setUp(INPUT)).rejects.toThrow(/boom/);
    expect(await dumpAllTables(db)).toBe(before);
  });
});
