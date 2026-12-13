# 0004. Webview security surface: strict CSP, dialog-granted fs scope, minimal capabilities

## Контекст

Webview получает IPC с `sql:allow-execute` (ADR 0002) и `plugin-fs`. До этого решения `app.security.csp` был `null`, а capability давала фронтенду чтение и запись всего `$HOME/**` (плюс `$DOCUMENT`, `$DOWNLOAD`, `$DESKTOP`), `opener:default` (открытие любых `http(s)`/`mailto`/`tel` URL) и `dialog:default` поверх явных `dialog:allow-open`/`allow-save`. Приложение импортирует чужие XLSX-файлы: XSS в webview получил бы `~/.ssh`, `%APPDATA%` других программ и произвольный SQL.

Все пользовательские файлы приложение открывает только через `plugin-dialog`: экспорт документов (`useRecordedExport.ts`), импорт XLSX (`ImportPanel.tsx`), бэкап и восстановление (`BackupPanel.tsx`). `tauri-plugin-dialog` 2.7.0 после выбора файла сам добавляет путь в runtime-scope `plugin-fs` (`commands.rs`: `try_fs_scope()` → `allow_file` / `allow_directory`), а `tauri-plugin-fs` 2.5.0 в `resolve_path` разрешает путь, если его разрешает runtime-scope **или** scope capability.

## Решение

1. **CSP** в `src-tauri/tauri.conf.json`: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self' data:; connect-src ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'; form-action 'none'`. Удалённого контента нет, шрифты — локальные `@fontsource/*`. `vite preview` отдаёт тот же CSP заголовком (`vite.config.ts`), поэтому Playwright e2e гоняет бандл под ним, а `e2e/fixtures.ts` превращает любое CSP-нарушение в падение теста.
2. **fs scope**: у `fs:allow-write-file`, `fs:allow-read-file` нет статического scope; у `*-text-file`, `mkdir`, `read-dir`, `remove` — только `$APPDATA/backups` (автоснимки, `backupStore.ts`). Пользовательский путь становится доступен только после того, как оператор выбрал его в диалоге.
3. **opener** — только `opener:allow-reveal-item-in-dir` (`DocumentsPage.tsx`); **dialog** — только `allow-open` и `allow-save`.
4. Гейты: `src/__tests__/security-config.test.ts` (статика конфигурации), `e2e/specs/csp.spec.ts`, шаги 6–11 `e2e-smoke/specs/smoke.spec.ts` на реальном Tauri-хосте Windows: inline-скрипт отклонён CSP, невыбранный путь в `$HOME` отклонён, импорт/экспорт/бэкап/восстановление через настоящий нативный диалог (`e2e-smoke/native-dialog.ps1`, UI Automation) на второй том `D:` и на SMB-шару `\\localhost\vasmoke`.

## Альтернативы

- **Оставить `$HOME/**` и добавить `deny` на `~/.ssh` и т.п.** — deny-list никогда не полон, а USB-диск `E:\` и сетевая шара `$HOME` не покрывает всё равно: там работает только dialog-scope.
- **Статический scope на все тома (`**`, `E:/**`)** — шире, чем `$HOME`, и защиты не даёт.
- **Писать файлы Rust-командой с собственной проверкой пути** — дублирует то, что dialog + fs уже делают, и добавляет свою поверхность в Rust-хост.
- **`'unsafe-inline'` в `style-src`** — не нужен: React ставит `style` через CSSOM, CSS вынесен в файлы бандла; e2e под CSP без нарушений.
- **`tauri-plugin-persisted-scope`** — сохранял бы выданные диалогом пути между запусками; приложению это не нужно, каждый файл читается или пишется сразу после выбора.

## Последствия

- Любой новый код, читающий или пишущий пользовательский файл без диалога, получит `forbidden path` — путь должен идти через `dialog.open`/`dialog.save` или жить в `$APPDATA/backups`.
- Подключение удалённого ресурса (шрифт, картинка, телеметрия) требует правки CSP и `security-config.test.ts`.
- Пробел: настоящий съёмный USB-диск на hosted runner не подключить; второй том `D:` и loopback SMB — заместители. Проверка на `E:\` реального судового ПК остаётся ручной.
