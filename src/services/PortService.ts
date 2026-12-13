import { isValidTimeZone } from '../calc/timeZone';
import type { Db, SqlValue } from './db';
import { AppError } from './errors';
import { listPorts, type Port } from './VoyageOverview';
import { assertCanEditShared, assertCanWrite, requireReason, withReason } from './voyageGuard';

export type { Port };

export type PortPatch = Partial<Pick<Port, 'name' | 'code' | 'time_zone'>>;

/** The zone of this computer — the default of a new port (NFR-13). */
export function machineTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function zoneOrThrow(zone: string): string {
  const z = zone.trim();
  if (!isValidTimeZone(z)) throw new AppError('port.time_zone_invalid', { zone });
  return z;
}

/**
 * Ports reference (FR-02): the loading and discharging ports of a voyage, each with the IANA zone
 * its local times are kept in (NFR-13). Edits carry a reason; a port a closed voyage uses is edited
 * only by a role that may correct a closed voyage.
 */
export class PortService {
  constructor(private readonly db: Db) {}

  async list(): Promise<Port[]> {
    return await listPorts(this.db);
  }

  async get(id: string): Promise<Port | null> {
    const [row] = await this.db.select<Port>(`SELECT id, name, code, time_zone, active FROM ports WHERE id = ?`, [id]);
    return row ?? null;
  }

  async create(input: { name: string; code?: string | null; time_zone?: string | null }): Promise<Port> {
    const name = input.name.trim();
    if (!name) throw new AppError('port.name_required');
    const code = input.code?.trim().toUpperCase() || null;
    const zone = zoneOrThrow(input.time_zone?.trim() || machineTimeZone());
    await assertCanWrite(this.db);
    const id = crypto.randomUUID();
    await this.db.execute(`INSERT INTO ports (id, name, code, time_zone) VALUES (?, ?, ?, ?)`, [id, name, code, zone]);
    return (await this.get(id))!;
  }

  async update(id: string, patch: PortPatch, opts: { reason: string }): Promise<Port> {
    const why = requireReason(opts.reason);
    if (patch.name !== undefined && !patch.name.trim()) throw new AppError('reference.name_required');
    const columns: Record<string, SqlValue> = {};
    if (patch.name !== undefined) columns.name = patch.name.trim();
    if (patch.code !== undefined) columns.code = patch.code?.trim().toUpperCase() || null;
    if (patch.time_zone !== undefined) columns.time_zone = patch.time_zone === null ? null : zoneOrThrow(patch.time_zone);
    if (!(await this.get(id))) throw new AppError('reference.not_found', { id });
    const [closed] = await this.db.select<{ voyage_no: string }>(
      `SELECT voyage_no FROM voyages WHERE status = 'closed' AND (loading_port_id = ? OR discharging_port_id = ?) LIMIT 1`,
      [id, id],
    );
    await assertCanEditShared(this.db, closed?.voyage_no ?? null);
    const names = Object.keys(columns);
    if (names.length > 0) {
      await this.db.executeBatch(
        withReason(why, [
          {
            sql: `UPDATE ports SET ${names.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
            params: [...Object.values(columns), id],
            expectRowsAffected: 1,
          },
        ]),
      );
    }
    return (await this.get(id))!;
  }
}
