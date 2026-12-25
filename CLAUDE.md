# VesselAssistant — Claude Code guidance

Offline-first desktop-приложение для расчётов погрузки/разгрузки судов и оформления судовой документации (Load/Stowage Plan, OGV, Crane Correction, SOF). Работает автономно на судовом ПК без backend и постоянного интернета.

**Статус:** MVP; частично реализованы FR-01, FR-05, FR-08, FR-20 (`docs/analysis/06-implementation-check-2026-12-25.md`), остальные FR и 13 AT закрыты, плюс 25 пользовательских сценариев `Requirements/scenarios.md` (S-1..S-25, трассировка — `docs/testing/scenario-traceability.md`). 1331 Vitest, 19 e2e (Playwright, ×3 повтора стабильно), 40 Rust — всё зелёное, 0 skipped. Mutation score (PROJ-0021/14): `src/calc` 94.85 %, `src/services` 94.92 %, `src-tauri/src` 100 % — пороги 90/90/95. По трассировке 22 сценария покрыты, 3 — частично: причины в том же файле. Требования FR, NFR и AT с тестами и пробелами — `docs/testing/requirements-traceability.md`. Регрессия против реального `Kavkaz IV.xlsx` сходится в пределах 0.001; пробный импорт рабочего файла `Kavkaz IV_ Load St Plan+SOF.xlsx` — все четыре листа, ни одной отклонённой строки (PROJ-0021/10).

## Source of truth

Авторитетный документ — [`TZ_shipping_calculations_offline_v3.md`](./TZ_shipping_calculations_offline_v3.md) (v3.0). При любом противоречии между этим файлом и ТЗ — побеждает ТЗ. Этот файл — короткая выжимка для быстрой ориентации.

**Требования к поведению — в `openspec/`** (ADR-0019): `openspec/specs/<домен>/<возможность>/spec.md`. Перед изменением поведения прочитай спецификации его домена; домен модуля — `openspec/domains.json`. Новое поведение начинается с `openspec/changes/<имя>/`. ТЗ старше спецификации, спецификация старше этого файла. Порядок работы — `docs/testing/bdd-tdd-mutation.md` § 0.

## Tech stack

- **Tauri 2.x** + Rust для нативной части и доступа к ФС/SQLite. Rust — тонкий хост, бизнес-логика в TS. Версии (ADR 0008): `tauri` 2.13, `tauri-plugin-sql` 2.7, `sqlx` 0.9, `libsqlite3-sys` ≥ 0.39 (встроенный SQLite ≥ 3.54, RUSTSEC-2026-0459; гейт — `bundled_sqlite_is_3_54_or_newer`). JS-пакеты `@tauri-apps/*` закреплены через `~` на тех же minor, что Rust-крейты: `tauri build` отказывает при расхождении minor.
- **React 19** + **TypeScript** (strict) + **Vite 7** для UI.
- **SQLite** через `tauri-plugin-sql` (с feature `sqlite`); миграции в `src-tauri/migrations/` регистрируются в `lib.rs`.
- **better-sqlite3** — *только* в тестах. **NOT `node:sqlite`** — Vite/Vitest не резолвят `node:` импорты в worker-pool.
- **Vitest** для unit + integration-тестов.
- **ExcelJS** для XLSX генерации/парсинга. **Импортируется лениво через `await import()`** — иначе вешает 940 KB на initial bundle. `exceljs@4.4.0` не обновлялся с 2024; его уязвимые транзитивы (`unzipper`, `tmp`, `uuid`) подняты через `overrides` в `package.json` — `npm audit --omit=dev` на 25.12.2026 не находит ничего. В приложение попадает собранный `exceljs/dist/exceljs.min.js` (поле `browser`), Node-ветка с `unzipper`/`tmp` работает только в тестах.
- **Tauri-плагины:** `plugin-sql`, `plugin-dialog`, `plugin-fs`, `plugin-opener`, `plugin-updater` (обновление из `latest.json` последнего релиза, свой minisign-ключ; права — только `updater:allow-check` и `updater:allow-download-and-install`; ADR-0016). Capabilities в `src-tauri/capabilities/default.json`: у пользовательских файлов нет статического fs scope — путь открывает `plugin-dialog` в момент выбора; статический scope только `$APPDATA/backups`; opener — только `reveal-item-in-dir`. Строгий CSP в `tauri.conf.json` (`script-src 'self'`, без удалённых источников). Решение и гейты — ADR 0004.
- **PDF** — `pdf-lib` + `@pdf-lib/fontkit` в webview (чистый JS, без `eval`; гейт — `pdf-csp.test.ts`), шрифт — локальный IBM Plex Sans WOFF (`src/assets/fonts/`, OFL) инлайном base64: CSP не пускает `fetch` ассета. `pdf.ts` и `fonts.ts` — отдельные ленивые чанки, XLSX-экспорт их не грузит. Решение — ADR 0009.
- **i18n:** свой минимальный store в `src/i18n/` (en + ru, общие ключи в `en.ts`/`ru.ts` + по файлу на экран в `src/i18n/parts/`), без `i18next`.

## Domain glossary

- **Vessel** — судно (название, флаг, IMO, набор трюмов).
- **Voyage** — рейс: loading port → discharging port, груз, даты, статус (`open` / `closed`).
- **Hold** — трюм: номер, объём в м³, текущий груз и тоннаж.
- **Cargo lot** — партия груза от конкретного судна-источника, загруженная в трюм.
- **Cargo layer** — расчётный слой груза в трюме = партия или её часть; стек слоёв используется для LIFO-выгрузки.
- **OGV** (Ocean Going Vessel) — океанское судно под погрузкой на рейде (например, AAI PRELUDE): свои трюмы с cargo plan, sequence plan, поступления из барж и из трюмов основного судна. Один OGV на рейс (`ogv_vessels`, `OgvVesselService`). Разбор — `docs/ui/excel-reference.md` §1.
- **SOF** (Statement of Facts) — хронологический журнал событий рейса.
- **SF** (Stowage Factor) — удельный погрузочный объём; **разный** для разных трюмов/судов/партий. В рабочем файле — парой: колонка N в ft³/т (51, 44), O в м³/т; импорт берёт O, а N за protein не принимает (protein в рабочем файле нет вовсе).
- **Protein** — % протеина в пшенице. Допустимые значения: 10.5, 11.5, 12.5, 13.5.
- **FillPercent** — допустимый процент заполнения трюма. Для MVP **только 0.98**.
- **Crane correction** — поправка веса по крану. Четыре режима: `from_own` (ИЗ СЕБЯ), `direct` (ПРЯМОЙ ВАРИАНТ, баржа → OGV), `into_own_port` / `into_own_starboard` (В СЕБЯ, по бортам). История замеров `(судно, дата, k)` с флагом исключения, рабочий коэффициент задаётся вручную (`crane_working_coefficients`), лист смены `crane_shift_records`: скорректированный = вес по весам ÷ k. **В остатки трюмов и Load Plan идёт вес по весам**, скорректированный — только в лист CRANE CORR. (`CraneShiftService`, excel-reference §2). Старая таблица `crane_coefficients` удалена миграцией `0010` (её строки перенесены в `0006`).

## Hard business rules (нарушать запрещено)

1. **Округление до 3 знаков после запятой** во всём UI и всех экспортах (`0.000`). Внутреннее хранение может быть точнее. Промежуточные расчёты — без округления.
2. **FillPercent = 0.98** — основной расчёт. 100% — только справочный.
3. **LIFO при выгрузке** внутри каждого трюма: последняя загруженная партия (верхний слой) списывается первой. Ручной выбор нижней партии запрещён.
4. **SF — на уровне `(hold, cargo, vessel/lot)`**, не на уровне груза. Расчёты вместимости и empty space используют SF конкретной строки.
5. **Название основного судна — параметр**. `KAVKAZ IV` нигде в коде/шаблонах/именах сущностей не хардкодить (включая sheet name, имена файлов, default значения).
6. **В полях ввода нет формул**. Вся расчётная логика — только в `src/calc/` (pure) или сервисах. В экспортируемых XLSX — только вычисленные значения, никаких `=SUM(...)`.
7. **Итоговые поля только вычисляемые**, ручной правки не допускают.
8. **Деление на ноль по SF запрещено** — валидация перед расчётом (`capacityTons` бросает).
9. **`RemainHold[h] >= 0`** — отрицательный остаток в UI/экспорте подсвечивается как ошибка.
10. **AT-05 overload guard** в `CargoLotService.add` — лот, превышающий 98% capacity, бросает `AppError('lot.add_overload', {hold_id, hold_no, capacity_tons, projected_remain_tons, overshoot_tons})` (до PROJ-0021/13 — строковый маркер `OVERLOAD:<json>`). UI (`AddLotForm`) считает проверку вместимости вживую и показывает inline-панель перегруза с чекбоксом подтверждения перед `acknowledge_overload: true` — без `window.confirm`.

## Architecture

```
React UI (src/)
   ↓ через t() из src/i18n/
Shell (src/shell/: Rail, VoyageProvider, PageHeader) → Pages (LoadPlan, CargoLayers, Ogv, Sof, Documents, Reference, Tools, Audit)
   ↓
Services (src/services/) — TS, бизнес-логика
   - VoyageService, CargoLotService, OgvService
   - CalculationService (агрегаты по рейсу)
   - SofService, SofTimeSheetService, CraneShiftService, OgvVesselService, DocumentRevisionService
   - ReferenceService (vessels/holds/cargoes/cranes, правка с причиной), PortService (порты с часовым поясом), SofEventTypeService (типовые события SOF), HoldParametersService (SF и груз трюма на рейс)
   - OperationService (перештивка трюм → трюм, журнал операций)
   - SessionService (кто у пульта), RolePinService (PIN супервайзера и администратора), ShiftHandoverService (сводка вахты из audit_log)
   - BackupService (JSON envelope; файл одного рейса), ImportService (XLSX → DB, все четыре листа)
   - DocumentEngine (DB → XLSX/PDF, модель чтения — services/documents/), AuditLogService
   ↓
Db interface (src/services/db.ts)
   ↓                                   ↓
TauriDb (prod, plugin-sql)          NodeDb (tests, better-sqlite3)
   ↓                  ↓
   |          --execute_batch--> src-tauri/src/{batch,commands}.rs (Rust,
   |                              одна IMMEDIATE-транзакция на пуле плагина)
   ↓
SQLite (локальный файл)
   ↑                    ↑
SQL триггеры audit_log   app_session → триггеры подставляют user_id/user_role/reason
(0002_audit_triggers.sql, переписаны в 0003_operator_context.sql)
```

Pure функции (`src/calc/`) — ниже всего, без зависимостей: `round`, `capacity`, `discharge` (LIFO), `time` (SOF intervals).

## Project structure

```
src/
  App.tsx                  # навигационный рельс (разделы ТЗ §10) + VoyageProvider
  shell/                   # Rail, VoyageContext (данные выбранного рейса), PageHeader, NewVoyageDialog
  styles/                  # tokens.css (дизайн-токены, темы day/night/contrast, ADR-0005) + CSS по экрану + print.css; App.css — база и общие классы
  main.tsx                 # React entry
  db.ts                    # TauriDb singleton (рабочая база или демо-песочница по appMode)
  appMode.ts               # режим work/demo: URL базы и папка автокопий (ADR-0014)
  appInfo.ts               # app_info / collect_diagnostics — экран «О программе»
  updater.ts               # tauri-plugin-updater → UpdaterHost; одна проверка при запуске на всё окно (S-25)
  seedDemo.ts              # KAVKAZ IV demo voyage seeder (только в демо-песочнице)
  calc/                    # CalculationEngine — pure functions
    round.ts capacity.ts discharge.ts time.ts
    types.ts index.ts
    __tests__/             # unit-тесты
  services/                # бизнес-логика, зависит от Db
    db.ts db-tauri.ts db-node.ts
    VoyageService.ts CargoLotService.ts OgvService.ts
    CalculationService.ts SofService.ts SofTimeSheetService.ts CraneShiftService.ts
    OgvVesselService.ts DocumentRevisionService.ts ShipProfileView.ts
    ReferenceService.ts PortService.ts SofEventTypeService.ts HoldParametersService.ts AuditLogService.ts
    OperationService.ts importSheets.ts xlsxLimits.ts
    SessionService.ts RolePinService.ts pinHash.ts sessionTrust.ts ShiftHandoverService.ts wheat.ts
    BackupService.ts ImportService.ts DocumentEngine.ts
    OnboardingService.ts DiagnosticsService.ts   # мастер первого запуска; сводка для «О программе»
    UpdateService.ts schemaGuard.ts              # состояния проверки и установки обновления (S-25); отказ базе новее сборки (S-24)
    HoldLotsView.ts
    types.ts sofCategories.ts
    documents/             # model.ts (одна модель чтения XLSX и PDF), pdf.ts (PdfLayout на pdf-lib),
                           # fonts.ts (IBM Plex inline), text.ts (docT(lang, key)), localTime.ts
    __tests__/             # integration-тесты в openTestDb
  components/              # AddLotForm, AddSofEventForm, AuditLogPanel,
                           # BackupPanel, CraneCorrectionPanel, DischargeForm,
                           # ErrorBoundary, ExportButton, HoldTable,
                           # ImportPanel, LanguageSwitcher, NewVoyageForm,
                           # RolePinsPanel, SessionGate, ShiftHandover, SofPanel, VoyageTotals
                           # ui/ — Dialog (защита ввода), NumericInput, TimeInput, ConfirmPanel
                           # corrections/ — ReasonField, StornoDialog, LotCorrectionDialog, HoldLotsPanel
  pages/                   # LoadPlan, CargoLayers, Ogv, Sof, Documents, Reference, Tools, Audit, About
                           # UI-правила — skill `ui-kit`, макеты — docs/ui/
  i18n/                    # index.ts (store + useT hook)
                           # en.ts, ru.ts + parts/<screen>.ts (en/ru parity)
                           # errors.ts (describeError), __tests__/
  assets/fonts/            # IBM Plex Sans Regular/SemiBold WOFF + OFL — шрифт PDF
  fixtures/
    kavkaz-iv.ts           # Appendix C baseline (real xlsx values)

e2e/                       # Playwright over `vite preview` + hand-written IPC bridge
  fixtures.ts seeds.ts tsconfig.json
  tauri-bridge/            # init-script.ts, node-side.ts, install.ts + contract test
  specs/                   # app-boot, s-01/s-04/s-07/s-13, ogv-crane-discharge (S-15), viewer-read-only (NFR-10), storno-correction, role-pin (ADR-0012), demo-build (S-20, S-21)

e2e-smoke/                 # Windows-only: WebdriverIO + tauri-driver, реальный Tauri-хост
  wdio.conf.ts tauri-ipc.ts specs/smoke.spec.ts

docs/
  adr/                     # README.md (MADR short, нумерация 0001+) + записи
  analysis/                # пост-MVP разбор (У1)
  testing/                 # scenario-traceability.md (S-1..S-25 → уровень/тесты/статус), requirements-traceability.md (генерируется),
                           # bdd-tdd-mutation.md (порядок работы)

openspec/                  # требования (ADR-0019): config.yaml, domains.json, sources.json
  specs/<домен>/<возможность>/spec.md   # действующее поведение: требование → источники → сценарий → тест
  changes/<имя>/           # предложенные изменения

src-tauri/
  src/lib.rs               # Tauri Builder + plugins + migrations()
  src/main.rs              # vessel_assistant_lib::run()
  src/batch.rs             # run_batch — одна IMMEDIATE-транзакция, typed bind, rollback
  src/commands.rs          # execute_batch Tauri-команда, соединение из пула plugin-sql
  src/premigrate.rs        # копия файла БД (VACUUM INTO) перед миграциями, плагин до plugin-sql
  src/legacy.rs            # копия установки com.vesselassistant.app в папки нового identifier (ADR-0014)
  src/diagnostics.rs       # команды app_info и collect_diagnostics (ZIP: логи, миграции, integrity_check)
  src/schema_guard.rs      # db_schema_check: версия схемы файла базы только чтением, до Database.load (ADR-0017)
  src/update_selftest.rs   # только с feature update-selftest: самопроверка обновления для scripts/updater-e2e.sh
  migrations/
    0001_initial_schema.sql
    0002_audit_triggers.sql
    0003_operator_context.sql
    0004_immutability_guards.sql
    0005_protein_percent_guard.sql
    0006_crane_model.sql          # режимы, замеры, рабочий k, лист смены
    0007_ogv_vessel.sql           # OGV: судно, трюмы, поступления, sequence plan
    0008_document_revisions.sql   # ревизии экспорта в documents
    0009_sof_time_sheet.sql       # нерасчётные поля шапки Time Sheet
    0010_drop_crane_coefficients.sql  # удаление мёртвой таблицы и её триггеров
    0011_reference_audit.sql      # триггеры аудита vessels/holds/cargoes/cranes
    0012_cargo_wheat_flag.sql     # cargoes.is_wheat — признак пшеницы (FR-19), триггеры аудита cargoes с ним
    0013_port_time_zone.sql       # ports.time_zone (IANA) + аудит портов
    0014_sof_event_types.sql      # справочник типовых событий SOF
    0015_operations_loading_shifting.sql  # operations.cargo_lot_id, shift_allocations
    0016_role_pins.sql            # role_pins — хеш PIN супервайзера/администратора (ADR-0012), аудит без хеша
    0017_reference_active.sql     # флаг active у vessels/holds/cranes/ports (FR-02), триггеры аудита с ним
  tests/                   # common/mod.rs (fresh_db, migrator), batch.rs, migrations.rs, upgrade.rs (апгрейд с v0.1.0, базы старого стека), legacy.rs (копия установки старого identifier), diagnostics.rs (ZIP диагностики, ротация логов), fixtures/ (байты баз от sqlx 0.8.6, контрольные суммы)
  capabilities/default.json
  Cargo.toml tauri.conf.json
  icons/

scripts/
  inspect-xlsx.mjs         # одноразовый дампер xlsx (для разведки)
  generate-import-fixture.ts  # генератор коммитящейся XLSX-фикстуры импорта
  openspec-trace.mjs       # цепочка источник → требование → сценарий → тест: --check, --write, --results
  assert-no-skips.mjs      # падает при любом skipped/todo/pending/N ignored
  verify.sh                # npm run verify: локально то же, что CI-джобы specs, web, audit, rust, + actionlint; стадия mutation — по запросу
  mutation-gate.mjs        # порог mutation score по модулям (FLOORS) над отчётом Stryker или cargo-mutants
  mutation-changed.mjs     # Stryker только по файлам, изменённым относительно базы
  mutation-rust.mjs        # cargo mutants --in-place (+ --in-diff от базы) и тот же гейт
  ci-signing.mjs           # release.yml: подпись macOS/Windows только при полном наборе секретов (ADR-0016)
  sign-windows.ps1         # signCommand Tauri: SSL.com eSigner CodeSignTool
  updater-manifest.mjs     # latest.json релиза, подпись каждого пакета сверена с pubkey
  updater-e2e.sh           # macOS: локальная сборка 0.0.1 обновляется до 0.0.2 через latest.json с 127.0.0.1

stryker.config.mjs         # StrykerJS: mutate src/calc/**, src/services/**; vitest.stryker.config.ts — Vitest под Stryker
src-tauri/.cargo/mutants.toml  # исключения cargo-mutants (Tauri-клей, проверяемый windows-smoke)

.github/
  workflows/release.yml    # тег v*.*.*: черновик → macOS arm64, Windows x64 онлайн и офлайн (подпись по секретам) → SHA256SUMS, latest.json → публикация; dispatch dry-run-release — в удаляемый черновик
  ISSUE_TEMPLATE/feedback.md  # отзыв тестировщика
  workflows/ci.yml         # push/PR/dispatch — см. «Пирамида тестов»
```

## Commands

- `npm install` — зависимости.
- `npm test` / `npm run test:watch` — Vitest (1331 тест). Отдельные уровни и остальные раннеры — «Пирамида тестов» ниже.
- `npm run test:mutation` / `test:mutation:full` / `test:mutation:changed` / `test:mutation:rust` — мутационное тестирование, § «BDD, TDD и мутационное тестирование».
- `npm run typecheck` — три прогона `tsc --noEmit`: корень, `e2e/`, `e2e-smoke/`.
- `npm run build` — production UI (`tsc && vite build`). Initial bundle ~450 KB / 126 KB gzip (после редизайна UI; рост — код экранов и строки) + шрифты IBM Plex (локально, `@fontsource`) + ленивые ExcelJS/DocumentEngine/ImportService чанки; PDF — ещё два ленивых чанка: `pdf-*.js` (pdf-lib + fontkit, ~1.15 MB) и `fonts-*.js` (~236 KB).
- `npm run dev` — только Vite (без Tauri runtime; `TauriDb` упадёт).
- `npm run tauri dev` — desktop dev. Требует `. "$HOME/.cargo/env"` в свежем shell.
- `npm run tauri build` — релиз `.dmg`/`.app` под текущую ОС. Cargo cache держит вторые сборки в ~30 сек.

Релизный flow (см. `release-flow` skill):

```bash
# Бамп версии в трёх файлах одинаково:
#   package.json, src-tauri/Cargo.toml, src-tauri/tauri.conf.json
git commit -am "chore: bump to vX.Y.Z"
git tag vX.Y.Z
git push origin main --tags
# + раздел ## [X.Y.Z] в CHANGELOG.md; GitHub Actions соберёт macOS arm64 + Windows x64 (онлайн и офлайн),
#   приложит SHA256SUMS и опубликует Release (не draft)
```

## Перед push в main

В `main` пушат напрямую, без PR, и несколько агентов сразу. Поэтому **каждый push в `main` сначала проходит `npm run verify`** (`scripts/verify.sh`) в своём worktree, после `git rebase origin/main`. Красный verify — не пушить.

`npm run verify` выполняет те же команды с теми же флагами, что CI-джобы `specs`, `web`, `audit` и `rust` (`.github/workflows/ci.yml`):

- `lint` — `actionlint .github/workflows/*.yml` (`brew install actionlint`). Workflow, который GitHub не разобрал, не запускает ни одной джобы: run 49130431464 — джоба `audit`, вставленная внутрь блока `filters:` у `paths-filter`.
- `specs` — `npm run openspec:validate` (нужна сеть, если пакета нет в кеше npm) и `node scripts/openspec-trace.mjs --check`.
- `audit` — `npm audit --omit=dev --audit-level=high` и `cargo audit --file src-tauri/Cargo.lock` (`brew install cargo-audit`; исключения — только `.cargo/audit.toml`).
- `web` — `npm ci` с нуля, `npm run typecheck`, Vitest с отчётом `reports/unit.json`, `CI=true npm run test:e2e` (отчёт `test-results/e2e.json`), `scripts/assert-no-skips.mjs`, `scripts/openspec-trace.mjs --results`: каждый тест, на который ссылается спецификация, запускался и прошёл.
- `rust` — `cargo test` с логом `test-results/rust.log` и те же гейты пропусков и спецификаций.

Стадия `mutation` (`npm run verify -- mutation`) в набор по умолчанию не входит: Stryker и cargo-mutants по файлам, изменённым относительно `origin/main`, как CI-джобы `mutation-ts` и `mutation-rust` на push. Изменил `src/calc/**`, `src/services/**` или `src-tauri/src/**` — запусти её перед push: красная джоба после push — это красный `main`.

Флаги: `npm run verify -- --no-install` (без `npm ci`, быстрее, но CI всегда ставит с нуля), `npm run verify -- web rust` (только названные стадии). Node — мажор из `.nvmrc`, иначе verify отказывает сразу. Параллельные worktree на одной машине разводят порт e2e: `E2E_PORT=<свободный порт> npm run verify` (в CI — 4173). Команда джобы изменилась в `ci.yml` — тот же commit меняет `scripts/verify.sh`.

Чего verify на macOS не воспроизводит, и чем это закрыто:

| Разница macOS ↔ CI | Что ломает | Защита |
|---|---|---|
| Раннер GitHub ubuntu медленнее Apple silicon в 1.5–2 раза | ожидания Testing Library по умолчанию 1 с: PDF четырёх документов в jsdom — 0.7 с на Mac и 1.1–1.5 с на раннере (runs 49135526775, 49135992265; тот же commit зелёный или красный только от нагрузки) | ожидание, которое охватывает экспорт, берёт явный `timeout` (`EXPORT_WAIT` в `RevisionHistory.test.tsx`, `CargoOriginExport.test.tsx`). Проверка на Mac — прогон под нагрузкой: `for i in $(seq 28); do (yes >/dev/null &); done; npx vitest run <файл>; pkill yes` |
| Регистр имён файлов (APFS не различает, ext4 различает) | импорт `./Foo` файла `foo.ts` зелёный на Mac, красный в CI | `src/__tests__/platform-portability.test.ts`: каждый относительный импорт совпадает с файлом по регистру |
| Платформенные бинарные пакеты (`os`/`cpu` в `package-lock.json`) | `npm ci` ставит вариант машины; пакет, проверенный на darwin-arm64, на linux-x64 может отсутствовать или вести себя иначе | тот же тест: пакет с `os`/`cpu` — только optional и только из известных семейств (`@esbuild`, `@rollup/rollup-*`, `@tauri-apps/cli-*`, `fsevents`); новое семейство добавляют в список после зелёного CI |
| CRLF | файл с CRLF в индексе приходит в Linux как есть; на Windows `actions/checkout` переводит LF в CRLF — кроме `*.sql`: `.gitattributes` держит миграции в LF, иначе контрольные суммы баз Windows и macOS расходятся (ADR-0014; `-crlf`-фикстуры ADR 0008 остались для файлов старого стека) | тот же тест: в индексе только LF, исключение — `src/assets/fonts/OFL-IBM-Plex.txt` |
| `windows-smoke` (настоящий Tauri-хост, WebView2, нативные диалоги, том `D:`, SMB-шара) | всё, что видно только на Windows | локально не воспроизводится. После push дождаться джобы; диалоги — `e2e-smoke/native-dialog.ps1` |
| `--with-deps` у `playwright install` | ставит системные библиотеки Linux | на macOS verify ставит только chromium |

После push — `gh run watch <id> -R k0zl0v/VesselAssistant --exit-status`. Красная джоба: `gh run view <id> --log-failed`, причина с `file:line`; «флейк» без замера на падающем commit и на его базе не пишется.

## Пирамида тестов

| Уровень | Что доказывает | Команда | Фикстуры |
|---|---|---|---|
| `calc` (`src/calc/__tests__/`) | Чистые функции (`round`/`capacity`/`discharge`/`time`) детерминированы, без БД | `npx vitest run src/calc` | inline данные + `src/fixtures/kavkaz-iv.ts` |
| `services` (`src/services/__tests__/`) | Бизнес-логика через реальный SQLite (`better-sqlite3`, `openTestDb`) | `npx vitest run src/services` | `openTestDb()` — применяет всё из `src-tauri/migrations/` по имени файла |
| `components` (`src/components/__tests__/`) | React-компонент + `openTestDb`/jsdom, без Tauri | `npx vitest run src/components` | те же `openTestDb`/`seedReferenceData` |
| `e2e` (`e2e/specs/`) | UI → сервис → SQLite одним прогоном, через рукописный мост `window.__TAURI_INTERNALS__` (не `mockIPC` — теряет третий аргумент `invoke`, нужный `plugin-fs`) над честной сборкой `vite preview` | `npm run test:e2e` | `e2e/seeds.ts`, коммиченная `appendix-c-load-plan.xlsx` |
| `windows-smoke` (`e2e-smoke/specs/`) | То же самое, но настоящий Tauri-хост (`tauri-driver` + `msedgedriver`), только Windows: миграции, `execute_batch`, лог, CSP, отказ fs scope на невыбранный путь, импорт/экспорт/бэкап через настоящий нативный диалог (`e2e-smoke/native-dialog.ps1`, UI Automation) на том `D:` и SMB-шару | `npm run test:smoke` (только на `windows-2022` в CI: шаг «Prepare a second-volume folder and a loopback SMB share» задаёт `VA_SMOKE_LOCAL_DIR`/`VA_SMOKE_SHARE_DIR`) | реальные IPC-команды на живом пуле `plugin-sql`, коммиченная `appendix-c-load-plan.xlsx` |
| `rust` (`src-tauri/tests/`) | Миграции зарегистрированы и непрерывны, `execute_batch` атомарен на одном соединении, базы старого стека (sqlx 0.8.6) открываются и мигрируют, контрольные суммы применённых миграций не изменились | `npm run test:rust` | `common::fresh_db()` — те же файлы `src-tauri/migrations/` через `sqlx::Migrator`; `src-tauri/tests/fixtures/` — байты баз v0.1.0 и v11 от sqlx 0.8.6 и их контрольные суммы (LF и CRLF) |

- **Фикстуры — только коммиченные файлы**, никаких личных путей (`existsSync`/`console.warn`-скип запрещены — см. «What NOT to do»). `appendix-c-load-plan.xlsx` генерируется `scripts/generate-import-fixture.ts` из `src/fixtures/kavkaz-iv.ts` и коммитится; `import-fixture-freshness.test.ts` гейтит дрейф.
- **Мутационное тестирование** — уровнем пирамиды не является: проверяет сами тесты уровней `calc`, `services`, `components` (Stryker) и `rust` (cargo-mutants). CI-джобы `mutation-ts`/`mutation-rust` — на push в `main` по изменённым файлам и на `workflow_dispatch` целиком.
- **CI (`«.github/workflows/ci.yml»`)** — `changes` (path-filter: **консервативный deny-list** — всё, кроме чистой документации `**/*.md`/`.claude/**`/`.vscode/**`/`.gitignore`; `predicate-quantifier: 'every'` обязателен — при умолчании `some` паттерн `'**'` совпадает с любым файлом и `!`-исключения не работают; `npm run build`, который вызывает `tauri build`, компилирует весь `src/**`, поэтому узкий allowlist дважды отставал от реальной зависимости джобы) → `web` (typecheck + Vitest default+json + Playwright json + `scripts/assert-no-skips.mjs`), `audit` (`npm audit --omit=dev --audit-level=high` + `cargo audit` по `src-tauri/Cargo.lock`, бинарь через `taiki-e/install-action`; исключения — только в `.cargo/audit.toml`, каждое с причиной и условием снятия) → `rust`/`windows-smoke` (условно на `changes.rust` или `workflow_dispatch`; расписания нет — без нового коммита CI не запускается). `assert-no-skips.mjs` — жёсткий гейт: `skipped`/`todo`/`pending`/`N ignored` > 0 роняет сборку, пропущенная джоба ничего не доказывает (`CLAUDE.md` уровня vault, § «Диагностика падений»).
- **Пробел: macOS-webview не покрыт автотестом.** Нет headless-раннера для нативного WKWebView. Компенсация — ручной `npm run tauri dev` перед релизом + `cargo test` на `macos-15` внутри `release.yml` (проверяет Rust-слой, не сам webview).
- **Node 26 везде.** Единственный источник — `.nvmrc`; `mise.toml` и `engines` в `package.json` повторяют его, `src/__tests__/node-pin.test.ts` гейтит согласованность и версию запущенной Node. `.github/workflows/{ci,release}.yml` читают `node-version-file: .nvmrc`. `better-sqlite3@12.9.0` не публикует prebuilt под Node 26 (`engines` до 25.x, `npm ci` печатает `EBADENGINE`) и собирается из исходников через `node-gyp` — локально и в CI. После смены Node — `npm rebuild better-sqlite3`, иначе все DB-тесты падают с `NODE_MODULE_VERSION`. npm 11 выполняет install-скрипты зависимостей только по списку `allowScripts` в `package.json`: разрешены `better-sqlite3` (сборка модуля) и `esbuild`, запрещены `edgedriver`/`geckodriver` (скачивание драйверов, smoke берёт `msedgedriver` через `msedgedriver-tool`) и `fsevents` (готовый `fsevents.node` в пакете). Новый пакет со скриптом — `npm install-scripts approve|deny <pkg>`, иначе `npm ci` печатает предупреждение.

## BDD, TDD и мутационное тестирование

Правило владельца (13.12.2026): от каждой ошибки — защита тестом, который доказан красным прогоном и мутантами. Подробно — `docs/testing/bdd-tdd-mutation.md`.

1. **BDD.** Поведение сначала записано требованием и сценарием Given/When/Then в `openspec/` (гейт `src/__tests__/openspec-traceability.test.ts`). Сквозной путь пользователя ещё и `S-N` в `Requirements/scenarios.md` (vault) и строка в `docs/testing/scenario-traceability.md`; правило вне сценариев — имя теста. Имя теста: `S-N: given …, when …, then …` или `given …, when …, then …`. Cucumber не используется. Гейт `src/__tests__/scenario-traceability.test.ts`: каждая строка `S-N` имеет тест `S-N:`, каждый тест `S-N:` — строку.
2. **TDD.** Красный прогон первым: тест до кода и до исправления дефекта, запущен и упал; команда и имя упавшего теста — в Result задачи. Потом минимальный код до зелёного, потом рефакторинг.
3. **Мутанты.** Изменённые файлы `src/calc`, `src/services`, `src-tauri/src` проходят `npm run verify -- mutation`. Выживший мутант — новый тест поведения или запись «эквивалентный: почему» в Result. Пороги по модулям — `FLOORS` в `scripts/mutation-gate.mjs`; ниже порога красные и `npm run test:mutation`, и CI-джобы `mutation-ts`/`mutation-rust`. Порог не опускают без решения владельца.
4. **Тест проверяет содержимое, а не количество.** Журнал аудита, строки экспорта, порты — поле за полем (Research/05: сравнение `audit_log` по числу строк пропустило P0-1).

## Conventions

- **TypeScript strict mode**, никаких `any`. Type-only импорты через `import type` где можно.
- **Расчётные функции (`src/calc/`) pure и детерминированные**. Не читают БД, не зависят от `Date.now()` — время передаётся параметром.
- **Сервисы (`src/services/`) зависят только от интерфейса `Db`** — не от конкретной импл. Это позволяет интеграционным тестам работать через in-memory better-sqlite3.
- **Транзакционность мутаций.** Операция, затрагивающая >1 таблицы, собирается как один `Db.executeBatch(BatchStatement[])` (`OgvService.discharge`, `VoyageService.copy`, `CargoLotService.add`, `OperationService.shift`, `ImportService.applyImport` (весь импорт: справочники, рейс, партии, выгрузки, OGV, SOF, кран), `BackupService.importFromJson`/`importVoyageFromJson`); чтения и проверки — до пакета, в пакет идут только записи: все statement'ы идут на одно соединение из пула `tauri-plugin-sql`, `BEGIN IMMEDIATE`→`COMMIT`/`ROLLBACK` считает Rust (`src-tauri/src/batch.rs`), а не JS. `db.transaction` в сервисах не используется: на `TauriDb` его `BEGIN`/запросы/`COMMIT` — отдельные IPC-вызовы, которые пул может раздать разным соединениям (см. `docs/adr/0002-atomic-writes-execute-batch.md`).
- **Guard закрытого рейса — `withVoyageGuard`** (`src/services/voyageGuard.ts`). Оборачивает `CargoLotService.add/correct/reverse`, `OgvService.discharge/reverse`, `OperationService.shift`, `SofService.create/update/delete`, `HoldParametersService.set`: закрытый рейс отклоняет мутацию, если вызывающий не `supervisor`/`admin` с непустой причиной. Колбэк получает `db`, через который пишет: на закрытом рейсе каждая запись идёт пакетом `withReason`, причина ставится и снимается в той же транзакции (P2-10), в общей строке `app_session` между вызовами её нет. Новый мутирующий метод сервиса — тоже через этот guard, если рейс может быть закрыт.
- **Роль «только просмотр» — `assertCanWrite`** (там же, `voyageGuard.ts`; NFR-10). Сессия с ролью из `ROLES_READ_ONLY` (`viewer`) получает `AppError('role.read_only')` на любой мутации. `withVoyageGuard` вызывает проверку сам; метод вне guard'а (`VoyageService.create/copy/close`, `ReferenceService.create*` (а `update*` и `PortService.update` — `assertCanEditShared`: запись, которой пользуется закрытый рейс, правит только `supervisor`/`admin`), `PortService.create`, `SofEventTypeService.create/update/remove`, `BackupService.importVoyageFromJson`, замеры и рабочие коэффициенты `CraneShiftService`, `BackupService.importFromJson`, `ImportService.applyImport`) вызывает её первой строкой перед записью. Экспорт и запись ревизии документа (`DocumentRevisionService.record`) открыты всем ролям. Новый мутирующий метод добавляется в список `MUTATIONS` в `role-guard.test.ts`. В UI ввод прячет `canEdit` из `useVoyage()` (рейс открыт и роль пишет), причину показывает `LockNote`; правку с причиной (сторно, правка партии, событие SOF закрытого рейса) показывает `canCorrect` (`canEdit` или `supervisor`/`admin` на закрытом рейсе, S-14).
- **Супервайзер и администратор входят с PIN** (`docs/adr/0012-role-pin.md`). PIN 4–8 цифр, по одному на имя и роль, в `role_pins` только соль и хеш PBKDF2-SHA-256 (600 000 итераций, `pinHash.ts`); PIN не попадает ни в базу, ни в журнал, ни в копию. `SessionService.start({..., pin})` проверяет PIN (`RolePinService.verify`); первый вход администратора, пока PIN администратора нет, задаёт его. 5 неверных PIN — блокировка имени и роли на 60 с (счётчик в базе). Доверие — в памяти этого запуска (`sessionTrust.ts`): `assertCanWrite`, ветка закрытого рейса `withVoyageGuard` и `assertCanEditShared` отклоняют строку `app_session` с ролью `supervisor`/`admin` без проверки PIN в этом запуске (`pin.session_unverified`). PIN задаёт, сбрасывает и удаляет только проверенный администратор (`RolePinService.set/remove`, панель на «Инструментах»); эти методы проверяют администратора сами и в `MUTATIONS` не входят. Тест, которому нужен супервайзер или администратор, входит через `signInVerified` (`__tests__/helpers.ts`), а не `start()` без PIN. Копия (`schema_version` 7) переносит хеши; при restore они заменяют локальные, только если в копии есть PIN администратора и локальных PIN нет либо восстанавливает проверенный администратор. Файл рейса PIN не переносит.
- **Исправление ошибки ввода — с причиной, сторно — сверху стека** (`docs/adr/0007-storno-and-corrections.md`). `OgvService.reverse` — только последняя выгрузка трюма; `CargoLotService.correct/reverse` — только партия без списаний; `OgvVesselService.reverseBargeReceipt` — только поступление с баржи (`ogv.receipt_of_discharge`), `CraneShiftService.reverseShiftRecord` — не строка выгрузки краном (`crane.shift_of_discharge`), обе с UI на экранах OGV и «Крановая поправка» (PROJ-0021/15); `ReferenceService.update*`, `HoldParametersService.set` (изменение заданного SF). Причина обязательна (`requireReason` → `correction.reason_required`) и ставится в `app_session.override_reason` внутри того же пакета (`withReason`), поэтому триггеры ставят её на каждую строку исправления.
- **Операции рейса — `loading`, `discharge`, `shifting`** (`docs/adr/0011-operations-shifting-and-voyage-file.md`). Погрузка пишется вместе с партией (`operations.cargo_lot_id`), правка и сторно партии ведут её за собой. Перештивка (`OperationService.shift`) — LIFO с трюма-источника, новые слои тех же партий поверх стека приёмника, части в `shift_allocations`, а не в `discharge_allocations`: итоги рейса не меняются, трюм показывает `shifted_out_tons`/`shifted_in_tons`, Load Plan — последнюю колонку «Shifted ±» (`Loaded − Discharged + Shifted = Remain`). Сторно перештивки — `OperationService.reverse` с причиной, только последней операции её трюмов (`shift.not_last`, ADR-0013). Партию, часть которой перештивлена, не правят (`lot.shifted`). Читатель выгрузок фильтрует `operations.type = 'discharge'`.
- **Файл рейса (FR-15)** — `BackupService.exportVoyageToJson`/`importVoyageFromJson`, конверт `kind: 'vessel-assistant/voyage'`. Импорт добавляет рейс к остальным, справочники сопоставляет по id и имени; рейс того же судна с тем же номером отклоняется целиком (решение владельца по умолчанию). Полное восстановление файл рейса не принимает.
- **Ошибки сервисов — `AppError`** (`src/services/errors.ts`), не голый `Error`/строка. UI переводит через `describeError(e)` (`src/i18n/errors.ts`) — никогда `String(e)` (см. «What NOT to do»). Гейт — `src/__tests__/error-contract.test.ts`: голый `Error` в сервисах только из списка `ALLOWED_BARE_ERRORS` с причиной (`db-tauri.ts` — ошибка базы; `DocumentEngine` — инвариант «нет формул»), у каждого кода есть `error.<code>`, в UI нет `String(e)`. Перегруз партии — `lot.add_overload`, чужая версия копии и битый конверт — `backup.schema_unsupported` и `backup.invalid` (PROJ-0021/13).
- **Автобэкап — обязательный параметр конструктора.** `VoyageService`/`ImportService`/`BackupService` принимают `AutoBackupHook` последним аргументом; продовый код всегда передаёт реальный `AutoBackupService` (`src/autoBackup.ts`), тесты — `NOOP_AUTO_BACKUP` (`src/services/__tests__/helpers.ts`). Не подставлять no-op в прод-код. Ротация (`AUTO_BACKUP_KEEP = 10`) касается только снимков по таймеру; снимки перед закрытием рейса, импортом Excel и restore автоматически не удаляются.
- **Ввод чисел и времени — `NumericInput` и `TimeInput`** (`src/components/ui/`, ADR-0010). `type="number"` и нативный `type="time"` не используются: запятая, пробелы между разрядами и `0830` разбираются `src/calc/input.ts` (`parseDecimal`, `parseTimeInput`, `isCalendarDate`). `Dialog` сам спрашивает «Отбросить введённое?» на Esc/× при введённых данных и не закрывает форму по клику мимо; форма, которая сбрасывает себя после сохранения, передаёт `dirty`.
- **Справочники: отключение и удаление (FR-02, ADR-0013).** `ReferenceService.setActive/remove/usage` для `vessels`, `holds`, `cargoes`, `cranes`, `ports`: используемая запись только отключается (`reference.in_use`), неиспользуемая удаляется, обе с причиной. Списки нового ввода фильтруют `activeOnly`; `list*` возвращают все записи — история и документы видят отключённые. Правки справочников, которые использует рейс, входят в `AuditLogService.listForVoyage`. Трюм и его SF рейса — один пакет: `updateHold`/`createHold` с `voyage_parameters`.
- **Признак пшеницы — `cargoes.is_wheat`** (миграция `0012`), не имя груза. Правило имени (`src/services/wheat.ts`) — только для данных без признака: копия до `schema_version` 5 и груз, который создаёт импорт Excel.
- **ID — `crypto.randomUUID()`**. SQLite `id` колонки — `TEXT PRIMARY KEY`. Исключение: `audit_log.id` — `INTEGER AUTOINCREMENT`.
- **Округление только на границе UI/экспорта** через `formatTons` (или `numFmt = '0.000'` в ExcelJS). В БД и расчётах храним полную точность IEEE 754 double.
- **Все публичные функции CalculationService покрыты тестами**, включая Appendix C baseline (`src/fixtures/kavkaz-iv.ts` → On Board = 23683.955, Total Empty 98% = 15881.924).
- **Перед миграциями — копия файла базы.** `tauri-plugin-sql` мигрирует при первом `Database.load` из webview; плагин `premigrate` (`src-tauri/src/premigrate.rs`) зарегистрирован раньше и в `Builder::build`, до создания окон, пишет `$APPDATA/backups/pre-migrate-<old>-<new>-<UTC>.sqlite`, если применённая версия ниже последней. Сбой копии останавливает запуск. Апгрейд базы v0.1.0 с данными проверяет `src-tauri/tests/upgrade.rs`, в том числе на файлах, которые записал старый стек (`tests/fixtures/`, ADR 0008). Применённую миграцию нельзя менять ни байтом, включая окончания строк: контрольная сумма — SHA-384 текста, и при расхождении плагин не откроет базу. Миграции в LF на любой ОС (`.gitattributes`, гейт `migrations_are_compiled_with_lf_line_endings`).
- **База новее сборки не открывается** (ADR-0017, S-24). `TauriDb.open` до `Database.load` вызывает `db_schema_check`: файл открывается только чтением (без `-wal` — immutable, чтобы не оставить `-wal`/`-shm`), применённая версия выше последней в `migrations()` → `AppError('db.schema_newer')`, `SessionGate` показывает отказ вместо формы входа. Ничего не мигрируется, не пишется и не копируется. Новая URL базы — добавить в `db_file_for_url`.
- **Обновление — только по кнопке** (ADR-0016, S-25). Проверка при запуске показывает строку о новой версии, «О программе» → «Обновления» ставит её; нет связи, нет `latest.json` или платформы в нём — спокойное сообщение, не `ErrorState` (`UpdateService.classifyUpdateError`). Ключ обновлений — `~/.tauri/vesselassistant-updater.key` владельца, пароль в Keychain; в репозитории только открытый ключ.
- **Демо-данные — только в песочнице** (ADR-0014). `vessel_assistant_demo.db` рядом с рабочей базой, те же миграции; режим — `src/appMode.ts` (`localStorage`), смена перезагружает окно. Кнопка демо в рабочей базе открывает песочницу, `seedKavkazDemo` в рабочую базу из UI не пишет. Пустая рабочая база открывает мастер первого запуска (`OnboardingService.setUp`, один пакет); e2e-мост помечает его пройденным (`vessel-assistant.onboarding`).
- **Логи** — `tauri-plugin-log`, 5 MB на файл, не больше 10 файлов (`LOG_ROTATED_FILES_KEPT = 9` + активный). «О программе» собирает ZIP диагностики в Rust (`collect_diagnostics`): путь выбирает нативный диалог хоста, а не webview.
- **Новая SQL миграция?** Два действия: создать `src-tauri/migrations/NNNN_*.sql`, добавить в `migrations()` (`src-tauri/src/lib.rs`). Мирроить в тестах вручную не нужно — `src/services/__tests__/helpers.ts` `openTestDb` читает каталог `src-tauri/migrations/` по маске `\d{4}_.+\.sql` и применяет по имени файла. Страж — `cargo test` (`src-tauri/tests/migrations.rs`): падает, если число файлов ≠ длине `migrations()` или версии не непрерывны с 1.
- **Аудит — автоматический, актор — `app_session`.** SQL-триггеры (`0002_audit_triggers.sql`, актор-колонки добавлены `0003_operator_context.sql`) пишут в `audit_log` для каждого `INSERT/UPDATE/DELETE` 24 таблиц (список — `AUDITED_TABLES` в `src-tauri/tests/migrations.rs`; справочники — с `0011_reference_audit.sql`, порты, типовые события SOF и `shift_allocations` — с `0013`–`0015`, `role_pins` — с `0016`, без соли и хеша, неверная попытка строки не пишет), подставляя `user_id`/`user_role`/`reason` из единственной строки `app_session` (id=1, пишет `SessionService.start()`/`withVoyageGuard`). Сервисы аудит-логирование не вызывают.
- **i18n:** все user-facing строки — через `t('key')`. Новый ключ → добавить в `src/i18n/en.ts` И `src/i18n/ru.ts` (typecheck заставит). Тесты сервисов пишут английские error-messages — это OK, они не пропускаются в UI без `t()`.
- **ExcelJS — динамический импорт.** Любой компонент/сервис, тянущий `exceljs`, должен загружаться через `await import('../services/...')` в момент клика, иначе initial bundle вырастет на ~940 KB.
- **Коммиты на английском**, conventional-commits (`feat`, `fix`, `chore`, `docs`, `ci`, `refactor`, `test`).

## What NOT to do

- ❌ **Хардкодить `KAVKAZ IV`** где бы то ни было — sheet names, файлы экспорта, default-значения, тестовые ассерты. Имя берётся из `vessels.name`.
- ❌ **Использовать единый SF на уровне груза** в расчётах. SF идёт из `cargo_lots.sf` (write time) или `hold_cargo_parameters.sf` (calc time).
- ❌ **Записывать формулы Excel в экспортируемые XLSX.** Только числовые значения. `DocumentEngine` имеет defensive sweep, бросающий при формуле в ячейке.
- ❌ **Импортировать `node:sqlite`.** Vite/Vitest не справляются. Используется `better-sqlite3` (есть в devDependencies).
- ❌ **Импортировать `exceljs` или `DocumentEngine`/`ImportService` синхронно** в файлах, грузящихся на старт (App, pages). Только через `await import()` в момент действия пользователя.
- ❌ **Хардкодить английские строки в UI.** Через `t()` всегда.
- ❌ **Позволять пользователю выбрать «снять с нижней партии»** — это нарушает LIFO. Корректировка — сторно последней выгрузки трюма или правка/сторно партии без списаний, с причиной в audit trail (ADR-0007).
- ❌ **Округлять промежуточные расчёты** — только финальное отображение/экспорт.
- ❌ **Грузить шрифт PDF по URL, через `fetch` или ослаблять CSP ради PDF.** Шрифт — только `?inline` из `src/assets/fonts/` (ADR 0009).
- ❌ **Писать в документ ключ категории SOF (`nor_tendered`) или время в UTC ISO.** Категория — `sofCategoryText(lang, key)`; время событий — как введено (местное время порта); «Generated» — `formatLocalStamp`.
- ❌ **Класть SOF первым листом в XLSX-экспорт.** Excel/Numbers открывают первый лист по умолчанию; пустой SOF выглядит как сломанный экспорт. Порядок: vessel-name (Load Plan) → SOF → OGV → CRANE CORR.
- ❌ **Добавлять свой audit-вызов в сервисы** — триггеры покроют. Дублирование запутает.
- ❌ **Делать API-вызовы к внешним сервисам** в основных функциях (offline-first).
- ❌ **Расширять статический fs scope под пользовательский файл** (`$HOME/**`, `$DOCUMENT/**`, том). Пользовательский путь — только через `dialog.open`/`dialog.save`; `security-config.test.ts` и smoke-шаг 7 это гейтят (ADR 0004).
- ❌ **Ссылаться на GitHub Action по тегу** (`@v4`). Только полный SHA с комментарием-версией: `uses: owner/action@<sha> # vX.Y.Z`.
- ❌ **Запускать Rust команды без `. "$HOME/.cargo/env"`** в свежем shell — `--no-modify-path` использовался при установке `rustup`.
- ❌ **`cargo check`/`cargo build` через `cd src-tauri`** — лучше через `--manifest-path src-tauri/Cargo.toml`. cwd может неожиданно сброситься.
- ❌ **`setError(String(e))` в обработчиках.** Текст ошибки — `describeError(e)`; техническая строка — только в свёрнутых «Подробностях» (`ErrorState.details`).
- ❌ **`it.skip`/`maybeIt`/`existsSync`-скип, зависящий от наличия личного файла.** Отсутствующая фикстура — красный тест, не пропущенный (`scripts/assert-no-skips.mjs` это гейтит). Фикстуры — коммиченные файлы, не личные пути разработчика.
- ❌ **`BEGIN`/`COMMIT` вручную через `plugin-sql` в новом коде.** Для одной таблицы — обычный `execute`; для нескольких — `executeBatch` (Rust-уровень, атомарность на одном соединении). `db.transaction` в сервисах не осталось; метод живёт в интерфейсе `Db` только ради `NodeDb`-тестов и образцом не служит. Ручной `BEGIN` через plugin-sql не гарантирует то же соединение на последующих вызовах — наблюдалось вживую в `tauri build` на `CargoLotService.add` (лог: `cannot rollback - no transaction is active`, затем `cannot start a transaction within a transaction`); Vitest и e2e-мост этого не видят — у них одно соединение better-sqlite3.

## Lessons from MVP build (для будущих изменений)

- **Параллельные агенты на аддитивном коде работают.** Wave 1 (DocumentEngine extension + BackupService + ImportService) — 3 агента, нулевые конфликты, потому что каждый писал в свои файлы. Конфликтные изменения (i18n, общий tsconfig) — solo.
- **`audit_log.id` AUTOINCREMENT + триггеры × BackupService.importFromJson коллизия.** Триггеры на бизнес-таблицах писали свои строки во время restore, а `audit_log_dedupe_explicit_id` молча отбрасывал строки снимка с теми же `id`: журнал переписывался на оператора принимающего ПК (P0-1 ревью 13.12.2026). Сейчас restore в одном пакете снимает триггеры аудита бизнес-таблиц на время вставки и восстанавливает их из `sqlite_master` (`docs/adr/0006-restore-keeps-the-audit-log.md`). Новый триггер аудита называть `audit_<table>_<action>`, иначе restore его не снимет.
- **`hold_cargo_parameters.sf` — кеш SF от первого лота в `(voyage, hold, cargo)`.** `CargoLotService.add` авто-создаёт строку при первом лоте; **последующие лоты НЕ перезаписывают** SF (один SF на трюм, как в исходном Excel). При расчётах capacity берётся из `hold_cargo_parameters`, не из `cargo_lots`.
- **AT-05 SF-источник для guard.** Overload-проверка использует SF *самого нового лота* (`input.sf`), а не уже сохранённый в `hold_cargo_parameters`. Логика: оператор сейчас декларирует физику этого груза — этим и проверяем.
- **Cross-compile macOS → Windows для Tauri невозможен.** Установщики используют WiX/NSIS — Windows-specific. Решение: GitHub Actions matrix.
- **Tag формат `vX.Y.Z`** — workflow триггерится только на `v*.*.*`. Без `v` префикса не сработает (был такой инцидент).
- **Бинарь не подписан, пока владелец не купит сертификаты** (`release.yml` подписывает при секретах, ADR-0016) Apple Developer ID / Authenticode. На macOS 15+ — «Всё равно открыть» в «Конфиденциальность и безопасность» или `xattr -dr com.apple.quarantine`. На Windows — SmartScreen More info → Run anyway. Инструкция тестировщика — `docs/release-notes-tester.md`.
- **БД при апгрейде .dmg сохраняется** — она в `~/Library/Application Support/io.github.k0zl0v.vesselassistant/` (до v0.1.0 — `com.vesselassistant.app/`, её копирует `legacy.rs`), .app-бандл лежит отдельно в `/Applications/`.
- **Лицензия — PolyForm Strict 1.0.0** (`LICENSE`): не OSI, поэтому бесплатная подпись SignPath/Certum Open Source недоступна.
- **`exceljs` тащит 940 KB.** Любой новый сервис с экспортом/парсингом — обязательно lazy import.

## Skills

В `.claude/skills/` размещены доменные skills, которые подгружаются автоматически:

- `shipping-calculations` — формулы из §5, LIFO, AT-05 overload guard, контрольные значения.
- `excel-export` — структура листов, defensive no-formula sweep, lazy-import requirement, Load Plan FIRST правило.
- `acceptance-tests` — сценарии AT-01..AT-13 с указанием где покрыты, плюс как заводить новый пользовательский сценарий (`S-N` из `Requirements/scenarios.md`) и его автотест.
- `db-migrations` — схема таблиц из §9, audit triggers (актор — `app_session`), регистрация миграций в `lib.rs` (2 шага + `cargo test`-страж).
- `service-layer` — Db interface, `AppError`/`executeBatch`/`withVoyageGuard`, автобэкап-DI, как добавить новый сервис.
- `i18n` — useT, en/ru parity, ключевые соглашения.
- `release-flow` — версии в 3 файлах и CHANGELOG, тег формат, GitHub Actions (черновик → три сборки → SHA256SUMS → публикация), identifier и пути данных.

Архитектурные решения без «истории вопроса» в самом коде — `docs/adr/` (MADR short form, `docs/adr/README.md` — конвенция и список).
