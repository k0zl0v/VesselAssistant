import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeDb } from '../db-node';
import { SofService } from '../SofService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

/** SofService refusals with their parameters and partial updates field by field (FR-07). */
let db: NodeDb;
let sof: SofService;
let voyageId: string;
beforeEach(async () => {
  db = await openTestDb();
  sof = new SofService(db);
  const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
  voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' })).id;
});
afterEach(() => db.close());

const full = () => ({
  voyage_id: voyageId, event_date: '2026-05-01', time_from: '08:00', time_to: '10:00',
  category: 'loading_commenced', description: 'Loading commenced', daily_qty: 100, total_qty: 1000,
});

describe('SOF refusals name what was wrong', () => {
  it('given an impossible time, date or order, when created, then the code carries the value', async () => {
    await expect(sof.create({ ...full(), time_from: '25:00' })).rejects.toMatchObject({ code: 'sof.time_invalid', params: { value: '25:00' } });
    await expect(sof.create({ ...full(), event_date: '2026-02-30' })).rejects.toMatchObject({ code: 'sof.date_invalid', params: { value: '2026-02-30' } });
    await expect(sof.create({ ...full(), time_from: '10:00', time_to: '09:59' })).rejects.toMatchObject({
      code: 'sof.time_order', params: { time_from: '10:00', time_to: '09:59' },
    });
  });

  it('given equal times, or only one of the two times, when created, then the event is stored', async () => {
    expect(await sof.create({ ...full(), time_from: '10:00', time_to: '10:00' })).toMatchObject({ time_from: '10:00', time_to: '10:00' });
    expect(await sof.create({ ...full(), time_from: '08:00', time_to: null })).toMatchObject({ time_from: '08:00', time_to: null });
    expect(await sof.create({ ...full(), time_from: null, time_to: '08:00' })).toMatchObject({ time_from: null, time_to: '08:00' });
  });

  it('given an unknown event id, when updated, then sof.event_not_found; when deleted, then nothing happens', async () => {
    await expect(sof.update('nope', { description: 'x' })).rejects.toMatchObject({ code: 'sof.event_not_found' });
    await expect(sof.delete('nope')).resolves.toBeUndefined();
  });
});

describe('a SOF update changes only the fields it names', () => {
  it('given a patch of one field at a time, when applied, then every other field keeps its value', async () => {
    const e = await sof.create(full());
    const expectNow = async (fields: Record<string, unknown>) =>
      expect(await sof.get(e.id)).toMatchObject({ ...fields });

    await sof.update(e.id, { time_from: '07:00' });
    await expectNow({ time_from: '07:00', time_to: '10:00', category: 'loading_commenced', description: 'Loading commenced', daily_qty: 100, total_qty: 1000 });
    await sof.update(e.id, { time_to: '11:00' });
    await expectNow({ time_from: '07:00', time_to: '11:00', description: 'Loading commenced' });
    await sof.update(e.id, { category: 'loading_completed' });
    await expectNow({ category: 'loading_completed', description: 'Loading commenced', daily_qty: 100 });
    await sof.update(e.id, { description: 'Done' });
    await expectNow({ category: 'loading_completed', description: 'Done', total_qty: 1000 });
    await sof.update(e.id, { daily_qty: 250 });
    await expectNow({ daily_qty: 250, total_qty: 1000, description: 'Done' });
    await sof.update(e.id, { total_qty: 2000 });
    await expectNow({ daily_qty: 250, total_qty: 2000, time_from: '07:00', time_to: '11:00' });
  });

  it('given null in a patch, when applied, then that field is cleared and the rest stay', async () => {
    const e = await sof.create(full());
    await sof.update(e.id, { category: null, daily_qty: null, total_qty: null, time_to: null });
    expect(await sof.get(e.id)).toMatchObject({
      time_from: '08:00', time_to: null, category: null, description: 'Loading commenced', daily_qty: null, total_qty: null,
    });
  });
});
