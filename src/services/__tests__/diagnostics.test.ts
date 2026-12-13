import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupDirFor, dbUrlFor } from '../../appMode';
import type { NodeDb } from '../db-node';
import { diagnosticsFileName, formatSummary, integrityText, readDbFacts } from '../DiagnosticsService';
import { openTestDb } from './helpers';

describe('DiagnosticsService — what the About screen reports (PROJ-0021/08)', () => {
  let db: NodeDb;
  beforeEach(async () => {
    db = await openTestDb();
  });
  afterEach(() => db.close());

  it('reads the integrity check and the migration log of the database', async () => {
    // openTestDb applies the SQL files directly; the host's sqlx log is made by hand here.
    expect(await readDbFacts(db)).toEqual({ migration: null, migrationsApplied: 0, integrity: 'ok' });
    await db.execute(`CREATE TABLE _sqlx_migrations (version INTEGER PRIMARY KEY, success BOOLEAN NOT NULL)`);
    await db.execute(`INSERT INTO _sqlx_migrations VALUES (1, 1), (2, 1), (3, 0)`);
    expect(await readDbFacts(db)).toEqual({ migration: 2, migrationsApplied: 2, integrity: 'ok' });
  });

  it('formats the summary and the archive name', () => {
    const at = new Date('2026-12-13T16:42:33.120Z');
    const text = formatSummary({
      version: '0.2.0',
      commit: null,
      mode: 'demo',
      os: 'windows',
      arch: 'x86_64',
      identifier: 'io.github.k0zl0v.vesselassistant',
      dbPath: 'C:\\Users\\t\\AppData\\Roaming\\io.github.k0zl0v.vesselassistant\\vessel_assistant_demo.db',
      backupsDir: 'B',
      logsDir: 'L',
      facts: { migration: 16, migrationsApplied: 16, integrity: 'ok' },
      at,
    });
    expect(text.split('\n')).toEqual([
      'VesselAssistant 0.2.0',
      'Platform: windows x86_64',
      'Identifier: io.github.k0zl0v.vesselassistant',
      'Database: demo sandbox — C:\\Users\\t\\AppData\\Roaming\\io.github.k0zl0v.vesselassistant\\vessel_assistant_demo.db',
      'Migrations: 16 applied, latest 16',
      'Integrity check: ok',
      'Backups: B',
      'Logs: L',
      'Collected: 2026-12-13T16:42:33.120Z',
      '',
    ]);
    expect(diagnosticsFileName('0.2.0', at)).toBe('vesselassistant-diagnostics-0.2.0-20261213T164233Z.zip');
  });

  it('given several integrity problems, when they are summarised, then they are joined by «; »; no answer is named', () => {
    expect(integrityText([{ integrity_check: 'row 1 missing' }, { integrity_check: 'page 7 never used' }])).toBe(
      'row 1 missing; page 7 never used',
    );
    expect(integrityText([])).toBe('no answer');
    expect(integrityText([{}])).toBe('no answer');
  });

  it('given a database without the sqlx log, when the summary is written, then it says so', () => {
    const text = formatSummary({
      version: '0.2.0',
      commit: 'abc',
      mode: 'work',
      os: 'macos',
      arch: 'aarch64',
      identifier: 'id',
      dbPath: 'D',
      backupsDir: 'B',
      logsDir: 'L',
      facts: { migration: null, migrationsApplied: 0, integrity: 'ok' },
      at: new Date('2026-01-02T03:04:05.000Z'),
    });
    expect(text).toContain('VesselAssistant 0.2.0 (abc)\n');
    expect(text).toContain('Database: working — D\n');
    expect(text).toContain('Migrations: no _sqlx_migrations table\n');
    expect(diagnosticsFileName('0.2.0', new Date('2026-01-02T03:04:05.999Z'))).toBe(
      'vesselassistant-diagnostics-0.2.0-20260102T030405Z.zip',
    );
  });

  it('the demo sandbox has its own database file and its own backup folder', () => {
    expect(dbUrlFor('work')).toBe('sqlite:vessel_assistant.db');
    expect(dbUrlFor('demo')).toBe('sqlite:vessel_assistant_demo.db');
    expect(backupDirFor('work')).toBe('backups');
    expect(backupDirFor('demo')).toBe('backups/demo');
  });
});
