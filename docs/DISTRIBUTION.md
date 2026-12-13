# Дистрибуция VesselAssistant

Как собрать, раздать и подписать приложение, пока у проекта нет компании-издателя: проект демонстрационный, его ставят знакомые тестировщики и присылают фидбек. Состояние на 14.12.2026 (релиз v0.2.0; подпись по секретам и автообновление — с v0.3.0, PROJ-0021/09).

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

`.github/workflows/release.yml`: `create-release` сверяет тег с версиями и `CHANGELOG.md` и создаёт черновик; три сборки (macOS arm64, Windows x64 онлайн, Windows x64 офлайн) прикладывают бандлы и подписи пакетов обновления; `publish` после всех сборок прикладывает `SHA256SUMS` и `latest.json` (подписи сверены с ключом), пишет описание (раздел версии из `CHANGELOG.md` + `docs/release-notes-tester.md`) и публикует релиз. Ручной запуск с `dry-run-release` проходит весь путь в черновик несуществующего тега и удаляет его: ничего не публикуется. Ссылка `https://github.com/k0zl0v/VesselAssistant/releases/latest` открывается без аккаунта GitHub. Имена файлов задаёт `assetNamePattern` (`[name]_[version]_[platform]_[arch][setup][ext]`, у офлайн-варианта — с `-offline`).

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

Решение и альтернативы — ADR-0016. Workflow готов к подписи: macOS и Windows подписываются, только когда в GitHub есть их секреты (`scripts/ci-signing.mjs`). Без секретов сборка остаётся неподписанной, как v0.2.0. Неполный набор секретов (опечатка в имени) роняет сборку с именами недостающих.

### Варианты на физлицо

| Платформа | Вариант | Цена | Условия |
|---|---|---|---|
| macOS | Apple Developer Program, Individual | $99 в год ([Apple](https://developer.apple.com/programs/)) | Apple ID с двухфакторной аутентификацией; D-U-N-S нужен только организациям |
| Windows | **IV-сертификат с облачным ключом SSL.com eSigner** — выбран | сертификат и тариф eSigner — по прайсу SSL.com при покупке (по Research/07 ≈ $200–400 в год, оценка) | физлицу в любой стране; ключ только в облаке SSL.com, подпись из CI через CodeSignTool |
| Windows | SignPath Foundation, Certum Open Source | бесплатно / от €69 | только OSI-лицензия — проекту на PolyForm Strict недоступны |
| Windows | Microsoft Artifact Signing | $9.99 в месяц | физлицам только в США и Канаде |

EV-сертификат не нужен: с 2024 года он не даёт мгновенной репутации SmartScreen. IV/OV её тоже не даёт: репутация копится по мере скачиваний, и первые недели SmartScreen может предупреждать и о подписанном установщике.

### Что сделать владельцу: macOS (Developer ID и нотаризация)

1. Вступить в [Apple Developer Program](https://developer.apple.com/programs/enroll/) как Individual: Apple ID с двухфакторной аутентификацией, $99 в год. Дождаться письма о подтверждении.
2. Запрос сертификата: «Связка ключей» → меню «Ассистент сертификации» → «Запросить сертификат у бюро сертификации» → e-mail, «Сохранён на диске» → файл `.certSigningRequest`.
3. [Certificates](https://developer.apple.com/account/resources/certificates/list) → «+» → **Developer ID Application** → загрузить запрос → скачать `.cer` → открыть двойным щелчком: сертификат встанет в связку «вход».
4. Имя подписи: `security find-identity -v -p codesigning` → строка `Developer ID Application: <Имя> (<TEAM_ID>)`.
5. Экспорт: «Связка ключей» → «Мои сертификаты» → этот сертификат → «Экспортировать» → `developer-id.p12` с новым паролем.
6. Ключ нотаризации: [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api) → «Пользователи и доступ» → «Интеграции» → App Store Connect API → «Ключи команды» → «+», доступ Developer → скачать `AuthKey_<KEY_ID>.p8` (скачивается один раз), записать Issuer ID и Key ID.
7. Секреты (в каталоге клона):
   ```sh
   R=k0zl0v/VesselAssistant
   base64 -i developer-id.p12 | gh secret set APPLE_CERTIFICATE -R $R
   gh secret set APPLE_CERTIFICATE_PASSWORD -R $R          # ввести пароль .p12
   gh secret set APPLE_SIGNING_IDENTITY -R $R --body 'Developer ID Application: <Имя> (<TEAM_ID>)'
   gh secret set APPLE_API_ISSUER -R $R --body '<Issuer ID>'
   gh secret set APPLE_API_KEY -R $R --body '<KEY_ID>'
   gh secret set APPLE_API_KEY_P8 -R $R < AuthKey_<KEY_ID>.p8
   ```
8. `.p12`, его пароль и `.p8` сохранить в менеджер паролей и удалить с диска.
9. Проверка без публикации: Actions → Release → Run workflow → отметить `dry-run-release`. В сборке macOS шаг «Verify the macOS signature and notarisation» зелёный, `spctl` пишет `accepted` и `source=Notarized Developer ID`, `xcrun stapler validate` — `The validate action worked!`. Черновик удаляется сам.

### Что сделать владельцу: Windows (SSL.com eSigner)

1. Купить на [ssl.com](https://www.ssl.com/certificates/code-signing/) Code Signing Certificate уровня **IV (Individual Validation)** для физлица с облачной подписью **eSigner**. Тариф eSigner выбрать по числу подписей: одна сборка Windows подписывает 4 файла (exe приложения, NSIS-установщик и деинсталлятор, MSI), офлайн-сборка — ещё 2–3.
2. Пройти проверку личности по инструкции SSL.com (документ, видеозвонок или нотариальная форма) — несколько дней.
3. В кабинете SSL.com у выпущенного сертификата включить eSigner, задать PIN и на шаге с QR-кодом сохранить **секретный код TOTP** (строку под QR) — это `ES_TOTP_SECRET`. В том же разделе — **Credential ID** сертификата.
4. Секреты:
   ```sh
   R=k0zl0v/VesselAssistant
   gh secret set ES_USERNAME -R $R          # логин SSL.com
   gh secret set ES_PASSWORD -R $R          # пароль SSL.com
   gh secret set ES_CREDENTIAL_ID -R $R
   gh secret set ES_TOTP_SECRET -R $R
   ```
5. Проверка без публикации: тот же dry run. В двух сборках Windows шаг «Verify the Windows signatures» зелёный, `signtool verify /pa /v` пишет `Successfully verified` для exe и установщиков.

`release.yml` скачивает CodeSignTool с `https://www.ssl.com/download/codesigntool-for-windows/`, Tauri вызывает `scripts/sign-windows.ps1` для каждого файла (`bundle.windows.signCommand`), eSigner ставит метку времени. Если SSL.com сменит адрес загрузки, падает шаг «Install CodeSignTool»: адрес правится там.

### Проверка подписанного релиза на машине

- macOS: `spctl -a -vvv -t install /Applications/VesselAssistant.app` → `accepted`, `source=Notarized Developer ID`; первый запуск без «Всё равно открыть».
- Windows: `signtool verify /pa /v VesselAssistant_X.Y.Z_windows_x64-setup.exe` → `Successfully verified`; в свойствах файла — вкладка «Цифровые подписи».

### Автообновление

`tauri-plugin-updater` проверяет подпись обновления собственным ключом, отдельным от подписи кода (ADR-0016). Работает с v0.3.0: у v0.2.0 updater нет, её тестировщики один раз ставят v0.3.0 вручную.

- Приложение при запуске (после входа) один раз спрашивает `https://github.com/k0zl0v/VesselAssistant/releases/latest/download/latest.json`. Если есть версия новее, над рабочей областью появляется строка «Доступна версия …». «О программе» → «Обновления» → «Проверить обновления» показывает версию и что нового; «Установить и перезапустить» скачивает пакет, проверяет подпись, ставит и перезапускает. Без интернета — спокойное сообщение: работа продолжается, новую версию можно поставить установщиком с флешки.
- `latest.json` строит job `publish` (`scripts/updater-manifest.mjs`) из пакетов черновика и до публикации сверяет подпись каждого с открытым ключом `tauri.conf.json`. Черновик updater не видит: обновление приходит только после публикации релиза.
- Обновляются онлайн-установщики: NSIS — NSIS, MSI — MSI. Установка офлайн-установщиком обновляется онлайн-NSIS: WebView2 у неё уже есть.
- Локальная проверка (macOS): `bash scripts/updater-e2e.sh` собирает 0.0.1 и 0.0.2 с одноразовым ключом, раздаёт `latest.json` с 127.0.0.1 и проверяет, что 0.0.1 обновилась до 0.0.2, а пакет с чужой подписью отвергнут. База и логи владельца не затрагиваются (идентификатор `…updatee2e`).
- Локальная `npm run tauri build` теперь требует ключ обновлений: `TAURI_SIGNING_PRIVATE_KEY=~/.tauri/vesselassistant-updater.key` и пароль в `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, либо `--config '{"bundle":{"createUpdaterArtifacts":false}}'`.

### Ключ обновлений

Без приватного ключа и его пароля выпущенные копии больше не обновить через updater: новый ключ означает ручную переустановку у каждого тестировщика.

| Где | Что |
|---|---|
| Mac владельца | `~/.tauri/vesselassistant-updater.key` (права 600, ключ зашифрован паролем), открытый — `~/.tauri/vesselassistant-updater.key.pub` |
| Связка ключей macOS | пароль: служба `vesselassistant-updater`, учётная запись `signing` |
| GitHub | секреты `TAURI_SIGNING_PRIVATE_KEY` и `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — **прочитать обратно нельзя**, это не резервная копия |

Что сделать владельцу — две копии вне GitHub и вне этого Mac:

1. Показать пароль: «Связка ключей» → поиск `vesselassistant-updater` → «Показать пароль»; или в Терминале `security find-generic-password -s vesselassistant-updater -a signing -w`.
2. Копия 1 — менеджер паролей: запись «VesselAssistant updater key», вложение `vesselassistant-updater.key` и пароль.
3. Копия 2 — офлайн, на другом носителе: зашифрованный образ с ключом на флешке, которая хранится не рядом с Mac:
   ```sh
   hdiutil create -encryption AES-256 -srcfolder ~/.tauri -volname va-updater-key ~/Desktop/va-updater-key.dmg
   ```
   Пароль образа — в менеджер паролей; пароль ключа — на бумаге рядом с флешкой или тоже в менеджер.
4. Проверить копию: смонтировать образ и подписать пробный файл ключом оттуда:
   ```sh
   echo probe > /tmp/probe.txt
   npx tauri signer sign -f /Volumes/va-updater-key/vesselassistant-updater.key -p '<пароль>' /tmp/probe.txt
   ```
   Появился `/tmp/probe.txt.sig` — копия рабочая.
5. При замене Mac — вернуть ключ из копии в `~/.tauri/`, пароль — в связку ключей: `security add-generic-password -s vesselassistant-updater -a signing -w` (пароль спросит Терминал).

## Когда появится компания-заказчик

Понадобятся подпись на юрлицо, тихая установка `msiexec /i <file>.msi /qn /norestart` на чистых VM, инструкция для ИТ (GPO, Intune), решение о хранении базы вне перемещаемого профиля `%APPDATA%`, лицензионный договор и privacy statement. Подробный аудит с бюджетом по уровням — в vault-проекте PROJ-0021, Research/07.
