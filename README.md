# VesselAssistant

Offline-first desktop-приложение для расчётов погрузки/разгрузки судов и оформления судовой документации.

**Status (25.12.2026):** MVP. Из 23 FR полностью реализованы 19, частично 4 — FR-01, FR-05, FR-08, FR-20, причины под таблицей «Покрытие ТЗ» (FR-11 закрыт экспортом журнала аудита на языке документа, ADR-0018; FR-02 закрыт отключением и удалением справочников, ADR-0013; FR-03 закрыт сторно и правкой с причиной, FR-18 — экспортом отчёта о происхождении, FR-04, FR-12, FR-15 — операциями погрузки и перештивки, импортом всех листов рабочего файла и файлом рейса); из 13 AT реализованы все 13 (AT-06, AT-10, AT-13 закрыты SOF под подпись, PDF и protein по партиям, ADR-0009). Тесты: 1331 Vitest, 40 Rust, 19 Playwright e2e — зелёные; mutation score 94.85 % (`src/calc`), 95.82 % (`src/services`, полный прогон модуля в задаче 16), 100 % (`src-tauri/src`); регрессия против реального `Kavkaz IV.xlsx` сходится в пределах 0.001. Требования — `openspec/`, их связь с тестами — `docs/testing/requirements-traceability.md`, сценарии — `docs/testing/scenario-traceability.md`. Опубликован релиз v0.2.0 для тестировщика (без подписи); с v0.3.0 — автообновление, подпись macOS и Windows включается секретами после покупки сертификатов. Как собрать, раздать и подписать сборку — [`docs/DISTRIBUTION.md`](docs/DISTRIBUTION.md).

Версия Node закреплена: `.nvmrc` / `mise.toml` / `engines` в `package.json` — Node 26, её же берут CI и release (`node-version-file: .nvmrc`). После смены Node — `npm rebuild better-sqlite3` (нативный модуль собирается под ABI той Node, что выполнила `npm ci`). Install-скрипты зависимостей npm выполняет только по списку `allowScripts` в `package.json`.

## Назначение

Заменяет ручное ведение Excel-шаблона (`Load Stowage Plan + SOF`) автономным приложением, которое работает на компьютере судна без постоянного подключения к интернету. Хранит рейсы, суда, трюмы, грузы и операции; автоматически рассчитывает остатки, свободное место и формирует документы:

- **Load / Stowage Plan** — план и факт загрузки по трюмам.
- **OGV** (operational goods-vessel log) — операционный журнал по судам-источникам и трюмам.
- **Crane Correction** — расчёт скорректированного веса по коэффициентам кранов.
- **Statement of Facts** / Standard Time Sheet — хронологический журнал событий рейса.

Предметная область: судоходство, перевалка/трансшипмент, погрузка/выгрузка на рейде или в порту.

## Покрытие ТЗ

| FR | Возможность | Где реализовано |
|---|---|---|
| FR-01 | Управление рейсами | `VoyageService`, `src/shell/NewVoyageDialog.tsx`, `VoyageContext` |
| FR-02 | Справочники (суда, трюмы, грузы, краны, порты, типовые события SOF) | `ReferenceService` (создание, правка, отключение и удаление неиспользуемых — с причиной), `PortService` (порты с часовым поясом), `SofEventTypeService` (типовые события, отключение и удаление неиспользуемых), `ReferencePage` |
| FR-03 | План погрузки | `CargoLotService.add` (lot + layer + auto SF в `hold_cargo_parameters`), `correct`/`reverse` — правка и сторно с причиной (ADR-0007) |
| FR-04 | Факт операций (loading/discharging/shifting) | `CargoLotService.add` (операция погрузки с партией), `OgvService.discharge`, `OperationService.shift` (перештивка трюм → трюм, ADR-0011), `reverse` (сторно перештивки, ADR-0013) и `history`, журнал операций на экране слоёв |
| FR-05 | Расчёты Load Plan + регрессия | `CalculationService` (single SQL + pure formulas), `fixtures/kavkaz-iv.ts` |
| FR-06 | Крановые поправки | `CraneShiftService` (`workingCoefficient`/`correct` — вес ÷ рабочий коэффициент на дату, `recordShift`, `reverseShiftRecord` — сторно строки смены с причиной), `CraneCorrectionPage` |
| FR-07 | SOF | `SofService` (24:00 как конец суток, валидация интервалов), `SofPanel` |
| FR-08 | Контроль ошибок | CHECK constraints, AT-05 overload, overlap warning, negative remain |
| FR-09 | Отчёты XLSX и PDF | `DocumentEngine.generateLoadPlan` — 4 листа: vessel / SOF (Standard Time Sheet под подпись) / OGV / CRANE CORR.; `generatePdf` — те же четыре документа в PDF (pdf-lib в webview, встроенный IBM Plex, ADR-0009); язык документа RU/EN; DOCX нет |
| FR-10 | Аудит изменений | SQL триггеры (`0002_audit_triggers.sql`, справочники — `0011_reference_audit.sql`), причина исправления в `audit_log.reason`, `AuditLogService`, `AuditLogPanel`; сводка вахты после входа — `ShiftHandoverService`; супервайзер и администратор входят с локальным PIN (`RolePinService`, `role_pins`, миграция `0016`, ADR-0012) |
| FR-11 | Многоязычность RU/EN | `src/i18n/`, `LanguageSwitcher`, ~190 ключей с en/ru parity; документы и выгрузка журнала аудита — RU/EN по выбору при экспорте (`docT`, `src/i18n/parts/docExport.ts`, ADR-0018); имена листов книги `SOF`, `OGV`, `CRANE CORR.` — как в исходном шаблоне, импорт читает их по имени |
| FR-12 | Импорт Excel | `ImportService.parseLoadPlan/applyImport` — грузовой план, SOF, OGV, CRANE CORR. одним пакетом; даты выгрузок из листа OGV; лимиты размера и строк; `ImportPanel` с числом строк по листам |
| FR-13 | Офлайн-режим | вся бизнес-логика и БД локально, без backend |
| FR-14 | Локальные бэкапы | `BackupService` JSON envelope (24 таблицы, журнал аудита переносится без подмены — ADR-0006), `AutoBackupService`, `BackupPanel`; копия файла базы перед миграциями (`src-tauri/src/premigrate.rs`) |
| FR-15 | Импорт/экспорт проекта | файл одного рейса — `BackupService.exportVoyageToJson/importVoyageFromJson`, `ProjectFilePanel`; рейс, который уже есть в базе, отклоняется целиком |
| FR-16 | Настраиваемое название судна | sheet name берётся из `vessels.name`, проверено тестом |
| FR-17 | LIFO выгрузка | pure `dischargeFromHold` + `OgvService.discharge` (транзакционно); сторно — `OgvService.reverse`, последней выгрузкой трюма первой |
| FR-18 | Отчёт по происхождению груза | `OgvService.availableBySource`, экран «Слои груза»; экспорт XLSX/PDF — `DocumentEngine.generateCargoOriginXlsx/Pdf` (остатки по источникам, слои, списания по операциям) |
| FR-19 | Protein для пшеницы | выбор 10.5/11.5/12.5/13.5 в `AddLotForm` для груза с признаком `cargoes.is_wheat` (миграция `0012`, правится на «Справочниках») |
| FR-20 | SF на уровне трюма/партии | `hold_cargo_parameters` (`HoldParametersService` — SF и груз трюма на рейс из формы трюма, правка с причиной), `CargoLotService.add` использует SF лота |
| FR-21 | OGV ↔ основной модуль | `OgvService.discharge` транзакционно обновляет `cargo_layers` |
| FR-22 | Разделение ввода и расчёта | формулы только в `src/calc/`, экспорт без формул Excel |

Таблица показывает, где живёт каждое требование, а не что оно закрыто целиком. Частично реализованы четыре требования ([сверка 25.12.2026](docs/analysis/06-implementation-check-2026-12-25.md)): FR-05 и FR-20 — трюм с двумя грузами считается дважды; FR-05 — нет остатка к погрузке по трюму и чистого суточного итога; FR-01 — даты рейса не выводятся; FR-08 — профиль судна показывает трюму без SF `V = 0.0 %` без пометки «не задан SF» (таблица трюмов её ставит; S-19, решение за владельцем). Вне требований: FR-09 — нет DOCX (ТЗ §1.1 даёт его «при необходимости», уточнение FR-09 в `Requirements/fr.md` проекта его исключило); FR-10 — пересчёты в журнал не пишутся, они выводятся из журналируемых входных данных. В AT-13 «Empty Vol %» (процент, `0.0`) и «Hold #» (номер, `0`) оставлены вне формата `0.000` — решение по умолчанию, `docs/testing/scenario-traceability.md`.

## Ключевые возможности (MVP)

- Справочники судов, трюмов, грузов и коэффициентов кранов.
- Создание рейса с произвольным названием основного судна.
- Ввод плана и факта погрузки по трюмам, партиям и судам-источникам.
- Расчёт `remain`, `empty space 98%`, процентов заполнения и итогов с округлением до 3 знаков.
- LIFO-списание партий при выгрузке (последняя загруженная — первая выгружается) с отчётом по остаткам судов-источников.
- SF (Stowage Factor) на уровне трюма / партии / судна.
- Связь модуля OGV с основным Load/Stowage Plan: операции в OGV автоматически обновляют остатки.
- Protein для пшеницы: 10.5%, 11.5%, 12.5%, 13.5%.
- SOF-журнал; лист SOF и PDF — Standard Time Sheet под подпись: шапка с полями печатной формы, судно, рейс, порт, категории словами, замечания, подписи капитана и агента, A4; время — местное время порта, как введено.
- Экспорт Load Plan, OGV, SOF, CRANE CORR. в XLSX и PDF, отчёта о происхождении груза в XLSX и PDF, журнала аудита в XLSX — с историей ревизий; язык документа RU/EN выбирается при экспорте.
- Неизменяемый локальный журнал аудита; роли оператор / супервайзер / администратор / только просмотр (имя и роль указываются при входе; супервайзер и администратор входят с локальным PIN, ADR-0012).
- Темы «день / ночь / контраст» и масштаб интерфейса 100/115/130 % (Ctrl/⌘ `+` `−` `0`), сохраняются между запусками; все пары цветов текста не ниже WCAG AA (проверяется тестом). Печать экранов Load Plan, SOF и OGV из приложения в дневной палитре.
- Локальное резервное копирование и восстановление; автокопии перед закрытием рейса, импортом, восстановлением (не удаляются ротацией) и каждые 30 минут (хранятся последние 10); копия файла базы перед применением миграций новой версии.

## Стек

- **Tauri 2** + Rust — нативная оболочка и доступ к ФС/SQLite.
- **React 19** + **TypeScript** + **Vite** — UI.
- **SQLite** — локальная база данных (через `tauri-plugin-sql`).
- **Vitest** + **better-sqlite3** — unit- и integration-тесты расчётов, сервисов и компонентов; **Playwright** — e2e через IPC bridge; **WebdriverIO** + tauri-driver — Windows smoke; **StrykerJS** и **cargo-mutants** — мутационное тестирование с порогом по модулям (`docs/testing/bdd-tdd-mutation.md`).
- **ExcelJS** — генерация XLSX.

## Установка для разработки

Требования: Node.js 26 (`.nvmrc`), Rust toolchain (`rustup`), системные зависимости Tauri ([docs](https://tauri.app/start/prerequisites/)).

```bash
npm install
npm test                 # Vitest — расчётный модуль
npm run typecheck        # tsc --noEmit
npm run test:mutation:changed  # мутанты в файлах, изменённых относительно origin/main
npm run dev              # Vite dev server (только UI, http://localhost:1420)
npm run tauri dev        # desktop dev — требует rustup
npm run tauri build      # production-билд десктопа
```

Если Rust ещё не установлен:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

## Структура репозитория

```
.
├── CLAUDE.md                                  # guidance для Claude Code
├── README.md
├── TZ_shipping_calculations_offline_v3.md     # техническое задание (источник истины)
├── package.json
├── vite.config.ts
├── vitest.config.ts
├── tsconfig.json
├── index.html
├── src/                                       # React + расчётный модуль
│   ├── calc/                                  # pure CalculationEngine + tests
│   ├── services/                              # сервисный слой (заглушка)
│   ├── components/, pages/                    # UI (заглушки)
│   ├── App.tsx, main.tsx
│   └── assets/
├── src-tauri/                                 # Rust + миграции SQLite
│   ├── src/lib.rs, src/main.rs
│   ├── migrations/0001_initial_schema.sql
│   ├── Cargo.toml, tauri.conf.json
│   └── icons/, capabilities/
├── templates/                                 # XLSX/PDF шаблоны (пока пусто)
├── .claude/skills/                            # доменные skills для Claude Code
│   ├── shipping-calculations/
│   ├── excel-export/
│   ├── acceptance-tests/
│   └── db-migrations/
└── .gitignore
```

## Установка для тестировщика

Сборки — в [GitHub Releases](https://github.com/k0zl0v/VesselAssistant/releases/latest), пока без подписи; с v0.3.0 приложение обновляется само по кнопке в «О программе». Какой файл скачать, как пройти Gatekeeper на macOS и SmartScreen на Windows, как прислать отзыв — [`docs/release-notes-tester.md`](docs/release-notes-tester.md); тот же текст стоит в описании каждого релиза. Отзыв — issue по шаблону `feedback` или сводка и ZIP из «О программе».

## Сборка релиза через GitHub Actions

Workflow `.github/workflows/release.yml` собирает бинарники под **macOS arm64** и **Windows x64** при пуше тега вида `vX.Y.Z`. Полный цикл:

```bash
# Бамп версии в src-tauri/Cargo.toml, src-tauri/tauri.conf.json и package.json (всё одинаковое значение),
# раздел версии в CHANGELOG.md.
git commit -am "chore: release v0.2.1"
git tag v0.2.1
git push origin main v0.2.1
```

Джоба `create-release` сверяет тег с тремя версиями и `CHANGELOG.md` и создаёт черновик. Три сборки (`macos-15`, `windows-2022` онлайн, `windows-2022` офлайн) прогоняют тесты и typecheck и прикладывают:

- `VesselAssistant_X.Y.Z_darwin_aarch64.dmg` — Apple Silicon Mac;
- `VesselAssistant_X.Y.Z_windows_x64-setup.exe` — NSIS, в профиль пользователя, без прав администратора, WebView2 скачивается при установке;
- `VesselAssistant_X.Y.Z_windows_x64-offline-setup.exe` — то же с WebView2 внутри (~300 MB), без интернета;
- `VesselAssistant_X.Y.Z_windows_x64.msi` — Windows Installer, per-machine;
- `.app.tar.gz` — задел под автообновление.

Джоба `publish` после всех сборок прикладывает `SHA256SUMS`, пишет описание из раздела версии `CHANGELOG.md` и инструкции тестировщика и **публикует** релиз. Ручной запуск (**Actions → Release → Run workflow**) только собирает: бандлы остаются артефактами run'а.

## Документация

- [`TZ_shipping_calculations_offline_v3.md`](./TZ_shipping_calculations_offline_v3.md) — полное техническое задание (v3.0). Источник истины для всех бизнес-правил, расчётных формул, схемы БД и приёмочных сценариев.
- [`CLAUDE.md`](./CLAUDE.md) — короткая выжимка для разработки и работы с Claude Code.

## Лицензия

[PolyForm Strict License 1.0.0](LICENSE), Copyright (c) 2026 Andrei Kozlov: только некоммерческое использование, без распространения и без изменений. Код открыт для чтения, но это не open source по определению OSI, поэтому бесплатная подпись Windows через SignPath Foundation и сертификат Certum Open Source Code Signing проекту недоступны (`docs/DISTRIBUTION.md`, «Подпись»).
