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
  | 'crane.scale_invalid'
  // References, operations, project file and Excel import (PROJ-0021/10)
  | 'port.time_zone_invalid'
  | 'sof_type.in_use'
  | 'lot.shifted'
  | 'shift.same_hold'
  | 'shift.insufficient_cargo'
  | 'shift.overload'
  | 'shift.tons_invalid'
  | 'project.invalid'
  | 'backup.voyage_file'
  | 'project.voyage_exists'
  | 'project.hold_conflict'
  | 'import.too_large'
  | 'import.too_many_rows'
  | 'import.no_sf'
  | 'import.no_cargo'
  | 'import.protein_missing'
  | 'import.discharge_date_missing'
  | 'import.sof_row_invalid'
  | 'import.ogv_row_invalid'
  | 'import.crane_row_invalid'
  | 'import.discharge_mismatch'
  | 'import.crane_date_missing'
  | 'import.ogv_unnamed'
  // Local PIN of the supervisor and administrator roles (PROJ-0021/11, ADR-0012)
  | 'pin.required'
  | 'pin.format'
  | 'pin.not_set'
  | 'pin.wrong'
  | 'pin.locked'
  | 'pin.session_unverified'
  | 'pin.admin_required'
  | 'pin.last_admin'
  | 'pin.name_required'
  | 'pin.role_invalid'
  // Tails of tasks 03, 04 and 10 (PROJ-0021/13)
  | 'lot.add_overload'
  | 'shift.not_last'
  | 'reference.in_use'
  | 'backup.schema_unsupported'
  | 'backup.invalid'
  // First-run wizard (PROJ-0021/08)
  | 'onboarding.holds_required'
  | 'onboarding.cargo_required'
  | 'onboarding.voyage_no_required'
  | 'onboarding.not_empty'
  // Storno of a barge receipt and a crane-shift line (PROJ-0021/15, UX H-6)
  | 'ogv.receipt_not_found'
  | 'ogv.receipt_of_discharge'
  | 'crane.shift_not_found'
  | 'crane.shift_of_discharge'
  // Downgrade guard (PROJ-0021/09, ADR-0017)
  | 'db.schema_newer';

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
