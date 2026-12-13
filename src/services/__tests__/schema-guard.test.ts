import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeError } from '../../i18n/errors';
import { __resetForTests, setLang } from '../../i18n/index';
import { AppError } from '../errors';
import { assertSchemaKnown, type SchemaCheck } from '../schemaGuard';

vi.mock('../../errorReporting', () => ({ reportError: vi.fn(async () => undefined) }));

// S-24 (PROJ-0021/09, ADR-0017): an older build that finds a database migrated by a newer one
// refuses to open it with a translated message; the database is not migrated, written or copied.

function refusal(check: SchemaCheck): AppError {
  try {
    assertSchemaKnown(check);
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('assertSchemaKnown accepted the check');
}

describe('schema guard: an older build does not open a newer database (S-24)', () => {
  afterEach(() => __resetForTests());

  it('S-24: given a database at schema 18 and a build that knows 17, when it is opened, then it is refused with db.schema_newer naming both versions', () => {
    const e = refusal({ state: 'newer', applied: 18, known: 17 });
    expect(e.code).toBe('db.schema_newer');
    expect(e.params).toEqual({ db_version: 18, app_version: 17 });
  });

  it('S-24: given the refusal, when it is shown, then the text says that a newer version wrote the database and that nothing was changed, in Russian and in English', () => {
    const e = refusal({ state: 'newer', applied: 18, known: 17 });
    setLang('ru');
    const ru = describeError(e);
    expect(ru).toContain('более новая версия');
    expect(ru).toContain('18');
    expect(ru).toContain('17');
    expect(ru).toContain('не изменена');
    setLang('en');
    const en = describeError(e);
    expect(en).toContain('newer version');
    expect(en).toContain('18');
    expect(en).toContain('17');
    expect(en).toContain('not changed');
  });

  it.each<SchemaCheck>([
    { state: 'known', applied: 17, known: 17 },
    { state: 'known', applied: 5, known: 17 },
    { state: 'missing', applied: 0, known: 17 },
  ])('given a database the build knows ($state, schema $applied of $known), when it is opened, then it opens', (check) => {
    expect(() => assertSchemaKnown(check)).not.toThrow();
  });
});
