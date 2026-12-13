import BetterSqlite3 from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NodeDb } from '../db-node';
import { AppError } from '../errors';
import { hashPin, PIN_ITERATIONS, pinMatches } from '../pinHash';
import { ReferenceService } from '../ReferenceService';
import { PIN_LOCKOUT_SECONDS, PIN_MAX_ATTEMPTS, RolePinService } from '../RolePinService';
import { SessionService, type OperatorRole } from '../SessionService';
import { SofService } from '../SofService';
import { VoyageService } from '../VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';

/** Low iterations keep the suite fast; the stored count is what verification uses. */
const FAST = { iterations: 1_000 };

async function rejection(p: Promise<unknown>): Promise<AppError> {
  const e = await p.then(
    () => {
      throw new Error('promise resolved instead of rejecting');
    },
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(AppError);
  return e as AppError;
}

describe('PIN hash', () => {
  it('is salted: the same PIN hashes differently twice, and only the right PIN matches', async () => {
    const a = await hashPin('2468', 1_000);
    const b = await hashPin('2468', 1_000);
    expect(a.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).not.toBe(b.hash);
    expect(await pinMatches('2468', a)).toBe(true);
    expect(await pinMatches('2469', a)).toBe(false);
  });

  it('a production hash uses PBKDF2 with the stored 600 000 iterations', async () => {
    expect(PIN_ITERATIONS).toBe(600_000);
    const h = await hashPin('13579');
    expect(h.iterations).toBe(PIN_ITERATIONS);
    expect(await pinMatches('13579', h)).toBe(true);
  });
});

describe('SessionService.start with a PIN (ADR-0012)', () => {
  let db: NodeDb;
  let clock: Date;
  const now = () => clock;
  const sessions = () => new SessionService(db, { ...FAST, now });
  const signIn = (name: string, role: OperatorRole, pin?: string) =>
    sessions().start({ operator_name: name, operator_role: role, pin });

  beforeEach(async () => {
    db = await openTestDb({ session: null });
    clock = new Date('2026-12-13T10:00:00.000Z');
  });

  afterEach(() => {
    db.close();
  });

  it('operator and viewer sign in without a PIN', async () => {
    expect(await signIn('Анна', 'operator')).toMatchObject({ operator_role: 'operator' });
    expect(await signIn('Гость', 'viewer')).toMatchObject({ operator_role: 'viewer' });
    expect(await db.select(`SELECT * FROM role_pins`)).toEqual([]);
  });

  it('the first administrator sign-in sets the administrator PIN; only its hash is stored', async () => {
    const started = await signIn('Капитан', 'admin', '4826');
    expect(started).toMatchObject({ operator_name: 'Капитан', operator_role: 'admin' });

    const rows = await db.select<Record<string, unknown>>(`SELECT * FROM role_pins`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ person_name: 'Капитан', role: 'admin', iterations: 1_000, failed_attempts: 0 });
    expect(JSON.stringify(rows)).not.toContain('4826');
  });

  it('the first administrator PIN must be 4–8 digits; a refused one writes neither the PIN nor the session', async () => {
    for (const bad of ['', '123', '123456789', '12a4']) {
      const e = await rejection(signIn('Капитан', 'admin', bad));
      expect(e.code).toBe(bad === '' ? 'pin.required' : 'pin.format');
    }
    expect(await db.select(`SELECT * FROM role_pins`)).toEqual([]);
    expect(await db.select(`SELECT * FROM app_session`)).toEqual([]);
  });

  it('once an administrator PIN exists, a sign-in as administrator needs the right PIN', async () => {
    await signIn('Капитан', 'admin', '4826');

    expect((await rejection(signIn('Капитан', 'admin'))).code).toBe('pin.required');
    const wrong = await rejection(signIn('Капитан', 'admin', '0000'));
    expect(wrong.code).toBe('pin.wrong');
    expect(wrong.params).toEqual({ attempts_left: PIN_MAX_ATTEMPTS - 1 });
    // Another name does not inherit the first administrator's PIN, nor set its own.
    expect((await rejection(signIn('Чужой', 'admin', '4826'))).code).toBe('pin.not_set');

    expect(await signIn('Капитан', 'admin', '4826')).toMatchObject({ operator_role: 'admin' });
  });

  it('a supervisor without a PIN cannot sign in as supervisor', async () => {
    const e = await rejection(signIn('Петров', 'supervisor', '1111'));
    expect(e.code).toBe('pin.not_set');
    expect(e.params).toEqual({ name: 'Петров', role: 'supervisor' });
    expect(await db.select(`SELECT * FROM app_session`)).toEqual([]);
  });

  it('a refused supervisor sign-in leaves the previous session row as it was', async () => {
    await signIn('Анна', 'operator');
    await rejection(signIn('Анна', 'supervisor', '1111'));
    expect(await db.select(`SELECT operator_name, operator_role FROM app_session`)).toEqual([
      { operator_name: 'Анна', operator_role: 'operator' },
    ]);
  });

  it('five wrong PINs lock the name and role for 60 s, also for the right PIN; the lock survives a restart', async () => {
    await signIn('Капитан', 'admin', '4826');
    for (let left = PIN_MAX_ATTEMPTS - 1; left >= 1; left--) {
      expect((await rejection(signIn('Капитан', 'admin', '9999'))).params).toEqual({ attempts_left: left });
    }
    const locked = await rejection(signIn('Капитан', 'admin', '9999'));
    expect(locked.code).toBe('pin.locked');
    expect(locked.params).toEqual({ seconds: PIN_LOCKOUT_SECONDS });

    clock = new Date(clock.getTime() + 30_000);
    const stillLocked = await rejection(signIn('Капитан', 'admin', '4826'));
    expect(stillLocked.code).toBe('pin.locked');
    expect(stillLocked.params).toEqual({ seconds: 30 });

    clock = new Date(clock.getTime() + 30_000);
    expect(await signIn('Капитан', 'admin', '4826')).toMatchObject({ operator_role: 'admin' });
    // A success clears the counter: the next wrong PIN starts from the full count again.
    expect((await rejection(signIn('Капитан', 'admin', '9999'))).params).toEqual({ attempts_left: PIN_MAX_ATTEMPTS - 1 });
  });

  it('wrong attempts and the lockout write no audit row; setting a PIN is audited without salt or hash', async () => {
    await signIn('Капитан', 'admin', '4826');
    for (let i = 0; i < PIN_MAX_ATTEMPTS; i++) await rejection(signIn('Капитан', 'admin', '9999'));

    const rows = await db.select<{ action: string; old_value: string | null; new_value: string | null; user_id: string; user_role: string }>(
      `SELECT action, old_value, new_value, user_id, user_role FROM audit_log WHERE entity_type = 'role_pins' ORDER BY id`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'insert', old_value: null, user_id: 'Капитан', user_role: 'admin' });
    expect(JSON.parse(rows[0]!.new_value!)).toEqual({ id: expect.any(String), person_name: 'Капитан', role: 'admin' });
    const [pin] = await db.select<{ salt: string; hash: string }>(`SELECT salt, hash FROM role_pins`);
    const everything = JSON.stringify(await db.select(`SELECT * FROM audit_log`));
    expect(everything).not.toContain(pin!.hash);
    expect(everything).not.toContain(pin!.salt);
    expect(everything).not.toContain('4826');
  });
});

describe('RolePinService — the administrator manages PINs', () => {
  let db: NodeDb;
  const pins = () => new RolePinService(db, FAST);
  const signIn = (name: string, role: OperatorRole, pin?: string) =>
    new SessionService(db, FAST).start({ operator_name: name, operator_role: role, pin });

  beforeEach(async () => {
    db = await openTestDb({ session: null });
    await signIn('Капитан', 'admin', '4826');
  });

  afterEach(() => {
    db.close();
  });

  it('an administrator sets a supervisor PIN; the supervisor signs in with it', async () => {
    await pins().set('Петров', 'supervisor', '1357');
    expect(await pins().list()).toEqual([
      { person_name: 'Капитан', role: 'admin', updated_at: expect.any(String) },
      { person_name: 'Петров', role: 'supervisor', updated_at: expect.any(String) },
    ]);
    expect(await signIn('Петров', 'supervisor', '1357')).toMatchObject({ operator_role: 'supervisor' });
  });

  it('a reset replaces the PIN and clears a lockout; the old PIN stops working', async () => {
    await pins().set('Петров', 'supervisor', '1357');
    for (let i = 0; i < PIN_MAX_ATTEMPTS; i++) await rejection(signIn('Петров', 'supervisor', '0000'));
    await signIn('Капитан', 'admin', '4826');
    await pins().set('Петров', 'supervisor', '8642');

    expect((await rejection(signIn('Петров', 'supervisor', '1357'))).code).toBe('pin.wrong');
    expect(await signIn('Петров', 'supervisor', '8642')).toMatchObject({ operator_role: 'supervisor' });
    const audit = await db.select<{ action: string; user_id: string }>(
      `SELECT action, user_id FROM audit_log WHERE entity_type = 'role_pins' ORDER BY id`,
    );
    expect(audit).toEqual([
      { action: 'insert', user_id: 'Капитан' },
      { action: 'insert', user_id: 'Капитан' },
      { action: 'update', user_id: 'Капитан' },
    ]);
  });

  it('a supervisor, an operator or an unverified administrator row cannot manage PINs', async () => {
    await pins().set('Петров', 'supervisor', '1357');
    await signIn('Петров', 'supervisor', '1357');
    expect((await rejection(pins().set('Петров', 'admin', '1111'))).code).toBe('pin.admin_required');
    expect((await rejection(pins().list())).code).toBe('pin.admin_required');

    await signIn('Анна', 'operator');
    expect((await rejection(pins().set('Анна', 'supervisor', '1111'))).code).toBe('pin.admin_required');

    await db.execute(`UPDATE app_session SET operator_name = 'Капитан', operator_role = 'admin' WHERE id = 1`);
    expect((await rejection(pins().set('Анна', 'admin', '1111'))).code).toBe('pin.admin_required');
  });

  it('a PIN is set only for supervisor and admin, with a name and 4–8 digits', async () => {
    expect((await rejection(pins().set('Анна', 'operator', '1111'))).code).toBe('pin.role_invalid');
    expect((await rejection(pins().set('  ', 'supervisor', '1111'))).code).toBe('pin.name_required');
    expect((await rejection(pins().set('Анна', 'supervisor', '11'))).code).toBe('pin.format');
  });

  it('a removed PIN signs nobody in; the last administrator PIN cannot be removed', async () => {
    await pins().set('Петров', 'supervisor', '1357');
    await pins().remove('Петров', 'supervisor');
    expect((await rejection(signIn('Петров', 'supervisor', '1357'))).code).toBe('pin.not_set');

    await signIn('Капитан', 'admin', '4826');
    expect((await rejection(pins().remove('Капитан', 'admin'))).code).toBe('pin.last_admin');
    await pins().set('Старпом', 'admin', '2222');
    await pins().remove('Капитан', 'admin');
    expect((await rejection(signIn('Капитан', 'admin', '4826'))).code).toBe('pin.not_set');
  });
});

describe('the service layer trusts a PIN role only after the PIN check of this run', () => {
  let db: NodeDb;
  let voyageId: string;
  let dir: string | null = null;

  beforeEach(async () => {
    db = await openTestDb({ session: null });
    await new SessionService(db, FAST).start({ operator_name: 'Капитан', operator_role: 'admin', pin: '4826' });
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] });
    const voyages = new VoyageService(db, NOOP_AUTO_BACKUP);
    voyageId = (await voyages.create({ vessel_id: seed.vesselId, voyage_no: 'NS-7' })).id;
    await voyages.close(voyageId);
  });

  afterEach(() => {
    db.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  const addSof = (target: NodeDb) =>
    new SofService(target).create(
      { voyage_id: voyageId, event_date: '2026-12-01', time_from: '08:00', time_to: '09:00', category: 'other', description: 'late note' },
      { closed_voyage_reason: 'забыли записать' },
    );

  it('a verified administrator corrects the closed voyage', async () => {
    await expect(addSof(db)).resolves.toBeDefined();
  });

  it('a session row that claims supervisor without the PIN check is refused on a closed voyage and on any write', async () => {
    await db.execute(`UPDATE app_session SET operator_name = 'Самозванец', operator_role = 'supervisor' WHERE id = 1`);
    expect((await rejection(addSof(db))).code).toBe('pin.session_unverified');
    expect((await rejection(new ReferenceService(db).createCargo({ name: 'Barley' }))).code).toBe('pin.session_unverified');
  });

  it('the administrator row left by the previous run proves nothing in the next run until the PIN is entered again', async () => {
    dir = mkdtempSync(join(tmpdir(), 'va-pin-'));
    const file = join(dir, 'next-run.sqlite');
    await db.execute(`VACUUM INTO '${file}'`);
    const nextRun = new NodeDb(new BetterSqlite3(file));
    try {
      expect(await new SessionService(nextRun).current()).toMatchObject({ operator_name: 'Капитан', operator_role: 'admin' });
      expect((await rejection(addSof(nextRun))).code).toBe('pin.session_unverified');

      await new SessionService(nextRun, FAST).start({ operator_name: 'Капитан', operator_role: 'admin', pin: '4826' });
      await expect(addSof(nextRun)).resolves.toBeDefined();
    } finally {
      nextRun.close();
    }
  });
});
