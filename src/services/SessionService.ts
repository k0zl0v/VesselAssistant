import type { Db } from './db';
import { RolePinService, type RolePinOptions } from './RolePinService';
import { clearVerified, markVerified, ROLES_WITH_PIN } from './sessionTrust';

export type OperatorRole = 'operator' | 'supervisor' | 'admin' | 'viewer';

export interface OperatorSession {
  operator_name: string;
  operator_role: OperatorRole;
  started_at: string;
}

/** The roles that correct a closed voyage are exactly the roles that sign in with a PIN (ADR-0012). */
export const ROLES_CAN_EDIT_CLOSED: ReadonlySet<OperatorRole> = ROLES_WITH_PIN;

/** Roles that may look and export but never change data (NFR-10, «только просмотр»). */
export const ROLES_READ_ONLY: ReadonlySet<OperatorRole> = new Set(['viewer']);

const WRITE_SESSION = `INSERT OR REPLACE INTO app_session (id, operator_name, operator_role, override_reason, started_at)
       VALUES (1, ?, ?, NULL, datetime('now'))`;

/**
 * Who is at the console (FR-10). The single `app_session` row is read by the
 * audit triggers from migration 0003, so every mutation is stamped with it.
 * A supervisor or an administrator signs in with a PIN (ADR-0012); the services
 * trust such a row only after `start()` checked that PIN in this app run.
 */
export class SessionService {
  constructor(
    private readonly db: Db,
    private readonly pinOptions: RolePinOptions = {},
  ) {}

  /**
   * Replaces the session row; a stale `override_reason` from an interrupted guard is dropped.
   * A PIN role needs `pin`: the person's PIN, or — at the very first administrator sign-in,
   * when no administrator PIN exists yet — the PIN to set, written in the same batch as the row.
   */
  async start(input: { operator_name: string; operator_role: OperatorRole; pin?: string }): Promise<OperatorSession> {
    const { operator_name, operator_role } = input;
    clearVerified(this.db);
    if (!ROLES_WITH_PIN.has(operator_role)) {
      await this.db.execute(WRITE_SESSION, [operator_name, operator_role]);
      return (await this.current())!;
    }

    const pins = new RolePinService(this.db, this.pinOptions);
    const pin = input.pin ?? '';
    if (operator_role === 'admin' && !(await pins.hasAdminPin())) {
      const firstPin = await pins.firstAdminStatements(operator_name, pin);
      await this.db.executeBatch([{ sql: WRITE_SESSION, params: [operator_name, operator_role] }, ...firstPin]);
    } else {
      await pins.verify(operator_name, operator_role, pin);
      await this.db.execute(WRITE_SESSION, [operator_name, operator_role]);
    }
    markVerified(this.db, operator_name, operator_role);
    return (await this.current())!;
  }

  async current(): Promise<OperatorSession | null> {
    const rows = await this.db.select<OperatorSession>(
      `SELECT operator_name, operator_role, started_at FROM app_session WHERE id = 1`,
    );
    return rows[0] ?? null;
  }
}
