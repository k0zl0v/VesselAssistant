# Дистрибуция VesselAssistant

Как собрать, раздать и подписать приложение, пока у проекта нет компании-издателя: проект демонстрационный, его ставят знакомые тестировщики и присылают фидбек. Состояние на 13.12.2026 (релиз v0.2.0).

## Коротко

- Одному-двум тестировщикам подпись не нужна: хватает опубликованного релиза и инструкции обхода Gatekeeper и SmartScreen (раздел «Установка для тестировщика»).
- Единственный жёсткий блокер без подписи — включённый Smart App Control на Windows 11: он не пропускает неподписанное приложение, исключение для одного приложения сделать нельзя.
- Подпись понадобится, когда тестировщиков станет больше или появится Windows 11 со Smart App Control. Варианты на физлицо — раздел «Подпись».

## Решено перед первой раздачей (PROJ-0021/08, ADR-0014)

1. **Идентификатор** — `io.github.k0zl0v.vesselassistant`: reverse-DNS по своему GitHub Pages, без суффикса `.app`. От него зависят каталоги базы, автокопий и логов. Сборки до v0.1.0 включительно жили под `com.vesselassistant.app`: при первом запуске, если в новой папке нет базы, а в старой есть, приложение **копирует** базу (с `-wal`), `backups/` и логи (в подпапку `from-com.vesselassistant.app`) и пишет об этом в лог. Старые папки не трогаются (`src-tauri/src/legacy.rs`).
2. **`bundle.windows.wix.upgradeCode`** зафиксирован (`de70f15b-2992-4217-bf0a-a0cff574656c`): новый MSI обновляет старую установку и после смены идентификатора.
3. **Офлайн-установщик Windows.** `downloadBootstrapper` скачивает WebView2 при установке, `embedBootstrapper` тоже требует интернет. Поэтому релиз несёт ещё `-offline-setup.exe` с `offlineInstaller` (+~127 MB по документации Tauri; установщик v0.2.0 — 305 MB), собранный с `--config src-tauri/tauri.windows-offline.conf.json`. NSIS ставит в профиль пользователя (`installMode: currentUser`), права администратора не нужны.
4. **Миграции с LF на любой ОС.** Контрольная сумма миграции — SHA-384 байтов SQL, вкомпилированных в бинарь. Раннер Windows по умолчанию переводит LF в CRLF (`core.autocrlf`), и в exe черновика v0.1.0 SQL стоял с CRLF: база, созданная такой сборкой, не открылась бы сборкой macOS. `.gitattributes` держит `*.sql` в LF, release-workflow и `migrations_are_compiled_with_lf_line_endings` падают на CRLF.
5. **Версия** синхронизируется в трёх файлах: `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`; workflow сверяет их с тегом.

## Выпуск релиза

```sh
# версия в трёх файлах + раздел ## [X.Y.Z] в CHANGELOG.md
git tag vX.Y.Z
git push origin vX.Y.Z
```

`.github/workflows/release.yml`: `create-release` сверяет тег с версиями и `CHANGELOG.md` и создаёт черновик; три сборки (macOS arm64, Windows x64 онлайн, Windows x64 офлайн) прикладывают бандлы; `publish` после всех сборок прикладывает `SHA256SUMS`, пишет описание (раздел версии из `CHANGELOG.md` + `docs/release-notes-tester.md`) и публикует релиз. Ссылка `https://github.com/k0zl0v/VesselAssistant/releases/latest` открывается без аккаунта GitHub. Имена файлов задаёт `assetNamePattern` (`[name]_[version]_[platform]_[arch][setup][ext]`, у офлайн-варианта — с `-offline`).

Тег строго `vX.Y.Z`: тег без `v` workflow не запускает. Проверку на чистых машинах workflow не делает — её делает человек до отправки ссылки.

## Установка для тестировщика

Текст для тестировщика — [`docs/release-notes-tester.md`](release-notes-tester.md); он же стоит в описании релиза. Сначала узнать у тестировщика ОС и версию; Intel-Mac сейчас не поддержан: собирается только `aarch64-apple-darwin`. На Windows 11 спросить про Smart App Control: с ним неподписанное приложение не запустится вовсе.

### Обновление

Новая версия ставится поверх старой, база сохраняется; перед миграциями приложение само кладёт копию файла базы в `backups/pre-migrate-*.sqlite`.

## Сбор фидбека

- Сценарий на 20–30 минут: создать рейс, загрузить две партии, выгрузить на OGV, записать смену крана, внести события SOF через полночь, экспортировать XLSX.
- Канал: GitHub Issue по шаблону `.github/ISSUE_TEMPLATE/feedback.md` — «О программе» → «Сообщить о проблеме» копирует сводку (версия, commit, пути, миграции, `PRAGMA integrity_check`) и показывает адрес формы. Без аккаунта — мессенджер со сводкой, скриншотами и ZIP из «Собрать диагностику» (логи, версия, список миграций, проверка целостности; данных рейсов нет).
- Демо-данные открываются в отдельной базе-песочнице `vessel_assistant_demo.db` рядом с рабочей; рабочую базу тестировщика они не трогают.
- Вопросы после сессии: как сейчас исправляют ошибки в Excel; что делает SOF приемлемым для подписи капитана и агента; где стоит ноутбук и какой там свет.

Где искать данные тестировщика при разборе:

| Что | macOS | Windows |
|---|---|---|
| База | `~/Library/Application Support/<identifier>/vessel_assistant.db` | `%APPDATA%\<identifier>\vessel_assistant.db` |
| Демо-песочница | `~/Library/Application Support/<identifier>/vessel_assistant_demo.db` | `%APPDATA%\<identifier>\vessel_assistant_demo.db` |
| Автокопии | `~/Library/Application Support/<identifier>/backups/` | `%APPDATA%\<identifier>\backups\` |
| Логи (не больше 10 файлов по 5 MB) | `~/Library/Logs/<identifier>/` | `%LOCALAPPDATA%\<identifier>\logs\` |

`<identifier>` — `io.github.k0zl0v.vesselassistant`. Все три пути показывает экран «О программе».

## Подпись

### Варианты на физлицо

| Платформа | Вариант | Цена | Условия |
|---|---|---|---|
| macOS | Apple Developer Program, Individual | $99 в год ([Apple](https://developer.apple.com/programs/)) | Apple ID с двухфакторной аутентификацией; D-U-N-S нужен только организациям |
| Windows | SignPath Foundation | бесплатно ([signpath.org](https://signpath.org/)) | только open source: OSI-лицензия, нет проприетарного кода, автоматическая сборка, MFA |
| Windows | Certum Open Source Code Signing | от €69 ([Certum](https://shop.certum.eu/open-source-code-signing.html)) | выдаётся физлицам и только для open source |
| Windows | IV/OV-сертификат с облачным ключом (SSL.com и др.) | ≈ $200–400 в год (оценка) | для закрытого кода; с июня 2023 ключ только в HSM или облаке |
| Windows | Microsoft Artifact Signing | $9.99 в месяц | физлицам только в США и Канаде ([Microsoft](https://learn.microsoft.com/en-us/azure/artifact-signing/faq)) |

EV-сертификат не нужен: с 2024 года он не даёт мгновенной репутации SmartScreen.

Выбор подписи Windows зависит от лицензии. Решение владельца 13.12.2026 — PolyForm Strict 1.0.0 (`LICENSE`): только некоммерческое использование, без распространения и изменений. Это не OSI-лицензия, поэтому **SignPath Foundation и Certum Open Source Code Signing проекту недоступны**. Остаются IV/OV-сертификат с облачным ключом или Artifact Signing (физлицам — только США и Канада).

### macOS: подпись и нотаризация в CI

Секреты GitHub для `tauri-apps/tauri-action` ([Tauri](https://v2.tauri.app/distribute/sign/macos/)):

| Секрет | Что это |
|---|---|
| `APPLE_CERTIFICATE` | `.p12` сертификата Developer ID Application в base64 |
| `APPLE_CERTIFICATE_PASSWORD` | пароль `.p12` |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: <Имя> (<TEAM_ID>)` |
| `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_PATH` | App Store Connect API key для нотаризации |

Hardened runtime в Tauri включён по умолчанию, entitlements приложению вне App Sandbox не нужны. Проверка: `spctl -a -vvv -t install VesselAssistant.app`, `xcrun stapler validate`.

### Windows: подпись в CI

Tauri вызывает `bundle.windows.signCommand` для exe, MSI и NSIS ([Tauri](https://v2.tauri.app/distribute/sign/windows/)). Timestamp обязателен, иначе подпись перестанет быть валидной вместе с сертификатом. Проверка: `signtool verify /pa /v *.msi *.exe`.

### Автообновление

`tauri-plugin-updater` проверяет подпись обновления собственным ключом, отдельным от подписи кода ([Tauri](https://v2.tauri.app/plugin/updater/)):

1. `npm run tauri signer generate -- -w ~/.tauri/vesselassistant.key`.
2. Публичный ключ — в `plugins.updater.pubkey`, приватный и пароль — в секреты `TAURI_SIGNING_PRIVATE_KEY` и `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
3. Приватный ключ хранится в двух местах вне GitHub: без него установленные копии уже не обновить через updater.
4. Без интернета updater возвращает ошибку проверки; основной путь обновления на судне — установщик с флешки.

## Когда появится компания-заказчик

Понадобятся подпись на юрлицо, тихая установка `msiexec /i <file>.msi /qn /norestart` на чистых VM, инструкция для ИТ (GPO, Intune), решение о хранении базы вне перемещаемого профиля `%APPDATA%`, лицензионный договор и privacy statement. Подробный аудит с бюджетом по уровням — в vault-проекте PROJ-0021, Research/07.
