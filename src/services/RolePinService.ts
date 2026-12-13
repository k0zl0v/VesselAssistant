import type { BatchStatement, Db } from './db';
import { AppError } from './errors';
import { hashPin, PIN_ITERATIONS, PIN_PATTERN, pinMatches } from './pinHash';
import type { OperatorRole } from './SessionService';
import { isVerified, ROLES_WITH_PIN } from './sessionTrust';

/** Wrong PINs in a row before the person and role are locked out. */
export const PIN_MAX_ATTEMPTS = 5;
/** How long the lockout lasts. */
export const PIN_LOCKOUT_SECONDS = 60;

export interface PinEntry {
  person_name: string;
  role: OperatorRole;
  updated_at: string;
}

interface PinRow {
  id: string;
  salt: string;
  hash: string;
  iterations: number;
  failed_attempts: number;
  locked_until: string | null;
}

export interface RolePinOptions {
  /** The clock of the lockout; tests pass a fixed one. */
  now?: () => Date;
  /** PBKDF2 iterations of a new hash; a stored hash keeps its own. */
  iterations?: number;
}

/**
 * Local PINs of the supervisor and administrator roles (ADR-0012), one per person name and role.
 * The first administrator PIN is set at the first administrator sign-in; after that only a
 * verified administrator sets, resets or removes PINs. Five wrong PINs lock the name and role
 * for 60 seconds; the counter lives in the database, so restarting the app does not reset it.
 */
export class RolePinService {
  private readonly now: () => Date;
  private readonly iterations: number;

  constructor(
    private readonly db: Db,
    opts: RolePinOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.iterations = opts.iterations ?? PIN_ITERATIONS;
  }

  async hasAdminPin(): Promise<boolean> {
    const rows = await this.db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM role_pins WHERE role = 'admin'`);
    return (rows[0]?.n ?? 0) > 0;
  }

  /** Names and roles with a PIN, for the administrator's panel; never the hash. */
  async list(): Promise<PinEntry[]> {
    await this.assertVerifiedAdmin();
    return this.db.select<PinEntry>(
      `SELECT person_name, role, updated_at FROM role_pins ORDER BY role, person_name`,
    );
  }

  /**
   * Throws unless `pin` is the PIN of `name` in `role`: `pin.required`, `pin.format`,
   * `pin.not_set`, `pin.locked` (also for the right PIN while locked) or `pin.wrong`.
   */
  async verify(name: string, role: OperatorRole, pin: string): Promise<void> {
    assertPinFormat(pin);
    const [row] = await this.db.select<PinRow>(
      `SELECT id, salt, hash, iterations, failed_attempts, locked_until FROM role_pins
        WHERE person_name = ? AND role = ?`,
      [name, role],
    );
    if (!row) throw new AppError('pin.not_set', { name, role });

    const now = this.now();
    if (row.locked_until !== null) {
      const left = Math.ceil((Date.parse(row.locked_until) - now.getTime()) / 1000);
      if (left > 0) throw new AppError('pin.locked', { seconds: left });
    }

    if (await pinMatches(pin, row)) {
      if (row.failed_attempts > 0 || row.locked_until !== null) {
        await this.db.execute(`UPDATE role_pins SET failed_attempts = 0, locked_until = NULL WHERE id = ?`, [row.id]);
      }
      return;
    }

    const attempts = row.failed_attempts + 1;
    if (attempts >= PIN_MAX_ATTEMPTS) {
      const until = new Date(now.getTime() + PIN_LOCKOUT_SECONDS * 1000).toISOString();
      await this.db.execute(`UPDATE role_pins SET failed_attempts = 0, locked_until = ? WHERE id = ?`, [until, row.id]);
      throw new AppError('pin.locked', { seconds: PIN_LOCKOUT_SECONDS });
    }
    await this.db.execute(`UPDATE role_pins SET failed_attempts = ?, locked_until = NULL WHERE id = ?`, [attempts, row.id]);
    throw new AppError('pin.wrong', { attempts_left: PIN_MAX_ATTEMPTS - attempts });
  }

  /** The insert of the first administrator PIN, to run in the batch that writes the session row. */
  async firstAdminStatements(name: string, pin: string): Promise<BatchStatement[]> {
    assertPinFormat(pin);
    if (await this.hasAdminPin()) throw new AppError('pin.admin_required');
    return [await this.upsertStatement(name, 'admin', pin)];
  }

  /** Sets or resets the PIN of a supervisor or an administrator; a verified administrator only. */
  async set(name: string, role: OperatorRole, pin: string): Promise<void> {
    await this.assertVerifiedAdmin();
    const person = name.trim();
    if (!person) throw new AppError('pin.name_required');
    if (!ROLES_WITH_PIN.has(role)) throw new AppError('pin.role_invalid', { role });
    assertPinFormat(pin);
    const statement = await this.upsertStatement(person, role, pin);
    await this.db.execute(statement.sql, statement.params);
  }

  /** Removes a PIN; the last administrator PIN stays, or nobody could manage PINs any more. */
  async remove(name: string, role: OperatorRole): Promise<void> {
    await this.assertVerifiedAdmin();
    if (role === 'admin') {
      const others = await this.db.select<{ n: number }>(
        `SELECT COUNT(*) AS n FROM role_pins WHERE role = 'admin' AND person_name <> ?`,
        [name],
      );
      if ((others[0]?.n ?? 0) === 0) throw new AppError('pin.last_admin');
    }
    await this.db.execute(`DELETE FROM role_pins WHERE person_name = ? AND role = ?`, [name, role]);
  }

  private async upsertStatement(name: string, role: OperatorRole, pin: string): Promise<BatchStatement> {
    const h = await hashPin(pin, this.iterations);
    return {
      sql: `INSERT INTO role_pins (id, person_name, role, salt, hash, iterations)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (person_name, role) DO UPDATE SET
              salt = excluded.salt, hash = excluded.hash, iterations = excluded.iterations,
              failed_attempts = 0, locked_until = NULL, updated_at = datetime('now')`,
      params: [crypto.randomUUID(), name, role, h.salt, h.hash, h.iterations],
    };
  }

  private async assertVerifiedAdmin(): Promise<void> {
    const [session] = await this.db.select<{ operator_name: string; operator_role: OperatorRole }>(
      `SELECT operator_name, operator_role FROM app_session WHERE id = 1`,
    );
    if (!session || session.operator_role !== 'admin' || !isVerified(this.db, session)) {
      throw new AppError('pin.admin_required');
    }
  }
}

function assertPinFormat(pin: string): void {
  if (pin === '') throw new AppError('pin.required');
  if (!PIN_PATTERN.test(pin)) throw new AppError('pin.format');
}
