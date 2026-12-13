/** What the restore confirmation shows about a picked file before anything is replaced. */
export interface BackupFileSummary {
  exportedAt: Date | null;
  voyages: number;
  lots: number;
  operations: number;
}

/** Null when the text is not a backup envelope at all; schema checks stay in `BackupService`. */
export function summarizeBackupFile(json: string): BackupFileSummary | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const env = parsed as { schema_version?: unknown; exported_at?: unknown; tables?: unknown; kind?: unknown };
  if (typeof env.schema_version !== 'number' || !env.tables || typeof env.tables !== 'object') return null;
  // A voyage project file (FR-15) is not a backup: restoring it would replace the database with one voyage.
  if (env.kind !== undefined) return null;
  const tables = env.tables as Record<string, unknown>;
  const count = (name: string) => (Array.isArray(tables[name]) ? (tables[name] as unknown[]).length : 0);
  const at = typeof env.exported_at === 'string' ? new Date(env.exported_at) : null;
  return {
    exportedAt: at && !Number.isNaN(at.getTime()) ? at : null,
    voyages: count('voyages'),
    lots: count('cargo_lots'),
    operations: count('operations'),
  };
}

/** Last path segment, for «Restore from backup.json?» — the full path goes into `title`. */
export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** What the voyage-file confirmation shows before the import (FR-15). */
export interface VoyageFileSummary {
  voyageNo: string;
  vessel: string;
  lots: number;
  operations: number;
  events: number;
}

/** Null when the text is not a voyage project file; the full checks stay in `BackupService`. */
export function summarizeVoyageFile(json: string): VoyageFileSummary | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const env = parsed as { kind?: unknown; voyage?: { voyage_no?: unknown; vessel_name?: unknown }; tables?: Record<string, unknown> } | null;
  if (!env || env.kind !== 'vessel-assistant/voyage' || !env.tables || typeof env.voyage?.voyage_no !== 'string') return null;
  const count = (name: string) => (Array.isArray(env.tables![name]) ? (env.tables![name] as unknown[]).length : 0);
  return {
    voyageNo: env.voyage.voyage_no,
    vessel: typeof env.voyage.vessel_name === 'string' ? env.voyage.vessel_name : '',
    lots: count('cargo_lots'),
    operations: count('operations'),
    events: count('sof_events'),
  };
}
