import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAppError } from '../errors';
import { PortService } from '../PortService';
import { SessionService } from '../SessionService';
import { VoyageService } from '../VoyageService';
import type { NodeDb } from '../db-node';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

describe('PortService — integration', () => {
  let db: NodeDb;
  let svc: PortService;

  beforeEach(async () => {
    db = await openTestDb();
    svc = new PortService(db);
  });

  afterEach(() => {
    db.close();
  });

  it('starts empty', async () => {
    expect(await svc.list()).toEqual([]);
  });

  it('creates ports and lists them by name', async () => {
    const nov = await svc.create({ name: 'Novorossiysk', code: ' RUNVS ' });
    await svc.create({ name: 'Alexandria' });
    expect(nov).toMatchObject({ name: 'Novorossiysk', code: 'RUNVS' });
    const list = await svc.list();
    expect(list.map((p) => p.name)).toEqual(['Alexandria', 'Novorossiysk']);
    expect(list[0]!.code).toBeNull();
  });

  it('stores an empty code as NULL', async () => {
    const p = await svc.create({ name: 'Izmir', code: '  ' });
    expect(p.code).toBeNull();
  });

  it('rejects an empty name', async () => {
    await expect(svc.create({ name: '   ' })).rejects.toThrow(/name/);
    expect(await svc.list()).toEqual([]);
  });

  it('FR-02, NFR-13: a new port gets the machine zone unless a zone is given; an unknown zone is refused', async () => {
    const machine = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect((await svc.create({ name: 'Kavkaz' })).time_zone).toBe(machine);
    expect((await svc.create({ name: 'Alexandria', time_zone: 'Africa/Cairo' })).time_zone).toBe('Africa/Cairo');
    const e = await svc.create({ name: 'Nowhere', time_zone: 'MSK+3' }).catch((x: unknown) => x);
    expect(isAppError(e) && [e.code, e.params]).toEqual(['port.time_zone_invalid', { zone: 'MSK+3' }]);
    expect((await svc.list()).map((p) => p.name)).toEqual(['Alexandria', 'Kavkaz']);
  });

  it('FR-02: a port is edited with a reason — name, code and zone — and the audit log keeps the reason', async () => {
    const p = await svc.create({ name: 'Kavkaz', time_zone: 'UTC' });
    const edited = await svc.update(p.id, { name: 'Port Kavkaz', code: 'rukzk', time_zone: 'Europe/Moscow' }, { reason: 'master’s list' });
    expect(edited).toEqual({ id: p.id, name: 'Port Kavkaz', code: 'RUKZK', time_zone: 'Europe/Moscow' });
    const [audit] = await db.select<{ reason: string; old_name: string }>(
      `SELECT reason, json_extract(old_value, '$.name') AS old_name FROM audit_log WHERE entity_type = 'ports' AND action = 'update'`,
    );
    expect(audit).toEqual({ reason: 'master’s list', old_name: 'Kavkaz' });
  });

  it('a port edit without a reason, with an empty name or an unknown zone changes nothing', async () => {
    const p = await svc.create({ name: 'Kavkaz', time_zone: 'UTC' });
    for (const [patch, reason, code] of [
      [{ name: 'X' }, ' ', 'correction.reason_required'],
      [{ name: '  ' }, 'r', 'reference.name_required'],
      [{ time_zone: 'Mars/Olympus' }, 'r', 'port.time_zone_invalid'],
    ] as const) {
      const e = await svc.update(p.id, patch, { reason }).catch((x: unknown) => x);
      expect(isAppError(e) && e.code).toBe(code);
    }
    expect(await svc.list()).toEqual([{ id: p.id, name: 'Kavkaz', code: null, time_zone: 'UTC' }]);
  });

  it('a port of a closed voyage is edited only by a supervisor or an administrator', async () => {
    const p = await svc.create({ name: 'Kavkaz', time_zone: 'UTC' });
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    const voyages = new VoyageService(db, NOOP_AUTO_BACKUP);
    const v = await voyages.create({ vessel_id: seed.vesselId, voyage_no: 'NS-1', loading_port_id: p.id });
    await voyages.close(v.id);
    const e = await svc.update(p.id, { time_zone: 'Europe/Moscow' }, { reason: 'r' }).catch((x: unknown) => x);
    expect(isAppError(e) && [e.code, e.params]).toEqual(['reference.used_by_closed', { voyage_no: 'NS-1' }]);
    await new SessionService(db).start({ operator_name: 'Chief', operator_role: 'supervisor' });
    expect((await svc.update(p.id, { time_zone: 'Europe/Moscow' }, { reason: 'r' })).time_zone).toBe('Europe/Moscow');
  });
});
