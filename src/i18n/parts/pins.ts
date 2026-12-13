/** PIN of the supervisor and administrator roles: sign-in, the administrator's panel, errors (ADR-0012). */
export const en = {
  'session.pin': 'PIN',
  'session.pin_hint': 'Supervisor and Administrator sign in with a PIN of 4–8 digits.',
  'session.pin_first_admin':
    'No administrator PIN is set on this computer yet. Choose a PIN of 4–8 digits: from now on the Administrator role signs in with it.',
  'session.pin_confirm': 'Repeat the PIN',
  'session.pin_mismatch': 'The two PINs differ.',

  'pins.title': 'Role PINs',
  'pins.subtitle': 'Supervisor and Administrator sign in with a PIN',
  'pins.text':
    'Only the hash of a PIN is stored, never the PIN itself. A backup carries the hashes, so a restored database keeps its administrators.',
  'pins.empty': 'No PIN is set.',
  'pins.col.name': 'Name',
  'pins.col.role': 'Role',
  'pins.col.updated': 'Changed',
  'pins.remove': 'Remove',
  'pins.form.title': 'Set or reset a PIN',
  'pins.form.name': 'Name',
  'pins.form.role': 'Role',
  'pins.form.pin': 'New PIN',
  'pins.form.confirm': 'Repeat the PIN',
  'pins.form.submit': 'Save PIN',
  'pins.saved': 'PIN saved for {name} ({role}).',
  'pins.removed': 'PIN removed for {name} ({role}).',

  'audit.entity.role_pins': 'Role PIN',

  'error.pin.required': 'Enter the PIN.',
  'error.pin.format': 'A PIN is 4 to 8 digits.',
  'error.pin.not_set': 'No PIN is set for {name} in this role. Ask an administrator to set one.',
  'error.pin.wrong': 'Wrong PIN. Attempts left before a lockout: {attempts_left}.',
  'error.pin.locked': 'Too many wrong PINs. Try again in {seconds} s.',
  'error.pin.session_unverified':
    'The Supervisor or Administrator role was not confirmed with a PIN in this run of the program. Restart the program and sign in again.',
  'error.pin.admin_required': 'Only an administrator signed in with a PIN manages PINs.',
  'error.pin.last_admin': 'This is the last administrator PIN; set another administrator PIN first.',
  'error.pin.name_required': 'Enter the name of the person.',
  'error.pin.role_invalid': 'A PIN is set only for the Supervisor and Administrator roles.',
} as const;

export const ru: { [K in keyof typeof en]: string } = {
  'session.pin': 'PIN',
  'session.pin_hint': 'Супервайзер и администратор входят с PIN-кодом из 4–8 цифр.',
  'session.pin_first_admin':
    'PIN администратора на этом компьютере ещё не задан. Придумайте PIN из 4–8 цифр: дальше роль «Администратор» входит с ним.',
  'session.pin_confirm': 'Повторите PIN',
  'session.pin_mismatch': 'PIN-коды не совпадают.',

  'pins.title': 'PIN-коды ролей',
  'pins.subtitle': 'Супервайзер и администратор входят с PIN-кодом',
  'pins.text':
    'Хранится только хеш PIN-кода, сам PIN — нигде. Резервная копия переносит хеши, поэтому восстановленная база сохраняет своих администраторов.',
  'pins.empty': 'Ни одного PIN-кода не задано.',
  'pins.col.name': 'Имя',
  'pins.col.role': 'Роль',
  'pins.col.updated': 'Изменён',
  'pins.remove': 'Удалить',
  'pins.form.title': 'Задать или сбросить PIN',
  'pins.form.name': 'Имя',
  'pins.form.role': 'Роль',
  'pins.form.pin': 'Новый PIN',
  'pins.form.confirm': 'Повторите PIN',
  'pins.form.submit': 'Сохранить PIN',
  'pins.saved': 'PIN сохранён: {name} ({role}).',
  'pins.removed': 'PIN удалён: {name} ({role}).',

  'audit.entity.role_pins': 'PIN роли',

  'error.pin.required': 'Введите PIN.',
  'error.pin.format': 'PIN — от 4 до 8 цифр.',
  'error.pin.not_set': 'Для {name} в этой роли PIN не задан. Попросите администратора задать его.',
  'error.pin.wrong': 'Неверный PIN. До блокировки осталось попыток: {attempts_left}.',
  'error.pin.locked': 'Слишком много неверных PIN. Повторите через {seconds} с.',
  'error.pin.session_unverified':
    'Роль супервайзера или администратора не подтверждена PIN-кодом в этом запуске программы. Перезапустите программу и войдите заново.',
  'error.pin.admin_required': 'PIN-кодами управляет только администратор, вошедший с PIN.',
  'error.pin.last_admin': 'Это последний PIN администратора: сначала задайте PIN другому администратору.',
  'error.pin.name_required': 'Укажите имя человека.',
  'error.pin.role_invalid': 'PIN задаётся только для ролей «Супервайзер» и «Администратор».',
};
