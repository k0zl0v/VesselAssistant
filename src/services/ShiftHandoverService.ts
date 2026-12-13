import type { Db, SqlValue } from './db';
import type { OperatorSession } from './SessionService';

/** One line of the handover summary: how many rows one operator added, changed or removed in one table. */
export interface HandoverGroup {
  user_id: string;
  entity_type: string;
  action: 'insert' | 'update' | 'delete';
  count: number;
}

export interface HandoverSummary {
  /** Start of the window, SQLite UTC `YYYY-MM-DD HH:MM:SS`; null → there is no previous watch to report. */
  since: string | null;
  groups: HandoverGroup[];
  total: number;
}

/**
 * Watch handover (PROJ-0021/04, Research/06 H-31, I-10): who signed in last and what the other
 * operators changed since this operator last worked. Reads `app_session` and `audit_log` only.
 *
 * The window: after this operator's own last audit row; an operator with no rows yet gets
 * everything since the previous session started, if that session was someone else's. Rows of
 * the operator himself and rows without an operator (written before any sign-in) are left out.
 */
export class ShiftHandoverService {
  constructor(private readonly db: Db) {}

  /** The session row as the previous launch left it — read before `SessionService.start` replaces it. */
  async lastSession(): Promise<OperatorSession | null> {
    const rows = await this.db.select<OperatorSession>(
      `SELECT operator_name, operator_role, started_at FROM app_session WHERE id = 1`,
    );
    return rows[0] ?? null;
  }

  /** Names that signed audit rows, the latest first, with the last session's name on top. */
  async recentOperators(last: OperatorSession | null, limit = 5): Promise<string[]> {
    const rows = await this.db.select<{ user_id: string }>(
      `SELECT user_id FROM audit_log WHERE user_id IS NOT NULL AND trim(user_id) <> ''
        GROUP BY user_id ORDER BY MAX(id) DESC LIMIT ?`,
      [limit],
    );
    const names = rows.map((r) => r.user_id).filter((n) => n !== last?.operator_name);
    return (last ? [last.operator_name, ...names] : names).slice(0, limit);
  }

  async summaryFor(operator_name: string, previous: OperatorSession | null): Promise<HandoverSummary> {
    const own = await this.db.select<{ id: number | null; created_at: string | null }>(
      `SELECT MAX(id) AS id, MAX(created_at) AS created_at FROM audit_log WHERE user_id = ?`,
      [operator_name],
    );
    let where: string;
    let params: SqlValue[];
    let since: string | null;
    if (own[0]?.id != null) {
      where = 'id > ?';
      params = [own[0].id];
      since = own[0].created_at;
    } else if (previous && previous.operator_name !== operator_name) {
      where = 'created_at >= ?';
      params = [previous.started_at];
      since = previous.started_at;
    } else {
      return { since: null, groups: [], total: 0 };
    }
    const groups = await this.db.select<HandoverGroup>(
      `SELECT user_id, entity_type, action, COUNT(*) AS count
         FROM audit_log
        WHERE ${where} AND user_id IS NOT NULL AND user_id <> ?
        GROUP BY user_id, entity_type, action
        ORDER BY MAX(id) DESC, entity_type, action`,
      [...params, operator_name],
    );
    return { since, groups, total: groups.reduce((s, g) => s + g.count, 0) };
  }
}
