# Трассировка сценариев S-1..S-19

Соответствие между пользовательскими сценариями `Requirements/scenarios.md` (vault, проект VesselAssistant, не в этом репозитории) и автотестами репозитория. Обновляется при любом изменении сценариев или их покрытия — вручную, отдельного CI-гейта на актуальность этого файла нет.

Сверено с кодом тестов 10.11.2026: каждый шаг, каждое число ожидаемого результата и каждый отказ сценария сопоставлены с утверждением теста. Прежняя версия называла покрытыми 17 сценариев; сверка показала пять, остальное закрыто тестами в той же ветке или записано ниже как расхождение.

## Уровни пирамиды (см. `CLAUDE.md` § «Пирамида тестов»)

| Уровень | Команда |
|---|---|
| `calc` | `npx vitest run src/calc` |
| `service+SQLite` | `npx vitest run src/services` |
| `UI-компонент` | `npx vitest run src/components` |
| `e2e` | `npm run test:e2e` |
| `windows-smoke` | `npm run test:smoke` (Windows-only) |
| `rust` | `npm run test:rust` |

## Статусы

- **покрыт** — сценарий и его штатные отказы по пути проверены автотестом на заявленном уровне.
- **частично** — часть сценария проверена, часть — нет; причина обязательна.
- **не покрыт** — на сценарий нет автотеста; причина обязательна.

Тест сценария называется с префиксом `S-N:` — так он находится поиском по номеру. Тесты без префикса перечислены в таблице поимённо.

## Таблица

| Сценарий | Уровень (по scenarios.md) | Покрывает FR/AT | Статус | Тесты | Пробел/причина |
|---|---|---|---|---|---|
| S-1. Погрузка партии с баржи поверх лежащего слоя | `e2e`, приоритет | FR-03, FR-05, FR-10, FR-17, FR-19, FR-20; AT-10 | покрыт | `e2e/specs/s-01-load-lot.spec.ts` — `S-1: a VELES lot is loaded over DIANA MARIA through the form, recalculated and audited with the operator name` (план и факт 1200 т вводятся формой и читаются из БД); атомарность записи партии и слоя — `src/services/__tests__/cargo-lot.test.ts` | — |
| S-2. Партия переполняет трюм сверх 98 % | `UI-компонент` | FR-03, FR-05, FR-08; AT-05 | покрыт | `src/components/__tests__/AddLotForm.test.tsx` — четыре теста `S-2:` (панель перегруза и отмена, подтверждение, граница 784 т, пересчёт сохранённого рейса: `RemainHold[1]` 785.000, `EmptySpace98[1]` −1.000, ноль в `TotalEmpty98`); `src/services/__tests__/calculation.test.ts` — `S-2: after the acknowledged lot B …` | Решение принимается inline-панелью с чекбоксом, а не диалогом «Отмена / Подтвердить», как сказано в сценарии. |
| S-3. Создание рейса и расчёт свободного места под следующую баржу | `UI-компонент` | FR-01, FR-02, FR-05, FR-08, FR-16, FR-20; AT-01, AT-09 | частично | `src/services/__tests__/reference.test.ts` — три теста `S-3:` (`createVessel`, `createHold`, рейс целиком через сервисы: 25684.955 и 13880.924); `src/components/__tests__/NewVoyageDialog.test.tsx` — `S-3: creates an open voyage for NORD STAR …`; `src/components/__tests__/HoldTable.test.tsx` — `EmptySpace98 for holds 1–5 equals the S-3 values in 0.000 format…`, три теста `S-3:` (строка итогов, груз трюмов 2 и 4, «не задан SF» под `ru`), `a hold with no SF is marked…` | Шаг 2 в продукте невыполним как написан: форма трюма принимает номер и объём, SF и груз приходят с первой партией (`ReferenceService.createHold`). К концу шага 3 состояние совпадает со сценарием. Решение — за владельцем: править сценарий или форму. |
| S-4. Выгрузка на океанское судно через OGV | `e2e`, приоритет | FR-04, FR-05, FR-08, FR-17, FR-21; AT-02, AT-12 | частично | `e2e/specs/s-04-ogv-discharge.spec.ts` — `S-4: OGV discharge recalculates the load plan; a short hold is rejected whole in Russian` (диалог показывает груз и остаток, редактируемых полей SF и груза нет); `src/components/__tests__/DischargeForm.test.tsx` — два теста `S-4:` и порядок LIFO на трёх слоях | Диалог выгрузки не показывает SF трюма: 1.440 видно только в строке таблицы Load Plan до открытия диалога. |
| S-5. Двухслойное LIFO-списание в одном трюме | `service+SQLite` | FR-17, FR-21; AT-07, AT-08 | покрыт | `src/services/__tests__/ogv.test.ts` — `AT-07: …`, `AT-08: …`, три теста `S-5:` (слои VELES 0.000 / DIANA MARIA 1400.000 в SQLite, цепочка распределений из строк БД, отказ 1401 т); `src/calc/__tests__/discharge.test.ts` — `AT-07`, `AT-08` | — |
| S-6. Отчёт по происхождению груза для таможни | `service+SQLite` | FR-18, FR-09; AT-07, AT-08 | частично | `src/services/__tests__/discharge-history.test.ts` — три теста `S-6:` (списания по операциям, единственный ненулевой слой, сумма по источникам); `src/components/__tests__/CargoLayersPage.test.tsx` — три теста `S-6:` (DIANA MARIA 1400.000 и VELES 0.000 на экране) | Шаг 3 не реализован: экспорта отчёта по происхождению нет ни на экране, ни в `DocumentEngine` (в книге нет листа остатков по источникам). FR-18 требует «показывает и экспортирует». |
| S-7. Ведение SOF с переходом через 24:00 | `e2e`, приоритет | FR-02, FR-07, FR-08; AT-04 | покрыт | `e2e/specs/s-07-sof-midnight.spec.ts` — `S-7: SOF events across midnight are entered through the form fields, ordered, checked and exported` (три отказа по пути; на листе SOF ровно два события) | — |
| S-8. Крановая поправка веса | `service+SQLite` | FR-04, FR-06, FR-08; AT-03 | покрыт | `src/services/__tests__/crane.test.ts` — `corrected = scale ÷ working coefficient: 2154 / 1.13 = 1906.195`, `records the whole §2 shift: 8 835.000 by scales → 8 405.971 corrected, delta −429.029`, `rejects non-positive scale weights and an empty shift`, четыре теста `S-8:` на демо-рейсе (остатки трюмов не меняются, отказ 2025-10-18, отрицательный вес, откат пакета) | — |
| S-9. Ежедневный экспорт документов | `UI-компонент` | FR-09, FR-16; AT-06, AT-09, AT-13 | частично | `src/components/documents/__tests__/RevisionHistory.test.tsx` — три теста `S-9:` (файл и ревизия с номером, временем, оператором, путём и размером; вторая ревизия; отмена диалога); `src/services/__tests__/document-engine.test.ts` — три теста `S-9:` на состоянии конца S-4 (листы, строки OGV 1177 / 824, итоги, NORD STAR в ячейке заголовка и имени листа, нет формул), `AT-13: every numeric cell is 0.000 on all four sheets, except Empty Vol % (0.0, load plan J) and Hold # (0, OGV E)`, `uses the actual vessel name for the load plan sheet, never hard-coded` | 1. Ветка PDF: FR-09 отложен (`Requirements/fr.md` § «Открытые вопросы» п.1), PDF в коде нет. 2. Не каждая числовая ячейка имеет формат `0.000`: «Empty Vol %» листа Load Plan — `0.0`, «Hold #» листа OGV — `0` (`DocumentEngine.ts`); тест закрепляет ровно эти два исключения. Считать ли их нарушением AT-13 — решение владельца. |
| S-10. Передача рейса в офис файлом проекта | `service+SQLite` | FR-14, FR-15, FR-19 | частично | `src/services/__tests__/backup.test.ts` — `S-10: PC B takes an auto-backup of its own database before the import, then the voyage is in its list`, `S-10: lots, layers (DIANA MARIA 1400.000, VELES 0.000), allocations (500 / 700 / 200) and SOF events on PC B match PC A field for field`, `S-10: a snapshot carrying protein 14.0 is rejected whole, before any auto-backup` | 1. Журнал аудита рейса на ПК B не совпадает с ПК A: записи создания переписываются триггерами на оператора ПК B и время импорта, из копии выживают только записи с незанятыми номерами (`BackupService.importFromJson` пишет аудируемые таблицы раньше `audit_log`, триггер `audit_log_dedupe_explicit_id` молча отбрасывает совпавшие id). Дефект продукта, теста нет. 2. В интерфейсе нет файла проекта одного рейса: есть полная копия и восстановление с заменой базы. |
| S-11. Восстановление базы на другом компьютере после сбоя | `service+SQLite` | FR-13, FR-14 | частично | `src/services/__tests__/backup.test.ts` — `S-11: restoring with a real AutoBackupService first writes auto-*-restore.json of the replaced state`, `S-11: the restore replaces a database with data of its own; the auto-copy holds the former B, every table of B but audit_log equals A by dump`, `S-11: %s is rejected — no auto-copy is taken and B stays unchanged by dump` (четыре вида повреждённого файла); `src/components/__tests__/ToolsPanels.test.tsx` — два теста `S-11:` | «База B совпадает с базой A» выполняется для всех таблиц, кроме `audit_log`: тот же дефект, что в S-10, плюс журнал B не очищается при замене (он неизменяем по FR-10). |
| S-12. Перенос данных из старого Excel | `service+SQLite` | FR-05, FR-12, FR-14, FR-19 | частично | `src/services/__tests__/import.test.ts` — `applyImport persists data so CalculationService matches KAVKAZ_IV_TOTALS` (выгрузки с номерами трюмов), `S-12: cells that carry formulas import their calculated values`, `S-12: a WHEAT lot row with protein 14.0 is not imported; the log names sheet, cell and reason, the other rows are imported`; `src/components/__tests__/ToolsPanels.test.tsx` — `previews the holds, warns about the row FR-19 rejects, applies and points the shell at the new voyage` | 1. Листы SOF, OGV, CRANE CORR. не импортируются: `ImportService` разбирает лист грузового плана, выгрузка восстанавливается из его итоговых ячеек. 2. Предпросмотр показывает значения по трюмам, а не число строк по листам. 3. Автокопия создаётся при применении импорта, а не при выборе файла. 4. Фикстура синтетическая (`appendix-c-load-plan.xlsx`), рабочего файла в репозитории нет. |
| S-13. Закрытие рейса и режим только для чтения | `e2e`, приоритет | FR-01, FR-09, FR-10, FR-14 | покрыт | `e2e/specs/s-13-close-voyage.spec.ts` — `S-13: closing asks first, snapshots, audits, and leaves the voyage read-only`; `src/services/__tests__/voyage-guard.test.ts` — обходные вызовы и `S-13: the status of a closed voyage cannot go back to open — rejected for an operator and for a supervisor, nothing changes` | Отдельного вызова «изменение параметров трюма» в сервисах нет: `hold_cargo_parameters` пишет только `CargoLotService.add`, он под guard'ом и проверен. |
| S-14. Корректировка закрытого рейса ролью с правом | `service+SQLite` | FR-01, FR-07, FR-10 | покрыт | `src/services/__tests__/sof.test.ts` — `supervisor with a reason changes time_to; audit keeps old/new/user/role/reason`, `supervisor without a reason → voyage.closed_reason_required, event keeps 04:00`, `operator, even with a reason → voyage.closed, event keeps 04:00` | В интерфейсе корректировки нет: супервайзер видит закрытый рейс только для чтения, поля причины нет ни в одной форме. Сценарий откладывает UI до решения по ролевой модели. |
| S-15. Выгрузка краном в трюм океанского судна | `e2e`, приоритет | FR-04, FR-06, FR-08, FR-17, FR-21, FR-23 | покрыт | `e2e/specs/ogv-crane-discharge.spec.ts` — `S-15: discharge into the OGV with a crane — scale weight off the hold, corrected weight on the crane sheet` (коэффициент 1.060, превью LIFO по слою VLADIMIR, оба отказа, слои после проводки); `src/services/__tests__/ogv-vessel.test.ts` — четыре теста `S-15:` (нет коэффициента, вес больше остатка, откат пакета, слои) | — |
| S-16. Погрузка океанского судна и контроль cargo plan | `service+SQLite` | FR-08, FR-21, FR-23 | покрыт | `src/services/__tests__/ogv-vessel.test.ts` — `barge 56 753.045 + main holds 2 001.000 = loaded 58 754.045; plan 69 000 → remains 10 245.955`, `OGV hold 5 = 6 938.661 + 824 = 7 762.661; holds 4 and 1 are over plan by 4.140 and 64.270`, `one OGV per voyage`, четыре теста `S-16:` на демо-рейсе (семь трюмов, пересчёт и смена шага после поступления, второй OGV, тоннаж 0 и −5) | Отказ на тоннаж ≤ 0 проверен по тексту: `OgvVesselService.addBargeReceipt` бросает голый `Error`, а не `AppError`. |
| S-17. Рабочий коэффициент крана из истории замеров | `service+SQLite` | FR-06, FR-10 | покрыт | `src/services/__tests__/crane.test.ts` — `measurements: add, exclude an outlier, average over the included (ПРЯМА / Кран 1 → 1.116)`, `working coefficient: history kept, the same day replaced, lookup by date`, `freezes the coefficient on the line: a later working value does not rewrite past shifts`, `rejects a measurement with a bad date or a non-positive coefficient`, два теста `S-17:` (среднее до и после замера, отрицательный коэффициент) | Дата проверяется по формату: `2025-13-45` проходит валидатор, теста на это нет. |
| S-18. Шапка Standard Time Sheet и суточная выгрузка | `service+SQLite`, `calc` | FR-07, FR-10 | покрыт | `src/calc/__tests__/laytime.test.ts` и `src/calc/__tests__/time.test.ts` — по тесту `S-18:` (вехи из журнала 80 событий; `Disch 24hrs` и `Total disch` 2001.000 за 01.05.2026); `src/services/__tests__/seed-demo.test.ts` — три теста `S-18:`; `src/services/__tests__/sof-time-sheet.test.ts` — запись шапки, отрицательный вес, закрытый рейс; `src/components/__tests__/SofPage.test.tsx` — два теста `S-18:` | — |
| S-19. Свободный объём трюма под следующую баржу | `UI-компонент` | FR-05, FR-08 | частично | `src/services/__tests__/calculation.test.ts` — свободный объём трюмов 1–5 и заполнение трюма № 5; `src/components/__tests__/ShipProfile.test.tsx` — `draws holds stern → bow (№5 … №1) with V % and free volume from the Excel profile` | Отказ «трюм без SF» расходится с продуктом: профиль судна показывает такому трюму `V = 0.0 %` и свободный объём без пометки ошибки, `calculation.test.ts` закрепляет это поведение. Таблица трюмов помечает «не задан SF» (S-3). Решение — за владельцем: править сценарий или профиль. |

## Требования вне сценариев

**FR-10, экспорт журнала аудита.** Сценариями не описан; S-1, S-13 и S-14 проверяют запись в журнал, а не выгрузку. Экспорт проверяет `src/services/__tests__/audit-export.test.ts` на уровне `service+SQLite`: `AuditLogService.listForVoyage` и `DocumentEngine.generateAuditLog`. В выгрузку попадают записи только этого рейса, включая `discharge_allocations` удалённой операции. Кнопку `AuditExportButton` автотест не покрывает: как и `ExportButton`, она вызывает Tauri-плагины `dialog`/`fs`.

**NFR-10, роль «только просмотр».** Сценариями не описана. Сессия с ролью `viewer` получает `role.read_only` на любой мутации сервисного слоя, просмотр и экспорт ей открыты:
- `src/services/__tests__/role-guard.test.ts` — 29 мутирующих вызовов сервисов, каждый отклонён, дамп базы не меняется; тот же вызов проходит проверку роли для оператора;
- `e2e/specs/viewer-read-only.spec.ts` — `NFR-10: a viewer reads and exports the voyage; input is hidden and the service refuses it`.

Не покрыто: формы справочников, импорта и восстановления остаются видимыми наблюдателю и отвечают отказом сервиса; права роли «администратор» сверх супервайзера не определены требованиями.

**Читаемость на ночной вахте (UX-разбор, п. 14; ADR-0005).** Сценариями не описана. Темы «день / ночь / контраст», масштаб 100/115/130 %, печать Load Plan, SOF, OGV:
- `src/styles/__tests__/contrast.test.ts` — каждая пара «текст / подложка» каждой темы ≥ 4.5:1 (контрастная тема — ≥ 7:1 у основных чернил), все токены в `color:` всех CSS-файлов покрыты таблицей пар, литеральных цветов вне `tokens.css` нет;
- `src/shell/__tests__/display.test.tsx` — хранение между запусками, отбрасывание неизвестных значений, шаги масштаба, горячие клавиши, переключатель в рельсе;
- `e2e/specs/display-themes-print.spec.ts` — `theme and UI scale switch from the rail and the zoom hotkeys and survive a restart`, `print: Load Plan, SOF and OGV drop the rail and the controls and print in the day palette at 100 %` (печать — эмуляция `@media print`; с `VA_EVIDENCE_DIR` пишет скриншоты и PDF).

Не покрыто: системный диалог печати и нативный `zoom` в WKWebView (macOS) — автотестом не проверяются.

## Расхождения продукта со сценариями

Тест на такой пункт не пишется, пока владелец не решил, что править.

| Сценарий | Что нужно по сценарию | Что делает продукт |
|---|---|---|
| S-3, шаг 2 | трюм сохраняется с SF и грузом | форма трюма принимает номер и объём; SF и груз приходят с первой партией |
| S-4, шаг 1 | диалог выгрузки показывает SF трюма | SF в диалоге нет |
| S-6, шаг 3 | отчёт по происхождению экспортируется | экспорта нет |
| S-9 | каждая числовая ячейка `0.000`; PDF | два столбца в `0.0` и `0`; PDF нет |
| S-10, S-11 | журнал аудита переносится без потерь | записи создания переписываются на оператора принимающего ПК |
| S-10 | импорт файла проекта одного рейса | только полное восстановление с заменой базы |
| S-12 | листы SOF, OGV, CRANE CORR.; число строк по листам в предпросмотре | импортируется лист грузового плана |
| S-14 | супервайзер правит событие закрытого рейса с причиной | правка есть в сервисе, в интерфейсе её нет |
| S-19 | трюм без SF: заполнение не считается, трюм помечен | `V = 0.0 %` и свободный объём без пометки |

## Итог

11 из 19 — `покрыт` (S-1, S-2, S-5, S-7, S-8, S-13…S-18), 8 — `частично` (S-3, S-4, S-6, S-9, S-10, S-11, S-12, S-19), 0 — `не покрыт`. У каждого частичного сценария причина — расхождение продукта со сценарием или нереализованная функция, а не отсутствие теста.
