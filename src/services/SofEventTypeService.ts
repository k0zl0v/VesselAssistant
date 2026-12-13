import type { Db, SqlValue } from './db';
import { AppError } from './errors';
import { assertCanWrite, requireReason, withReason } from './voyageGuard';

/**
 * A typical SOF event (FR-02): the category of an event and the description the form fills in.
 * `name` NULL is a built-in type whose label comes from i18n (`sof.category.<key>`); an operator's
 * own type, or a renamed built-in one, carries its name.
 */
export interface SofEventType {
  id: string;
  key: string;
  name: string | null;
  default_description: string | null;
  active: number;
  sort_order: number;
}

export type SofEventTypePatch = Partial<Pick<SofEventType, 'name' | 'default_description'>> & { active?: boolean };

/** The reference of typical SOF events, seeded by migration 0012 from `SOF_CATEGORIES`. */
export class SofEventTypeService {
  constructor(private readonly db: Db) {}

  /** Active types in the order of the form; `includeInactive` for the reference screen. */
  async list(opts: { includeInactive?: boolean } = {}): Promise<SofEventType[]> {
    return await this.db.select<SofEventType>(
      `SELECT * FROM sof_event_types ${opts.includeInactive ? '' : 'WHERE active = 1'} ORDER BY sort_order, key`,
    );
  }

  async get(id: string): Promise<SofEventType | null> {
    const [row] = await this.db.select<SofEventType>(`SELECT * FROM sof_event_types WHERE id = ?`, [id]);
    return row ?? null;
  }

  async create(input: { name: string; default_description?: string | null }): Promise<SofEventType> {
    const name = input.name.trim();
    if (!name) throw new AppError('reference.name_required');
    await assertCanWrite(this.db);
    const id = crypto.randomUUID();
    const [last] = await this.db.select<{ n: number | null }>(`SELECT MAX(sort_order) AS n FROM sof_event_types`);
    await this.db.execute(
      `INSERT INTO sof_event_types (id, key, name, default_description, active, sort_order) VALUES (?, ?, ?, ?, 1, ?)`,
      [id, `custom_${id.slice(0, 8)}`, name, input.default_description?.trim() || null, (last?.n ?? 0) + 1],
    );
    return (await this.get(id))!;
  }

  /** Renames, changes the description, switches off or back on; the reason goes into the audit log. */
  async update(id: string, patch: SofEventTypePatch, opts: { reason: string }): Promise<SofEventType> {
    const why = requireReason(opts.reason);
    const current = await this.get(id);
    if (!current) throw new AppError('reference.not_found', { id });
    const columns: Record<string, SqlValue> = {};
    if (patch.name !== undefined) {
      const name = patch.name?.trim() || null;
      // Only a built-in type may go back to its localised label; an own type needs a name.
      if (name === null && current.key.startsWith('custom_')) throw new AppError('reference.name_required');
      columns.name = name;
    }
    if (patch.default_description !== undefined) columns.default_description = patch.default_description?.trim() || null;
    if (patch.active !== undefined) columns.active = patch.active ? 1 : 0;
    await assertCanWrite(this.db);
    const names = Object.keys(columns);
    if (names.length > 0) {
      await this.db.executeBatch(
        withReason(why, [
          {
            sql: `UPDATE sof_event_types SET ${names.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
            params: [...Object.values(columns), id],
            expectRowsAffected: 1,
          },
        ]),
      );
    }
    return (await this.get(id))!;
  }

  /** Deletes a type no event uses; a used one is switched off instead (`sof_type.in_use`). */
  async remove(id: string, opts: { reason: string }): Promise<void> {
    const why = requireReason(opts.reason);
    const current = await this.get(id);
    if (!current) throw new AppError('reference.not_found', { id });
    const [used] = await this.db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM sof_events WHERE category = ?`, [current.key]);
    if ((used?.n ?? 0) > 0) throw new AppError('sof_type.in_use', { count: used!.n });
    await assertCanWrite(this.db);
    await this.db.executeBatch(
      withReason(why, [{ sql: `DELETE FROM sof_event_types WHERE id = ?`, params: [id], expectRowsAffected: 1 }]),
    );
  }
}
