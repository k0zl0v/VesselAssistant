import { describe, expect, it } from 'vitest';
import { AUDIT_ENTITY_LABELS } from '../../auditLabels';
import { auditActionText, auditEntityText, auditRoleText } from '../text';

/** Every audited table with its label, written out so a changed label key is caught. */
const ENTITIES: Record<string, [en: string, ru: string]> = {
  voyages: ['Voyage', 'Рейс'],
  cargo_lots: ['Lot', 'Партия'],
  cargo_layers: ['Layer', 'Слой'],
  operations: ['Operation', 'Операция'],
  discharge_allocations: ['Discharge allocation', 'Списание'],
  hold_cargo_parameters: ['Hold parameters', 'Параметры трюма'],
  crane_coefficients: ['Crane coefficient', 'Коэффициент крана'],
  sof_events: ['SOF event', 'Событие SOF'],
  crane_measurements: ['Crane measurement', 'Замер крана'],
  crane_working_coefficients: ['Working crane coefficient', 'Рабочий коэффициент крана'],
  crane_shift_records: ['Crane shift record', 'Запись смены крана'],
  ogv_vessels: ['Ocean-going vessel', 'Океанское судно'],
  ogv_holds: ['OGV hold', 'Трюм OGV'],
  ogv_receipts: ['OGV receipt', 'Поступление на OGV'],
  ogv_sequence_steps: ['Sequence plan step', 'Шаг sequence plan'],
  documents: ['Document', 'Документ'],
  sof_time_sheets: ['Time sheet', 'Шапка Time Sheet'],
  vessels: ['Vessel', 'Судно'],
  holds: ['Hold', 'Трюм'],
  cargoes: ['Cargo', 'Груз'],
  cranes: ['Crane', 'Кран'],
  ports: ['Port', 'Порт'],
  sof_event_types: ['SOF event type', 'Тип события SOF'],
  shift_allocations: ['Shifting part', 'Часть перештивки'],
  role_pins: ['Role PIN', 'PIN роли'],
};

describe('FR-11: labels of the audit log export', () => {
  it('given every audited table, when its label is printed, then it is the dictionary label of the document language', () => {
    expect(Object.keys(AUDIT_ENTITY_LABELS).sort()).toEqual(Object.keys(ENTITIES).sort());
    for (const [type, [en, ru]] of Object.entries(ENTITIES)) {
      expect(auditEntityText('en', type), type).toBe(en);
      expect(auditEntityText('ru', type), type).toBe(ru);
    }
  });

  it('given a table the labels do not know, when its label is printed, then the table name is printed as stored', () => {
    expect(auditEntityText('ru', 'future_table')).toBe('future_table');
    // An inherited member of a plain object is not a label.
    expect(auditEntityText('en', 'toString')).toBe('toString');
  });

  it('given each action, when it is printed, then it is a word of the document language', () => {
    expect(['insert', 'update', 'delete'].map((a) => auditActionText('en', a))).toEqual(['created', 'changed', 'deleted']);
    expect(['insert', 'update', 'delete'].map((a) => auditActionText('ru', a))).toEqual(['создание', 'изменение', 'удаление']);
    expect(auditActionText('ru', 'merge')).toBe('merge');
  });

  it('given each role, when it is printed, then it is the role name of the document language; no role prints empty', () => {
    const roles = ['operator', 'supervisor', 'admin', 'viewer'];
    expect(roles.map((r) => auditRoleText('en', r))).toEqual(['Operator', 'Supervisor', 'Administrator', 'Viewer']);
    expect(roles.map((r) => auditRoleText('ru', r))).toEqual(['Оператор', 'Супервайзер', 'Администратор', 'Наблюдатель']);
    expect(auditRoleText('ru', 'office')).toBe('office');
    expect(auditRoleText('ru', null)).toBe('');
    expect(auditRoleText('en', 'constructor')).toBe('constructor');
  });
});
