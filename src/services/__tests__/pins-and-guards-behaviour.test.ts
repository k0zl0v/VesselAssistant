import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeDb } from '../db-node';
import { AppError } from '../errors';
import { hashPin, pinMatches } from '../pinHash';
import { RolePinService } from '../RolePinService';
import { SessionService } from '../SessionService';
import { clearVerified, isVerified, markVerified } from '../sessionTrust';
import { SofService } from '../SofService';
import { VoyageService } from '../VoyageService';
import { assertCanWrite, withReasonDb, withVoyageGuard } from '../voyageGuard';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData, signInVerified } from './helpers';

/** PINs (ADR-0012), the trust of this run and the closed-voyage guard: the edges the mutation run found unasserted. */
const FAST = { iterations: 1_000 };
let db: NodeDb;
beforeEach(async () => {
  db = await openTestDb({ session: null });
});
afterEach(() => db.close());

describe('pinMatches', () => {
  it('given a stored hash longer than the derived one, when compared, then it does not match', async () => {
    const stored = await hashPin('4826', 1_000);
    expect(await pinMatches('4826', stored)).toBe(true);
    expect(await pinMatches('4826', { ...stored, hash: `${stored.hash}00` })).toBe(false);
  });
});

describe('RolePinService', () => {
  let clock = new Date('2026-12-13T10:00:00Z');
  const pins = () => new RolePinService(db, { ...FAST, now: () => clock });
  const counter = () => db.select(`SELECT failed_attempts, locked_until FROM role_pins WHERE person_name = 'Петров'`);
  beforeEach(async () => {
    clock = new Date('2026-12-13T10:00:00Z');
    await new SessionService(db, FAST).start({ operator_name: 'Капитан', operator_role: 'admin', pin: '4826' });
    await pins().set('Петров', 'supervisor', '1357');
  });

  it('given two wrong PINs, when the right one follows, then the counter is reset and five more wrong PINs are needed to lock', async () => {
    await expect(pins().verify('Петров', 'supervisor', '0000')).rejects.toMatchObject({ code: 'pin.wrong', params: { attempts_left: 4 } });
    await expect(pins().verify('Петров', 'supervisor', '0000')).rejects.toMatchObject({ code: 'pin.wrong', params: { attempts_left: 3 } });
    await pins().verify('Петров', 'supervisor', '1357');
    expect(await counter()).toEqual([{ failed_attempts: 0, locked_until: null }]);
    await expect(pins().verify('Петров', 'supervisor', '0000')).rejects.toMatchObject({ code: 'pin.wrong', params: { attempts_left: 4 } });
  });

  it('given a lockout that has run out, when the right PIN is entered, then the lock is cleared', async () => {
    for (let i = 0; i < 5; i++) await pins().verify('Петров', 'supervisor', '0000').catch(() => undefined);
    expect((await counter())[0]).toMatchObject({ failed_attempts: 0, locked_until: expect.any(String) });
    clock = new Date('2026-12-13T10:01:01Z');
    await pins().verify('Петров', 'supervisor', '1357');
    expect(await counter()).toEqual([{ failed_attempts: 0, locked_until: null }]);
  });

  it('given an administrator PIN already set, when a first administrator PIN is asked for, then pin.admin_required', async () => {
    await expect(pins().firstAdminStatements('Чужой', '1111')).rejects.toMatchObject({ code: 'pin.admin_required' });
  });

  it('given a role without a PIN, when a PIN is set for it, then pin.role_invalid names the role', async () => {
    await expect(pins().set('Анна', 'operator', '1111')).rejects.toMatchObject({ code: 'pin.role_invalid', params: { role: 'operator' } });
  });

  it('given the only administrator also has a supervisor PIN, when that supervisor PIN is removed, then it goes and the administrator PIN stays', async () => {
    await pins().set('Капитан', 'supervisor', '2468');
    await pins().remove('Капитан', 'supervisor');
    expect(await db.select(`SELECT person_name, role FROM role_pins ORDER BY role, person_name`)).toEqual([
      { person_name: 'Капитан', role: 'admin' },
      { person_name: 'Петров', role: 'supervisor' },
    ]);
  });
});

describe('trust of this run (sessionTrust)', () => {
  it('given a verified name and role, when another name or another role asks, then it is not verified; after clearing nobody is', () => {
    markVerified(db, 'Капитан', 'admin');
    expect(isVerified(db, { operator_name: 'Капитан', operator_role: 'admin' })).toBe(true);
    expect(isVerified(db, { operator_name: 'Боцман', operator_role: 'admin' })).toBe(false);
    expect(isVerified(db, { operator_name: 'Капитан', operator_role: 'supervisor' })).toBe(false);
    clearVerified(db);
    expect(isVerified(db, { operator_name: 'Капитан', operator_role: 'admin' })).toBe(false);
  });

  it('given a verified administrator, when an operator signs in, then the administrator is no longer verified', async () => {
    await new SessionService(db, FAST).start({ operator_name: 'Капитан', operator_role: 'admin', pin: '4826' });
    await new SessionService(db, FAST).start({ operator_name: 'Анна', operator_role: 'operator' });
    expect(isVerified(db, { operator_name: 'Капитан', operator_role: 'admin' })).toBe(false);
  });

  it('given a supervisor session row nobody verified, when a write is checked, then pin.session_unverified names the role', async () => {
    await db.execute(`INSERT INTO app_session (id, operator_name, operator_role) VALUES (1, 'Петров', 'supervisor')`);
    await expect(assertCanWrite(db)).rejects.toMatchObject({ code: 'pin.session_unverified', params: { role: 'supervisor' } });
  });
});

describe('closed-voyage guard', () => {
  let voyageId: string;
  beforeEach(async () => {
    await signInVerified(db, { operator_name: 'Анна', operator_role: 'operator' });
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-1' })).id;
    await db.execute(`UPDATE voyages SET status = 'closed' WHERE id = ?`, [voyageId]);
    await signInVerified(db, { operator_name: 'Петров', operator_role: 'supervisor' });
  });

  it('given a supervisor and options without a reason, when a closed voyage is changed, then voyage.closed_reason_required', async () => {
    await expect(new SofService(db).create({ voyage_id: voyageId, event_date: '2026-05-01' }, {})).rejects.toMatchObject({
      code: 'voyage.closed_reason_required',
    });
  });

  it('given a reason, when the guarded callback reads, writes and batches, then reads pass through and a batch returns only its own counts', async () => {
    const out = await withVoyageGuard(db, voyageId, { closed_voyage_reason: ' late entry ' }, async (g) => {
      const [v] = await g.select<{ voyage_no: string }>(`SELECT voyage_no FROM voyages WHERE id = ?`, [voyageId]);
      const counts = await g.executeBatch([
        { sql: `INSERT INTO cranes (id, name) VALUES ('c1', 'A')`, params: [] },
        { sql: `INSERT INTO cranes (id, name) VALUES ('c2', 'B'), ('c3', 'C')`, params: [] },
      ]);
      const inTx = await g.transaction(async (t) => (await t.select<{ n: number }>(`SELECT COUNT(*) AS n FROM cranes`))[0]!.n);
      return { no: v!.voyage_no, counts, inTx };
    });
    expect(out).toEqual({ no: 'NS-1', counts: [1, 2], inTx: 3 });
    expect(await db.select(`SELECT DISTINCT reason FROM audit_log WHERE entity_type = 'cranes'`)).toEqual([{ reason: 'late entry' }]);
  });

  it('given a plain database view with a reason, when a batch runs, then the reason is set and cleared around it', async () => {
    const counts = await withReasonDb(db, 'why').executeBatch([{ sql: `INSERT INTO cranes (id, name) VALUES ('c9', 'Z')`, params: [] }]);
    expect(counts).toEqual([1]);
    await withReasonDb(db, 'why').execute(`INSERT INTO cranes (id, name) VALUES ('c8', 'Y')`);
    expect(await db.select(`SELECT reason FROM audit_log WHERE entity_id = 'c8'`)).toEqual([{ reason: 'why' }]);
    expect(await db.select(`SELECT override_reason FROM app_session`)).toEqual([{ override_reason: null }]);
  });
});

describe('AppError', () => {
  it('given a code, when thrown, then its name is AppError and the message carries the code and params', () => {
    const e = new AppError('voyage.closed', { voyage_no: 'NS-1' });
    expect(e.name).toBe('AppError');
    expect(e.message).toBe('voyage.closed {"voyage_no":"NS-1"}');
  });
});
