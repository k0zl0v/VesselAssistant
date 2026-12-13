import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeDb } from '../db-node';
import { ReferenceService } from '../ReferenceService';
import { openTestDb } from './helpers';

/**
 * ReferenceService edits and creates field by field (FR-02, ADR-0007): what a patch changes, what it
 * leaves, how blanks are stored, and the refusals with their codes. Found unasserted by the mutation
 * run of PROJ-0021/14.
 */
let db: NodeDb;
let refs: ReferenceService;
const WHY = { reason: 'typo in the register' };
beforeEach(async () => {
  db = await openTestDb();
  refs = new ReferenceService(db);
});
afterEach(() => db.close());

describe('vessels', () => {
  it('given flag, owner and IMO, when a vessel is created, then they are stored; omitted they are NULL', async () => {
    const full = await refs.createVessel({ name: 'NORD STAR', flag: 'PANAMA', owner: 'NORD LTD', imo: '9000001' });
    expect(full).toMatchObject({ name: 'NORD STAR', flag: 'PANAMA', owner: 'NORD LTD', imo: '9000001' });
    const bare = await refs.createVessel({ name: 'BARE' });
    expect(bare).toMatchObject({ flag: null, owner: null, imo: null });
  });

  it('given a patch with padded text and blanks, when the vessel is edited, then text is trimmed, a blank becomes NULL and updated_at is SQLite time', async () => {
    const v = await refs.createVessel({ name: 'NORD STAR', flag: 'PANAMA', owner: 'NORD LTD', imo: '9000001' });
    const edited = await refs.updateVessel(v.id, { name: '  NORD STAR II ', flag: '  LIBERIA ', owner: '   ', imo: ' 9000002 ' }, WHY);
    expect(edited).toMatchObject({ name: 'NORD STAR II', flag: 'LIBERIA', owner: null, imo: '9000002' });
    const [row] = await db.select<{ updated_at: string }>(`SELECT updated_at FROM vessels WHERE id = ?`, [v.id]);
    expect(row!.updated_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('given a stale updated_at, when any field is edited, then updated_at moves', async () => {
    const v = await refs.createVessel({ name: 'NORD STAR' });
    await db.execute(`UPDATE vessels SET updated_at = '2000-01-01 00:00:00' WHERE id = ?`, [v.id]);
    await refs.updateVessel(v.id, { flag: 'MALTA' }, WHY);
    const [row] = await db.select<{ updated_at: string }>(`SELECT updated_at FROM vessels WHERE id = ?`, [v.id]);
    expect(row!.updated_at > '2000-01-01 00:00:00').toBe(true);
  });

  it('given a patch of one field, when the vessel is edited, then the other fields keep their values', async () => {
    const v = await refs.createVessel({ name: 'NORD STAR', flag: 'PANAMA', owner: 'NORD LTD', imo: '9000001' });
    expect(await refs.updateVessel(v.id, { owner: 'NEW OWNER' }, WHY)).toMatchObject({
      name: 'NORD STAR', flag: 'PANAMA', owner: 'NEW OWNER', imo: '9000001',
    });
    expect(await refs.updateVessel(v.id, { imo: '' }, WHY)).toMatchObject({ flag: 'PANAMA', owner: 'NEW OWNER', imo: null });
    expect(await refs.updateVessel(v.id, { flag: null }, WHY)).toMatchObject({ name: 'NORD STAR', flag: null, owner: 'NEW OWNER' });
  });

  it('given an empty patch, when the vessel is edited, then nothing is written and no audit row appears', async () => {
    const v = await refs.createVessel({ name: 'NORD STAR' });
    const before = await db.select(`SELECT * FROM audit_log`);
    expect(await refs.updateVessel(v.id, {}, WHY)).toEqual(v);
    expect(await db.select(`SELECT * FROM audit_log`)).toEqual(before);
  });

  it('given a blank name or an unknown id, when edited, then reference.name_required / reference.not_found with the id', async () => {
    const v = await refs.createVessel({ name: 'NORD STAR' });
    await expect(refs.updateVessel(v.id, { name: '  ' }, WHY)).rejects.toMatchObject({ code: 'reference.name_required' });
    await expect(refs.updateVessel('nope', { flag: 'X' }, WHY)).rejects.toMatchObject({ code: 'reference.not_found', params: { id: 'nope' } });
  });
});

describe('holds', () => {
  let vesselId: string;
  beforeEach(async () => {
    vesselId = (await refs.createVessel({ name: 'NORD STAR' })).id;
  });

  it('given notes, when a hold is created, then they are stored; omitted they are NULL', async () => {
    expect(await refs.createHold({ vessel_id: vesselId, hold_no: 1, volume_m3: 5000, notes: 'aft' })).toMatchObject({ notes: 'aft' });
    expect(await refs.createHold({ vessel_id: vesselId, hold_no: 2, volume_m3: 5000 })).toMatchObject({ notes: null });
  });

  it('given hold number 1, 0 or 1.5, when edited, then 1 is accepted and the others are hold.no_invalid', async () => {
    const h = await refs.createHold({ vessel_id: vesselId, hold_no: 2, volume_m3: 5000 });
    expect(await refs.updateHold(h.id, { hold_no: 1 }, WHY)).toMatchObject({ hold_no: 1, volume_m3: 5000 });
    await expect(refs.updateHold(h.id, { hold_no: 0 }, WHY)).rejects.toMatchObject({ code: 'hold.no_invalid' });
    await expect(refs.updateHold(h.id, { hold_no: 1.5 }, WHY)).rejects.toMatchObject({ code: 'hold.no_invalid' });
  });

  it('given a number another hold of the vessel has, when edited, then hold.no_taken; the hold’s own number is not taken', async () => {
    const h1 = await refs.createHold({ vessel_id: vesselId, hold_no: 1, volume_m3: 5000 });
    await refs.createHold({ vessel_id: vesselId, hold_no: 2, volume_m3: 5000 });
    await expect(refs.updateHold(h1.id, { hold_no: 2 }, WHY)).rejects.toMatchObject({ code: 'hold.no_taken', params: { no: 2 } });
    expect(await refs.updateHold(h1.id, { hold_no: 1, volume_m3: 4000 }, WHY)).toMatchObject({ hold_no: 1, volume_m3: 4000 });
  });

  it('given no reason and a bad volume, when edited, then the reason is asked for first', async () => {
    const h = await refs.createHold({ vessel_id: vesselId, hold_no: 1, volume_m3: 5000 });
    await expect(refs.updateHold(h.id, { volume_m3: -1 }, { reason: ' ' })).rejects.toMatchObject({ code: 'correction.reason_required' });
  });

  it('given a notes-only patch, when edited, then notes are trimmed (blank → NULL) and number and volume stay', async () => {
    const h = await refs.createHold({ vessel_id: vesselId, hold_no: 3, volume_m3: 5000, notes: 'old' });
    expect(await refs.updateHold(h.id, { notes: '  fwd  ' }, WHY)).toMatchObject({ hold_no: 3, volume_m3: 5000, notes: 'fwd' });
    expect(await refs.updateHold(h.id, { notes: '  ' }, WHY)).toMatchObject({ notes: null });
    expect(await refs.updateHold(h.id, { volume_m3: 4500 }, WHY)).toMatchObject({ hold_no: 3, volume_m3: 4500, notes: null });
  });

  it('given notes, when only the volume changes, then the notes stay; null notes clear them', async () => {
    const h = await refs.createHold({ vessel_id: vesselId, hold_no: 4, volume_m3: 5000, notes: 'keep' });
    expect(await refs.updateHold(h.id, { volume_m3: 4800 }, WHY)).toMatchObject({ volume_m3: 4800, notes: 'keep' });
    expect(await refs.updateHold(h.id, { notes: null }, WHY)).toMatchObject({ volume_m3: 4800, notes: null });
  });
});

describe('cargoes and cranes', () => {
  it('given a protein and the wheat flag, when a cargo is created, then both are stored; omitted they are NULL and 0', async () => {
    expect(await refs.createCargo({ name: 'WHEAT', default_protein: 12.5, is_wheat: true })).toMatchObject({ default_protein: 12.5, is_wheat: 1 });
    expect(await refs.createCargo({ name: 'SFM' })).toMatchObject({ default_protein: null, is_wheat: 0 });
  });

  it('given patches, when a cargo is edited, then each changes only its field; a blank name is refused', async () => {
    const c = await refs.createCargo({ name: 'WHEAT', default_protein: 12.5, is_wheat: true });
    expect(await refs.updateCargo(c.id, { name: ' DURUM ' }, WHY)).toMatchObject({ name: 'DURUM', default_protein: 12.5, is_wheat: 1 });
    expect(await refs.updateCargo(c.id, { default_protein: 13.5 }, WHY)).toMatchObject({ name: 'DURUM', default_protein: 13.5, is_wheat: 1 });
    expect(await refs.updateCargo(c.id, { is_wheat: false }, WHY)).toMatchObject({ default_protein: 13.5, is_wheat: 0 });
    await expect(refs.updateCargo(c.id, { name: '  ' }, WHY)).rejects.toMatchObject({ code: 'reference.name_required' });
  });

  it('given notes, when a crane is created and edited, then name and notes are trimmed and kept apart', async () => {
    const cr = await refs.createCrane({ name: 'Кран 1', notes: 'port side' });
    expect(cr).toMatchObject({ notes: 'port side' });
    expect(await refs.createCrane({ name: 'Кран 2' })).toMatchObject({ notes: null });
    expect(await refs.updateCrane(cr.id, { name: ' Кран 1A ' }, WHY)).toMatchObject({ name: 'Кран 1A', notes: 'port side' });
    expect(await refs.updateCrane(cr.id, { notes: '  stbd  ' }, WHY)).toMatchObject({ name: 'Кран 1A', notes: 'stbd' });
    await expect(refs.updateCrane(cr.id, { name: ' ' }, WHY)).rejects.toMatchObject({ code: 'reference.name_required' });
    expect(await refs.updateCrane(cr.id, { notes: null }, WHY)).toMatchObject({ name: 'Кран 1A', notes: null });
  });
});
