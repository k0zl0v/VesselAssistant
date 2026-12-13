import { AppError } from './errors';

/** Reply of `db_schema_check` (`src-tauri/src/schema_guard.rs`). */
export interface SchemaCheck {
  /** `missing` — no file yet; `known` — this build migrates it; `newer` — a newer build wrote it. */
  state: 'missing' | 'known' | 'newer';
  /** Highest applied migration of the file. */
  applied: number;
  /** Highest migration this build carries. */
  known: number;
}

/**
 * The downgrade guard (S-22, ADR-0017): a database a newer build has migrated is refused before
 * `tauri-plugin-sql` loads it, so the older build neither migrates nor writes it.
 */
export function assertSchemaKnown(check: SchemaCheck): void {
  if (check.state === 'newer') {
    throw new AppError('db.schema_newer', { db_version: check.applied, app_version: check.known });
  }
}
