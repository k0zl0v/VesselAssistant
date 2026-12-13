/** Update check and install (S-25), the downgrade guard (S-24) — PROJ-0021/09. `ru` mirrors every `en` key. */
export const en = {
  'updates.title': 'Updates',
  'updates.text':
    'At start the app asks GitHub whether a new version is out. Without internet nothing changes: a new version can also be installed from a USB stick.',
  'updates.check': 'Check for updates',
  'updates.checking': 'Checking…',
  'updates.up_to_date': 'This is the latest version.',
  'updates.available': 'Version {version} is available (installed: {current}).',
  'updates.notes': 'What is new',
  'updates.install': 'Install and restart',
  'updates.install_hint': 'The database stays where it is; before migrating it the app copies it to the backups folder.',
  'updates.downloading': 'Downloading: {percent}%',
  'updates.downloading_size': 'Downloading: {mb} MB',
  'updates.installing': 'Installing; the app restarts by itself.',
  'updates.offline':
    'No connection to the update server. Work goes on as usual; a new version can be installed from a USB stick.',
  'updates.unavailable':
    'No update information is published right now. Try again later or install a new version from a USB stick.',
  'updates.failed': 'The update could not be checked or installed.',
  'updates.notice': 'Version {version} of VesselAssistant is available.',
  'updates.notice.open': 'Details',
  'updates.notice.dismiss': 'Later',

  'session.schema_newer.title': 'This database belongs to a newer version',
  'error.db.schema_newer':
    'The database was last opened by a newer version of VesselAssistant (schema {db_version}; this version knows schema {app_version} at most). This version does not open it: the database is not changed. Install the version that opened it, or a newer one.',
} as const;

export const ru: { [K in keyof typeof en]: string } = {
  'updates.title': 'Обновления',
  'updates.text':
    'При запуске приложение спрашивает GitHub, вышла ли новая версия. Без интернета ничего не меняется: новую версию можно поставить и установщиком с флешки.',
  'updates.check': 'Проверить обновления',
  'updates.checking': 'Проверяем…',
  'updates.up_to_date': 'Установлена последняя версия.',
  'updates.available': 'Доступна версия {version} (установлена {current}).',
  'updates.notes': 'Что нового',
  'updates.install': 'Установить и перезапустить',
  'updates.install_hint': 'База остаётся на месте; перед миграцией приложение само кладёт её копию в папку автокопий.',
  'updates.downloading': 'Загрузка: {percent} %',
  'updates.downloading_size': 'Загрузка: {mb} МБ',
  'updates.installing': 'Устанавливаем; приложение перезапустится само.',
  'updates.offline':
    'Нет связи с сервером обновлений. Работа продолжается как обычно; новую версию можно поставить установщиком с флешки.',
  'updates.unavailable':
    'Сведений об обновлении сейчас нет. Проверьте позже или поставьте новую версию установщиком с флешки.',
  'updates.failed': 'Не удалось проверить или установить обновление.',
  'updates.notice': 'Доступна версия VesselAssistant {version}.',
  'updates.notice.open': 'Подробнее',
  'updates.notice.dismiss': 'Позже',

  'session.schema_newer.title': 'База принадлежит более новой версии',
  'error.db.schema_newer':
    'Базу последней открывала более новая версия VesselAssistant (схема {db_version}; эта версия знает схему не выше {app_version}). Эта версия её не открывает: база не изменена. Установите версию, которая её открывала, или более новую.',
};
