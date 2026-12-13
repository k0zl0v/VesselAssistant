# Дистрибуция VesselAssistant

Как собрать, раздать и подписать приложение, пока у проекта нет компании-издателя: проект демонстрационный, его ставят знакомые тестировщики и присылают фидбек. Состояние на 13.12.2026.

## Коротко

- Одному-двум тестировщикам подпись не нужна: хватает опубликованного релиза и инструкции обхода Gatekeeper и SmartScreen (раздел «Установка для тестировщика»).
- Единственный жёсткий блокер без подписи — включённый Smart App Control на Windows 11: он не пропускает неподписанное приложение, исключение для одного приложения сделать нельзя.
- Подпись понадобится, когда тестировщиков станет больше или появится Windows 11 со Smart App Control. Варианты на физлицо — раздел «Подпись».

## Перед первой раздачей

1. **Идентификатор приложения.** От `identifier` в `src-tauri/tauri.conf.json` зависит каталог базы: `tauri-plugin-sql` кладёт `vessel_assistant.db` в `app_config_dir()`. Смена идентификатора после установки «теряет» данные тестировщика, поэтому он выбирается один раз, до первой установки.
2. **`bundle.windows.wix.upgradeCode`** фиксируется вместе с идентификатором, иначе новый MSI не обновит старую установку.
3. **Офлайн-установщик Windows.** Режим `downloadBootstrapper` скачивает WebView2 при установке и падает без интернета на Windows 10 без WebView2. Режим `embedBootstrapper` тоже требует интернет. Без интернета работает только `offlineInstaller` (+~127 MB).
4. **Версия** синхронизируется в трёх файлах: `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`.

## Выпуск релиза

```sh
git tag vX.Y.Z
git push origin vX.Y.Z
```

`.github/workflows/release.yml` собирает macOS arm64 и Windows x64 и создаёт черновик GitHub Release. Перед публикацией:

1. Скачать артефакты и поставить их на чистую машину каждой ОС.
2. Приложить `SHA256SUMS` и короткий список изменений.
3. Опубликовать релиз (не draft): ссылка `https://github.com/k0zl0v/VesselAssistant/releases/latest` открывается без аккаунта GitHub, потому что репозиторий публичный.

Тег строго `vX.Y.Z`: тег без `v` workflow не запускает.

## Установка для тестировщика

Сначала узнать у тестировщика ОС и версию. Intel-Mac сейчас не поддержан: собирается только `aarch64-apple-darwin`.

### macOS 15 и новее

Ctrl-клик → «Открыть» больше не обходит Gatekeeper ([Apple](https://developer.apple.com/news/?id=saqachfa)).

1. Открыть `.dmg`, перетащить VesselAssistant в «Программы».
2. Запустить. macOS сообщит, что приложение не проверено. Закрыть окно.
3. «Системные настройки» → «Конфиденциальность и безопасность» → внизу «Всё равно открыть» → подтвердить паролем.
4. Если кнопки нет, в Терминале: `xattr -dr com.apple.quarantine /Applications/VesselAssistant.app`.

### Windows

1. Скачать `VesselAssistant_X.Y.Z_x64-setup.exe`, а без интернета или на Windows 10 — офлайн-вариант установщика.
2. SmartScreen: «Подробнее» → «Выполнить в любом случае». Установка идёт в профиль пользователя, права администратора не нужны.
3. Если кнопки «Выполнить в любом случае» нет — включён Smart App Control: «Безопасность Windows» → «Управление приложениями и браузером» → «Параметры интеллектуального управления приложениями». Его можно выключить; обратное включение без переустановки Windows появилось в обновлениях 2026 года и раскатывается постепенно ([Microsoft](https://support.microsoft.com/windows/smart-app-control-faq-285ea03d-fa88-4d56-882e-6698afdb7003)).

### Обновление

Новая версия ставится поверх старой, база сохраняется. Перед обновлением сделать резервную копию из меню «Инструменты».

## Сбор фидбека

- Сценарий на 20–30 минут: создать рейс, загрузить две партии, выгрузить на OGV, записать смену крана, внести события SOF через полночь, экспортировать XLSX.
- Канал: GitHub Issue, если у тестировщика есть аккаунт; иначе мессенджер со скриншотами и архивом диагностики из «О программе».
- Вопросы после сессии: как сейчас исправляют ошибки в Excel; что делает SOF приемлемым для подписи капитана и агента; где стоит ноутбук и какой там свет.

Где искать данные тестировщика при разборе:

| Что | macOS | Windows |
|---|---|---|
| База | `~/Library/Application Support/<identifier>/vessel_assistant.db` | `%APPDATA%\<identifier>\vessel_assistant.db` |
| Автокопии | `~/Library/Application Support/<identifier>/backups/` | `%APPDATA%\<identifier>\backups\` |
| Логи | `~/Library/Logs/<identifier>/` | `%LOCALAPPDATA%\<identifier>\logs\` |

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

Выбор подписи Windows зависит от лицензии репозитория. Сейчас репозиторий публичный, а LICENSE нет: по умолчанию все права защищены. Открытая лицензия (MIT, Apache-2.0) делает подпись бесплатной через SignPath или дешёвой через Certum.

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
