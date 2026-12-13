import type { Db } from './db';
import type { OperatorRole } from './SessionService';

/** Roles whose sign-in needs a PIN (owner decision 13.12.2026, ADR-0012). */
export const ROLES_WITH_PIN: ReadonlySet<OperatorRole> = new Set(['supervisor', 'admin']);

interface Elevation {
  name: string;
  role: OperatorRole;
}

/**
 * Who passed the PIN check in this app run, per database. It lives in memory only: the
 * `app_session` row persists across runs and anybody can write it, so the row alone never proves
 * a supervisor or administrator. A new run starts with nobody verified.
 */
const verified = new WeakMap<Db, Elevation>();

export function markVerified(db: Db, name: string, role: OperatorRole): void {
  verified.set(db, { name, role });
}

export function clearVerified(db: Db): void {
  verified.delete(db);
}

/** True when the session claims a PIN role and that very name and role passed the PIN check in this run. */
export function isVerified(db: Db, session: { operator_name: string; operator_role: OperatorRole }): boolean {
  const v = verified.get(db);
  return v !== undefined && v.name === session.operator_name && v.role === session.operator_role;
}
