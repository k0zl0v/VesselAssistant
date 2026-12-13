import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../errors';
import { OgvVesselService } from '../OgvVesselService';
import { VoyageService } from '../VoyageService';
import type { NodeDb } from '../db-node';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

/** OGV cargo plan, barge receipts and the sequence plan: input rules and figures (PROJ-0021/14 mutation hunt). */

async function rejects(p: Promise<unknown>, code: string, params?: Record<string, unknown>): Promise<void> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e, `expected ${code}`).toBeInstanceOf(AppError);
  expect((e as AppError).code).toBe(code);
  if (params) expect((e as AppError).params).toEqual(params);
}

describe('OGV vessel — input rules and figures', () => {
  let db: NodeDb;
  let voyageId: string;
  let cargoId: string;
  let ogv: OgvVesselService;

  beforeEach(async () => {
    db = await openTestDb();
    const ref = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'SFM' });
    cargoId = ref.cargoId;
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: ref.vesselId, voyage_no: 'NS-1' })).id;
    ogv = new OgvVesselService(db);
  });
  afterEach(() => db.close());

  const create = (holds: { hold_no: number; planned_tons: number }[], name = 'AAI PRELUDE') =>
    ogv.create({ voyage_id: voyageId, name, holds });
  const holdIds = async (): Promise<Record<number, string>> => {
    const v = (await ogv.get(voyageId))!;
    return Object.fromEntries((await ogv.holds(v.id)).map((h) => [h.hold_no, h.id]));
  };

  it('given a blank name, no holds or a repeated hold number, when the OGV is created, then each is refused', async () => {
    await rejects(create([{ hold_no: 1, planned_tons: 100 }], '   '), 'ogv.name_required');
    await rejects(create([]), 'ogv.holds_required');
    await rejects(create([{ hold_no: 1, planned_tons: 1 }, { hold_no: 1, planned_tons: 2 }]), 'ogv.hold_no_duplicate');
    expect(await ogv.get(voyageId)).toBeNull();
  });

  it.each([0, -1, 1.5])('given hold number %s, when the OGV is created, then ogv.hold_no_invalid names it', async (no) => {
    await rejects(create([{ hold_no: no, planned_tons: 100 }]), 'ogv.hold_no_invalid', { hold_no: String(no) });
  });

  it.each([-1, Number.NaN, Infinity])('given planned %s t, when the OGV is created, then ogv.planned_invalid', async (t) => {
    await rejects(create([{ hold_no: 1, planned_tons: t }]), 'ogv.planned_invalid');
  });

  it('given a trimmed name and a hold planned at 0 t, when created, then both are stored; the 0 t hold has no fill %', async () => {
    const v = await create([{ hold_no: 1, planned_tons: 0 }, { hold_no: 2, planned_tons: 1000 }], '  AAI PRELUDE  ');
    expect(v.name).toBe('AAI PRELUDE');
    const h = await holdIds();
    await ogv.addBargeReceipt({ voyage_id: voyageId, ogv_hold_id: h[2]!, source_name: 'KAVKAZ III', tons: 250 });
    const s = (await ogv.summary(voyageId))!;
    const byNo = Object.fromEntries(s.holds.map((x) => [x.hold_no, x]));
    expect(byNo[1]!.fill_percent).toBeNull();
    expect(byNo[2]!.fill_percent).toBeCloseTo(25, 9);
    expect(byNo[2]!.remain_tons).toBeCloseTo(750, 3);
  });

  it('given an OGV, when its status and a hold plan are changed, then the rows change; a negative or NaN plan is refused', async () => {
    await create([{ hold_no: 1, planned_tons: 100 }]);
    const h = await holdIds();
    await ogv.setStatus(voyageId, 'completed');
    expect((await ogv.get(voyageId))!.status).toBe('completed');
    await ogv.setHoldPlan(voyageId, h[1]!, 0);
    expect((await ogv.summary(voyageId))!.holds[0]!.planned_tons).toBe(0);
    await ogv.setHoldPlan(voyageId, h[1]!, 4321.5);
    expect((await ogv.summary(voyageId))!.holds[0]!.planned_tons).toBe(4321.5);
    await rejects(ogv.setHoldPlan(voyageId, h[1]!, -1), 'ogv.planned_invalid');
    await rejects(ogv.setHoldPlan(voyageId, h[1]!, Number.NaN), 'ogv.planned_invalid');
    await rejects(ogv.setHoldPlan(voyageId, 'nope', 1), 'ogv.hold_not_found', { ogv_hold_id: 'nope' });
  });

  it('given no OGV, when its status is set, then ogv.not_found names the voyage', async () => {
    await rejects(ogv.setStatus(voyageId, 'loading'), 'ogv.not_found', { voyage_id: voyageId });
  });

  it('given a barge receipt with every field, when listed, then every field is kept; a blank barge is refused', async () => {
    await create([{ hold_no: 1, planned_tons: 1000 }]);
    const h = await holdIds();
    await rejects(
      ogv.addBargeReceipt({ voyage_id: voyageId, ogv_hold_id: h[1]!, source_name: '  ', tons: 10 }),
      'ogv.barge_required',
    );
    await ogv.addBargeReceipt({
      voyage_id: voyageId, ogv_hold_id: h[1]!, source_name: ' KAVKAZ III ', cargo_id: cargoId, tons: 100,
      started_at: '2026-05-01 08:00', completed_at: '2026-05-01 12:00', note: 'first barge',
    });
    await ogv.addBargeReceipt({ voyage_id: voyageId, ogv_hold_id: h[1]!, source_name: 'VOLGA', tons: 50 });
    const r = (await ogv.summary(voyageId))!.receipts;
    expect(r.map((x) => [x.source_name, x.cargo_name, x.tons, x.started_at, x.completed_at, x.note])).toEqual([
      ['VOLGA', null, 50, null, null, null],
      ['KAVKAZ III', 'SFM', 100, '2026-05-01 08:00', '2026-05-01 12:00', 'first barge'],
    ]);
  });

  it('given the sequence plan, when steps are added and updated, then numbers run on, labels are trimmed and 0 t is refused', async () => {
    await create([{ hold_no: 1, planned_tons: 3000 }, { hold_no: 2, planned_tons: 1000 }]);
    const h = await holdIds();
    await rejects(ogv.addStep(voyageId, { ogv_hold_id: h[1]!, planned_tons: 0 }), 'ogv.step_tons_invalid');
    const a = await ogv.addStep(voyageId, { ogv_hold_id: h[1]!, planned_tons: 1000, label: '  first  ' });
    const b = await ogv.addStep(voyageId, { ogv_hold_id: h[1]!, planned_tons: 1000, label: '   ' });
    await ogv.addStep(voyageId, { ogv_hold_id: h[2]!, planned_tons: 0.5 });
    const v = (await ogv.get(voyageId))!;
    expect((await ogv.listSteps(v.id)).map((s) => [s.step_no, s.label, s.planned_tons])).toEqual([
      [1, 'first', 1000],
      [2, null, 1000],
      [3, null, 0.5],
    ]);
    await rejects(ogv.updateStep(voyageId, b, { ogv_hold_id: h[1]!, planned_tons: 0 }), 'ogv.step_tons_invalid');
    await ogv.updateStep(voyageId, b, { ogv_hold_id: h[1]!, planned_tons: 800, label: ' second ' });
    await ogv.updateStep(voyageId, a, { ogv_hold_id: h[1]!, planned_tons: 0.25, label: '  ' });
    expect((await ogv.listSteps(v.id)).map((s) => [s.label, s.planned_tons])).toEqual([
      [null, 0.25],
      ['second', 800],
      [null, 0.5],
    ]);
    await ogv.updateStep(voyageId, b, { ogv_hold_id: h[2]!, planned_tons: 700 });
    expect((await ogv.listSteps(v.id)).map((s) => [s.label, s.planned_tons])[1]).toEqual([null, 700]);
  });

  it('given loaded tons above the plan of a hold, when the steps are derived, then the last step of the hold takes the excess', async () => {
    await create([{ hold_no: 1, planned_tons: 3000 }, { hold_no: 2, planned_tons: 1000 }]);
    const h = await holdIds();
    await ogv.addStep(voyageId, { ogv_hold_id: h[1]!, planned_tons: 1000 });
    await ogv.addStep(voyageId, { ogv_hold_id: h[2]!, planned_tons: 1000 });
    await ogv.addStep(voyageId, { ogv_hold_id: h[1]!, planned_tons: 1000 });
    await ogv.addBargeReceipt({ voyage_id: voyageId, ogv_hold_id: h[1]!, source_name: 'B', tons: 2500 });
    const steps = (await ogv.summary(voyageId))!.steps;
    expect(steps.map((s) => [s.ogv_hold_no, s.filled_tons, s.remain_tons, s.state])).toEqual([
      [1, 1000, 0, 'done'],
      [2, 0, 1000, 'current'],
      [1, 1500, -500, 'done'],
    ]);
  });
});
