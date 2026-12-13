import type { BatchStatement, Db } from './db';
import { AppError } from './errors';
import { ROLES_CAN_EDIT_CLOSED, ROLES_READ_ONLY, SessionService, type OperatorSession } from './SessionService';
import { isVerified, ROLES_WITH_PIN } from './sessionTrust';
import type { VoyageStatus } from './types';

export interface MutationOptions {
  /** Required to change a closed voyage; the audit triggers store it in `audit_log.reason`. */
  closed_voyage_reason?: string;
}

/**
 * A supervisor or administrator row that did not pass the PIN check in this app run proves
 * nothing (ADR-0012): anybody can write `app_session`, and the row outlives the run.
 */
function assertVerifiedIfPinRole(db: Db, session: OperatorSession): void {
  if (ROLES_WITH_PIN.has(session.operator_role) && !isVerified(db, session)) {
    throw new AppError('pin.session_unverified', { role: session.operator_role });
  }
}

/**
 * Rejects a mutation when the session role is read-only, or a PIN role not verified in this run.
 * Every mutating service method runs it, directly or through `withVoyageGuard`; no session at
 * all (seeds, migrations) is not a role.
 */
export async function assertCanWrite(db: Db): Promise<void> {
  const session = await new SessionService(db).current();
  if (!session) return;
  if (ROLES_READ_ONLY.has(session.operator_role)) throw new AppError('role.read_only');
  assertVerifiedIfPinRole(db, session);
}

/**
 * Runs `fn` only if the voyage is open, or closed and the session role may edit it with a reason.
 * `fn` gets the database to write through. On a closed voyage it is a view of `db` whose every write
 * runs as one batch wrapped by `withReason`: the reason is set and cleared inside the same transaction
 * as the write, so it can neither stamp a concurrent mutation of another voyage nor outlive an
 * interrupted run (P2-10). Reads go to `db` unchanged.
 */
export async function withVoyageGuard<T>(
  db: Db,
  voyage_id: string,
  opts: MutationOptions | undefined,
  fn: (db: Db) => Promise<T>,
): Promise<T> {
  const [voyage] = await db.select<{ status: VoyageStatus; voyage_no: string }>(
    `SELECT status, voyage_no FROM voyages WHERE id = ?`,
    [voyage_id],
  );
  if (!voyage) throw new AppError('voyage.not_found', { voyage_id });
  if (voyage.status === 'open') {
    await assertCanWrite(db);
    return await fn(db);
  }

  const session = await new SessionService(db).current();
  if (!session || !ROLES_CAN_EDIT_CLOSED.has(session.operator_role)) {
    throw new AppError('voyage.closed', { voyage_no: voyage.voyage_no });
  }
  assertVerifiedIfPinRole(db, session);
  const reason = opts?.closed_voyage_reason?.trim();
  if (!reason) throw new AppError('voyage.closed_reason_required');
  return await fn(withReasonDb(db, reason));
}

/** `db` whose writes each carry `reason` inside their own batch (`withReason`). */
export function withReasonDb(db: Db, reason: string): Db {
  return {
    select: (sql, params) => db.select(sql, params),
    execute: async (sql, params = []) => {
      await db.executeBatch(withReason(reason, [{ sql, params }]));
    },
    executeBatch: async (batch) => {
      const affected = await db.executeBatch(withReason(reason, batch));
      return affected.slice(1, -1);
    },
    transaction: (inner) => db.transaction(inner),
  };
}

/** The trimmed reason of a correction or a storno; a blank one → `correction.reason_required`. */
export function requireReason(reason: string | null | undefined): string {
  const trimmed = reason?.trim();
  if (!trimmed) throw new AppError('correction.reason_required');
  return trimmed;
}

/**
 * Wraps the statements of a correction so the audit triggers stamp `reason` on every row they
 * write: the reason is set on `app_session` and cleared again inside the same batch — one
 * connection, one transaction, so it can neither leak into a later mutation nor be lost.
 */
export function withReason(reason: string, statements: BatchStatement[]): BatchStatement[] {
  return [
    { sql: `UPDATE app_session SET override_reason = ? WHERE id = 1`, params: [reason] },
    ...statements,
    { sql: `UPDATE app_session SET override_reason = NULL WHERE id = 1`, params: [] },
  ];
}

/**
 * Shared reference data (a vessel, a hold, a cargo, a crane) feeds the documents of every voyage
 * that uses it. When one of those voyages is closed, only a role that may correct a closed voyage
 * edits it; otherwise the usual write check applies.
 */
export async function assertCanEditShared(db: Db, closedVoyageNo: string | null): Promise<void> {
  await assertCanWrite(db);
  if (closedVoyageNo === null) return;
  const session = await new SessionService(db).current();
  if (!session || !ROLES_CAN_EDIT_CLOSED.has(session.operator_role)) {
    throw new AppError('reference.used_by_closed', { voyage_no: closedVoyageNo });
  }
  assertVerifiedIfPinRole(db, session);
}
