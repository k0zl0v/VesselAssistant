export type AppErrorCode =
  | 'voyage.not_found'
  | 'hold.not_found'
  | 'ogv.insufficient_cargo'
  | 'voyage.closed'
  | 'voyage.closed_reason_required'
  | 'role.read_only'
  | 'protein.invalid'
  | 'backup.failed'
  | 'batch.stale'
  | 'crane.no_coefficient'
  | 'ogv.not_found'
  | 'ogv.hold_not_found'
  | 'ogv.already_exists'
  | 'export.too_many_rows'
  | 'import.lots_mismatch'
  | 'import.overloaded'
  | 'import.source_unknown';

/** Service-layer error with a stable code; the UI renders it via i18n, never via `message`. */
export class AppError extends Error {
  constructor(
    readonly code: AppErrorCode,
    readonly params: Record<string, string | number> = {},
  ) {
    super(`${code} ${JSON.stringify(params)}`);
    this.name = 'AppError';
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
