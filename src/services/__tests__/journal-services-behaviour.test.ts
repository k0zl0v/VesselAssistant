import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuditLogService } from '../AuditLogService';
import { AutoBackupService } from '../AutoBackupService';
import { MemoryBackupStore } from '../BackupStore';
import type { NodeDb } from '../db-node';
import { PortService } from '../PortService';
import { ShiftHandoverService } from '../ShiftHandoverService';
import { SofEventTypeService } from '../SofEventTypeService';
import { SofService } from '../SofService';
import { SofTimeSheetService, type SofTimeSheetInput } from '../SofTimeSheetService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

/**
 * Typical SOF events, ports, the audit journal reader, the auto-copy timer check, the shift
 * handover and the time sheet header: field-by-field behaviour the mutation run found unasserted.
 */
let db: NodeDb;
const WHY = { reason: 'register fix' };
beforeEach(async () => {
  db = await openTestDb();
});
afterEach(() => db.close());

const actAs = (name: string) => db.execute(`UPDATE app_session SET operator_name = ? WHERE id = 1`, [name]);
const addCrane = (id: string) => db.execute(`INSERT INTO cranes (id, name) VALUES (?, ?)`, [id, id]);

describe('typical SOF events (SofEventTypeService)', () => {
  const types = () => new SofEventTypeService(db);
  const builtin = async () => (await db.select<{ id: string; name: string; default_description: string | null }>(
    `SELECT id, name, default_description FROM sof_event_types WHERE key = 'arrival'`,
  ))[0]!;

  it('given a blank name, when a type is created, then reference.name_required; a padded description is trimmed', async () => {
    await expect(types().create({ name: '  ' })).rejects.toMatchObject({ code: 'reference.name_required' });
    expect(await types().create({ name: ' Hatch cleaning ', default_description: '  Holds swept  ' })).toMatchObject({
      name: 'Hatch cleaning', default_description: 'Holds swept', active: 1,
    });
  });

  it('given an unknown id, when updated or removed, then reference.not_found names it', async () => {
    await expect(types().update('nope', { active: false }, WHY)).rejects.toMatchObject({ code: 'reference.not_found', params: { id: 'nope' } });
    await expect(types().remove('nope', WHY)).rejects.toMatchObject({ code: 'reference.not_found', params: { id: 'nope' } });
  });

  it('given a built-in type, when only its description changes, then its name stays; a blank name returns it to the localised label', async () => {
    const before = await builtin();
    expect(await types().update(before.id, { default_description: '  At anchorage  ' }, WHY)).toMatchObject({
      name: before.name, default_description: 'At anchorage',
    });
    expect(await types().update(before.id, { name: ' ' }, WHY)).toMatchObject({ name: null, default_description: 'At anchorage' });
    expect(await types().update(before.id, { default_description: null }, WHY)).toMatchObject({ default_description: null });
  });

  it('given an own type, when renamed or emptied, then the name is trimmed and an empty one refused; an empty patch writes nothing', async () => {
    const own = await types().create({ name: 'Hatch cleaning', default_description: 'Holds swept' });
    expect(await types().update(own.id, { name: ' Hatch wash ' }, WHY)).toMatchObject({ name: 'Hatch wash', default_description: 'Holds swept' });
    await expect(types().update(own.id, { name: '' }, WHY)).rejects.toMatchObject({ code: 'reference.name_required' });
    const log = await db.select(`SELECT id FROM audit_log`);
    expect(await types().update(own.id, {}, WHY)).toMatchObject({ name: 'Hatch wash' });
    expect(await db.select(`SELECT id FROM audit_log`)).toEqual(log);
  });

  it('given a type two events use, when removed, then sof_type.in_use carries the count', async () => {
    const own = await types().create({ name: 'Hatch cleaning' });
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' });
    for (const d of ['2026-05-01', '2026-05-02']) await new SofService(db).create({ voyage_id: voyage.id, event_date: d, category: own.key });
    await expect(types().remove(own.id, WHY)).rejects.toMatchObject({ code: 'sof_type.in_use', params: { count: 2 } });
  });
});

describe('ports (PortService)', () => {
  const ports = () => new PortService(db);

  it('given a padded zone, when a port is created, then the zone is trimmed; a blank zone takes the machine zone', async () => {
    expect(await ports().create({ name: 'KAVKAZ', time_zone: '  Europe/Moscow  ' })).toMatchObject({ time_zone: 'Europe/Moscow' });
    expect(await ports().create({ name: 'ALEXANDRIA', time_zone: '   ' })).toMatchObject({ time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  });

  it('given one-field patches, when a port is edited, then only that field changes; a padded zone or name is trimmed', async () => {
    const p = await ports().create({ name: 'KAVKAZ', code: 'rukzp', time_zone: 'Europe/Moscow' });
    expect(await ports().update(p.id, { time_zone: ' Asia/Tokyo ' }, WHY)).toMatchObject({ name: 'KAVKAZ', code: 'RUKZP', time_zone: 'Asia/Tokyo' });
    expect(await ports().update(p.id, { name: ' PORT KAVKAZ ' }, WHY)).toMatchObject({ name: 'PORT KAVKAZ', code: 'RUKZP', time_zone: 'Asia/Tokyo' });
    expect(await ports().update(p.id, { code: ' ruabc ' }, WHY)).toMatchObject({ code: 'RUABC', time_zone: 'Asia/Tokyo' });
    expect(await ports().update(p.id, { time_zone: null }, WHY)).toMatchObject({ code: 'RUABC', time_zone: null });
  });

  it('given an empty patch, when a port is edited, then nothing is written; an unknown id is reference.not_found', async () => {
    const p = await ports().create({ name: 'KAVKAZ', time_zone: 'Europe/Moscow' });
    const log = await db.select(`SELECT id FROM audit_log`);
    expect(await ports().update(p.id, {}, WHY)).toEqual(p);
    expect(await db.select(`SELECT id FROM audit_log`)).toEqual(log);
    await expect(ports().update('nope', { name: 'X' }, WHY)).rejects.toMatchObject({ code: 'reference.not_found', params: { id: 'nope' } });
  });
});

describe('audit journal reader (AuditLogService.list)', () => {
  it('given rows of two entities, when filtered by entity id or by a later time, then only the matching rows come', async () => {
    await addCrane('cr-a');
    await addCrane('cr-b');
    const audit = new AuditLogService(db);
    expect((await audit.list({ entity_type: 'cranes', entity_id: 'cr-b' })).map((r) => r.entity_id)).toEqual(['cr-b']);
    expect(await audit.list({ entity_type: 'cranes', since: '2999-01-01 00:00:00' })).toEqual([]);
    expect((await audit.list({ entity_type: 'cranes', since: '2000-01-01 00:00:00' })).length).toBe(2);
  });
});

describe('auto-copy timer check (AutoBackupService.hasChangesSinceSnapshot)', () => {
  it('given audited data and no snapshot yet, then there are changes; after a snapshot none; after a new row again', async () => {
    const auto = new AutoBackupService(db, new MemoryBackupStore());
    await addCrane('cr-a');
    expect(await auto.hasChangesSinceSnapshot()).toBe(true);
    await auto.snapshot('timer');
    expect(await auto.hasChangesSinceSnapshot()).toBe(false);
    await addCrane('cr-b');
    expect(await auto.hasChangesSinceSnapshot()).toBe(true);
  });

  it('given timer copies the store lists newest first, when a snapshot rotates, then the oldest go', async () => {
    const store = new MemoryBackupStore();
    for (let h = 22; h >= 10; h--) store.files.set(`auto-2026-05-01T${h}-00-00-000Z-timer.json`, '{}');
    await new AutoBackupService(db, store, () => new Date('2026-05-02T00:00:00Z')).snapshot('timer');
    const names = [...store.files.keys()].sort();
    expect(names).toHaveLength(10);
    expect(names[0]).toBe('auto-2026-05-01T14-00-00-000Z-timer.json');
    expect(names[names.length - 1]).toBe('auto-2026-05-02T00-00-00-000Z-timer.json');
  });
});

describe('shift handover (ShiftHandoverService)', () => {
  it('given six names in the journal and a new last session, when recent operators are asked, then the session name is first and five come', async () => {
    for (const n of ['A', 'B', 'C', 'D', 'E', 'F']) {
      await actAs(n);
      await addCrane(`cr-${n}`);
    }
    const handover = new ShiftHandoverService(db);
    const last = { operator_name: 'Z', operator_role: 'operator' as const, started_at: '2026-05-01 00:00:00' };
    expect(await handover.recentOperators(last)).toEqual(['Z', 'F', 'E', 'D', 'C']);
    expect(await handover.recentOperators({ ...last, operator_name: 'E' })).toEqual(['E', 'F', 'D', 'C', 'B']);
    expect(await handover.recentOperators(null)).toEqual(['F', 'E', 'D', 'C', 'B']);
  });

  it('given my own last row, when the summary is asked, then it counts only rows of others after it', async () => {
    await actAs('B');
    await addCrane('cr-1');
    await actAs('A');
    await addCrane('cr-2');
    await actAs('B');
    await addCrane('cr-3');
    await addCrane('cr-4');
    const s = await new ShiftHandoverService(db).summaryFor('A', { operator_name: 'B', operator_role: 'operator', started_at: '2000-01-01 00:00:00' });
    expect(s.groups).toEqual([{ user_id: 'B', entity_type: 'cranes', action: 'insert', count: 2 }]);
    expect(s.total).toBe(2);
  });

  it('given no row of mine and the previous session was mine, when the summary is asked, then it is empty', async () => {
    await actAs('B');
    await addCrane('cr-1');
    const s = await new ShiftHandoverService(db).summaryFor('A', { operator_name: 'A', operator_role: 'operator', started_at: '2000-01-01 00:00:00' });
    expect(s).toEqual({ since: null, groups: [], total: 0 });
  });
});

describe('time sheet header (SofTimeSheetService)', () => {
  it('given a bill weight of 0 or a negative one, when saved, then 0 is kept and the negative is refused with its value', async () => {
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' });
    const header: SofTimeSheetInput = {
      shipping_company: null, cargo_description: null, cargo_documents_on_board: null, charter_party: null, bill_weight_tons: 0, nor_accepted_note: null,
    };
    const sheets = new SofTimeSheetService(db);
    expect(await sheets.upsert(voyage.id, header)).toMatchObject({ bill_weight_tons: 0 });
    await expect(sheets.upsert(voyage.id, { ...header, bill_weight_tons: -0.5 })).rejects.toMatchObject({
      code: 'sof.bill_weight_invalid', params: { value: '-0.5' },
    });
  });
});
