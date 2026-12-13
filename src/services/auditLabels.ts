import type { en } from '../i18n/en';

type Key = keyof typeof en;

/**
 * Label key of every audited table. One map for the audit screen (`AuditLogPanel`, UI language) and
 * the audit log export (`DocumentEngine.generateAuditLog`, document language — FR-11).
 */
export const AUDIT_ENTITY_LABELS: Readonly<Record<string, Key>> = {
  voyages: 'audit.entity.voyages',
  cargo_lots: 'audit.entity.cargo_lots',
  cargo_layers: 'audit.entity.cargo_layers',
  operations: 'audit.entity.operations',
  discharge_allocations: 'audit.entity.discharge_allocations',
  hold_cargo_parameters: 'audit.entity.hold_cargo_parameters',
  // The table is gone since 0010; its rows stay in the immutable log and keep their label.
  crane_coefficients: 'audit.entity.crane_coefficients',
  sof_events: 'audit.entity.sof_events',
  crane_measurements: 'audit.entity.crane_measurements',
  crane_working_coefficients: 'audit.entity.crane_working_coefficients',
  crane_shift_records: 'audit.entity.crane_shift_records',
  ogv_vessels: 'audit.entity.ogv_vessels',
  ogv_holds: 'audit.entity.ogv_holds',
  ogv_receipts: 'audit.entity.ogv_receipts',
  ogv_sequence_steps: 'audit.entity.ogv_sequence_steps',
  documents: 'audit.entity.documents',
  sof_time_sheets: 'audit.entity.sof_time_sheets',
  vessels: 'audit.entity.vessels',
  holds: 'audit.entity.holds',
  cargoes: 'audit.entity.cargoes',
  cranes: 'audit.entity.cranes',
  ports: 'audit.entity.ports',
  sof_event_types: 'audit.entity.sof_event_types',
  shift_allocations: 'audit.entity.shift_allocations',
  role_pins: 'audit.entity.role_pins',
};

export const AUDIT_ROLE_LABELS: Readonly<Record<string, Key>> = {
  operator: 'session.role.operator',
  supervisor: 'session.role.supervisor',
  admin: 'session.role.admin',
  viewer: 'session.role.viewer',
};

export const AUDIT_ACTION_LABELS: Readonly<Record<string, Key>> = {
  insert: 'audit.action.insert',
  update: 'audit.action.update',
  delete: 'audit.action.delete',
};

/** The label key of `value`, or null for a value the map does not know (an own key only). */
export function auditLabelKey(map: Readonly<Record<string, Key>>, value: string): Key | null {
  return Object.prototype.hasOwnProperty.call(map, value) ? map[value]! : null;
}
