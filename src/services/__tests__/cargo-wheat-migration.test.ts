import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeDb } from '../db-node';
import { openTestDb } from './helpers';

const MIGRATION = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../../../src-tauri/migrations/0012_cargo_wheat_flag.sql'),
  'utf8',
);

describe('0012: the wheat flag of a cargo (FR-19, PROJ-0021/04)', () => {
  let db: NodeDb;

  beforeEach(async () => {
    db = await openTestDb({ through: 11 });
    for (const [id, name] of [
      ['c1', 'WHEAT'],
      ['c2', 'Milling Wheat 12.5'],
      ['c3', 'ПШЕНИЦА'],
      ['c4', 'Пшеница 3 кл.'],
      ['c5', 'пшеница'],
      ['c6', 'SFM'],
      ['c7', 'CORN'],
    ]) {
      await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, ?)`, [id!, name!]);
    }
  });

  afterEach(() => db.close());

  it('flags every cargo whose name says wheat, in English or Russian, and nothing else', async () => {
    await db.execute(MIGRATION);
    const rows = await db.select<{ id: string; is_wheat: number }>(`SELECT id, is_wheat FROM cargoes ORDER BY id`);
    expect(rows).toEqual([
      { id: 'c1', is_wheat: 1 },
      { id: 'c2', is_wheat: 1 },
      { id: 'c3', is_wheat: 1 },
      { id: 'c4', is_wheat: 1 },
      { id: 'c5', is_wheat: 1 },
      { id: 'c6', is_wheat: 0 },
      { id: 'c7', is_wheat: 0 },
    ]);
  });

  it('the back-fill writes no audit rows; later edits audit the flag', async () => {
    const before = await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log`);
    await db.execute(MIGRATION);
    expect(await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log`)).toEqual(before);

    await db.execute(`UPDATE cargoes SET is_wheat = 1 WHERE id = 'c7'`);
    const [row] = await db.select<{ old_value: string; new_value: string }>(
      `SELECT old_value, new_value FROM audit_log WHERE entity_type = 'cargoes' AND entity_id = 'c7' AND action = 'update'`,
    );
    expect(JSON.parse(row!.old_value).is_wheat).toBe(0);
    expect(JSON.parse(row!.new_value).is_wheat).toBe(1);
  });

  it('the flag is 0 or 1 only', async () => {
    await db.execute(MIGRATION);
    await expect(db.execute(`UPDATE cargoes SET is_wheat = 2 WHERE id = 'c6'`)).rejects.toThrow(/CHECK/);
  });
});
