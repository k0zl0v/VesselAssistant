import type { Db } from './db';

/** What the database says about itself: applied migrations and `PRAGMA integrity_check`. */
export interface DbFacts {
  /** Highest successful version in `_sqlx_migrations`; `null` when the table is not there. */
  migration: number | null;
  migrationsApplied: number;
  /** `ok`, or the problems `PRAGMA integrity_check` reported, joined by `; `. */
  integrity: string;
}

export interface SummaryInput {
  version: string;
  commit: string | null;
  mode: 'work' | 'demo';
  os: string;
  arch: string;
  identifier: string;
  dbPath: string;
  backupsDir: string;
  logsDir: string;
  facts: DbFacts;
  /** The moment of the summary; passed in so the text is reproducible in tests. */
  at: Date;
}

/** Reads the migration log and runs the integrity check — read-only, any role. */
export async function readDbFacts(db: Db): Promise<DbFacts> {
  let migration: number | null = null;
  let migrationsApplied = 0;
  const [table] = await db.select<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'`,
  );
  // COUNT and MAX always answer one row.
  if (table!.n > 0) {
    const [row] = await db.select<{ max: number | null; n: number }>(
      `SELECT MAX(version) AS max, COUNT(*) AS n FROM _sqlx_migrations WHERE success = 1`,
    );
    migration = row!.max;
    migrationsApplied = row!.n;
  }
  return { migration, migrationsApplied, integrity: integrityText(await db.select(`PRAGMA integrity_check`)) };
}

/** The rows of `PRAGMA integrity_check` as one line: `ok`, or the problems joined by `; `. */
export function integrityText(rows: Record<string, unknown>[]): string {
  return rows.map((r) => String(Object.values(r)[0] ?? '')).join('; ') || 'no answer';
}

/**
 * The plain-text summary the About screen copies for an issue and puts into the diagnostics ZIP.
 * English on purpose: it is read by the developer, whatever the language of the UI.
 */
export function formatSummary(s: SummaryInput): string {
  const lines = [
    `VesselAssistant ${s.version}${s.commit ? ` (${s.commit})` : ''}`,
    `Platform: ${s.os} ${s.arch}`,
    `Identifier: ${s.identifier}`,
    `Database: ${s.mode === 'demo' ? 'demo sandbox' : 'working'} — ${s.dbPath}`,
    `Migrations: ${s.facts.migration === null ? 'no _sqlx_migrations table' : `${s.facts.migrationsApplied} applied, latest ${s.facts.migration}`}`,
    `Integrity check: ${s.facts.integrity}`,
    `Backups: ${s.backupsDir}`,
    `Logs: ${s.logsDir}`,
    `Collected: ${s.at.toISOString()}`,
  ];
  return `${lines.join('\n')}\n`;
}

/** `vesselassistant-diagnostics-0.2.0-20261213T164233Z.zip`. */
export function diagnosticsFileName(version: string, at: Date): string {
  const stamp = `${at.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  return `vesselassistant-diagnostics-${version}-${stamp}.zip`;
}
