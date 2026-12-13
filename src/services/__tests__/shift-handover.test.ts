import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeDb } from '../db-node';
import { SessionService } from '../SessionService';
import { ShiftHandoverService } from '../ShiftHandoverService';
import { openTestDb } from './helpers';

describe('ShiftHandoverService (PROJ-0021/04, watch handover from audit_log)', () => {
  let db: NodeDb;
  let sessions: SessionService;
  let handover: ShiftHandoverService;

  beforeEach(async () => {
    db = await openTestDb({ session: null });
    sessions = new SessionService(db);
    handover = new ShiftHandoverService(db);
  });

  afterEach(() => db.close());

  async function watch(name: string, write: () => Promise<void>): Promise<void> {
    await sessions.start({ operator_name: name, operator_role: 'operator' });
    await write();
  }

  it('counts what the others changed after my own last row, by operator, table and action', async () => {
    await watch('Ivan', () => db.execute(`INSERT INTO vessels (id, name) VALUES ('v1', 'A')`));
    await watch('Olga', async () => {
      await db.execute(`INSERT INTO cargoes (id, name) VALUES ('c1', 'SFM')`);
      await db.execute(`UPDATE vessels SET name = 'B' WHERE id = 'v1'`);
    });
    await watch('Petr', () => db.execute(`INSERT INTO cargoes (id, name) VALUES ('c2', 'WHEAT')`));

    const last = await handover.lastSession();
    expect(last?.operator_name).toBe('Petr');
    const summary = await handover.summaryFor('Ivan', last);
    expect(summary.total).toBe(3);
    expect(summary.groups).toEqual([
      { user_id: 'Petr', entity_type: 'cargoes', action: 'insert', count: 1 },
      { user_id: 'Olga', entity_type: 'vessels', action: 'update', count: 1 },
      { user_id: 'Olga', entity_type: 'cargoes', action: 'insert', count: 1 },
    ]);
  });

  it('my own rows and rows written before any sign-in are not part of the handover', async () => {
    await db.execute(`INSERT INTO vessels (id, name) VALUES ('v0', 'SEEDED')`);
    await watch('Olga', () => db.execute(`INSERT INTO cargoes (id, name) VALUES ('c1', 'SFM')`));
    const summary = await handover.summaryFor('Ivan', await handover.lastSession());
    expect(summary.groups).toEqual([{ user_id: 'Olga', entity_type: 'cargoes', action: 'insert', count: 1 }]);
    expect(await handover.summaryFor('Olga', await handover.lastSession())).toMatchObject({ groups: [], total: 0 });
    // A first sign-in right after one's own session: no previous watch of someone else.
    const fresh = await openTestDb({ session: null });
    const first = new ShiftHandoverService(fresh);
    expect(await first.summaryFor('Ivan', null)).toEqual({ since: null, groups: [], total: 0 });
    fresh.close();
  });

  it('recent operators: the last session first, then the latest signers, without duplicates', async () => {
    await watch('Ivan', () => db.execute(`INSERT INTO vessels (id, name) VALUES ('v1', 'A')`));
    await watch('Olga', () => db.execute(`INSERT INTO cargoes (id, name) VALUES ('c1', 'SFM')`));
    await sessions.start({ operator_name: 'Ivan', operator_role: 'viewer' });
    expect(await handover.recentOperators(await handover.lastSession())).toEqual(['Ivan', 'Olga']);
  });
});
