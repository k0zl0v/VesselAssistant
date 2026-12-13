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
  | 'import.source_unknown'
  // Storno and corrections with a reason (PROJ-0021/03)
  | 'correction.reason_required'
  | 'lot.not_found'
  | 'lot.has_discharges'
  | 'lot.overload'
  | 'lot.tons_invalid'
  | 'operation.not_found'
  | 'discharge.not_last'
  | 'reference.not_found'
  | 'reference.name_required'
  | 'reference.used_by_closed'
  | 'hold.volume_invalid'
  | 'hold.no_taken'
  | 'hold.no_invalid'
  | 'hold.cargo_has_lots'
  | 'sf.invalid'
  // Validation of user input that used to be a bare Error (PROJ-0021/04)
  | 'sof.event_not_found'
  | 'sof.date_invalid'
  | 'sof.time_invalid'
  | 'sof.time_order'
  | 'sof.bill_weight_invalid'
  | 'discharge.tons_invalid'
  | 'ogv.name_required'
  | 'ogv.holds_required'
  | 'ogv.hold_no_duplicate'
  | 'ogv.hold_no_invalid'
  | 'ogv.planned_invalid'
  | 'ogv.receipt_tons_invalid'
  | 'ogv.barge_required'
  | 'ogv.step_tons_invalid'
  | 'port.name_required'
  | 'crane.date_invalid'
  | 'crane.coefficient_invalid'
  | 'crane.shift_empty'
  | 'crane.scale_invalid';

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
