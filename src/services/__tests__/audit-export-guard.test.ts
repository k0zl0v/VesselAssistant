import { describe, expect, it } from 'vitest';
import { DocumentEngine } from '../DocumentEngine';
import type { Db } from '../db';
import { AppError } from '../errors';
import { openTestDb } from './helpers';

/**
 * FR-10 audit export: the whole trail or a refusal, never a silent cut. An Excel sheet holds
 * 1 048 576 rows and the export spends 4 on its header, so 1 048 572 entries is the most it writes.
 */
const MAX_ENTRIES = 1_048_576 - 4;
const PAST_THE_GUARD = new Error('past the row guard');

/** A Db whose audit trail has `n` entries; reading any entry throws, so nothing is really written. */
function trailOf(n: number): Db {
  const entry = new Proxy({}, { get: () => { throw PAST_THE_GUARD; } });
  return {
    select: async (sql: string) =>
      (sql.includes('JOIN vessels') ? [{ voyage_no: 'NS-07', vessel_name: 'NORD STAR' }] : new Array(n).fill(entry)) as never,
  } as unknown as Db;
}

describe('audit export row guard', () => {
  it('given a trail one row past what a sheet holds, when exported, then it is refused with the count and the limit', async () => {
    const err = await new DocumentEngine(trailOf(MAX_ENTRIES + 1)).generateAuditLog('voy-1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('export.too_many_rows');
    expect((err as AppError).params).toEqual({ rows: MAX_ENTRIES + 1, max: MAX_ENTRIES });
  });

  it('given a trail of exactly what a sheet holds, when exported, then the guard lets it through to the rows', async () => {
    await expect(new DocumentEngine(trailOf(MAX_ENTRIES)).generateAuditLog('voy-1')).rejects.toBe(PAST_THE_GUARD);
  });

  it('given an unknown voyage, when its audit trail is exported, then it is refused as voyage.not_found with the id', async () => {
    const db = await openTestDb();
    const err = await new DocumentEngine(db).generateAuditLog('no-such-voyage').catch((e: unknown) => e);
    expect((err as AppError).code).toBe('voyage.not_found');
    expect((err as AppError).params).toEqual({ voyage_id: 'no-such-voyage' });
    db.close();
  });
});
