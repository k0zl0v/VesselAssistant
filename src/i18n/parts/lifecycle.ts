/**
 * Tails of tasks 03, 04 and 10 (PROJ-0021/13): deactivation and deletion of reference records
 * (FR-02), storno of a shifting, the shifted column of the Load Plan, the error codes that replaced
 * the last bare errors of the services.
 */
export const en = {
  'error.lot.add_overload':
    'The lot overloads hold {hold_no} by {overshoot_tons} t (98 % capacity {capacity_tons} t). Confirm the overload.',
  'error.shift.not_last':
    'A later discharge or shifting has moved cargo of hold {hold_no}. Reverse it first, the last one first.',
  'error.reference.in_use': 'The record is used ({count}): it cannot be deleted, only deactivated.',
  'error.backup.schema_unsupported':
    'The backup has format version {got}; this version of the application reads versions {expected}.',
  'error.backup.invalid': 'The file is not a VesselAssistant backup, or it is damaged.',

  'refs.life.deactivate': 'Deactivate',
  'refs.life.activate': 'Activate',
  'refs.life.delete': 'Delete',
  'refs.life.inactive': 'deactivated',
  'refs.life.aria': '{action}: {name}',
  'refs.life.deactivate.title': 'Deactivate {name}',
  'refs.life.deactivate.text':
    'The record leaves the lists of new input. The voyages, documents, audit log and backups that use it keep it.',
  'refs.life.activate.title': 'Activate {name}',
  'refs.life.activate.text': 'The record is offered for new input again.',
  'refs.life.delete.title': 'Delete {name}',
  'refs.life.delete.text': 'Nothing uses the record: it is deleted, the audit log keeps its values with the reason.',
  'refs.life.delete.vessel_holds': 'Its holds are deleted with it: {count}.',
  'refs.life.delete.in_use': 'The record is used ({count}): it cannot be deleted. Deactivate it instead.',
  'refs.life.checking': 'Checking where the record is used…',

  'opsj.storno': 'Reverse',
  'opsj.storno_aria': 'Reverse the shifting №{from} → №{to}',
  'corr.shift_storno.title': 'Reverse the shifting №{from} → №{to}',
  'corr.shift_storno.text':
    '{tons} t go back from hold {to} to hold {from}, into the layers they came from. The audit log keeps the shifting with the reason.',

  'doc.load_plan.col.shifted': 'Shifted ±',
} as const;

export const ru: { [K in keyof typeof en]: string } = {
  'error.lot.add_overload':
    'Партия переполняет трюм {hold_no} на {overshoot_tons} т (вместимость 98 % — {capacity_tons} т). Подтвердите перегруз.',
  'error.shift.not_last':
    'Груз трюма {hold_no} уже двигала более поздняя выгрузка или перештивка. Сначала сторнируйте её, начиная с последней.',
  'error.reference.in_use': 'Запись используется ({count}): удалить её нельзя, можно только отключить.',
  'error.backup.schema_unsupported':
    'Версия формата копии — {got}; эта версия приложения читает версии {expected}.',
  'error.backup.invalid': 'Файл не является резервной копией VesselAssistant или повреждён.',

  'refs.life.deactivate': 'Отключить',
  'refs.life.activate': 'Включить',
  'refs.life.delete': 'Удалить',
  'refs.life.inactive': 'отключено',
  'refs.life.aria': '{action}: {name}',
  'refs.life.deactivate.title': 'Отключить {name}',
  'refs.life.deactivate.text':
    'Запись пропадёт из списков для нового ввода. Рейсы, документы, журнал аудита и копии, где она есть, её сохранят.',
  'refs.life.activate.title': 'Включить {name}',
  'refs.life.activate.text': 'Запись снова появится в списках для нового ввода.',
  'refs.life.delete.title': 'Удалить {name}',
  'refs.life.delete.text': 'Запись ничем не используется: она удаляется, журнал аудита сохранит её значения с причиной.',
  'refs.life.delete.vessel_holds': 'Вместе с судном удаляются его трюмы: {count}.',
  'refs.life.delete.in_use': 'Запись используется ({count}): удалить её нельзя. Отключите её.',
  'refs.life.checking': 'Проверяем, где используется запись…',

  'opsj.storno': 'Сторно',
  'opsj.storno_aria': 'Сторнировать перештивку №{from} → №{to}',
  'corr.shift_storno.title': 'Сторно перештивки №{from} → №{to}',
  'corr.shift_storno.text':
    '{tons} т вернутся из трюма {to} в трюм {from}, в те же слои. Журнал аудита сохранит перештивку и причину.',

  'doc.load_plan.col.shifted': 'Перештивка ±',
};
