# 0009. Documents for signature: PDF in the webview with pdf-lib, embedded IBM Plex, a document language, local time

- Status: accepted
- Date: 2026-12-13

## Контекст

FR-09 требует XLSX и PDF для Load/Stowage Plan, OGV, Crane Correction и SOF; AT-06 — документы «пригодны для печати и подписания»; FR-18 и S-6 шаг 3 — экспорт отчёта о происхождении груза. До Tasks/05 PDF не было вовсе, лист SOF в XLSX был голой таблицей с ключами категорий (`nor_tendered`), а «Generated» печатался в UTC ISO (Research/06, H-23…H-26). Ограничения: строгий CSP webview (ADR 0004: `script-src 'self'` — без `eval`/`new Function`; `connect-src` — только IPC, поэтому `fetch` ассета невозможен; удалённых шрифтов нет), офлайн, кириллица в документах (NFR-13), бизнес-логика в TS, Rust — тонкий хост.

## Решение

- **PDF строится в webview библиотекой `pdf-lib` + `@pdf-lib/fontkit`** (`src/services/documents/pdf.ts`, `PdfLayout`): A4, у каждого документа пакета своя бегущая шапка «название · судно · рейс» и своя нумерация «Page n of N», таблицы повторяют строку заголовка после разрыва страницы, у SOF — поле «Remarks» и блоки подписей Master / Agent (Name, Signature, Date, Stamp). Обе библиотеки чистый JS без `eval` и `new Function` — это гейтит `src/services/__tests__/pdf-csp.test.ts`, а `e2e/specs/s-09-pdf-export.spec.ts` собирает PDF в продовой сборке под CSP Tauri (`vite preview`).
- **Шрифт — локальный IBM Plex Sans** (Regular и SemiBold, WOFF из официального дистрибутива, SIL OFL 1.1, `src/assets/fonts/`), встраивается в чанк как base64 через `?inline` и подмножеством (`subset: true`) в PDF. Пакет `@ibm/plex-sans` в зависимости не добавлен: у него телеметрический `postinstall`.
- **Ленивая загрузка в три ступени.** UI импортирует `DocumentEngine` (с ExcelJS) в момент клика; `generatePdf`/`generateCargoOriginPdf` догружают `pdf.ts` (pdf-lib, fontkit) и `fonts.ts` отдельными чанками. Экспорт XLSX их не тянет.
- **Одна модель чтения на оба формата** — `src/services/documents/model.ts` (шапка рейса, партии с protein, SOF с вехами Time Sheet, строки OGV, кран, происхождение груза). XLSX и PDF печатают одни и те же значения; PDF пишет числа текстом с теми же знаками, что `numFmt` XLSX (`fixed3` = `0.000`, `fixed1` = `0.0`).
- **Язык документа** — параметр `lang: 'en' | 'ru'` у каждого метода `DocumentEngine`; тексты — ключи `doc.*` (`src/i18n/parts/docExport.ts`) и уже существующие `sof.category.*`, `sof.sheet.field.*`, `cranes.mode.*` через `docT(lang, key)` (`documents/text.ts`), а не через UI-стор. По умолчанию — язык интерфейса; на экране «Документы» его можно сменить. Имена листов книги не переводятся (`SOF`, `OGV`, `CRANE CORR.`), кроме листа отчёта о происхождении. Журнал аудита — тоже на языке документа, причина листов — ADR 0018.
- **Время.** Даты и время событий рейса — местное время порта, как его ввёл оператор; ничего не пересчитывается (часового пояса порта в модели нет, Tasks/10). «Generated» — местное время ПК со смещением: `2026-12-13 16:05 UTC+03:00` (`formatLocalStamp`).
- **Ревизии.** Каждый сохранённый файл — строка `documents` своего вида: `load_plan`, `documents_pdf` (пакет из четырёх документов), `sof_pdf`, `cargo_origin_xlsx`, `cargo_origin_pdf`, `audit_log`. Номер ревизии считается по виду.

## Альтернативы

- **`window.print()` / `@media print` + «Сохранить как PDF» системного диалога.** Нет контроля над шапкой, номерами страниц и подписями, вывод зависит от WebView2/WKWebView и драйвера печати, тест не может прочитать результат. Печать экрана осталась для рабочей распечатки (ADR 0005), документ под подпись — PDF.
- **`jsPDF`.** Для кириллицы нужен тот же встроенный TTF через VFS, у пакета были уязвимости (ReDoS, чтение файлов в Node-сборке) и тянутся опциональные `html2canvas`/`dompurify`. Отклонено.
- **`printpdf` в Rust (Tauri-команда).** Переносит вёрстку документа в Rust вопреки «Rust — тонкий хост», требует нового IPC и дублирует модель документа на двух языках. Отклонено.
- **`pdfmake`.** Шрифты кладутся в VFS тем же base64, но ядро тяжелее и вёрстка задаётся декларативно, без контроля разрыва страниц таблицы. Не выбрано.
- **Шрифт по URL ассета (`fetch`) или `@fontsource`.** `connect-src` CSP не пускает `fetch` к `'self'`; файлы `@fontsource` разбиты по юникод-диапазонам (латиница и кириллица — разные файлы), а PDF нужен один шрифт на оба алфавита. Отклонено.
- **Стандартные шрифты PDF (Helvetica).** Кодировка WinAnsi — кириллицы нет. Отклонено.

## Последствия

- Чанк `pdf-*.js` ≈ 1.15 МБ (≈ 507 КБ gzip) и `fonts-*.js` ≈ 236 КБ грузятся только при экспорте PDF; initial bundle не меняется.
- `pdf-lib` 1.17.1 не обновлялся с 2021 года; при обновлении или замене — перепроверить `pdf-csp.test.ts` и e2e S-9.
- Vitest не инлайнит `?inline`; `vitest.config.ts` подставляет тот же data URL плагином, чтобы тесты шли продовым путём `fonts.ts`.
- Реальные подписанные SOF (Research/06, вопрос интервью 2) не собраны: шапка повторяет нумерацию полей печатной формы Standard Time Sheet экрана SOF; правки формулировок после интервью — правки `docExport.ts` и `sofFields` в `DocumentEngine`.
