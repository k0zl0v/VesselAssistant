import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeDb } from '../db-node';
import { isAppError } from '../errors';
import { SessionService } from '../SessionService';
import { SOF_CATEGORIES, SOF_EVENT_TYPE_SEED } from '../sofCategories';
import { SofEventTypeService } from '../SofEventTypeService';
import { SofService } from '../SofService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

describe('FR-02: the reference of typical SOF events', () => {
  let db: NodeDb;
  let types: SofEventTypeService;
  beforeEach(async () => {
    db = await openTestDb();
    types = new SofEventTypeService(db);
  });
  afterEach(() => db.close());

  it('migration 0012 seeds the former constants, in their order, with built-in labels', async () => {
    const rows = await types.list();
    expect(rows).toEqual(SOF_EVENT_TYPE_SEED);
    expect(rows.map((r) => r.key)).toEqual(SOF_CATEGORIES.map((c) => c.key));
    const sql = readFileSync(
      fileURLToPath(new URL('../../../src-tauri/migrations/0012_references_operations_time_zone.sql', import.meta.url)),
      'utf8',
    );
    for (const c of SOF_CATEGORIES) expect(sql).toContain(`('sof-type-${c.key}', '${c.key}', NULL,`);
  });

  it('an operator adds an own type: it gets a key, the name and description, and comes last', async () => {
    const t = await types.create({ name: ' Hatch cleaning ', default_description: ' Holds swept ' });
    expect(t).toMatchObject({ name: 'Hatch cleaning', default_description: 'Holds swept', active: 1, sort_order: SOF_CATEGORIES.length + 1 });
    expect(t.key).toMatch(/^custom_[0-9a-f]{8}$/);
    const all = await types.list();
    expect(all[all.length - 1]!.id).toBe(t.id);
  });

  it('renames a built-in type and changes its description with a reason; a switched-off type leaves the form list', async () => {
    const weather = (await types.list()).find((r) => r.key === 'weather')!;
    await types.update(weather.id, { name: 'Rain', default_description: 'Rain stopped loading' }, { reason: 'ship practice' });
    expect(await types.get(weather.id)).toMatchObject({ name: 'Rain', default_description: 'Rain stopped loading' });
    await types.update(weather.id, { active: false }, { reason: 'not used' });
    expect((await types.list()).some((r) => r.id === weather.id)).toBe(false);
    expect((await types.list({ includeInactive: true })).some((r) => r.id === weather.id)).toBe(true);
    const audit = await db.select<{ reason: string }>(`SELECT reason FROM audit_log WHERE entity_type = 'sof_event_types' ORDER BY id`);
    expect(audit.map((a) => a.reason)).toEqual(['ship practice', 'not used']);
  });

  it('refuses an edit without a reason, an empty own name, and a viewer', async () => {
    const own = await types.create({ name: 'Hatch cleaning' });
    for (const [patch, reason, code] of [
      [{ name: 'X' }, '', 'correction.reason_required'],
      [{ name: ' ' }, 'r', 'reference.name_required'],
    ] as const) {
      const e = await types.update(own.id, patch, { reason }).catch((x: unknown) => x);
      expect(isAppError(e) && e.code).toBe(code);
    }
    await new SessionService(db).start({ operator_name: 'Guest', operator_role: 'viewer' });
    const e = await types.create({ name: 'Y' }).catch((x: unknown) => x);
    expect(isAppError(e) && e.code).toBe('role.read_only');
  });

  it('deletes an unused type; a type an event uses is not deleted (sof_type.in_use)', async () => {
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    const v = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' });
    const used = await types.create({ name: 'Hatch cleaning' });
    const unused = await types.create({ name: 'Draft survey' });
    await new SofService(db).create({ voyage_id: v.id, event_date: '2026-05-01', category: used.key, description: 'x' });
    const e = await types.remove(used.id, { reason: 'r' }).catch((x: unknown) => x);
    expect(isAppError(e) && [e.code, e.params]).toEqual(['sof_type.in_use', { count: 1 }]);
    await types.remove(unused.id, { reason: 'typo' });
    expect(await types.get(unused.id)).toBeNull();
    expect(await types.get(used.id)).not.toBeNull();
  });
});
